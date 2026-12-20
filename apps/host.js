// The page an app opens in: a full tab that holds the app's sandbox and
// answers its requests through the broker. Everything the app is allowed to
// do is decided in dist/apps; this file only shows it and passes messages.

import { listAdapters } from '../dist/adapters/index.js';
import {
  allowFramingInTab,
  approveApp,
  buildAppPage,
  createBroker,
  createChromeBrokerDeps,
  getApp,
  isApproved,
} from '../dist/apps/index.js';
import { applyLanguage, getLanguage, isRtl, t } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';

const $ = (id) => document.getElementById(id);
const frame = $('frame');

function showNotice(title, text, sources = []) {
  $('notice-title').textContent = title;
  $('notice-text').textContent = text;
  $('notice-sources').replaceChildren(
    ...sources.map((source) => Object.assign(document.createElement('li'), { textContent: source })),
  );
  $('notice').hidden = false;
  frame.hidden = true;
}

// ---- the pane: the real page of something the app pointed at
const pane = $('pane');
const paneFrame = $('pane-frame');
let paneUrl = '';
const viewerLoaded = new Promise((resolve) => {
  if (paneFrame.contentDocument?.readyState === 'complete' && paneFrame.contentDocument.getElementById('site')) resolve();
  else paneFrame.addEventListener('load', () => resolve(), { once: true });
});
const sendToViewer = async (url) => {
  await viewerLoaded;
  paneFrame.contentDocument.getElementById('site').src = url;
};
const paneControls = {
  async show({ url, original, shape }) {
    paneUrl = original;
    pane.dataset.shape = shape;
    $('pane-site').textContent = new URL(original).hostname.replace(/^www\./, '');
    pane.hidden = false;
    // A pop-up dims the app behind it; the side pane leaves it usable.
    $('pane-backdrop').hidden = shape === 'side';
    await sendToViewer(url);
  },
  async close() {
    paneUrl = '';
    pane.hidden = true;
    $('pane-backdrop').hidden = true;
    await sendToViewer('about:blank');
  },
};
$('pane-close').addEventListener('click', () => paneControls.close());
$('pane-backdrop').addEventListener('click', () => paneControls.close());
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !pane.hidden) paneControls.close();
});
$('pane-open').addEventListener('click', () => paneUrl && chrome.tabs.create({ url: paneUrl, active: true }));

// ---- what the app is doing, for whoever built it (the save_app and check_app tools)
const health = { state: 'starting', version: 0, startedAt: 0, lastSettled: 0, pending: 0, calls: [] };
const inspections = new Map();
let nextInspection = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks the app's page to describe itself. The page answers with facts about what it shows, not with its contents. */
function describePage() {
  return new Promise((resolve) => {
    const id = ++nextInspection;
    inspections.set(id, resolve);
    frame.contentWindow?.postMessage({ type: 'oa:inspect', id }, '*');
    setTimeout(() => inspections.delete(id) && resolve(null), 2000);
  });
}

async function inspect() {
  if (health.state !== 'running') return { state: health.state };
  const wide = await describePage();
  // The same page at a phone's width, to catch a layout that only works wide.
  frame.style.inlineSize = '390px';
  await sleep(350);
  const narrow = await describePage();
  frame.style.inlineSize = '';
  return {
    state: 'running',
    version: health.version,
    runningMs: Date.now() - health.startedAt,
    quietMs: health.pending ? 0 : Date.now() - (health.lastSettled || health.startedAt),
    pending: health.pending,
    calls: health.calls.slice(-30),
    wide,
    narrow: narrow && { width: narrow.width, overflowsSideways: narrow.overflowsSideways },
  };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'oa-app-inspect' || message.app !== new URLSearchParams(location.search).get('id')) return undefined;
  inspect().then(respond, () => respond({ state: 'failed' }));
  return true;
});

