// The Apps view: the apps a person has. Each can be opened as its own tab,
// customized, or remixed into a new one; Create starts from nothing. Making
// and changing an app is asked of the agent, so those buttons only prepare
// the request. Listing and opening are decided in dist/apps.

import { BUILTIN_ADAPTERS, createChromeStore, listAdapters } from '../dist/adapters/index.js';
import { BUILTIN_APPS, listApps, openAppTab, removeApp } from '../dist/apps/index.js';
import { t } from '../ui/i18n.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const builtInIds = new Set(BUILTIN_APPS.map((app) => app.id));

export function createAppsView({ list, create, onAsk }) {
  const store = createChromeStore();

  create.addEventListener('click', () => onAsk(t('apps.createPrompt')));

  function row(app, titles) {
    const card = el('article', 'app');
    card.dataset.app = app.id;

    const head = el('div', 'app-head');
    head.append(el('h2', '', app.name));
    // A built-in app the person changed is their copy; removing it brings the original back.
    const changedBuiltIn = app.origin === 'user' && builtInIds.has(app.id);
    if (app.origin === 'user') head.append(el('span', 'tag', t(changedBuiltIn ? 'apps.changed' : 'apps.yours')));

    const actions = el('div', 'app-actions');
    const button = (className, label, onClick) => {
      const node = el('button', className, label);
      node.addEventListener('click', onClick);
      actions.append(node);
      return node;
    };
    button('button', t('apps.open'), () => openAppTab(app.id)).dataset.action = 'open';
    button('button quiet', t('apps.customize'), () => onAsk(t('apps.customizePrompt', app.name, app.id))).dataset.action = 'customize';
    button('button quiet', t('apps.remix'), () => onAsk(t('apps.remixPrompt', app.name, app.id))).dataset.action = 'remix';
    if (app.origin === 'user') {
      button('link', t(changedBuiltIn ? 'apps.reset' : 'apps.remove'), async () => {
        await removeApp(store, app.id);
        refresh();
      }).dataset.action = 'remove';
    }

    card.append(
      head,
      el('p', '', app.description),
      el('p', 'reads', t('apps.reads', app.adapters.map((id) => titles.get(id) || id).join(' · '))),
      actions,
    );
    return card;
  }

  async function refresh() {
    const [apps, adapters] = await Promise.all([listApps(store), listAdapters(store)]);
    const titles = new Map([...BUILTIN_ADAPTERS, ...adapters].map((adapter) => [adapter.id, adapter.title]));
    list.replaceChildren(...apps.map((app) => row(app, titles)));
  }

  // An app saved by the agent shows up without the panel being reopened.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes['apps.user'] || changes['apps.approved'])) refresh();
  });

  return { refresh };
}
