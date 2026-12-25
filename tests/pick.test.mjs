// Unit tests for pick by clicking: which selectors are proposed for a picked
// element, and what "Hide this" does to the site's boost. They run against
// dist/ with no Chrome; the page side is checked in tests/browser/pick.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listBoosts, saveBoost, setBoostOn, validateBoost } from '../dist/apps/index.js';
import { changesBoostId, hideOnSite, pickEngine, pickPrompt, pickSite, readPickDetails, unhideOnSite } from '../dist/pick/index.js';

const memoryStore = () => {
  const data = new Map();
  return {
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => void data.set(key, structuredClone(value)),
  };
};

const engine = pickEngine();
const node = (tag, over = {}) => ({ tag, id: '', classes: [], attrs: {}, nth: 1, ofType: 1, ...over });
// A nav the way a build tool leaves it: every class hashed.
const navLink = () => [
  node('a', { classes: ['link_x7f3a'], attrs: { href: '/orders' } }),
  node('li', { classes: ['item_q8w2e'], nth: 3, ofType: 6 }),
  node('ul', { classes: ['list_p0o9i'] }),
  node('nav', { classes: ['nav_k2j9d'], attrs: { 'aria-label': 'Main' } }),
  node('div', { id: 'app' }),
];

test('the engine can be handed to a page as its own text', () => {
  const rebuilt = new Function(`return (${pickEngine.toString()})()`)();
  assert.deepEqual(rebuilt.candidates(navLink()), engine.candidates(navLink()));
  const before = globalThis.__openagentPickEngine;
  assert.equal(new Function(`return (${pickEngine.toString()})(true)`)(), undefined);
  assert.equal(typeof globalThis.__openagentPickEngine.candidates, 'function');
  globalThis.__openagentPickEngine = before;
});

test('names made by a build tool are told from names a person wrote', () => {
  for (const name of ['item_x7f3a', 'Nav_item__3xK2a', 'css-1a2b3c', 'sc-bdfBwQ', 'kdRtBq', ':r1a:', 'x7f3a', 'ember1234', 'jsx-3948573', 'svelte-1x2y3z', 'md:flex', 'w-[20px]', 'a8f3c2e1-12ab-4cde-9f00-1234567890ab']) {
    assert.equal(engine.isGenerated(name), true, name);
  }
  for (const name of ['product-card', 'navItem', 'col2', 'mt-4', 'header', 'productCardTitle', 'main-nav', 'btn-primary', 'h1', 'text-2xl', 'sidebar', 'checkout']) {
    assert.equal(engine.isGenerated(name), false, name);
  }
});

test('one element: a stable attribute comes before structure, and a hashed class is never written out', () => {
  const found = engine.candidates(navLink());
  assert.equal(found[0], 'a[href="/orders"]');
  assert.ok(found.includes('nav[aria-label="Main"] > ul > li:nth-of-type(3) > a'));
  assert.ok(found.some((selector) => selector.startsWith('body > ')), 'a path from the top of the page is always offered');
  for (const selector of found) assert.doesNotMatch(selector, /x7f3a|q8w2e|p0o9i|k2j9d/, selector);
  assert.equal(new Set(found).size, found.length);
});

test('one element: id first, then test attributes, names, labels; custom elements by tag', () => {
  assert.equal(engine.candidates([node('div', { id: 'sidebar', classes: ['css-1a2b3c'] })])[0], '#sidebar');
  assert.equal(engine.candidates([node('button', { id: ':r1a:', attrs: { 'data-testid': 'buy' } })])[0], 'button[data-testid="buy"]');
  assert.equal(engine.candidates([node('input', { attrs: { name: 'q', type: 'search', placeholder: 'Search' } })])[0], 'input[name="q"]');
  assert.equal(engine.candidates([node('ytd-rich-shelf-renderer', { attrs: { 'is-shorts': '' } })])[0], 'ytd-rich-shelf-renderer');
  assert.equal(engine.candidates([node('div', { classes: ['flex', 'mt-4', 'is-active', 'product-card'] })])[0], 'div.product-card');
  // An id a browser would need escapes for is written as an attribute, which a boost accepts.
  assert.equal(engine.candidates([node('div', { id: '2col' })])[0], 'div[id="2col"]');
});

test('what changes while a page is used is not used to name an element', () => {
  const found = engine.candidates([node('a', { classes: ['active', 'selected'], attrs: { 'aria-current': 'page', 'data-state': 'open', 'aria-expanded': 'true', 'data-v-7ba5bd90': '' } }), node('nav')]);
  for (const selector of found) assert.doesNotMatch(selector, /active|selected|aria-current|data-state|aria-expanded|data-v/, selector);
});