function run(app, deps) {
  const broker = createBroker(app, deps);
  const page = buildAppPage(app.html);
  Object.assign(health, { state: 'running', version: app.version, startedAt: Date.now() });
  // Once it has drawn what it read, a small picture of it is kept for the launcher.
  const started = health.startedAt;
  const shot = setInterval(() => {
    if (health.startedAt !== started || Date.now() - started > 40_000) return clearInterval(shot);
    const quiet = !health.pending && Date.now() - (health.lastSettled || started) > 1500;
    if (!quiet || document.visibilityState !== 'visible' || Date.now() - started < 2500) return undefined;
    if (window.parent !== window) return clearInterval(shot);
    clearInterval(shot);
    chrome.runtime.sendMessage({ type: 'oa-app-shot', app: app.id }).catch(() => {});
    return undefined;
  }, 700);

  addEventListener('message', async (event) => {
    if (event.source !== frame.contentWindow) return;
    const message = event.data;
    if (message?.type === 'oa:ready') {
      // The sandbox has no address of its own to name, so '*' it is; the
      // frame can only ever hold the sandbox page (see host.html).
      frame.contentWindow.postMessage({ type: 'oa:load', page }, '*');
      return;
    }
    if (message?.type === 'oa:inspected') {
      inspections.get(message.id)?.(message.report);
      inspections.delete(message.id);
      return;
    }
    if (message?.type !== 'oa:call') return;
    let reply;
    const began = Date.now();
    const entry = { method: String(message.method), about: String(message.params?.id ?? message.params?.key ?? '').slice(0, 60), result: 'waiting' };
    if (health.calls.length < 200) health.calls.push(entry);
    health.pending += 1;
    try {
      const value = await broker.handle(String(message.method), message.params);
      reply = { ok: true, value };
      entry.result = !Array.isArray(value?.items)
        ? 'ok'
        : entry.method === 'adapters.last' && !value.items.length && !value.problem
          ? 'nothing saved yet, 0 items'
          : `${value.ok ? 'ok' : `PROBLEM: ${value.problem || 'could not be read'}`}, ${value.items.length} items`;
    } catch (error) {
      reply = { ok: false, error: error instanceof Error ? error.message : String(error) };
      entry.result = `REFUSED: ${reply.error}`;
    }
    entry.ms = Date.now() - began;
    health.pending -= 1;
    health.lastSettled = Date.now();
    frame.contentWindow?.postMessage({ type: 'oa:reply', id: message.id, ...reply }, '*');
  });

  document.title = app.name;
  $('notice').hidden = true;
  frame.hidden = false;
  frame.src = 'sandbox.html';
}

async function start() {
  const config = await loadConfig();
  applyLanguage(config.language || 'auto');
  $('pane-close').setAttribute('aria-label', t('apps.viewClose'));

  const id = new URLSearchParams(location.search).get('id') || '';
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) await allowFramingInTab(tab.id);
  const deps = createChromeBrokerDeps(() => ({ lang: getLanguage(), dir: isRtl() ? 'rtl' : 'ltr' }), paneControls, tab?.id);
  const app = await getApp(deps.store, id);
  if (!app) {
    health.state = 'missing';
    showNotice(t('apps.missing'), t('apps.missingHelp'));
    return;
  }
  if (await isApproved(deps.store, app)) {
    run(app, deps);
    return;
  }

  // An app that did not ship with the extension runs only after the person
  // has seen exactly what it will read.
  const titles = new Map((await listAdapters(deps.store)).map((adapter) => [adapter.id, adapter.title]));
  document.title = app.name;
  showNotice(
    app.name,
    t('apps.asks'),
    app.permissions.adapters.map((adapter) => titles.get(adapter) || adapter),
  );
  health.state = 'needs-allow';
  $('allow').hidden = false;
  $('allow').onclick = async () => {
    await approveApp(deps.store, app);
    $('allow').hidden = true;
    run(app, deps);
  };
}

start().catch((error) => showNotice(t('apps.failed'), error instanceof Error ? error.message : String(error)));
