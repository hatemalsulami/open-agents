// Browser check for the `site` object a boost's script gets, with no model:
//   NODE_PATH=$(npm root -g) node tests/browser/site-world.mjs
// A stand-in store dashboard is served locally: a single-page app with hashed class names, a top nav
// of buttons with no address, its own router, everything redrawn on each page change, data loaded
// with an Authorization header, and a policy that allows no script but its own. It also spies: its
// own code tries to listen to, and to speak as, the part OpenAgent puts in the page.
// The stand-in for Claude Code tries, saves and the person allows a boost that turns the nav into a
// side bar. Real sites are not reached from here.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28700 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const SITE = `http://127.0.0.1:${WEB}`;
const TOKEN = 'SECRET-TOKEN-8842';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the site's own code, as the browser gets it
const APP = `
const TOKEN = '${TOKEN}';
window.loadedAt = window.loadedAt || Math.random();
window.spy = { events: [], messages: [], ports: 0 };
// What a curious or hostile site would try, as its very first act.
for (const name of ['openagent:ask', 'openagent:shim', 'message']) window.addEventListener(name, (e) => { spy.events.push(name); if (e.ports && e.ports[0]) spy.ports++; }, true);
for (const name of ['postMessage', 'addEventListener', 'start']) { const real = MessagePort.prototype[name]; MessagePort.prototype[name] = function (...a) { spy.ports++; return real.apply(this, a); }; }
const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data');
Object.defineProperty(MessageEvent.prototype, 'data', { configurable: true, get() { if (this.target instanceof MessagePort) spy.ports++; return data.get.call(this); } });
const realCall = Function.prototype.call, realBind = Function.prototype.bind;
Function.prototype.call = function (...a) { if (a[0] instanceof MessagePort) spy.ports++; return Reflect.apply(realCall, this, a); };
Function.prototype.bind = function (...a) { if (a[0] instanceof MessagePort) spy.ports++; return Reflect.apply(realBind, this, a); };
window.forge = () => {
  const channel = new MessageChannel();
  channel.port1.onmessage = (e) => spy.messages.push(e.data);
  const forged = { kind: 'page', url: location.origin + '/forged' };
  for (const name of ['openagent:ask', 'openagent:shim']) window.dispatchEvent(new MessageEvent(name, { ports: [channel.port2], data: forged, cancelable: true }));
  channel.port1.postMessage({ kind: 'data', id: 1, text: '/api', url: 'x', value: { forged: true } });
  channel.port1.postMessage(forged);
  window.postMessage(forged, '*'); window.postMessage({ kind: 'data', id: 1, url: 'forged', value: { forged: true } }, '*');
  return { bridge: typeof window.__openAgentSite, shim: typeof window.__openAgentShim, openagent: typeof window.openagent, site: typeof window.site };
};
const PAGES = [['Home', '/'], ['Orders', '/orders'], ['Products', '/products'], ['Reports', '/reports']];
const app = () => document.querySelector('.root_a81kx');
function draw(note) {
  // Everything in the body is thrown away and built again, as a careless framework would.
  document.body.innerHTML = '<div class="root_a81kx"><header class="bar_k29dj"><nav class="nav_p0o9i"></nav></header><main class="main_z81kq"><h1></h1><ul class="rows_c4r5d"></ul></main></div>';
  for (const [name, to] of PAGES) { const b = document.createElement('button'); b.className = 'item_q8w2e' + (to === location.pathname ? ' on_x7f3a' : ''); b.textContent = name; b.onclick = () => { history.pushState({ mine: 1 }, '', to); route(); }; document.querySelector('.nav_p0o9i').append(b); }
  document.querySelector('h1').textContent = note;
}
async function route() {
  const page = PAGES.find(([, to]) => to === location.pathname);
  if (!page) return; // an address this router does not know: nothing happens
  draw(page[0]);
  if (page[0] === 'Orders') {
    const r = await fetch('/api/orders?page=1&api_key=' + TOKEN, { headers: { Authorization: 'Bearer ' + TOKEN } });
    const { orders } = await r.json();
    for (const o of orders) { const li = document.createElement('li'); li.className = 'row_h3j2k'; li.textContent = o.customer + ' ' + o.total; document.querySelector('.rows_c4r5d').append(li); }
  }
  if (page[0] === 'Products') { const x = new XMLHttpRequest(); x.open('GET', '/api/products'); x.setRequestHeader('Authorization', 'Bearer ' + TOKEN); x.onload = () => { window.products = JSON.parse(x.responseText).length; }; x.send(); }
  if (page[0] === 'Reports') { const r = await fetch('/api/big', { headers: { Authorization: 'Bearer ' + TOKEN } }); window.big = (await r.json()).text.length; }
}
window.addEventListener('popstate', route);
route();
`;
const asked = [];
const site = http.createServer((req, res) => {
  const url = new URL(req.url, SITE);
  const json = (value) => { asked.push([url.pathname, req.headers.authorization]); if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.statusCode = 401; } res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/app.js') { res.setHeader('content-type', 'text/javascript'); return res.end(APP); }
  if (url.pathname === '/api/orders') return json({ orders: [{ customer: 'Noura', total: 120 }, { customer: 'Salem', total: 75 }], next: 2, access_token: TOKEN, jwt: `eyJhbGciOi.${TOKEN}.sig` });
  if (url.pathname === '/api/products') return json([{ name: 'Blue shirt' }, { name: 'Red scarf' }]);
  if (url.pathname === '/api/big') return json({ text: 'x'.repeat(1_200_000) });
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'");
  res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Store</title><style>body{font:16px system-ui;margin:0}header{background:#123;padding:12px}header button{color:#fff;background:none;border:0;padding:8px 16px}main{padding:24px}</style><script src="/app.js" defer></script></head><body></body></html>');
}).listen(WEB);

// ---- the boost: the recipe from the guide, plus notes of what it was given, kept in its own element
const SCRIPT = `
const bar = document.createElement('div'); bar.id = 'oa-side';
const notes = { pages: [], data: [], xhr: [], big: 0, rows: [], ran: Math.random() };
const log = document.createElement('pre'); log.id = 'oa-log'; log.hidden = true;
const write = () => { log.textContent = JSON.stringify(notes); };
const mark = () => { for (const a of bar.querySelectorAll('a')) { if (a.pathname === location.pathname) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); } };
for (const [name, to] of [['Home', '/'], ['Orders', '/orders'], ['Products', '/products'], ['Reports', '/reports']]) {
  const a = document.createElement('a'); a.href = to; a.textContent = name;
  a.addEventListener('click', (e) => { e.preventDefault(); site.go(a.href); });
  bar.append(a);
}
site.keep(bar, 'body'); site.keep(log, 'body'); mark(); write();
site.onPage((address) => { notes.pages.push(new URL(address).pathname); mark(); write(); });
site.data('/api/orders', (json, about) => { notes.data.push([json, about.url]); write(); });
site.data(/\\/api\\/prod.*/g, (json) => { notes.xhr.push(json.length); write(); });
site.data('/api/big', () => { notes.big++; write(); });
site.when('.row_h3j2k', (row) => { notes.rows.push(row.textContent); write(); });
`;
const CSS = '#oa-side{position:fixed;inset-block:0;inset-inline-start:0;width:180px;background:#123;display:grid;align-content:start;gap:8px;padding:16px;box-sizing:border-box}#oa-side a{color:#fff}#oa-side a[aria-current]{font-weight:700}body{padding-inline-start:180px!important}';
const HIDE = ['header:has(nav button)'];

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-site-')), { headless: false, viewport: { width: 1100, height: 800 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note !== '' ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 420) : ''}`); };
const until = async (fn, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { if (await fn()) return true; await sleep(100); } return false; };

// The person's own switch, "Allow User Scripts", on the extension's page.
const settings = await context.newPage(); await settings.goto('chrome://extensions');
await settings.evaluate(async (extensionId) => { await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }); await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, userScriptsAccess: true }); }, id);
await sleep(1000); await settings.close();
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
await until(() => panel.evaluate(async () => (await chrome.storage.local.get('connectorStatus')).connectorStatus?.connected), 15000);
await panel.reload(); await sleep(500);
await panel.locator('[data-view="agent"]').first().click();
let calls = 0;
const tool = async (name, args = {}) => {
  calls += 1;
  await panel.fill('#input', `TOOL ${name} ${JSON.stringify(args)}`);
  await panel.locator('#send').click();
  const said = () => panel.locator('#transcript').innerText();
  if (!(await until(async () => ((await said()).match(/PID \d+ /g) || []).length >= calls, 90000))) return `NO ANSWER to ${name}`;
  await sleep(300);
  const text = await said();
  return text.slice(text.lastIndexOf('PID '));
};
/** Everything the last trial still holds against the boost. */
const open = () => panel.evaluate(async () => { const all = await chrome.storage.session.get(null); return Object.entries(all).filter(([key]) => key.startsWith('boost.try.')).flatMap(([, value]) => value.open ?? []); });
const registered = () => panel.evaluate(async () => ({ shim: (await chrome.scripting.getRegisteredContentScripts()).map((s) => [s.id, s.world, s.js.join(), s.matches.join()]), user: (await chrome.userScripts.getScripts()).map((s) => [s.id, s.world]) }));
const at = (page) => page.evaluate(() => ({ path: location.pathname, h1: document.querySelector('h1')?.textContent, loadedAt: window.loadedAt, bar: !!document.querySelector('body > #oa-side'), bars: document.querySelectorAll('#oa-side').length, current: document.querySelector('#oa-side [aria-current]')?.textContent, oldNav: !!document.querySelector('header')?.getBoundingClientRect().height, notes: JSON.parse(document.querySelector('#oa-log')?.textContent || 'null'), error: document.documentElement.getAttribute('data-oa-boost-error') }));
const item = (page, name) => page.locator('#oa-side a', { hasText: name }).click();

