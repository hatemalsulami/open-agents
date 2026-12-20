// The Apps view: the apps a person has, each one a button away from its own
// tab. Listing and opening are decided in dist/apps; this file only draws.

import { createChromeStore, listAdapters } from '../dist/adapters/index.js';
import { listApps, openAppTab } from '../dist/apps/index.js';
import { t } from '../ui/i18n.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export function createAppsView({ list }) {
  const store = createChromeStore();

  async function refresh() {
    const [apps, adapters] = await Promise.all([listApps(store), listAdapters(store)]);
    const titles = new Map(adapters.map((adapter) => [adapter.id, adapter.title]));

    list.replaceChildren(
      ...apps.map((app) => {
        const row = el('article', 'app');
        const about = el('div');
        about.append(
          el('h2', '', app.name),
          el('p', '', app.description),
          el('p', 'reads', t('apps.reads', app.adapters.map((id) => titles.get(id) || id).join(' · '))),
        );
        const open = el('button', 'button', t('apps.open'));
        open.addEventListener('click', () => openAppTab(app.id));
        row.append(about, open);
        return row;
      }),
    );
  }

  return { refresh };
}
