// Feed view: runs adapters and shows what they return. No model is involved —
// this talks to the adapter runtime directly, so it works with no AI connected.
// Rendering only; all reading, checking and storage live in the runtime.

import {
  createChromeDriver,
  createChromeStore,
  getAdapter,
  listAdapters,
  readLastRuns,
  runAdapter,
  saveLastRun,
} from '../dist/adapters/index.js';
import { iconButton } from '../ui/icons.js';
import { t, locale } from '../ui/i18n.js';

const PREVIEW_COUNT = 6;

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
  const steps = [['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, 'minute');
}

/** Only http(s) links are ever made clickable or loaded as images. */
const safeUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null);

function renderItem(item) {
  const url = safeUrl(item.url);
  const row = el(url ? 'a' : 'div', 'feed-item');
  if (url) {
    row.href = url;
    row.target = '_blank';
    row.rel = 'noopener noreferrer';
  }

  const thumb = safeUrl(item.thumbnail);
  if (thumb) {
    const img = el('img', 'feed-thumb');
    img.src = thumb;
    img.alt = '';
    img.loading = 'lazy';
    img.width = 96;
    img.height = 54;
    // A missing image should leave a quiet placeholder, not a broken-image icon.
    img.addEventListener('error', () => img.removeAttribute('src'), { once: true });
    row.appendChild(img);
  }

  const body = el('div', 'feed-item-body');
  const headline = item.title || item.text || t('feed.mediaOnly');
  const title = el('div', 'feed-item-title', headline);
  title.dir = 'auto';
  body.appendChild(title);

  // "Name@handle·6h" → "Name@handle"; the exact time is shown separately.
  const who = (item.channel || item.author || '').split('·')[0].trim();
  const when = item.postedAt ? relativeTime(item.postedAt) : '';
  const meta = [who, when].filter(Boolean).join(' · ');
  if (meta) {
    const line = el('div', 'feed-item-meta', meta);
    line.dir = 'auto';
    body.appendChild(line);
  }
  row.appendChild(body);
  return row;
}

/**
 * @param {{ list: HTMLElement, refreshAll: HTMLButtonElement, onRepair: (prompt: string) => void }} deps
 */
export function createAdaptersView({ list, refreshAll, onRepair }) {
  const store = createChromeStore();
  const running = new Set();
  const expanded = new Set();
  let adapters = [];
  let lastRuns = {};

  function renderSection(adapter) {
    const run = lastRuns[adapter.id];
    const busy = running.has(adapter.id);
    const state = busy ? 'running' : run?.failure ? 'broken' : run?.fetchedAt ? 'ok' : 'new';

    const section = el('section', `feed-section state-${state}`);
    const head = el('div', 'feed-section-head');
    const dot = el('span', 'feed-dot');
    dot.setAttribute('aria-hidden', 'true');

    const titles = el('div', 'feed-section-titles');
    titles.appendChild(el('strong', '', adapter.title));
    const status =
      state === 'running' ? t('feed.running')
      : state === 'broken' ? t('feed.broken')
      : state === 'ok' ? t('feed.updated', relativeTime(run.fetchedAt))
      : t('feed.neverRun');
    titles.appendChild(el('span', 'feed-status', status));

    const runButton = iconButton('refresh', t('feed.refreshOne'), () => runOne(adapter.id));
    runButton.disabled = busy;
    if (busy) runButton.classList.add('spinning');
    head.append(dot, titles, runButton);
    section.appendChild(head);

    if (run?.failure) {
      const alert = el('div', 'feed-alert');
      alert.appendChild(el('p', '', t(run.failure.stage === 'extract' ? 'feed.failSignedOut' : 'feed.failChanged')));
      const repair = el('button', 'ghost small', t('feed.askRepair'));
      repair.addEventListener('click', () => onRepair(t('feed.repairPrompt', adapter.id, run.failure.reason)));
      alert.appendChild(repair);
      section.appendChild(alert);
    }

    const items = run?.items ?? [];
    if (items.length > 0) {
      const showAll = expanded.has(adapter.id);
      const shown = showAll ? items : items.slice(0, PREVIEW_COUNT);
      const rows = el('div', 'feed-items');
      for (const item of shown) rows.appendChild(renderItem(item));
      section.appendChild(rows);

      if (items.length > PREVIEW_COUNT) {
        const toggle = el('button', 'feed-more', showAll ? t('feed.showLess') : t('feed.showAll', items.length));
        toggle.addEventListener('click', () => {
          if (showAll) expanded.delete(adapter.id);
          else expanded.add(adapter.id);
          render();
        });
        section.appendChild(toggle);
      }
    } else if (!run?.failure && !busy) {
      section.appendChild(el('p', 'feed-empty', t('feed.emptySection')));
    }
    return section;
  }

  function render() {
    list.replaceChildren(...adapters.map(renderSection));
    if (adapters.length === 0) list.appendChild(el('p', 'feed-empty', t('feed.noAdapters')));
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
      }
    } finally {
      running.delete(id);
      render();
    }
  }

  async function runAll() {
    // One at a time: each run opens a background tab, and a burst of tabs is
    // both rude to the browser and more likely to trip a site's defences.
    for (const adapter of adapters) await runOne(adapter.id);
  }

  async function refresh() {
    [adapters, lastRuns] = await Promise.all([listAdapters(store), readLastRuns(store)]);
    render();
  }

  refreshAll.addEventListener('click', runAll);
  return { refresh, render, runAll };
}