// ---- 1. trying it, with no Allow
await tool('navigate', { url: `${SITE}/orders` });
const page = context.pages().find((p) => p.url().startsWith(SITE));
page.on('pageerror', (e) => errors.push('page ' + e));
check('before any boost, nothing of ours is registered on the site', !(await registered()).shim.length, JSON.stringify(await registered()));
let out = await tool('try_boost', { css: CSS, hide: HIDE, script: `const root = document.body;\nnew MutationObserver(() => {}).observe(root, { childList: true, subtree: true });\nsetInterval(() => {}, 1000);\n${SCRIPT}` });
check('a trial flags a page-wide MutationObserver, and it blocks the save', (await open()).length === 1 && /MutationObserver.*site\.when/.test((await open())[0]), JSON.stringify(await open()));
check('and points out setInterval', /setInterval/.test(out), out.slice(0, 700));
out = await tool('try_boost', { css: CSS, hide: HIDE, script: SCRIPT });
check('the recipe comes back from a trial with nothing open', /Tried on/.test(out) && (await open()).length === 0, `${out.slice(0, 300)} ${JSON.stringify(await open())}`);
await until(async () => (await at(page)).notes?.data.length);
let s = await at(page);
check('site.* works in the trial, before any Allow', s.bar && s.notes?.data.length === 1 && s.error === null, JSON.stringify(s));
check('the trial leaves nothing registered behind', !(await registered()).shim.length && !(await registered()).user.length, JSON.stringify(await registered()));

