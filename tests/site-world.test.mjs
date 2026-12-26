import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowBoost, heavyHabits, saveBoost, setBoostOn, syncSiteWorld, usesSite, validateBoost, wrapBoostScript } from '../dist/apps/index.js';

const memoryStore = () => {
  const data = new Map();
  return { get: async (key) => data.get(key), set: async (key, value) => void data.set(key, structuredClone(value)), remove: async (key) => void data.delete(key) };
};
const boost = (over) => ({ id: 'nav', name: 'Nav', description: '', site: 'example.com', hide: [], css: '', script: 'site.onPage(() => {});', ...over });

test('only a script that uses the site object counts as using it', () => {
  for (const script of ['site.go("/x")', 'const { when } = site; when("a", f)', 'site . data ("/api", f)']) assert.equal(usesSite(script), true, script);
  for (const script of ['document.title = "x"', 'const site = "x"; document.title = site', 'element.when()']) assert.equal(usesSite(script), false, script);
});

test('a page-wide watcher is to be fixed, a timer is pointed out, and careful scripts are left alone', () => {
  const watchers = [
    'new MutationObserver(f).observe(document.body, { childList: true })',
    'const o = new MutationObserver(f); o.observe(document, { subtree: true })',
    'const root = document.documentElement; o = new MutationObserver(f);\no.observe(root, {})',
    'new MutationObserver(f).observe(document.querySelector("body"), {})',
  ];
  for (const script of watchers) assert.match(heavyHabits(script).join(), /^NOT DONE.*site\.when/, script);
  const [timer, ...rest] = heavyHabits('setInterval(check, 300)');
  assert.match(timer, /setInterval/);
  assert.doesNotMatch(timer, /^NOT DONE/);
  assert.equal(rest.length, 0);
  for (const script of ['new MutationObserver(f).observe(document.querySelector(".list"), {})', '// no setInterval( here\nsite.when("a", f)', '/* setInterval(f) */ f("https://x.test/a")', 'new IntersectionObserver(f).observe(document.body)']) {
    assert.deepEqual(heavyHabits(script), [], script);
  }
});

test('a boost may not put code of its own into the site\'s world', () => {
  for (const script of ['document.createElement("script")', "document.createElementNS(ns, 'script')", 'a.setAttribute("onclick", "x()")']) assert.equal(validateBoost(boost({ script })).ok, false, script);
  for (const script of ['document.createElement("div")', 'a.setAttribute("aria-current", "page")', 'a.addEventListener("click", f)']) assert.equal(validateBoost(boost({ script })).ok, true, script);
});

test('a script is handed site, and one with a "site" variable of its own still runs', () => {
  const run = (script, out) => {
    const world = { __openAgentSite: (report) => ({ name: 'given', report }) };
    const page = { documentElement: { setAttribute: (name, value) => { if (/error/.test(name)) out.push(value); } } };
    new Function('globalThis', 'document', 'location', 'setInterval', 'console', 'out', wrapBoostScript('b', script))(world, page, { href: 'https://example.com/' }, () => 0, { warn() {} }, out);
    return out;
  };
  assert.deepEqual(run('out.push(site.name)', []), ['given']);
  assert.deepEqual(run('var site = "mine"; out.push(site)', []), ['mine']);
  assert.deepEqual(run('const site = "mine"; out.push(site)', []), ['mine']);
  assert.match(run('site.report(new Error("later"))', [])[0], /later/);
});

test('both halves are on exactly the sites of running boosts that use site, and the site\'s own world only ever gets the packed file', async () => {
  const store = memoryStore();
  const shims = new Map(); const bridges = new Map(); let changes = 0;
  const scripting = {
    getRegisteredContentScripts: async () => [...shims.values()],
    registerContentScripts: async (all) => { changes++; for (const one of all) shims.set(one.id, one); },
    unregisterContentScripts: async ({ ids }) => { for (const id of ids) shims.delete(id); },
  };
  const userScripts = {
    getScripts: async () => [...bridges.values()],
    register: async (all) => { for (const one of all) bridges.set(one.id, one); },
    unregister: async ({ ids }) => { for (const id of ids) bridges.delete(id); },
  };
  const sync = () => syncSiteWorld(store, userScripts, scripting);
  await saveBoost(store, boost());
  await sync();
  assert.equal(shims.size + bridges.size, 0, 'not allowed yet');
  await allowBoost(store, 'nav');
  await saveBoost(store, boost({ id: 'plain', site: 'other.test', script: 'document.title = "x";' }));
  await allowBoost(store, 'plain');
  await sync(); await sync();
  const [shim] = shims.values(); const [bridge] = bridges.values();
  assert.equal(changes, 1, 'nothing is registered again when nothing changed');
  assert.deepEqual([shim.js, shim.world, shim.runAt], [['dist/apps/site-shim.js'], 'MAIN', 'document_start']);
  assert.deepEqual([bridge.js, bridge.world, bridge.runAt], [[{ file: 'dist/apps/site-bridge.js' }], 'USER_SCRIPT', 'document_start']);
  assert.deepEqual(shim.matches, ['*://example.com/*', '*://*.example.com/*']);
  await setBoostOn(store, 'nav', false);
  await sync();
  assert.equal(shims.size + bridges.size, 0, 'switched off');
  await setBoostOn(store, 'nav', true);
  const refusing = { ...userScripts, getScripts: async () => { throw new Error('not allowed'); } };
  await assert.rejects(syncSiteWorld(store, refusing, scripting));
  assert.equal(shims.size, 0, 'nothing in the site\'s world when boosts cannot run');
});