test('all like it: the repeating level carries no position, the levels below keep theirs', () => {
  const chain = navLink();
  chain[1].common = { classes: ['item_q8w2e'], attrs: {} };
  const found = engine.candidates(chain, 1);
  assert.ok(found.includes('nav[aria-label="Main"] > ul > li > a'), found.slice(0, 12).join(' | '));
  assert.ok(found.includes('nav[aria-label="Main"] > ul > li > a:nth-of-type(1)'), 'an exact form for sets whose members differ inside');
  assert.ok(found.includes('nav[aria-label="Main"] > ul > li[class*="item_"] > a'), 'the stable front of a hashed class, when the bare tag is too wide');
  // The repeating element itself: what its members share, not what tells them apart.
  const cards = [node('li', { classes: ['card_p0o9i'], attrs: { 'data-id': '42', 'data-kind': 'product' }, nth: 2, ofType: 5, common: { classes: ['card_p0o9i'], attrs: { 'data-kind': 'product' } } }), node('ul', { attrs: { 'aria-label': 'Products' } })];
  const set = engine.candidates(cards, 0);
  assert.equal(set[0], 'li[data-kind="product"]');
  assert.ok(set.includes('ul[aria-label="Products"] > li'));
  for (const selector of set) assert.doesNotMatch(selector, /data-id|nth-of-type\(2\)/, selector);
  // And the same card alone is named by what is its own.
  assert.equal(engine.candidates(cards.map(({ common, ...rest }) => rest))[0], 'li[data-id="42"]');
});

