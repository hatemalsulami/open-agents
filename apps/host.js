// The page an app opens in: a full tab that holds the app's sandbox and
// answers its requests through the broker. Everything the app is allowed to
// do is decided in dist/apps; this file only shows it and passes messages.

import { listAdapters } from '../dist/adapters/index.js';
import {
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

function run(app, deps) {
  const broker = createBroker(app, deps);
  const page = buildAppPage(app.html);

  addEventListener('message', async (event) => {
    if (event.source !== frame.contentWindow) return;
    const message = event.data;
    if (message?.type === 'oa:ready') {
      // The sandbox has no address of its own to name, so '*' it is; the
      // frame can only ever hold the sandbox page (see host.html).
      frame.contentWindow.postMessage({ type: 'oa:load', page }, '*');
      return;
    }
    if (message?.type !== 'oa:call') return;
    let reply;
    try {
      reply = { ok: true, value: await broker.handle(String(message.method), message.params) };
    } catch (error) {
      reply = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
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

  const id = new URLSearchParams(location.search).get('id') || '';
  const deps = createChromeBrokerDeps(() => ({ lang: getLanguage(), dir: isRtl() ? 'rtl' : 'ltr' }));
  const app = await getApp(deps.store, id);
  if (!app) {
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
  $('allow').hidden = false;
  $('allow').onclick = async () => {
    await approveApp(deps.store, app);
    $('allow').hidden = true;
    run(app, deps);
  };
}

start().catch((error) => showNotice(t('apps.failed'), error instanceof Error ? error.message : String(error)));
