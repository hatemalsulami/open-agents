// Feed view: runs adapters and shows what they return. No model is involved —
// it talks to the adapter runtime directly, so it works with no AI connected.
// Rendering only; reading, checking and storage live in the runtime.

import {
  createChromeDriver,
  createChromeStore,
  getAdapter,
  listAdapters,
  readHealth,
  readLastRuns,
  runAdapter,
  saveLastRun,
} from '../dist/adapters/index.js';
import { iconButton } from '../ui/icons.js';
import { t, locale } from '../ui/i18n.js';
import { lastWorked, sourceProblem, sourceRepairRequest, whatChanged } from '../ui/repair.js';

const PREVIEW_COUNT = 6;

// Each source carries its own spine colour so the feed can be scanned by
// origin at a glance. Unknown sites get a stable colour derived from the name.
const SPINES = { 'youtube.com': '#d93025', 'x.com': '#6b7c93' };
function spineFor(site) {
  if (SPINES[site]) return SPINES[site];
  let hash = 0;
  for (const char of site) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return `hsl(${hash} 42% 48%)`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** "5 minutes ago" in the UI language. */
function relativeTime(iso) {
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  if (Number.isNaN(seconds)) return '';
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, 'minute');
}

/** Only http(s) addresses are ever made clickable or loaded as images. */
const safeUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null);

function renderItem(item) {
  const url = safeUrl(item.url);
  const row = el(url ? 'a' : 'div', 'item');
  if (url) {
    row.href = url;
    row.target = '_blank';
    row.rel = 'noopener noreferrer';
  }

  const body = el('div', 'item-body');
  const title = el('div', 'item-title', item.title || item.text || t('feed.mediaOnly'));
  title.dir = 'auto';
  body.appendChild(title);

  // "Name@handle·6h" → "Name@handle"; the time is shown from the real timestamp.
  const who = (item.channel || item.author || '').split('·')[0].trim();
  const when = item.postedAt ? relativeTime(item.postedAt) : '';
  const meta = [who, when].filter(Boolean).join(t('feed.metaJoin'));
  if (meta) {
    const line = el('div', 'item-meta', meta);
    line.dir = 'auto';
    body.appendChild(line);
  }
  row.appendChild(body);

  const thumb = safeUrl(item.thumbnail);
  if (thumb) {
    const img = el('img', 'thumb');
    img.src = thumb;
    img.alt = '';
    img.loading = 'lazy';
    img.width = 88;
    img.height = 50;
    // A missing image leaves a quiet gap rather than a broken-image icon.
    img.addEventListener('error', () => img.removeAttribute('src'), { once: true });
    row.appendChild(img);
  }
  return row;
}

/**
 * @param {{ list: HTMLElement, refreshAll: HTMLButtonElement, onRepair: (prompt: string) => void, onRepairStale: (title: string, prompt: string) => void }} deps
 */
export function createFeedView({ list, refreshAll, onRepair, onRepairStale }) {
  const store = createChromeStore();
  const running = new Set();
  const expanded = new Set();
  let adapters = [];
  let lastRuns = {};
  let health = {};

  function renderSource(adapter) {
    const run = lastRuns[adapter.id];
    const busy = running.has(adapter.id);
    // Signed out or offline: said as such, whatever is known of the source.
    const isDown = run?.failure && run.failure.stage !== 'extract' && run.failure.stage !== 'contract';
    const stale = !isDown && health[adapter.id]?.staleSince ? health[adapter.id] : null;
    const state = busy ? 'running' : run?.failure || stale ? 'broken' : run?.fetchedAt ? 'ok' : 'new';

    const section = el('section', `source is-${state}`);
    section.style.setProperty('--spine', spineFor(adapter.site));

    const head = el('div', 'source-head');
    const name = el('div', 'source-name');
    name.appendChild(el('strong', '', adapter.title));
    name.appendChild(
      el(
        'span',
        '',
        state === 'running' ? t('feed.running')
          : state === 'broken' ? t('feed.broken')
          : state === 'ok' ? t('feed.updated', relativeTime(run.fetchedAt))
          : t('feed.neverRun')
      )
    );
    const refresh = iconButton('refresh', t('feed.refreshOne'), () => runOne(adapter.id), { className: 'icon-button' });
    refresh.disabled = busy;
    if (busy) refresh.classList.add('spinning');
    head.append(name, refresh);
    section.appendChild(head);

    section.dataset.source = adapter.id;
    if (stale && !busy) {
      const notice = el('div', 'notice');
      notice.dataset.stale = adapter.id;
      notice.append(el('p', '', sourceProblem(adapter.site, stale)), el('p', '', `${lastWorked(stale.lastOkAt)} · ${whatChanged(stale.drift, stale.readsPage)}`));
      const repair = el('button', 'button small', t('drift.repair'));
      repair.dataset.action = 'repair';
      repair.addEventListener('click', () => onRepairStale(t('drift.repairTitle', adapter.title), sourceRepairRequest(adapter, stale)));
      notice.append(repair);
      section.appendChild(notice);
    } else if (run?.failure && !busy) {
      const notice = el('div', 'notice');
      const signedOut = run.failure.stage === 'signed-out';
      notice.appendChild(
        el('p', '', signedOut ? t('feed.signedOut', adapter.site) : t(run.failure.stage === 'extract' ? 'feed.failSignedOut' : 'feed.failChanged'))
      );
      // A signed-out source is not broken, so there is nothing to repair.
      if (!signedOut) {
        const repair = el('button', 'button quiet small', t('feed.askRepair'));
        repair.addEventListener('click', () => onRepair(t('feed.repairPrompt', adapter.id, run.failure.reason)));
        notice.appendChild(repair);
      }
      section.appendChild(notice);
    }

    const items = run?.items ?? [];
    if (items.length > 0) {
      const showAll = expanded.has(adapter.id);
      const rows = el('div', 'items');
      for (const item of showAll ? items : items.slice(0, PREVIEW_COUNT)) rows.appendChild(renderItem(item));
      section.appendChild(rows);

      if (items.length > PREVIEW_COUNT) {
        const toggle = el('button', 'link more', showAll ? t('feed.showLess') : t('feed.showAll', items.length));
        toggle.addEventListener('click', () => {
          if (showAll) expanded.delete(adapter.id);
          else expanded.add(adapter.id);
          render();
        });
        section.appendChild(toggle);
      }
    } else if (!run?.failure && !busy) {
      section.appendChild(el('p', 'blank', t('feed.emptySection')));
    }
    return section;
  }

  function render() {
    list.replaceChildren(...adapters.map(renderSource));
    if (adapters.length === 0) list.appendChild(el('p', 'blank', t('feed.noAdapters')));
    refreshAll.disabled = running.size > 0 || adapters.length === 0;
  }

  async function runOne(id) {
    if (running.has(id)) return;
    running.add(id);
    render();
    try {
      const spec = await getAdapter(store, id);
      if (spec) {
        const result = await runAdapter(spec, createChromeDriver(), { store });
        lastRuns[id] = await saveLastRun(store, result);
        health = await readHealth(store);
      }
    } finally {
      running.delete(id);
      render();
    }
  }

  async function runAll() {
    // One at a time: each run opens a background tab, and a burst of tabs is
    // rude to the browser and more likely to trip a site's defences.
    for (const adapter of adapters) await runOne(adapter.id);
  }

  async function refresh() {
    [adapters, lastRuns, health] = await Promise.all([listAdapters(store), readLastRuns(store), readHealth(store)]);
    render();
  }

  refreshAll.addEventListener('click', runAll);
  return { refresh, render };
}