test('every proposal is a selector a boost accepts', () => {
  const awkward = [
    node('a', { id: 'x"y', classes: ['a{b}'], attrs: { href: 'javascript:void(0)', title: 'say "hi"', 'data-bg': 'url(http://x.test/a.png)', 'aria-label': 'a\\b', alt: 'x'.repeat(120), 'data-ok': 'fine' } }),
    node('div', { id: 'app' }),
  ];
  const proposals = [...engine.candidates(awkward), ...engine.candidates(navLink())];
  assert.ok(proposals.includes('a[data-ok="fine"]'));
  for (const selector of proposals) {
    const checked = validateBoost({ id: 'x', name: 'X', site: 'site.test', hide: [selector] });
    assert.equal(checked.ok, true, `${selector}: ${checked.ok ? '' : checked.errors.join(' ')}`);
    assert.doesNotMatch(selector, /javascript|url\(|say|\\/);
  }
});

test('an element is named in plain words by its role, then its tag', () => {
  const kind = (tag, attrs = {}) => engine.kindOf({ tag, attrs });
  assert.equal(kind('a'), 'link');
  assert.equal(kind('div', { role: 'button' }), 'button');
  assert.equal(kind('input', { type: 'submit' }), 'button');
  assert.equal(kind('input', { type: 'text' }), 'field');
  assert.equal(kind('li'), 'item');
  assert.equal(kind('nav'), 'nav');
  assert.equal(kind('svg'), 'image');
  assert.equal(kind('h2'), 'heading');
  assert.equal(kind('div'), 'part');
});

test('Hide this: one boost per site, made when missing, applied at once', async () => {
  const store = memoryStore();
  assert.equal(pickSite('WWW.Shop.Example'), 'shop.example');
  assert.equal(changesBoostId('www.shop.example'), 'my-changes-shop-example');
  assert.equal(changesBoostId('127.0.0.1'), 'my-changes-127-0-0-1');
  assert.ok(changesBoostId(`${'a'.repeat(70)}.example`).length <= 60);

  const first = await hideOnSite(store, { site: 'www.shop.example', selector: 'a[href="/orders"]', name: 'My changes to shop.example', description: 'Hidden by pointing.' });
  assert.deepEqual(first, { ok: true, boostId: 'my-changes-shop-example', hidden: 1, created: true });
  const second = await hideOnSite(store, { site: 'shop.example', selector: 'ul > li', name: 'ignored' });
  assert.deepEqual(second, { ok: true, boostId: 'my-changes-shop-example', hidden: 2, created: false });
  await hideOnSite(store, { site: 'shop.example', selector: 'ul > li', name: 'ignored' });
  await hideOnSite(store, { site: 'other.example', selector: 'nav', name: 'My changes to other.example' });

  const boosts = (await listBoosts(store)).filter((boost) => boost.origin === 'user');
  assert.equal(boosts.length, 2);
  const shop = boosts.find((boost) => boost.site === 'shop.example');
  assert.deepEqual(shop.hide, ['a[href="/orders"]', 'ul > li']);
  assert.equal(shop.name, 'My changes to shop.example');
  assert.equal(shop.on, true);
  assert.equal(shop.script, '');
  const active = await store.get('boosts.active');
  assert.match(active.find((entry) => entry.id === shop.id).css, /a\[href="\/orders"\],\nul > li \{ display: none !important; \}/);

  const refused = await hideOnSite(store, { site: 'shop.example', selector: 'div { color: red }', name: 'x' });
  assert.equal(refused.ok, false);
});

test('Hide this again switches a hidden part, or the whole boost, back on', async () => {
  const store = memoryStore();
  await hideOnSite(store, { site: 'shop.example', selector: 'nav', name: 'My changes' });
  const id = changesBoostId('shop.example');
  await saveBoost(store, { ...(await listBoosts(store)).find((boost) => boost.id === id), off: ['nav'] }, { keepSwitch: true });
  await setBoostOn(store, id, false);
  await hideOnSite(store, { site: 'shop.example', selector: 'nav', name: 'My changes' });
  const boost = (await listBoosts(store)).find((entry) => entry.id === id);
  assert.equal(boost.on, true);
  assert.equal(boost.off, undefined);
});

test('Undo takes the selector back out, and an empty boost goes away', async () => {
  const store = memoryStore();
  await hideOnSite(store, { site: 'shop.example', selector: 'nav', name: 'My changes' });
  await hideOnSite(store, { site: 'shop.example', selector: 'footer', name: 'My changes' });
  assert.deepEqual(await unhideOnSite(store, { site: 'shop.example', selector: 'footer' }), { ok: true, boostId: 'my-changes-shop-example', hidden: 1, removed: false });
  assert.deepEqual((await store.get('boosts.active')).map((entry) => entry.css), ['nav { display: none !important; }\n']);
  assert.deepEqual(await unhideOnSite(store, { site: 'shop.example', selector: 'nav' }), { ok: true, boostId: 'my-changes-shop-example', hidden: 0, removed: true });
  assert.equal((await listBoosts(store)).some((boost) => boost.origin === 'user'), false);
  assert.deepEqual(await store.get('boosts.active'), []);
  // Nothing to undo is not an error.
  assert.equal((await unhideOnSite(store, { site: 'shop.example', selector: 'nav' })).ok, true);
  // A boost that also restyles is kept when its last hidden part comes back.
  await hideOnSite(store, { site: 'shop.example', selector: 'nav', name: 'My changes' });
  await saveBoost(store, { ...(await listBoosts(store)).find((boost) => boost.id === 'my-changes-shop-example'), css: 'body { color: red; }' });
  assert.equal((await unhideOnSite(store, { site: 'shop.example', selector: 'nav' })).removed, false);
  assert.equal((await listBoosts(store)).find((boost) => boost.id === 'my-changes-shop-example').css, 'body { color: red; }');
});

test('the agent is told what was picked before what was asked', () => {
  const raw = {
    site: 'www.shop.example', selector: 'a[href="/orders"]', allSelector: 'nav[aria-label="Main"] > ul > li > a', allCount: 6, scope: 'one',
    tag: 'a', label: 'Link “Orders”', text: 'Orders', box: { x: 10.4, y: 20, width: 80.6, height: 32 }, path: 'nav.nav_k2j9d > ul > li > a', html: '<a href="/orders">Orders</a>',
  };
  const pick = readPickDetails(raw);
  assert.equal(pick.site, 'shop.example');
  const prompt = pickPrompt(pick, '  make it red  ');
  assert.ok(prompt.startsWith('[Picked on the page.'));
  assert.ok(prompt.endsWith('\n\nmake it red'));
  assert.match(prompt, /THIS ONE element: use `a\[href="\/orders"\]`/);
  assert.match(prompt, /`nav\[aria-label="Main"\] > ul > li > a` matches exactly the 6 elements like it/);
  assert.match(prompt, /81 × 32 px at 10, 20/);
  assert.match(prompt, /try_boost/);
  assert.match(prompt, /save_boost with from_try: true/);
  assert.match(pickPrompt(readPickDetails({ ...raw, scope: 'all' }), 'hide the icons'), /ALL 6 of them: use `nav\[aria-label="Main"\] > ul > li > a`/);
  // "All" with no set to speak of falls back to the one element; a pick with no selector is no pick.
  assert.equal(readPickDetails({ ...raw, scope: 'all', allCount: 1 }).scope, 'one');
  assert.equal(readPickDetails({ ...raw, selector: '' }), null);
  assert.equal(readPickDetails(undefined), null);
  assert.equal(readPickDetails({ ...raw, html: 'x'.repeat(5000) }).html.length, 600);
});
