// Pieces of real sites, drawn over boxes the app marked (oa.piece). Which
// address an app may show is decided in dist/apps/pieces.js; this file draws.
//
// How a part is cropped: the site's page is left as it is. A small script in
// that one frame (content/piece.js) finds the part and says where it is, and
// the frame is sized and moved behind a crop so that only the part shows.
// Nothing on the site is hidden or restyled, so the site keeps working.
//
// What the script says stays here. The app is never told whether the part was
// found or how tall it is: a selector and a yes or no is enough to read a page.

import { PIECE_MARGIN, cropOf, fittingFrame, pieceFramePolicy, startingFrame } from '../dist/apps/index.js';
import { t } from '../ui/i18n.js';

/** How long a page gets before the person is told that it, or its part, did not come. */
const PATIENCE_MS = 12_000;
/** A piece takes presses only after it has stood still this long, so it cannot be slid under a press meant for the app. */
const STILL_MS = 350;
const LEAST_SEEN = { width: 100, height: 40 };

const SCRIPT = 'oa-piece-';
const scriptId = (tabId) => `${SCRIPT}${tabId}`;

/**
 * Lets content/piece.js run on this app's sites while the app is open. The
 * browser cannot limit it to one tab, so the script stops at its first line
 * anywhere but in a frame this extension made.
 */
async function registerScript(tabId, sites) {
  const open = new Set((await chrome.tabs.query({})).map((tab) => scriptId(tab.id)));
  const mine = scriptId(tabId);
  const stale = (await chrome.scripting.getRegisteredContentScripts())
    .map((script) => script.id)
    .filter((id) => id.startsWith(SCRIPT) && (id === mine || !open.has(id)));
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  await chrome.scripting.registerContentScripts([
    { id: mine, matches: sites.map((site) => `https://*.${site}/*`), js: ['content/piece.js'], allFrames: true, runAt: 'document_start', persistAcrossSessions: false },
  ]);
}

const element = (tag, props) => Object.assign(document.createElement(tag), props);

/**
 * layer: where pieces are drawn. place(node, box): puts one over its box.
 * ended(id, reason): tells the app. The broker is told through `closed`.
 */
