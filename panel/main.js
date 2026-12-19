// Panel shell: switches between Feed, Agent and Settings, applies the
// language, and wires the three views together. Each view owns its own
// rendering; this file only connects them.

import { applyIcons } from '../ui/icons.js';
import { applyLanguage, getLanguage } from '../ui/i18n.js';
import { createSetupForm, loadConfig } from '../ui/setup.js';
import { createAgentView } from './agent-view.js';
import { createFeedView } from './feed-view.js';

const $ = (id) => document.getElementById(id);
const VIEW_NAMES = ['feed', 'agent', 'settings'];
let languageSetting = 'auto';

function showView(name) {
  for (const view of VIEW_NAMES) $(`view-${view}`).hidden = view !== name;
  for (const control of document.querySelectorAll('[data-view]')) {
    if (control.dataset.view === name) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  if (name === 'feed') feed.refresh();
  if (name === 'settings') setupForm.load();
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
  feed.refresh();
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

// --------------------------------------------------------------- settings

$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('open-classic').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/panel.html') });
});

window.addEventListener('error', (event) => agent.reportError(event.message, event.error?.stack));
window.addEventListener('unhandledrejection', (event) => {
  agent.reportError(String(event.reason?.message || event.reason));
});

applyStoredLanguage();
