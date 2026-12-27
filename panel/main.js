// Panel shell: switches between Feed, Agent and Settings, applies the
// language, and wires the three views together. Each view owns its own
// rendering; this file only connects them.

import { applyIcons } from '../ui/icons.js';
import { applyLanguage, getLanguage, locale, t } from '../ui/i18n.js';
import { connectRows } from './connect.js';
import { hostView, installCommand } from './native-host.js';
import { createSetupForm, loadConfig } from '../ui/setup.js';
import { createAgentView } from './agent-view.js';
import { createAppsView } from './apps-view.js';
import { createFeedView } from './feed-view.js';
import { createTasksView } from './tasks-view.js';
import { createMemoryView } from './memory-view.js';

const $ = (id) => document.getElementById(id);
const VIEW_NAMES = ['apps', 'feed', 'agent', 'tasks', 'settings'];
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
    askHost('look');
    renderWidget();
    memory.refresh();
    agent.log.refresh();
  }
}

// Inside a builder tab the panel is only the conversation; the builder shows the app.
const embed = new URLSearchParams(location.search);
const embedded = embed.get('embed') === 'builder' && window.parent !== window;
if (embedded) document.body.classList.add('embed');
const openBuilder = (query) => chrome.tabs.create({ url: chrome.runtime.getURL(`apps/builder.html?${new URLSearchParams(query)}`) });

// The builder's own header has "Show tabs" for its conversation: the list of conversations is not shown there.
let conversation = null;
let builderReady = false; // until its own conversation is open, the one in view is another's
const tellBuilder = () => {
  if (builderReady) window.parent.postMessage({ type: 'oa-builder-conversation', title: conversation?.title || '', tabCount: conversation?.tabCount || 0 }, location.origin);
};

const agent = createAgentView({
  onOpenSettings: () => (embedded ? chrome.runtime.openOptionsPage() : showView('settings')),
  welcome: embedded ? { title: 'builder.welcomeTitle', hint: 'builder.welcomeHint', starters: ['launch.idea1', 'launch.idea2', 'launch.idea3'] } : null,
  onActivity: embedded
    ? (event) => window.parent.postMessage({ type: 'oa-builder-activity', event: { kind: event.kind, name: event.name, state: event.state, stopped: event.stopped } }, location.origin)
    : null,
  onConversation: embedded
    ? (session) => {
        conversation = session;
        tellBuilder();
      }
    : null,
});
if (embedded) {
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== 'oa-builder-show-tabs') return;
    if (conversation) agent.post({ type: 'show_tabs', sessionId: conversation.id });
  });
}

const tasks = createTasksView({
  form: $('tasks-form'),
  input: $('tasks-input'),
  quick: $('tasks-quick'),
  tally: $('tasks-tally'),
  actions: $('tasks-actions'),
  stopAll: $('tasks-stop-all'),
  clear: $('tasks-clear'),
  list: $('tasks-list'),
  post: (message) => agent.post(message),
  onOpen: (sessionId) => {
    showView('agent');
    agent.select(sessionId);
  },
});
agent.onSessions((sessions) => tasks.update(sessions));

const memory = createMemoryView({ list: $('memory-sites'), count: $('memory-count'), forgetAll: $('memory-forget-all') });

// Repair is the person asking: the request goes to the agent at once, in a conversation of its own.
const onRepairStale = async (title, text) => {
  showView('agent');
  await agent.startNew(title);
  agent.submit(text);
};

const feed = createFeedView({
  list: $('feed-list'),
  refreshAll: $('feed-refresh'),
  onRepairStale,
  // A source that failed for another reason hands the agent a ready-made repair task.
  onRepair: (prompt) => {
    showView('agent');
    agent.compose(prompt);
  },
});

const apps = createAppsView({
  list: $('apps-list'),
  ask: { form: $('apps-ask'), input: $('apps-want'), starters: $('apps-starters') },
  // What is typed in the box goes to the agent as it is, in a conversation of
  // its own, beside the site the person is looking at.
  onSend: async (text) => {
    showView('agent');
    await agent.startNew(text.length > 42 ? `${text.slice(0, 40)}…` : text);
    agent.submit(text);
  },
  // Creating and changing an app is a request to the agent; it lands in the
  // composer so the person finishes the sentence and sends it.
  onAsk: (prompt) => {
    showView('agent');
    agent.compose(prompt, { unfinished: true });
  },
  onRepair: onRepairStale,
  // A page is built in a tab of its own, where it can be seen taking shape.
  onBuild: openBuilder,
});

