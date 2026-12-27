// The page an app opens in: a full tab that holds the app's sandbox and
// answers its requests through the broker. Everything the app is allowed to
// do is decided in dist/apps; this file only shows it and passes messages.

import { listAdapters } from '../dist/adapters/index.js';
import { listJobs } from '../dist/jobs/index.js';
import {
  PLAYER_SITES,
  allowFramingInTab,
  approveApp,
  buildAppPage,
  createBroker,
  createChromeBrokerDeps,
  getApp,
  isApproved,
  readPlayerBox,
} from '../dist/apps/index.js';
import { applyLanguage, getLanguage, isRtl, t } from '../ui/i18n.js';
import { sourceProblem } from '../ui/repair.js';
import { loadConfig } from '../ui/setup.js';
import { answerFrame, registerFrameScripts, setCovered } from './hold.js';
import { createPictureChooser } from './pictures.js';
import { createPieces } from './pieces.js';

const $ = (id) => document.getElementById(id);
const frame = $('frame');

function showNotice(title, text, sources = [], extras = []) {
  $('notice-title').textContent = title;
  $('notice-text').textContent = text;
  $('notice-sources').replaceChildren(
    ...sources.map((source) => Object.assign(document.createElement('li'), { textContent: source })),
  );
  $('notice-extras').replaceChildren(
    ...extras.map((extra) => Object.assign(document.createElement('li'), { textContent: extra })),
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

// ---- players: a site's own player, drawn over a box the app marked
const playersLayer = $('players');
let ownTabId;
let playersReady = null;
const players = new Map();
// The layer sits exactly over the app's frame, so a box is placed by the numbers the app gave.
const placeLayer = () => {
  const area = frame.getBoundingClientRect();
  Object.assign(playersLayer.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
};
new ResizeObserver(placeLayer).observe(frame);
addEventListener('resize', placeLayer);
const placePlayer = (node, box) => {
  Object.assign(node.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: `${box.radius}px` });
  // The part of the box under a sticky header of the app is not drawn, so the header stays readable.
  node.style.clipPath = box.cutTop || box.cutBottom ? `inset(${box.cutTop}px 0 ${box.cutBottom}px 0)` : '';
  setCovered(node, box.covered);
};
const playerControls = {
  /** Set once the app runs: closing goes through the broker, which keeps count. */
  closed: null,
  async show({ id, url, original, box }) {
    // Without it a player still plays; it is only not paused under a dialog.
    playersReady ??= registerFrameScripts('oa-player-', ownTabId, PLAYER_SITES, ['content/hold.js']).catch(() => {});
    await playersReady;
    const node = Object.assign(document.createElement('div'), { className: 'player' });
    node.dataset.player = id;
    // The same in-between page as the pane, so this page's own frames stay extension pages only.
    const inner = Object.assign(document.createElement('iframe'), {
      src: 'viewer.html',
      allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
      allowFullscreen: true,
      title: new URL(original).hostname.replace(/^www\./, ''),
    });
    inner.addEventListener('load', () => {
      answerFrame(node, inner);
      inner.contentDocument.getElementById('site').src = url;
    }, { once: true });
    const close = Object.assign(document.createElement('button'), { className: 'player-close', textContent: '✕', title: t('apps.playerClose') });
    close.setAttribute('aria-label', t('apps.playerClose'));
    close.addEventListener('click', () => playerControls.closed?.(id));
    node.append(inner, close);
    placeLayer();
    placePlayer(node, box);
    players.set(id, node);
    playersLayer.append(node);
  },
  move(id, box) {
    const node = players.get(id);
    if (node) placePlayer(node, box);
  },
  async close(id, reason) {
    await playersReady; // asked to end one that is still waiting to be drawn: it is drawn first
    const node = players.get(id);
    if (!node) return;
    players.delete(id);
    node.remove();
    frame.contentWindow?.postMessage({ type: 'oa:player:ended', id, reason }, '*');
  },
};

// ---- pieces: a live part of a real page, drawn over a box the app marked (see pieces.js)
let pieceControls = null;

// ---- "may it do this?": asked here, outside the app, before a job runs
let answerAct = null;
const closeAct = (answer) => {
  $('act').hidden = true;
  answerAct?.(answer);
  answerAct = null;
};
/** Shows the job and the exact values, and resolves to the person's answer. */
function confirmJob(job, values) {
  closeAct(false);
  $('act-title').textContent = t('apps.act.title', job.name);
  $('act-site').textContent = job.site;
  $('act-values').replaceChildren(
    ...job.inputs.flatMap((input) => [
      Object.assign(document.createElement('dt'), { textContent: input.description || input.name }),
      Object.assign(document.createElement('dd'), { textContent: values[input.name] ?? '', dir: 'auto' }),
    ]),
  );
  $('act').hidden = false;
  $('act-no').focus();
  return new Promise((resolve) => {
    answerAct = resolve;
  });
}
$('act-yes').addEventListener('click', () => closeAct(true));
$('act-no').addEventListener('click', () => closeAct(false));
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('act').hidden) closeAct(false);
});