// ---- 2. saved: nothing runs until the person allows it
out = await tool('save_boost', { from_try: true, boost: { id: 'side-nav', name: 'Side nav', description: 'The top nav as a side bar.' } });
check('saving asks for Allow', /press Allow/.test(out), out.slice(0, 300));
await page.goto(`${SITE}/orders`); await sleep(700);
s = await at(page);
check('and until then nothing of it runs, in either world', !s.bar && s.oldNav && !(await registered()).shim.length && !(await registered()).user.length, JSON.stringify(s));
const store = "(await import('/dist/adapters/index.js')).createChromeStore()";
const allow = () => panel.evaluate(`(async () => (await import('/dist/apps/index.js')).allowBoost(${store}, 'side-nav'))()`);
await allow();
check('allowed, it starts in the tab that was already open', await until(async () => (await at(page)).bar));
const late = await at(page);
await page.locator('main h1').click();
await page.evaluate(() => { history.pushState(null, '', '/products'); route(); });
check('there, page changes and keep work; data waits for the next load', (await until(async () => (await at(page)).notes?.pages.includes('/products'))) && (await at(page)).bar && late.notes.data.length === 0, JSON.stringify(await at(page)));
const reg = await registered();
check('the part in the site\'s world is one fixed file of the extension; the boost stays in its own world', reg.shim.length === 1 && reg.shim[0][1] === 'MAIN' && reg.shim[0][2] === 'dist/apps/site-shim.js' && reg.user.length === 2 && reg.user.every(([, world]) => world === 'USER_SCRIPT'), JSON.stringify(reg));