// A request made on the home page arrives here: the panel is where the agent works.
async function takeHandedRequest() {
  if (embedded) return;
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
  tasks.refresh();
  renderConnector();
  renderWidget();
  memory.refresh();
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

// -------------------------------------------------------------- the button on every site

async function renderWidget() {
  const { widget } = await chrome.storage.local.get('widget');
  $('widget-enabled').checked = widget?.enabled !== false;
  const hidden = (widget?.hiddenSites || []).length;
  $('widget-hidden').hidden = hidden === 0;
  $('widget-hidden-count').textContent = t('widget.hidden', hidden);
}
const setWidget = async (change) => {
  const { widget } = await chrome.storage.local.get('widget');
  await chrome.storage.local.set({ widget: { ...(widget || {}), ...change } });
};
$('widget-enabled').addEventListener('change', (event) => setWidget({ enabled: event.target.checked }));
$('widget-show-all').addEventListener('click', () => setWidget({ hiddenSites: [] }));
chrome.storage.onChanged.addListener((changes) => {
  if (changes.widget) renderWidget();
});

// -------------------------------------------------------------- connector

// Lets Claude Code or Gemini CLI on this computer use the browser. The switch
// only records the choice; background/connector.js does the work.
async function renderConnector() {
  const stored = await chrome.storage.local.get(['connector', 'connectorStatus', 'connectorLinks']);
  const enabled = stored.connector?.enabled === true;
  const connected = enabled && stored.connectorStatus?.connected === true;
  // The connector is running but driving another browser: the set-up commands would not help.
  const taken = enabled && !connected && stored.connectorStatus?.reason === 'other-browser';
  $('connector-enabled').checked = enabled;
  $('connector-setup').hidden = !enabled || taken;
  renderConnectRows(stored.connectorLinks);
  const status = $('connector-status');
  status.textContent = !enabled ? '' : t(connected ? 'connector.connected' : taken ? 'connector.otherBrowser' : 'connector.waiting');
  status.classList.toggle('on', connected);
  await renderHost({ enabled, connected, server: stored.connectorLinks?.paths?.server });
}

// How the connector was started, and what the person can do about it.
async function renderHost({ enabled, connected, server }) {
  const { connectorHost } = await chrome.storage.session.get('connectorHost');
  const view = hostView({ host: connectorHost, connected });
  $('connector-host').hidden = !enabled;
  const line = $('host-line');
  line.textContent = t(view.line);
  line.classList.toggle('on', view.on);
  line.classList.toggle('bad', view.why !== null);
  $('host-why').hidden = view.why === null;
  $('host-why').textContent = view.why ? t(view.why, view.detail) : '';
  $('host-log').hidden = view.lines.length === 0;
  $('host-log').textContent = view.lines.join('\n');
  $('host-install').hidden = !view.install;
  $('host-how').textContent = t(view.why ? 'host.again' : 'host.how');
  $('host-command').textContent = installCommand(chrome.runtime.id, server);
  $('host-start').hidden = !view.start;
  $('host-stop').hidden = !view.stop;
}

// The worker talks to Chrome's helper; what it learns arrives through storage.
async function askHost(want) {
  const buttons = [$('host-start'), $('host-stop')];
  for (const button of buttons) button.disabled = want !== 'look';
  await chrome.runtime.sendMessage({ type: 'oa-host', want }).catch(() => {});
  for (const button of buttons) button.disabled = false;
}
$('host-start').addEventListener('click', () => askHost('start'));
$('host-stop').addEventListener('click', () => askHost('stop'));
$('host-copy').addEventListener('click', () => copyInto($('host-copy'), $('host-command').textContent));

async function copyInto(button, text) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = t('connect.copied');
  } catch {
    button.textContent = t('connect.copyFailed');
  }
  setTimeout(() => { button.textContent = t('connect.copy'); }, 1800);
}

// One row per agent app: its exact line or config, a copy button, and a mark
// once that app has really called in.
function renderConnectRows(links) {
  const { exact, rows } = connectRows(links);
  $('connect-inexact').hidden = exact;
  const list = $('connect-rows');
  list.textContent = '';
  for (const row of rows) {
    const item = document.createElement('li');
    item.className = 'connect-row';
    item.dataset.app = row.id;
    const head = document.createElement('div');
    head.className = 'connect-head';
    const name = document.createElement('strong');
    name.textContent = row.name;
    const state = document.createElement('span');
    state.className = row.seen ? 'connect-state on' : 'connect-state';
    state.textContent = row.seen
      ? t('connect.seen', new Date(row.seen).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }))
      : t('connect.notYet');
    head.append(name, state);
    item.append(head);
    if (row.kind !== 'other') {
      const where = document.createElement('p');
      where.className = 'hint';
      where.textContent = t(`connect.where.${row.id}`);
      const text = document.createElement('pre');
      text.className = 'command';
      text.dir = 'ltr';
      text.textContent = row.text;
      const copy = document.createElement('button');
      copy.className = 'button quiet small';
      copy.textContent = t('connect.copy');
      copy.addEventListener('click', () => copyInto(copy, row.text));
      item.append(where, text, copy);
    }
    list.append(item);
  }
}

$('connector-enabled').addEventListener('change', async (event) => {
  const { connector } = await chrome.storage.local.get('connector');
  await chrome.storage.local.set({ connector: { ...(connector || {}), enabled: event.target.checked } });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.connector || changes.connectorStatus || changes.connectorLinks || changes.connectorHost) renderConnector();
  if ((changes.connector || changes.connectorStatus) && !$('view-settings').hidden) askHost('look');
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

// A builder starts a conversation of its own, with its request ready in the box.
async function startEmbedded() {
  showView('agent');
  const name = embed.get('name') || '';
  await agent.startNew(name || t('builder.newApp'));
  builderReady = true;
  tellBuilder();
  const say = embed.get('say');
  if (say) return embed.get('send') ? agent.submit(say) : agent.compose(say);
  const ask = embed.get('ask');
  if (ask === 'customize') return agent.compose(t('apps.customizePrompt', name, embed.get('app')), { unfinished: true });
  if (ask === 'remix') return agent.compose(t('apps.remixPrompt', name, embed.get('app')), { unfinished: true });
  return agent.compose(t('builder.createPrompt'), { unfinished: true });
}

applyStoredLanguage().then(() => (embedded ? startEmbedded() : takeHandedRequest()));