export function createPieces({ layer, tabId, place, ended }) {
  const live = new Map();
  let ready = null;
  addEventListener('pagehide', () => ready && chrome.scripting.unregisterContentScripts({ ids: [scriptId(tabId)] }).catch(() => {}));

  const say = (piece, key, withLink = true) => {
    piece.noteText.textContent = t(`apps.piece.${key}`, piece.name);
    piece.noteOpen.hidden = !withLink;
    piece.note.hidden = false;
  };

  /** Shows the page, or the part of it, now that it is known to be there. */
  const reveal = (piece) => {
    piece.shown = true;
    piece.note.hidden = true;
    piece.inner.style.opacity = '';
  };

  /** Covers the piece again: the page changed or the part went away. */
  const wait = (piece) => {
    piece.shown = false;
    piece.since = Date.now();
    // Not drawn, but still there: a frame that is taken away altogether stops loading its part.
    piece.inner.style.opacity = '0';
    say(piece, 'loading', false);
  };

  const layOut = (piece) => {
    if (!piece.site || !piece.ask.selector) return;
    const { site, frame } = piece;
    Object.assign(site.style, { inlineSize: `${frame.width}px`, blockSize: `${frame.height}px` });
    if (!piece.part) return;
    const crop = cropOf(piece.box, frame, piece.part);
    Object.assign(piece.crop.style, { inlineSize: `${crop.width * crop.scale}px`, blockSize: `${crop.height * crop.scale}px` });
    site.style.inset = 'auto';
    site.style.left = `${-crop.x * crop.scale}px`;
    site.style.top = `${-crop.y * crop.scale}px`;
    site.style.transform = crop.scale === 1 ? '' : `scale(${crop.scale})`;
  };

  const partMoved = (piece, part) => {
    // A part as tall as its window grows with it for ever; once seen, the frame stops growing.
    const { grown, frame } = piece;
    if (grown && part.height - grown.part > (frame.height - grown.frame) / 2) piece.stretches = true;
    piece.part = part;
    const wanted = piece.stretches ? frame : fittingFrame(frame, part);
    if (wanted.height !== frame.height) piece.grown = { part: part.height, frame: frame.height };
    piece.frame = wanted;
    layOut(piece);
    reveal(piece);
  };

  const fromFrame = (piece, message) => {
    if (message?.type === 'here' && !piece.ask.selector) reveal(piece);
    else if (message?.type === 'lost') wait(piece);
    else if (message?.type === 'part' && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(message[key]))) {
      partMoved(piece, { x: message.x, y: message.y, width: message.width, height: message.height });
    }
  };

  /** A new page of the site is in the frame, and its script handed over a line to it. */
  const attach = (piece, port) => {
    piece.port?.close();
    piece.port = port;
    if (piece.shown) wait(piece);
    port.onmessage = (event) => {
      if (event.data?.type !== 'gone') return fromFrame(piece, event.data);
      // The page was left; the next one says so itself, unless the browser refused to show it.
      if (piece.port === port) piece.port = null;
      return wait(piece);
    };
    port.postMessage({ selector: piece.ask.selector ?? '', sites: piece.ask.sites, margin: PIECE_MARGIN });
  };

  /** Presses reach the site only while enough of the piece shows and it has stood still. */
  const settle = (piece) => {
    delete piece.node.dataset.still;
    clearTimeout(piece.settling);
    piece.settling = setTimeout(() => {
      const { box } = piece;
      const width = Math.min(box.x + box.width, layer.clientWidth) - Math.max(box.x, 0);
      const height = Math.min(box.y + box.height - box.cutBottom, layer.clientHeight) - Math.max(box.y + box.cutTop, 0);
      if (width >= LEAST_SEEN.width && height >= LEAST_SEEN.height) piece.node.dataset.still = '';
    }, STILL_MS);
  };

  const controls = {
    /** Set once the app runs: closing goes through the broker, which keeps count. */
    closed: null,

    async show(ask) {
      // An app's sites do not change while it is open, so once is enough.
      ready ??= registerScript(tabId, ask.sites).catch((error) => {
        ready = null;
        throw error;
      });
      await ready;
      const name = new URL(ask.url).hostname.replace(/^www\./, '');
      const node = element('div', { className: 'piece' });
      node.dataset.piece = ask.id;
      const inner = element('iframe', { src: 'piece.html', allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', allowFullscreen: true, title: name });
      const openSite = () => chrome.tabs.create({ url: ask.url, active: true });
      const note = element('div', { className: 'piece-note' });
      const noteText = element('p', {});
      const noteOpen = element('button', { className: 'pane-button', textContent: t('apps.piece.open', name) });
      noteOpen.addEventListener('click', openSite);
      note.append(noteText, noteOpen);
      const bar = element('div', { className: 'piece-bar' });
      const open = element('button', { className: 'piece-open', textContent: '↗', title: t('apps.piece.open', name) });
      open.setAttribute('aria-label', open.title);
      open.addEventListener('click', openSite);
      const close = element('button', { className: 'piece-close', textContent: '✕', title: t('apps.piece.close') });
      close.setAttribute('aria-label', close.title);
      close.addEventListener('click', () => controls.closed?.(ask.id));
      const whose = element('span', { className: 'piece-site' });
      whose.append(element('bdi', { textContent: name, dir: 'ltr' }));
      bar.append(whose, open, close);
      const view = element('div', { className: 'piece-page' });
      view.append(inner, note);
      node.append(view, bar);

      const piece = { ask, name, node, inner, note, noteText, noteOpen, box: ask.box, frame: startingFrame(ask.box), part: null, grown: null, stretches: false, shown: false, since: Date.now(), port: null, site: null, crop: null, settling: 0, timer: 0 };
      live.set(ask.id, piece);
      wait(piece);
      inner.addEventListener('load', () => {
        const page = inner.contentDocument;
        // From here on the browser itself keeps the frame on these sites, wherever the page tries to go.
        const policy = page.createElement('meta');
        policy.httpEquiv = 'Content-Security-Policy';
        policy.content = pieceFramePolicy(ask.sites);
        page.head.append(policy);
        piece.site = page.getElementById('site');
        piece.crop = page.getElementById('crop');
        // A cropped page stays where the script put it; the person scrolls the part, not the page around it.
        if (ask.selector) piece.site.setAttribute('scrolling', 'no');
        inner.contentWindow.addEventListener('message', (event) => {
          if (event.source === piece.site.contentWindow && event.data?.type === 'oa-piece-here' && event.ports[0]) attach(piece, event.ports[0]);
        });
        layOut(piece);
        piece.site.src = ask.url;
      }, { once: true });
      piece.timer = setInterval(() => {
        if (!piece.shown && Date.now() - piece.since > PATIENCE_MS) say(piece, piece.port ? 'missing' : 'failed');
      }, 250);
      place(node, ask.box);
      settle(piece);
      layer.append(node);
    },

    move(id, box) {
      const piece = live.get(id);
      if (!piece) return;
      const resized = Math.abs(box.width - piece.box.width) >= 1;
      const reshaped = resized || box.height !== piece.box.height;
      piece.box = box;
      place(piece.node, box);
      settle(piece);
      if (resized) Object.assign(piece, { frame: startingFrame(box), grown: null, stretches: false });
      // The new frame is measured again by the script; until it answers, the last known part is used.
      if (resized && piece.part) piece.frame = fittingFrame(piece.frame, { width: 0, height: piece.part.height });
      if (reshaped) layOut(piece);
    },

    async close(id, reason) {
      // Asked to end one that is still waiting to be drawn: it is drawn first, so that it can end.
      await ready?.catch(() => {});
      const piece = live.get(id);
      if (!piece) return;
      live.delete(id);
      clearInterval(piece.timer);
      clearTimeout(piece.settling);
      piece.port?.close();
      piece.node.remove();
      ended(id, reason);
    },
  };
  return controls;
}
