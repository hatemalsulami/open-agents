// The builder: a full tab with the conversation on one side and the app it is
// building on the other. The conversation is the panel's Agent view in a
// frame; the app is the same host page it opens in as a tab. This file only
// decides which app is shown and says, in a few words, what the agent is at.

import { createChromeStore } from '../dist/adapters/index.js';
import { listApps } from '../dist/apps/index.js';
import { applyLanguage, locale, t } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const store = createChromeStore();

const config = await loadConfig();
applyLanguage(config.language || 'auto');

const before = await listApps(store);
const known = new Set(before.map((app) => app.id));
// Remix makes a new app: the original is only where it starts from.
let appId = params.get('ask') === 'remix' ? null : params.get('app');
let shownAt = 0;

async function show(id) {
  appId = id;
  shownAt = Date.now();
  known.add(id);
  const app = (await listApps(store)).find((other) => other.id === id);
  $('app-name').textContent = app?.name || id;
  document.title = `${app?.name || id} · OpenAgent`;
  $('preview').title = app?.name || id;
  // A new address each time, so the frame loads the app as it now stands.
  $('preview').src = `host.html?id=${encodeURIComponent(id)}&shown=${shownAt}`;
  $('preview').hidden = false;
  $('empty').hidden = true;
  $('open-tab').hidden = false;
}

$('open-tab').addEventListener('click', () => appId && chrome.tabs.create({ url: chrome.runtime.getURL(`apps/host.html?id=${encodeURIComponent(appId)}`) }));

// ---- what the agent is at, in four steps
const ORDER = ['read', 'write', 'check', 'ready'];
const WRITES = new Set(['save_app', 'edit_app']);
let wrote = false;
function stage(now, { failed = false, line = '' } = {}) {
  const at = ORDER.indexOf(now);
  for (const item of $('steps').children) {
    const mine = ORDER.indexOf(item.dataset.step);
    item.className = at < 0 ? '' : mine < at || now === 'ready' ? 'is-done' : mine === at ? (failed ? 'is-failed' : 'is-now') : '';
    if (mine === at && !failed && now !== 'ready') item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
  }
  $('stage-line').textContent = line;
}

function onActivity(event) {
  if (event.kind === 'user') { wrote = false; return stage('read', { line: t('builder.line.read') }); }
  if (event.kind === 'tool') {
    if (WRITES.has(event.name) || event.name === 'check_app') {
      // The writing is the agent composing, before the call. The call itself saves the app, opens it and checks it.
      wrote = true;
      return stage('check', { line: t(event.state === 'running' ? 'builder.line.check' : 'builder.line.review') });
    }
    // Once it has looked at what there is, the agent is writing until it saves.
    if (!wrote && event.state !== 'running') return stage('write', { line: t('builder.line.write') });
    if (event.name === 'save_boost' && event.state === 'ok') {
      $('boost-note').textContent = t('builder.boostSaved');
      $('boost-note').hidden = false;
    }
    return undefined;
  }
  if (event.kind === 'error') return stage($('steps').querySelector('.is-now')?.dataset.step || 'read', { failed: true, line: t('builder.line.failed') });
  if (event.kind === 'done') return appId && !event.stopped ? stage('ready', { line: t('builder.line.ready') }) : stage('', { line: event.stopped ? t('builder.line.stopped') : '' });
  return undefined;
}
addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== $('panel').contentWindow) return;
  if (event.data?.type === 'oa-builder-activity') onActivity(event.data.event);
  if (event.data?.type === 'oa-builder-conversation') showTabCount(event.data);
});

// ---- the tabs the agent of this conversation has open
function showTabCount({ title, tabCount }) {
  $('show-tabs').hidden = !tabCount;
  $('show-tabs').textContent = t('tabs.show', (tabCount || 0).toLocaleString(locale()));
  $('show-tabs').title = t('tabs.showFor', title);
}
// The panel in the frame knows which conversation this is, and has the line to the worker.
$('show-tabs').addEventListener('click', () => $('panel').contentWindow.postMessage({ type: 'oa-builder-show-tabs' }, location.origin));

// ---- which app is shown
// The agent's check asks for the app to be shown; with a builder open it is shown here, not in a tab of its own.
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== 'oa-builder-show' || typeof message.app !== 'string') return undefined;
  if (appId && appId !== message.app) return undefined;
  if (!appId && known.has(message.app) && params.get('ask') !== 'customize') return undefined; // an app from before, not the one being made here
  show(message.app).then(() => respond({ ok: true }));
  return true;
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !changes['apps.user']) return;
  const was = changes['apps.user'].oldValue || {};
  const now = changes['apps.user'].newValue || {};
  if (!appId) {
    const fresh = Object.keys(now).find((id) => !known.has(id));
    if (fresh) show(fresh);
    return;
  }
  if (!now[appId]) return;
  $('app-name').textContent = now[appId].name || appId;
  // Changed without a check (the agent's check shows it itself, a moment later).
  if (was[appId]?.version !== now[appId].version) setTimeout(() => { if (Date.now() - shownAt > 2500) show(appId); }, 2600);
});

// ---- the conversation
const forward = new URLSearchParams({ embed: 'builder' });
for (const key of ['ask', 'app', 'say', 'send']) if (params.get(key)) forward.set(key, params.get(key));
const starting = before.find((app) => app.id === params.get('app'));
if (starting) forward.set('name', starting.name);
$('panel').src = `../panel/index.html?${forward}`;

$('app-name').textContent = t('builder.newApp');
stage('');
if (appId) show(appId);