// The shim is a plain file for the browser; here it runs against small stand-ins.
async function shimWith(answers) {
  const window = new EventTarget();
  const location = new URL('https://shop.test/orders');
  const reply = (body, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': type } });
  window.fetch = async (address) => { const response = reply(...answers[address]); Object.defineProperty(response, 'url', { value: new URL(address, location).href }); return response; };
  class Watcher { observe() {} disconnect() {} }
  class History { pushState() {} replaceState() {} }
  class Xhr { send() {} }
  new Function('window', 'document', 'location', 'history', 'History', 'MutationObserver', 'XMLHttpRequest', 'Element', readFileSync(new URL('../dist/apps/site-shim.js', import.meta.url), 'utf8'))(window, {}, location, new History(), History, Watcher, Xhr, class {});
  const channel = new MessageChannel();
  const got = [];
  channel.port1.onmessage = ({ data }) => got.push(data);
  const ask = new Event('openagent:ask', { cancelable: true });
  Object.defineProperty(ask, 'ports', { value: [channel.port2] });
  assert.equal(window.dispatchEvent(ask), false, 'the shim takes the port');
  return { window, got, send: (message) => channel.port1.postMessage(message), settle: () => new Promise((resolve) => setTimeout(resolve, 60)), close: () => channel.port1.close() };
}

test('shim: tokens and passwords are covered in addresses and answers, ordinary values are not', async () => {
  const address = '/api/orders?page=2&access_token=abc&x=eyJhbGciOi.eyJzdWIi.sig';
  const shim = await shimWith({ [address]: [{ rows: [{ id: 1, note: 'ok', password: 'p', user: { apiKey: 'k', name: 'N' } }], refreshToken: 'r', session_id: 's', tokens: 12, credentials: { a: 'b' }, auth: 'Bearer abcdefghijk', other: 'eyJhbGciOi.eyJzdWIi.sig' }] });
  shim.send({ kind: 'data', id: 7, text: '/api/orders' });
  await shim.settle();
  await shim.window.fetch(address, { headers: { Authorization: 'Bearer never-seen' } });
  await shim.settle(); shim.close();
  assert.equal(shim.got.length, 1);
  assert.equal(shim.got[0].id, 7);
  assert.equal(shim.got[0].url, 'https://shop.test/api/orders?page=2&access_token=hidden&x=hidden');
  const h = '[hidden]';
  assert.deepEqual(shim.got[0].value, { rows: [{ id: 1, note: 'ok', password: h, user: { apiKey: h, name: 'N' } }], refreshToken: h, session_id: h, tokens: 12, credentials: h, auth: h, other: h });
  assert.equal(JSON.stringify(shim.got).includes('never-seen'), false);
});

test('shim: only JSON, only under the size limit, only what matches, and earlier answers are kept', async () => {
  const shim = await shimWith({ '/api/a': [{ a: 1 }], '/api/b': [{ b: 1 }], '/api/big': [{ t: 'x'.repeat(1_000_100) }], '/api/page': ['<p>hi</p>', 'text/html'], '/api/lines': ['{"a":1}\n{"a":2}', 'application/x-ndjson'] });
  for (const address of ['/api/a', '/api/b', '/api/big', '/api/page', '/api/lines']) await (await shim.window.fetch(address)).text();
  await shim.settle();
  shim.send({ kind: 'data', id: 1, text: '/api/[a-z]+$', flags: '' });
  shim.send({ kind: 'data', id: 2, text: '/api/b' });
  shim.send({ kind: 'anything else', path: 'x' });
  await shim.settle(); shim.close();
  assert.deepEqual(shim.got.map((m) => [m.id, m.value]), [[1, { a: 1 }], [1, { b: 1 }], [2, { b: 1 }]]);
});
