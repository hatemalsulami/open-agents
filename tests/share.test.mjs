// An app as a file: a copy to keep, to move, or to give to someone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { approveApp, exportAll, exportApp, getApp, importFile, isApproved, listApps, listBoosts, saveApp, saveBoost, setBoostOn } from '../dist/apps/index.js';
import { getAdapter, listAdapters, saveAdapter } from '../dist/adapters/index.js';

const memoryStore = () => {
  const data = new Map();
  return {
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => void data.set(key, structuredClone(value)),
  };
};

const source = (id = 'shop.orders') => ({
  id,
  version: 1,
  title: 'Orders',
  site: 'shop.example',
  kind: 'read',
  source: { url: 'https://shop.example/orders', waitFor: 'tr.order' },
  extract: { items: 'tr.order', fields: { title: { sel: 'td.id' }, url: { sel: 'a', attr: 'href' } } },
  contract: { minItems: 1, fields: { title: { type: 'string' }, url: { type: 'url' } } },
});
const app = (over = {}) => ({
  id: 'orders-desk',
  name: 'Orders desk',
  description: 'My orders on one page.',
  permissions: { adapters: ['shop.orders', 'youtube.subscriptions'] },
  html: '<body>orders</body>',
  ...over,
});

async function maker() {
  const store = memoryStore();
  const taught = await saveAdapter(store, source());
  assert.equal(taught.ok, true, JSON.stringify(taught));
  const saved = await saveApp(store, app());
  assert.equal(saved.ok, true, JSON.stringify(saved));
  await approveApp(store, saved.app);
  return store;
}

test('share: an app travels with the sources it was taught, and nothing else', async () => {
  const text = await exportApp(await maker(), 'orders-desk');
  const file = JSON.parse(text);
  assert.equal(file.openagent, 'app');
  assert.deepEqual(file.sources.map((s) => s.id), ['shop.orders']); // the built-in one is not carried
  assert.equal('version' in file.app, false);
  assert.doesNotMatch(text, /approved|lastRun|token/);
  assert.equal(await exportApp(memoryStore(), 'nope'), undefined);
});

test('share: on another browser the app arrives with its source, and still asks for a yes', async () => {
  const text = await exportApp(await maker(), 'orders-desk');
  const other = memoryStore();
  const result = await importFile(other, text);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.kind, 'app');
  assert.deepEqual(result.app.sourcesAdded, ['shop.orders']);
  assert.deepEqual(result.app.sourcesMissing, []);
  assert.equal(result.app.copy, false);
  assert.equal((await getAdapter(other, 'shop.orders')).site, 'shop.example');
  const arrived = await getApp(other, 'orders-desk');
  assert.equal(arrived.html, '<body>orders</body>');
  assert.equal(await isApproved(other, arrived), false);
});

test('share: nothing already here is written over', async () => {
  const text = await exportApp(await maker(), 'orders-desk');
  const mine = memoryStore();
  await saveAdapter(mine, { ...source(), title: 'My own orders source' });
  const kept = await saveApp(mine, app({ html: '<body>mine</body>' }));
  await approveApp(mine, kept.app);

  const result = await importFile(mine, text);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.app.copy, true);
  assert.equal(result.app.id, 'orders-desk-2');
  assert.deepEqual(result.app.sourcesKept, ['shop.orders']);
  assert.equal((await getAdapter(mine, 'shop.orders')).title, 'My own orders source');
  assert.equal((await getApp(mine, 'orders-desk')).html, '<body>mine</body>');
  assert.equal(await isApproved(mine, await getApp(mine, 'orders-desk')), true);
  assert.equal(await isApproved(mine, await getApp(mine, 'orders-desk-2')), false);

  // The very same file again adds nothing more.
  const again = await importFile(await maker(), text);
  assert.equal(again.app.same, true);
});

test('share: a file is checked like anything an agent saves, and a bad one adds nothing', async () => {
  const good = JSON.parse(await exportApp(await maker(), 'orders-desk'));
  const cases = [
    ['not json', 'hello'],
    ['another kind', JSON.stringify({ openagent: 'theme' })],
    ['app without a page', JSON.stringify({ ...good, app: { ...good.app, html: '' } })],
    ['source on plain http', JSON.stringify({ ...good, sources: [{ ...good.sources[0], source: { ...good.sources[0].source, url: 'http://shop.example/orders' } }] })],
  ];
  for (const [name, text] of cases) {
    const store = memoryStore();
    const result = await importFile(store, text);
    assert.equal(result.ok, false, name);
    assert.equal((await listApps(store)).some((a) => a.origin === 'user'), false, name);
  }
  // A source the app does not read is not taken, whatever the file offers.
  const store = memoryStore();
  const extra = await importFile(store, JSON.stringify({ ...good, sources: [...good.sources, source('bank.accounts')] }));
  assert.equal(extra.ok, true);
  assert.equal(await getAdapter(store, 'bank.accounts'), undefined);
});

test('share: what the app needs and this browser lacks is said', async () => {
  const good = JSON.parse(await exportApp(await maker(), 'orders-desk'));
  const file = { ...good, app: { ...good.app, permissions: { adapters: ['shop.orders', 'slack.mentions'], jobs: ['reply-post', 'have-it'] } } };
  const result = await importFile(memoryStore(), JSON.stringify(file), ['have-it']);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.app.sourcesMissing, ['slack.mentions']);
  assert.deepEqual(result.app.jobsMissing, ['reply-post']);
});

test('share: a backup brings back apps, sources and boosts; boosts arrive off', async () => {
  const store = await maker();
  const boost = await saveBoost(store, { id: 'shop-side-nav', name: 'Side nav', description: 'Nav on the side.', site: 'shop.example', hide: ['.banner'], css: 'nav{position:fixed}', script: '' });
  assert.equal(boost.ok, true, JSON.stringify(boost));
  await setBoostOn(store, 'shop-side-nav', true);
  const text = await exportAll(store);
  assert.equal(JSON.parse(text).openagent, 'backup');

  const fresh = memoryStore();
  const result = await importFile(fresh, text);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.kind, 'backup');
  assert.deepEqual(result.apps.map((a) => a.id), ['orders-desk']);
  assert.deepEqual(result.boosts, ['Side nav']);
  assert.equal((await listAdapters(fresh)).some((a) => a.id === 'shop.orders' && a.origin === 'user'), true);
  assert.equal((await listBoosts(fresh)).find((b) => b.id === 'shop-side-nav').on, false);

  // Onto the browser it came from: nothing doubles, and the boost stays on.
  const back = await importFile(store, text);
  assert.equal(back.apps.every((a) => a.same), true); // everything was already here
  assert.deepEqual(back.boosts, []);
  assert.equal((await listApps(store)).filter((a) => a.origin === 'user').length, 1);
  assert.equal((await listBoosts(store)).find((b) => b.id === 'shop-side-nav').on, true);
});
