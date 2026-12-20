// A boost's own page: everything it does, open to editing by hand. Each thing
// it hides can be switched off or removed, its CSS and script can be rewritten,
// and it can be saved as a file. What a boost may contain is decided in
// dist/apps (the same rules the agent's boosts go through).

import { createChromeStore } from '../dist/adapters/index.js';
import { allowBoost, exportBoost, listBoosts, saveBoost, setBoostOn } from '../dist/apps/index.js';
import { applyLanguage, t } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';

const store = createChromeStore();
const id = new URLSearchParams(location.search).get('id') || '';
const $ = (name) => document.getElementById(name);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

function say(text, bad = false) {
  $('said').textContent = text;
  $('said').classList.toggle('bad', bad);
  $('said').hidden = !text;
}

function hideRow(selector, on) {
  const row = el('li');
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on, title: t('boostSet.toggle') });
  const text = Object.assign(document.createElement('input'), { type: 'text', value: selector, dir: 'ltr' });
  const drop = el('button', 'button quiet small danger', t('boostSet.remove'));
  drop.type = 'button';
  const mark = () => row.classList.toggle('is-off', !box.checked);
  box.addEventListener('change', mark);
  drop.addEventListener('click', () => row.remove());
  mark();
  row.append(box, text, drop);
  return row;
}

/** What the page holds now, as a boost. */
function read() {
  const rows = [...$('hide').children].map((row) => ({ selector: row.querySelector('input[type="text"]').value.trim(), on: row.querySelector('input[type="checkbox"]').checked }));
  const hide = [...new Set(rows.map((row) => row.selector).filter(Boolean))];
  return {
    id,
    name: $('name').value,
    description: $('description').value,
    site: $('site').value,
    hide,
    off: rows.filter((row) => row.selector && !row.on).map((row) => row.selector),
    css: $('css').value,
    script: $('script').value,
  };
}

async function show() {
  const boost = (await listBoosts(store)).find((entry) => entry.id === id);
  if (!boost) {
    $('form').hidden = true;
    for (const name of ['switch', 'export', 'save']) $(name).hidden = true;
    $('empty').textContent = t('boostSet.missing');
    $('empty').hidden = false;
    return;
  }
  document.title = boost.name;
  $('heading').textContent = boost.name;
  $('meta').textContent = t(boost.origin === 'builtin' ? 'boostSet.metaBuiltin' : 'boostSet.meta', boost.site);
  $('name').value = boost.name;
  $('description').value = boost.description;
  $('site').value = boost.site;
  $('hide').replaceChildren(...boost.hide.map((selector) => hideRow(selector, !boost.off?.includes(selector))));
  $('css').value = boost.css;
  $('script').value = boost.script;
  $('allow-row').hidden = !boost.needsAllow;
  $('switch').hidden = boost.needsAllow;
  $('switch').textContent = t(boost.on ? 'boosts.on' : 'boosts.off');
  $('switch').setAttribute('aria-pressed', String(boost.on));
  $('form').hidden = false;
}

$('add').addEventListener('click', () => {
  const selector = $('add-selector').value.trim();
  if (!selector) return;
  $('hide').append(hideRow(selector, true));
  $('add-selector').value = '';
});
$('add-selector').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('add').click(); } });
$('form').addEventListener('submit', (event) => event.preventDefault());

$('save').addEventListener('click', async () => {
  const result = await saveBoost(store, read(), { keepSwitch: true });
  if (!result.ok) return say(result.errors.join('\n'), true);
  await show();
  say(t(result.needsAllow ? 'boostSet.savedNeedsAllow' : 'boostSet.saved'));
});
$('switch').addEventListener('click', async () => {
  const boost = (await listBoosts(store)).find((entry) => entry.id === id);
  if (!boost) return;
  await setBoostOn(store, id, !boost.on);
  await show();
});
$('allow').addEventListener('click', async () => { await allowBoost(store, id); await show(); say(t('boostSet.allowed')); });
$('export').addEventListener('click', async () => {
  const boost = (await listBoosts(store)).find((entry) => entry.id === id);
  if (!boost) return;
  const href = URL.createObjectURL(new Blob([exportBoost(boost)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href, download: `${boost.id}.boost.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
});

const config = await loadConfig();
applyLanguage(config.language || 'auto');
show();