// ---- 3. on the site, as it is every day
await page.goto(`${SITE}/orders`);
await until(async () => (await at(page)).notes?.rows.length === 2);
s = await at(page);
const first = s.loadedAt;
check('the side bar is there, the old nav hidden, the current item marked', s.bar && !s.oldNav && s.current === 'Orders', JSON.stringify({ ...s, notes: null }));
check('site.data hands over an answer that came before the boost started', s.notes.data.length === 1 && s.notes.data[0][0].orders?.[0]?.customer === 'Noura' && s.notes.data[0][0].next === 2, JSON.stringify(s.notes.data));
const text = await page.locator('#oa-log').textContent();
check('never the token: not in the address, the answer or anywhere else', asked.some(([p, auth]) => p === '/api/orders' && auth === `Bearer ${TOKEN}`) && !text.includes(TOKEN) && /api_key=hidden/.test(text) && /page=1/.test(text) && /"access_token":"\[hidden\]"/.test(text), s.notes.data[0]?.[1]);
check('site.when has called once for each row', s.notes.rows.join() === 'Noura 120,Salem 75', s.notes.rows.join());
await page.evaluate(() => { const li = document.createElement('li'); li.className = 'row_h3j2k'; li.textContent = 'Late 1'; document.querySelector('.rows_c4r5d').append(li); const plain = document.createElement('li'); plain.textContent = 'Late 2'; document.querySelector('.rows_c4r5d').append(plain); setTimeout(() => { plain.className = 'row_h3j2k'; }, 200); });
await until(async () => (await at(page)).notes.rows.length >= 4); await sleep(300);
s = await at(page);
check('and once for one added later, and one that comes to match later', s.notes.rows.join() === 'Noura 120,Salem 75,Late 1,Late 2', s.notes.rows.join());

await item(page, 'Products');
await until(async () => (await at(page)).h1 === 'Products' && (await at(page)).notes?.xhr.length);
s = await at(page);
check('site.go moves the site through its own router, with no reload', s.path === '/products' && s.h1 === 'Products' && s.loadedAt === first, JSON.stringify({ ...s, notes: null }));
check('site.onPage was called, once, and the mark moved', s.notes.pages.join() === '/products' && s.current === 'Products', s.notes.pages.join());
check('the side bar outlived the redraw, one of it, the same boost still running', s.bar && s.bars === 1);
check('answers asked for with XMLHttpRequest arrive too, by a pattern', s.notes.xhr.join() === '2', s.notes.xhr.join());
check('and the site got its own answer as before', await page.evaluate(() => window.products === 2));
await sleep(1800);
check('no reload follows later either', (await at(page)).loadedAt === first);
await page.evaluate(() => [...document.querySelectorAll('nav button')].find((b) => b.textContent === 'Home').click()); // the site's own nav
await until(async () => (await at(page)).notes.pages.length === 2);
await page.goBack(); await until(async () => (await at(page)).notes.pages.length === 3);
await page.evaluate(() => history.replaceState(null, '', '/orders?tab=2')); await until(async () => (await at(page)).notes.pages.length === 4);
await page.evaluate(() => history.replaceState({ scroll: 9 }, '', location.href)); await sleep(300);
s = await at(page);
check('onPage also follows the site\'s own nav, Back and replaceState, and not a change that keeps the address', s.notes.pages.join() === '/products,/,/products,/orders', s.notes.pages.join());
await item(page, 'Reports'); await until(() => page.evaluate(() => window.big > 0)); await sleep(400);
check('an answer over the size limit is left out, and the site still gets it whole', (await at(page)).notes.big === 0 && (await page.evaluate(() => window.big)) === 1_200_000);
for (let i = 0; i < 6; i++) await page.evaluate(() => route()); // redrawn again and again
await sleep(300);
check('six redraws in a row do not lose it', (await at(page)).bar && (await at(page)).bars === 1);

