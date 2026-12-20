// Panel shell: switches between Feed, Agent and Settings, applies the
// language, and wires the three views together. Each view owns its own
// rendering; this file only connects them.

import { applyIcons } from '../ui/icons.js';
import { applyLanguage, getLanguage, t } from '../ui/i18n.js';
import { createSetupForm, loadConfig } from '../ui/setup.js';
import { createAgentView } from './agent-view.js';
import { createAppsView } from './apps-view.js';
import { createFeedView } from './feed-view.js';

const $ = (id) => document.getElementById(id);
const VIEW_NAMES = ['apps', 'feed', 'agent', 'settings'];
let languageSetting = 'auto';

function showView(name) {
  for (const view of VIEW_NAMES) $(`view-${view}`).hidden = view !== name;
  for (const control of document.querySelectorAll('[data-view]')) {
    if (control.dataset.view === name) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  if (name === 'apps') apps.refresh();
  if (name === 'feed') feed.refresh();
  if (name === 'settings') {
    setupForm.load();
    renderConnector();
    agent.log.refresh();
  }
}

const agent = createAgentView({ onOpenSettings: () => showView('settings') });

const feed = createFeedView({
  list: $('feed-list'),
  refreshAll: $('feed-refresh'),
  // A broken source hands the agent a ready-made repair task.
  onRepair: (prompt) => {
    showView('agent');
    agent.compose(prompt);
  },
});

const apps = createAppsView({
  list: $('apps-list'),
  create: $('apps-create'),
  // Creating and changing an app is a request to the agent; it lands in the
  // composer so the person finishes the sentence and sends it.
  onAsk: (prompt) => {
    showView('agent');
    agent.compose(prompt, { unfinished: true });
  },
});

// A request made on the home page arrives here: the panel is where the agent works.
async function takeHandedRequest() {
  const { 'launcher.ask': ask } = await chrome.storage.local.get('launcher.ask');
  if (!ask || typeof ask.text !== 'string' || Date.now() - (ask.at || 0) > 60_000) return;
  await chrome.storage.local.remove('launcher.ask');
  showView('agent');
  if (ask.send) agent.submit(ask.text);
  else agent.compose(ask.text, { unfinished: true });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes['launcher.ask']?.newValue) takeHandedRequest();
});
$('open-home').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('apps/home.html') }));

const setupForm = createSetupForm($('setup-form'), { onSaved: () => agent.refresh() });

for (const control of document.querySelectorAll('[data-view]')) {
  control.addEventListener('click', () => showView(control.dataset.view));
}

// --------------------------------------------------------------- language

async function applyStoredLanguage() {
  const config = await loadConfig();
  languageSetting = config.language || 'auto';
  const resolved = applyLanguage(languageSetting);
  // The worker cannot read the browser language, so it is told which one the
  // panel settled on and asks the agent to reply in it.
  if (config.resolvedLanguage !== resolved) {
    await chrome.storage.local.set({ config: { ...config, resolvedLanguage: resolved } });
  }
  applyIcons();
  for (const button of document.querySelectorAll('#language [data-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === getLanguage()));
  }
  agent.refresh();
  apps.refresh();
  feed.refresh();
  renderConnector();
}

for (const button of document.querySelectorAll('#language [data-lang]')) {
  button.addEventListener('click', async () => {
    const config = await loadConfig();
    await chrome.storage.local.set({ config: { ...config, language: button.dataset.lang } });
    // The storage listener below applies it.
  });
}

chrome.storage.onChanged.addListener((changes) => {
  if (!changes.config) return;
  const next = changes.config.newValue?.language || 'auto';
  if (next !== languageSetting) {
    applyStoredLanguage().then(() => {
      if (!$('view-settings').hidden) setupForm.load();
    });
  } else {
    agent.refresh();
  }
});

// -------------------------------------------------------------- connector

// Lets Claude Code or Gemini CLI on this computer use the browser. The switch
// only records the choice; background/connector.js does the work.
async function renderConnector() {
  const stored = await chrome.storage.local.get(['connector', 'connectorStatus']);
  const enabled = stored.connector?.enabled === true;
  const connected = enabled && stored.connectorStatus?.connected === true;
  // The connector is running but driving another browser: the set-up commands would not help.
  const taken = enabled && !connected && stored.connectorStatus?.reason === 'other-browser';
  $('connector-enabled').checked = enabled;
  $('connector-setup').hidden = !enabled || connected || taken;
  const status = $('connector-status');
  status.textContent = !enabled ? '' : t(connected ? 'connector.connected' : taken ? 'connector.otherBrowser' : 'connector.waiting');
  status.classList.toggle('on', connected);
}

$('connector-enabled').addEventListener('change', async (event) => {
  const { connector } = await chrome.storage.local.get('connector');
  await chrome.storage.local.set({ connector: { ...(connector || {}), enabled: event.target.checked } });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.connector || changes.connectorStatus) renderConnector();
});

// --------------------------------------------------------------- settings

$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
// The build log: what the agent was asked and did, kept for improving it.
agent.log.onCount((runs) => { $('log-count').textContent = t('log.count', runs); });
$('log-export').addEventListener('click', () => agent.log.export());
$('log-clear').addEventListener('click', () => agent.log.clear());

$('open-classic').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/panel.html') });
});

window.addEventListener('error', (event) => agent.reportError(event.message, event.error?.stack));
window.addEventListener('unhandledrejection', (event) => {
  agent.reportError(String(event.reason?.message || event.reason));
});

applyStoredLanguage();

takeHandedRequest();