// ---- "choose a picture": the file chooser opens here, outside the app
const choosePicture = createPictureChooser({ box: $('pick'), yes: $('pick-yes'), no: $('pick-no') });

/** What an app asks for beyond reading, in the person's words. */
async function describeExtras(app, store) {
  const lines = [];
  if (app.permissions.model) lines.push(t('apps.asks.model'));
  if (app.permissions.jobs?.length) {
    const names = new Map((await listJobs(store)).map((job) => [job.id, job.name]));
    lines.push(t('apps.asks.jobs', app.permissions.jobs.map((id) => names.get(id) || id).join(' · ')));
  }
  if (app.refresh?.at) lines.push(t('apps.asks.refreshAt', app.refresh.at));
  else if (app.refresh?.everyMinutes) lines.push(t('apps.asks.refreshEvery', String(app.refresh.everyMinutes)));
  return lines;
}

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
  const runningMs = Date.now() - health.startedAt;
  const quietMs = health.pending ? 0 : Date.now() - (health.lastSettled || health.startedAt);
  const wide = await describePage();
  // The same page at a phone's width, to catch a layout that only works wide. Once it has
  // settled only: this is asked again and again, and the person is looking at the page.
  let narrow = null;
  if (quietMs > 1500 && runningMs > 2500) {
    // The frame fills a flex row, so its width is set as the flex size.
    frame.style.flex = '0 0 390px';
    await sleep(350);
    narrow = await describePage();
    frame.style.flex = '';
  }
  return {
    state: 'running',
    version: health.version,
    runningMs,
    quietMs,
    pending: health.pending,
    calls: health.calls.slice(-30),
    wide,
    narrow: narrow && { width: narrow.width, overflowsSideways: narrow.overflowsSideways, look: narrow.look },
  };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'oa-app-inspect' || message.app !== new URLSearchParams(location.search).get('id')) return undefined;
  inspect().then(respond, () => respond({ state: 'failed' }));
  return true;
});

function run(app, deps) {
  const broker = createBroker(app, deps);
  playerControls.closed = (id) => broker.handle('player.close', { id });
  pieceControls.closed = (id) => broker.handle('piece.close', { id });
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
    if (message?.type === 'oa:player:move' || message?.type === 'oa:piece:move') {
      try {
        (message.type === 'oa:piece:move' ? pieceControls : playerControls).move(String(message.id), readPlayerBox(message.box));
      } catch {
        // A box that is no rectangle is left where it was; the app closes what it drew itself.
      }
      return;
    }
    if (message?.type !== 'oa:call') return;
    let reply;
    const began = Date.now();
    const entry = { method: String(message.method), about: String(message.params?.id ?? message.params?.key ?? message.params?.question ?? '').slice(0, 60), result: 'waiting' };
    if (health.calls.length < 200) health.calls.push(entry);
    health.pending += 1;
    try {
      const value = await broker.handle(String(message.method), message.params);
      reply = { ok: true, value };
      entry.result = entry.method === 'model.sort'
        ? `${value.filter(Boolean).length} of ${value.length} items sorted`
        : entry.method === 'jobs.run'
          ? `${value.ok ? 'ok' : 'NOT DONE'}: ${String(value.text).slice(0, 120)}`
          : !Array.isArray(value?.items)
        ? 'ok'
        : entry.method === 'adapters.last' && !value.items.length && !value.problem
          ? 'nothing saved yet, 0 items'
          : `${value.ok ? (value.problem ? `ok, BUT: ${value.problem}` : 'ok') : `PROBLEM: ${value.problem || 'could not be read'}`}, ${value.items.length} items`;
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
  ownTabId = tab?.id;
  if (tab?.id !== undefined) await allowFramingInTab(tab.id);
  pieceControls = createPieces({
    layer: playersLayer,
    tabId: tab?.id,
    place(node, box) {
      placeLayer();
      placePlayer(node, box);
    },
    ended: (id, reason) => frame.contentWindow?.postMessage({ type: 'oa:piece:ended', id, reason }, '*'),
  });
  const deps = createChromeBrokerDeps(() => ({ lang: getLanguage(), dir: isRtl() ? 'rtl' : 'ltr' }), paneControls, tab?.id, confirmJob, playerControls, pieceControls, sourceProblem);
  deps.choosePicture = choosePicture;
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
    await describeExtras(app, deps.store),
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