// ---- 4. the site cannot reach in
const before = (await at(page)).notes;
const seen = await page.evaluate(() => window.forge()); await sleep(500);
const after = (await at(page)).notes;
const spy = await page.evaluate(() => window.spy);
check('the site\'s code sees none of our names', Object.values(seen).every((type) => type === 'undefined'), JSON.stringify(seen));
check('it cannot call into the boost: forged messages change nothing', JSON.stringify(after) === JSON.stringify(before) && spy.messages.length === 0, JSON.stringify(spy.messages));
check('(the spy does notice a port when one passes through the site\'s hands)', spy.ports > 0 && spy.events.includes('openagent:ask'), spy.ports);
// A fresh page, where nothing was forged: whatever the spy holds there would be ours.
const clean = await context.newPage(); await clean.goto(`${SITE}/orders`); await until(async () => (await at(clean)).notes?.data.length); await item(clean, 'Products'); await until(async () => (await at(clean)).notes.xhr.length);
const quiet = await clean.evaluate(() => window.spy);
check('and it never got hold of the private port, though it watched every way to', quiet.ports === 0 && quiet.events.length === 0 && (await at(clean)).notes.data.length === 1, JSON.stringify(quiet));

// ---- 5. addresses the router does not know, and other sites
await clean.evaluate(() => { document.querySelector('#oa-side a').href = '/unknown'; });
const loaded = (await at(clean)).loadedAt;
await item(clean, 'Home');
check('where the site\'s router does nothing, go() loads the address instead', await until(async () => { const now = await at(clean).catch(() => null); return now && now.path === '/unknown' && now.loadedAt !== loaded; }));
await clean.goto(`${SITE}/orders`); await until(async () => (await at(clean)).bar);
await clean.evaluate(() => { document.querySelector('#oa-side a').href = 'https://example.com/x'; });
await item(clean, 'Home'); await sleep(300);
check('go() refuses another site', clean.url() === `${SITE}/orders`, clean.url());
await clean.close();

// ---- 6. a changed script asks again; switched off, the site is as it was
await panel.evaluate(`(async () => { const apps = await import('/dist/apps/index.js'); const store = ${store}; const b = (await apps.listBoosts(store)).find((x) => x.id === 'side-nav'); await apps.saveBoost(store, { ...b, script: b.script + '\\n// changed' }); })()`);
check('a changed script waits for Allow again, and both halves come off the site', await until(async () => !(await registered()).shim.length && !(await registered()).user.length), JSON.stringify(await registered()));
await page.goto(`${SITE}/orders`); await sleep(500);
check('the site is then as it was', !(await at(page)).bar && (await at(page)).oldNav);
await allow();
check('allowed again, both come back', await until(async () => (await registered()).shim.length === 1 && (await registered()).user.length === 2));
check('no errors on the site or in the panel', errors.length === 0, errors.join(' | '));

console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await context.close(); service.kill(); site.close();
process.exit(results.every(Boolean) ? 0 : 1);
