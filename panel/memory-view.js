// What OpenAgent remembers about sites, in Settings: each site with its notes,
// which the person can reword, remove, or forget as a whole. It reads the
// notes itself; every change goes through the worker, which also writes them.

import { createChromeStore } from '../dist/adapters/index.js';
import { MEMORY_KEY, NOTE_MAX, listSites } from '../dist/memory/index.js';
import { locale, t } from '../ui/i18n.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const button = (className, key, onClick) => {
  const node = el('button', className, t(key));
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
};

export function createMemoryView({ list, count, forgetAll }) {
  const store = createChromeStore();
  const open = new Set();
  /** The note being reworded: what is typed is not lost when the agent confirms a note meanwhile. */
  let editing = null;
  let sure = null;
  let turn = 0;

  const ask = async (message) => (await chrome.runtime.sendMessage({ type: 'oa-memory', ...message }).catch(() => null)) ?? { ok: false };
  const act = async (message) => {
    const { ok } = await ask(message);
    await refresh();
    if (!ok) count.textContent = t('memory.failed');
  };

  function editor(site, note) {
    const box = document.createElement('textarea');
    box.rows = 3;
    box.maxLength = NOTE_MAX;
    box.dir = 'auto';
    box.value = editing.text;
    box.setAttribute('aria-label', t('memory.edit'));
    box.addEventListener('input', () => { editing.text = box.value; });
    const row = el('div', 'memory-row');
    row.append(
      button('button small', 'memory.save', async () => {
        const { ok } = await ask({ act: 'edit', site, id: note.id, text: box.value });
        if (ok) editing = null;
        else editing.refused = true;
        refresh();
      }),
      button('button quiet small', 'memory.cancel', () => { editing = null; refresh(); }),
    );
    return [box, ...(editing.refused ? [el('p', 'memory-refused', t('memory.refused'))] : []), row];
  }

  function noteRow(site, note) {
    const item = el('li', 'memory-note');
    item.append(el('span', 'memory-kind', t(`memory.kind.${note.kind}`)));
    if (editing?.site === site && editing.id === note.id) {
      item.append(...editor(site, note));
      return item;
    }
    const text = el('p', 'memory-text', note.text);
    text.dir = 'auto';
    const row = el('div', 'memory-row');
    const day = new Date(note.lastOk).toLocaleDateString(locale(), { dateStyle: 'medium' });
    row.append(
      el('span', 'memory-held', t('memory.held', day, note.uses)),
      button('link', 'memory.edit', () => { editing = { site, id: note.id, text: note.text }; refresh(); }),
      button('link', 'memory.remove', () => act({ act: 'remove', site, id: note.id })),
    );
    item.append(text, row);
    return item;
  }

  function siteRow({ site, notes }) {
    const details = el('details', 'memory-site');
    details.dataset.site = site;
    details.open = open.has(site);
    details.addEventListener('toggle', () => (details.open ? open.add(site) : open.delete(site)));
    const summary = el('summary');
    const name = el('strong');
    const address = el('bdi', '', site);
    address.dir = 'ltr';
    name.append(address);
    summary.append(name, el('span', '', t('memory.notes', notes.length)));
    const rows = el('ul', 'memory-notes');
    rows.append(...notes.map((note) => noteRow(site, note)));
    details.append(summary, rows, button('button quiet small', 'memory.forgetSite', () => act({ act: 'forget-site', site })));
    return details;
  }

  async function refresh() {
    const mine = ++turn;
    const sites = await listSites(store);
    if (mine !== turn) return;
    if (editing && !sites.some((entry) => entry.site === editing.site && entry.notes.some((note) => note.id === editing.id))) editing = null;
    count.textContent = sites.length ? t('memory.count', sites.length, sites.reduce((sum, entry) => sum + entry.notes.length, 0)) : t('memory.empty');
    const typing = document.activeElement?.tagName === 'TEXTAREA' && list.contains(document.activeElement);
    list.replaceChildren(...sites.map(siteRow));
    forgetAll.hidden = sites.length === 0;
    if (editing && (typing || !editing.shown)) {
      const box = list.querySelector('textarea');
      box?.focus();
      editing.shown = true;
    }
  }

  // Forgetting everything cannot be undone, so it takes a second press.
  const calm = () => {
    clearTimeout(sure);
    sure = null;
    forgetAll.textContent = t('memory.forgetAll');
  };
  forgetAll.addEventListener('click', () => {
    if (sure === null) {
      forgetAll.textContent = t('memory.forgetAllSure');
      sure = setTimeout(calm, 5000);
      return;
    }
    calm();
    act({ act: 'forget-all' });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    // Not redrawn under the person's hands while they reword a note.
    if (area === 'local' && changes[MEMORY_KEY] && !editing) refresh();
  });

  return { refresh };
}
