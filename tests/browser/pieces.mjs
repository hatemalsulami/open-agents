// A browser check for live pieces of sites (oa.piece), with no model and no connector:
// load the extension in Chromium, install an app that shows parts of a stand-in site.
//   NODE_PATH=$(npm root -g) node tests/browser/pieces.mjs
// The stand-in is served from here over https (a throwaway certificate, names mapped to this
// machine). It refuses to be framed (X-Frame-Options and frame-ancestors) and knows the person
// by a cookie. No real site is reached.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import https from 'node:https';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), WEB = 28700 + Math.floor(Math.random() * 90);
const SHOTS = process.env.OA_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = mkdtempSync(path.join(tmpdir(), 'oa-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=desk.test', '-addext', 'subjectAltName=DNS:desk.test,DNS:*.desk.test,DNS:evil.test', '-keyout', `${keys}/k.pem`, '-out', `${keys}/c.pem`], { stdio: 'ignore' });

// ---- the stand-in site
const presses = []; const asked = [];
const style = 'body{margin:0;font:16px system-ui;background:#fff;color:#111}header.top{position:sticky;top:0;block-size:60px;background:#c00;color:#fff}article{background:#eef;margin:0 16px;padding:12px;box-sizing:border-box}';
const page = (body, extra = '') => `<!doctype html><meta name="viewport" content="width=device-width"><title>Desk</title><style>${style}${extra}</style>${body}`;
const filler = (n) => Array.from({ length: n }, (_, i) => `<p style="block-size:60px;margin:0">line ${i}</p>`).join('');
const site = https.createServer({ key: readFileSync(`${keys}/k.pem`), cert: readFileSync(`${keys}/c.pem`) }, (req, res) => {
  const host = req.headers.host.split(':')[0]; const url = new URL(req.url, `https://${host}`);
  asked.push(`${host}${req.url}`);
  const cookies = Object.fromEntries((req.headers.cookie ?? '').split('; ').filter(Boolean).map((c) => c.split('=')));
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (url.pathname === '/login') {
    res.setHeader('set-cookie', ['who=Noura; Path=/; Secure; HttpOnly; SameSite=Lax', 'strict=yes; Path=/; Secure; HttpOnly; SameSite=Strict']);
    return res.end(page('<script>localStorage.setItem("token","kept")</script>signed in'));
  }
  if (req.method === 'POST') { presses.push(`${url.pathname}:${cookies.who ?? 'nobody'}`); return res.end('ok'); }
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy', "frame-ancestors 'none'");
  const like = `<button id="like" onclick="fetch('/like',{method:'POST'});this.textContent='Liked'">Like</button>`;
  const post = (n, extra = '') => `<article id="post" class="post"><h2>Post ${n}</h2><p id="who">for ${cookies.who ?? 'nobody'}, strict ${cookies.strict ?? 'no'}, token <script>document.write(localStorage.getItem('token'))</script></p>${like} <a id="away" href="/other">Other page</a> ${extra}</article>`;
  if (url.pathname === '/redirect') { res.statusCode = 302; res.setHeader('location', 'https://evil.test/taken?secret=1'); return res.end(); }
  if (url.pathname === '/post') return res.end(page(`<header class="top">Site header</header>${filler(30)}${post(1)}${filler(40)}`));
  if (url.pathname === '/tall') return res.end(page(`<header class="top">Site header</header>${filler(5)}${post(2, filler(12) + '<b id="end">END</b>')}${filler(20)}`));
  if (url.pathname === '/late') return res.end(page(`${filler(3)}<main></main><script>setTimeout(()=>{document.querySelector('main').innerHTML='<article id="post">Came late</article>'},1500)</script>`));
  if (url.pathname === '/wide') return res.end(page(`<div style="min-width:1000px;display:flex"><nav style="inline-size:240px;flex:none">Menu</nav><div style="flex:1;block-size:100vh;overflow:auto">${filler(20)}<table id="t" style="inline-size:700px"><tr><td>Orders</td><td style="text-align:end"><button id="right" onclick="fetch('/right',{method:'POST'})">1,204</button></td></tr></table>${filler(20)}</div></div>`));
  if (url.pathname === '/rtl') return res.end(`<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><style>${style}</style>${filler(20)}<div style="inline-size:900px"><article id="post" style="inline-size:300px;block-size:140px">منشور</article></div>${filler(20)}`);
  if (url.pathname === '/full') return res.end(page('<div id="post" style="block-size:100vh;background:#efe">As tall as the window</div>'));
  if (url.pathname === '/sw.js') { res.setHeader('content-type', 'text/javascript'); return res.end("addEventListener('install',()=>skipWaiting());addEventListener('activate',(e)=>e.waitUntil(clients.claim()));addEventListener('fetch',(e)=>{if(e.request.mode==='navigate')e.respondWith(fetch(e.request))});"); }
  return res.end(page(`<h1>${host} ${url.pathname}</h1><a id="off" href="https://evil.test/linked">Off site</a>${filler(30)}`));
}).listen(WEB);

const results = []; const check = (name, ok, note = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).slice(0, 320) : ''}`); };
const until = async (fn, ms = 10000) => { for (let i = 0; i < ms / 100; i++) { if (await fn()) return true; await sleep(100); } return false; };
const settle = () => sleep(600);

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-pieces-')), { headless: false, ignoreHTTPSErrors: true, viewport: { width: 1000, height: 760 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP *.test:443 127.0.0.1:${WEB}`] });
context.setDefaultTimeout(5000);
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];

// The app: four boxes, a sticky header of its own, and what it was told.
const HTML = `<style>body{margin:0;font:15px system-ui}header{position:sticky;top:0;background:#222;color:#fff;block-size:50px;z-index:1}.box{inline-size:min(400px,90vw);block-size:300px;margin:20px;border-radius:12px;background:#ddd}</style><header>My app</header><div id="boxes"></div><div style="block-size:1500px"></div>
<script>window.log = []; window.pieces = {};
window.box = (name) => { let el = document.getElementById(name); if (!el) { el = document.createElement('div'); el.id = name; el.className = 'box'; document.getElementById('boxes').append(el); } return el; };
window.show = async (name, options) => { try { const piece = await oa.piece(box(name), options); pieces[name] = piece; piece.ended.then((why) => log.push(name + ' ended ' + why)); return { ok: true, keys: Object.keys(piece).sort().join() }; } catch (error) { return { ok: false, error: error.message }; } };
window.heard = []; addEventListener('message', (event) => heard.push(JSON.stringify(event.data)));
oa.info();</script>`;
const setup = await context.newPage();
await setup.goto(`chrome-extension://${id}/apps/home.html`);
const saved = await setup.evaluate(async (html) => {
  const adapters = await import(chrome.runtime.getURL('dist/adapters/index.js')); const apps = await import(chrome.runtime.getURL('dist/apps/index.js'));
  await chrome.storage.local.set({ config: { language: 'en' }, widget: { enabled: false } });
  const store = adapters.createChromeStore();
  const spec = { id: 'desk.posts', version: 1, title: 'Desk posts', site: 'desk.test', kind: 'read', source: { url: 'https://desk.test/post' }, extract: { items: 'article', fields: { text: {} } }, contract: { minItems: 1, fields: { text: { type: 'string' } } } };
  const a = await adapters.saveAdapter(store, spec);
  const b = await apps.saveApp(store, { id: 'pieces', name: 'Pieces', version: 1, permissions: { adapters: ['desk.posts'] }, html });
  if (b.ok) await apps.approveApp(store, b.app);
  return { a, b: a.ok && b.ok };
}, HTML);
if (!saved.b) console.log(JSON.stringify(saved));

const login = await context.newPage(); await login.goto('https://desk.test/login'); await login.close();
let host; let app;
const open = async () => {
  host = await context.newPage();
  host.on('pageerror', (e) => errors.push('host ' + e));
  await host.goto(`chrome-extension://${id}/apps/host.html?id=pieces`);
  await until(() => host.frames().some((f) => /sandbox\.html/.test(f.url())));
  app = host.frames().find((f) => /sandbox\.html/.test(f.url()));
  await until(() => app.evaluate(() => typeof show === 'function').catch(() => false));
};
const show = (name, options) => app.evaluate(([n, o]) => show(n, o), [name, options]);
const closeAll = async () => { await app.evaluate(() => { for (const name in pieces) pieces[name].close(); pieces = {}; document.getElementById('boxes').replaceChildren(); scrollTo(0, 0); }); await until(async () => (await drawn()).length === 0); };
// What the host drew, one entry per piece, and what is really inside the crop.
const drawn = () => host.evaluate(() => [...document.querySelectorAll('.piece')].map((node) => {
  const r = node.getBoundingClientRect(); const inner = node.querySelector('iframe'); const doc = inner.contentDocument;
  const crop = doc?.getElementById('crop')?.getBoundingClientRect(); const frame = doc?.getElementById('site')?.getBoundingClientRect();
  return { id: node.dataset.piece, outer: inner.getAttribute('src'), x: r.x, y: r.y, width: r.width, height: r.height, cut: node.style.clipPath, note: node.querySelector('.piece-note').hidden ? '' : node.querySelector('.piece-note p').textContent, still: 'still' in node.dataset,
    crop: crop && { x: r.x + crop.x, y: r.y + crop.y, width: crop.width, height: crop.height }, frame: frame && { x: r.x + frame.x, y: r.y + frame.y, width: frame.width, height: frame.height } };
}));
const ready = (n = 1) => until(async () => { const all = await drawn(); return all.length === n && all.every((p) => p.crop && !p.note); }, 15000);
const siteFrame = (part) => host.frames().find((f) => f.url().includes(part));
const boxOf = (name) => app.locator(`#${name}`).boundingBox();
const near = (a, b, by = 1.5) => a && b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= by);
const say = (...all) => all.map((a) => JSON.stringify(a && Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.round(a[k])])))).join(' ');
const shot = async (name) => { if (SHOTS) await host.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

await open();
// 1. A part of a page that refuses to be framed, signed in.
const first = await show('one', { url: 'https://desk.test/post', selector: '#post' });
check('a piece starts, and the app gets only a way to close it and to hear that it ended', first.ok && first.keys === 'close,ended', JSON.stringify(first));
await ready();
let [p] = await drawn();
const post = siteFrame('desk.test/post');
check('a page that sends X-Frame-Options and frame-ancestors is shown', Boolean(post) && !p.note, p.note || post?.url());
check('it is signed in: Lax and Strict cookies are sent, and the site finds its own local storage', /for Noura, strict yes, token kept/.test(await post.locator('#who').innerText()), await post.locator('#who').innerText());
check('the piece sits exactly over the app\'s box', near(await boxOf('one'), p), say(await boxOf('one'), p));
const article = await post.locator('#post').boundingBox();
check('only the part shows: the crop is the part, not the page around it', near(article, p.crop), say(article, p.crop));
check('the site\'s sticky header does not cover the part', await post.evaluate(() => { const r = document.querySelector('#post').getBoundingClientRect(); return Boolean(document.elementFromPoint(r.x + 20, r.y + 2)?.closest('#post')); }));
check('the app\'s page holds no frame and heard nothing about the piece but its id', (await app.locator('iframe, embed, object').count()) === 0 && (await app.evaluate(() => heard.join(' '))).includes('{"id":"s1"}') && !/desk\.test|height|found|part/.test(await app.evaluate(() => heard.join(' '))), await app.evaluate(() => heard.slice(-1)[0]));
check('the host page still frames only extension pages', p.outer === 'piece.html' && (await host.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) === "frame-src 'self'");
await shot('piece');

// 2. The person's own press.
await until(async () => (await drawn())[0].still);
await post.locator('#like').click();
await until(() => presses.length > 0);
check('a press in the piece reaches the real site, as the person', presses.join() === '/like:Noura', presses.join());
{ const pages = context.waitForEvent('page', { timeout: 8000 }).catch(() => null); await post.locator('#away').click(); const tab = await pages; await tab?.waitForLoadState().catch(() => {}); check('a link in a part opens in a new tab and the piece stays', tab?.url() === 'https://desk.test/other' && Boolean(siteFrame('desk.test/post')), tab?.url()); await tab?.close(); }

// 3. Following.
await app.evaluate(() => scrollBy(0, 45)); await sleep(80);
check('while it moves, presses do not reach it', !(await drawn())[0].still);
await settle(); [p] = await drawn();
check('it follows the app\'s scroll, and the app\'s header is left uncovered', near(await boxOf('one'), p) && /inset\(25px/.test(p.cut), `${say(await boxOf('one'), p)} ${p.cut}`);
await app.evaluate(() => scrollBy(0, 240)); await settle();
check('with only a sliver showing it takes no presses', !(await drawn())[0].still);
await app.evaluate(() => scrollTo(0, 0)); await settle();
await host.setViewportSize({ width: 390, height: 760 }); await settle(); await settle();
[p] = await drawn();
check('it follows a resize, and the site lays itself out again for the new width', near(await boxOf('one'), p) && Math.abs(p.frame.width - p.width) <= 1.5 && near(await post.locator('#post').boundingBox(), p.crop), say(p, p.crop, p.frame));
await host.setViewportSize({ width: 1000, height: 760 }); await settle();
[p] = await drawn();
check('and back', near(await boxOf('one'), p) && near(await post.locator('#post').boundingBox(), p.crop), say(p, p.crop));
await app.evaluate(() => document.getElementById('one').remove());
await until(async () => (await drawn()).length === 0);
check('when the box leaves the app, the piece goes and the app is told', (await drawn()).length === 0 && !siteFrame('desk.test/post') && (await app.evaluate(() => log.join())) === 'one ended closed', await app.evaluate(() => log.join()));
await closeAll();

// 4. Parts of other shapes.
await show('tall', { url: 'https://desk.test/tall', selector: '#post', height: 260 }); await ready(); await settle();
[p] = await drawn();
check('"height" sizes the box', Math.abs(p.height - 260) <= 1, say(p));
await until(async () => (await drawn())[0].still);
{ const at = await boxOf('tall'); await host.mouse.move(at.x + 100, at.y + 100); await host.mouse.wheel(0, 3000); await settle(); }
const end = await siteFrame('/tall').locator('#end').boundingBox();
check('a part taller than its box is all there, and scrolls inside the box', end && end.y >= p.y && end.y + end.height <= p.y + p.height && p.crop.height > 700, say(end, p, p.crop));
await closeAll();

await show('wide', { url: 'https://desk.test/wide', selector: '#t' }); await ready(); await settle();
[p] = await drawn();
// Measured by pressing: the button at the far end of a 700px table, where it is seen in a 400px box.
await until(async () => (await drawn())[0].still);
await host.mouse.click(p.x + p.width - 12, p.crop.y + p.crop.height / 2);
await until(() => presses.includes('/right:Noura'), 3000);
check('a part wider than the box, inside a page that scrolls in a panel, is drawn smaller to fit, and is pressed where it is seen', Math.abs(p.crop.width - p.width) <= 1.5 && presses.includes('/right:Noura'), `${say(p, p.crop)} ${presses.join()}`);
await host.mouse.move(900, 600); await sleep(250); await shot('wide'); await closeAll();

await show('rtl', { url: 'https://desk.test/rtl', selector: '#post' }); await ready(); await settle();
[p] = await drawn();
check('a part of a right-to-left page is cropped the same way', near(await siteFrame('/rtl').locator('#post').boundingBox(), p.crop), say(await siteFrame('/rtl').locator('#post').boundingBox(), p.crop));
await closeAll();

await show('full', { url: 'https://desk.test/full', selector: '#post' }); await ready(); await settle(); await settle();
const before = (await drawn())[0].frame.height; await settle(); await settle();
check('a part as tall as its window does not make the frame grow for ever', (await drawn())[0].frame.height === before && before < 2000, before);
await closeAll();

await show('late', { url: 'https://desk.test/late', selector: '#post' });
await until(async () => Boolean((await drawn())[0]?.note)); const waiting = (await drawn())[0].note;
await ready(); [p] = await drawn();
check('a part that comes late: the page is covered until it is there', /Opening desk\.test/.test(waiting) && near(await siteFrame('/late').locator('#post').boundingBox(), p.crop, 40), waiting);
await siteFrame('/late').evaluate(() => document.querySelector('#post').remove());
await until(async () => Boolean((await drawn())[0].note));
check('and covered again when the part goes away', Boolean((await drawn())[0].note));
await closeAll();

// 5. What is refused, and what the app cannot learn.
const refusals = {};
for (const [name, url] of Object.entries({ other: 'https://evil.test/', http: 'http://desk.test/post', lookalike: 'https://notdesk.test/', port: 'https://desk.test:8443/', script: 'javascript:alert(1)' })) refusals[name] = await show(name, { url });
check('another site, plain http, a lookalike, a port and a script address are refused with a sentence', Object.values(refusals).every((r) => !r.ok && /can only show an https address on a site this app reads \(desk\.test\)/.test(r.error)) && (await drawn()).length === 0, refusals.other.error);
const bad = await show('bad', { url: 'https://desk.test/post', selector: 'div[[' });
check('something that is not a selector is refused', !bad.ok && /not a CSS selector/.test(bad.error), bad.error);
await closeAll();
// Both of these wait out the page's patience, so they wait together.
asked.length = 0;
const missing = await show('missing', { url: 'https://desk.test/post', selector: '#nothing' });
await show('redirect', { url: 'https://desk.test/redirect' });
await until(async () => { const [a, b] = await drawn(); return /not on the page/.test(a.note) && /did not open/.test(b.note); }, 16000);
check('a part that is not there: the person is told, the app is not', missing.ok && /not on the page right now/.test((await drawn())[0].note) && (await app.evaluate(() => heard.filter((m) => !m.includes('oa:reply') && !m.includes('ended') && !m.includes('oa:load')).length)) === 0, (await drawn())[0].note);
await shot('missing');
check('an address that redirects to another site is stopped before that site is asked', asked.some((a) => a === 'desk.test/redirect') && !asked.some((a) => a.startsWith('evil.test')) && /did not open/.test((await drawn())[1].note), asked.join(' '));
await closeAll();

// 6. A whole page, on a subdomain, and the limit.
await show('whole', { url: 'https://my.desk.test/home' }); await ready();
[p] = await drawn();
check('without a selector the whole page fills the box down to the bar that names the site, on a subdomain too', near({ ...p, height: p.height - 32 }, p.frame) && Boolean(siteFrame('my.desk.test/home')), say(p, p.frame));
await until(async () => (await drawn())[0].still);
{ const pages = context.waitForEvent('page', { timeout: 8000 }).catch(() => null); await siteFrame('my.desk.test/home').locator('#off').click(); const tab = await pages; await tab?.waitForLoadState().catch(() => {}); check('a link to another site opens in a new tab', tab?.url() === 'https://evil.test/linked' && Boolean(siteFrame('my.desk.test/home')), tab?.url()); await tab?.close(); }
for (const n of [2, 3, 4]) await show(`p${n}`, { url: 'https://desk.test/post', selector: '#post' });
const four = await drawn();
await show('p5', { url: 'https://desk.test/post', selector: '#post' });
const five = await drawn();
check('four at once; a fifth ends the oldest and the app is told', four.length === 4 && five.length === 4 && !five.some((x) => x.id === four[0].id) && (await app.evaluate(() => log.includes('whole ended replaced'))), five.map((x) => x.id).join(' '));
const last = five.at(-1).id;
await app.evaluate(() => document.getElementById('p5').scrollIntoView({ block: 'center' })); await settle();
await host.locator(`.piece[data-piece="${last}"] .piece-close`).click();
await until(async () => (await drawn()).length === 3);
check('the person can close one', !(await drawn()).some((x) => x.id === last) && (await app.evaluate(() => log.includes('p5 ended closed'))));
await closeAll();

// A dialog of the app: the pieces step aside, and are as they were when it closes.
await show('under', { url: 'https://desk.test/post', selector: '#post' }); await ready(); await settle();
{ const seen = () => host.evaluate(() => getComputedStyle(document.querySelector('.piece')).visibility);
  const loads = asked.length;
  await app.evaluate(() => { window.w = oa.ui.modal({ title: 'A window' }, 'Some words'); });
  await until(async () => (await seen()) === 'hidden');
  check('a dialog of the app hides a piece without ending it', (await seen()) === 'hidden' && (await drawn()).length === 1);
  await sleep(800); await app.evaluate(() => w.close());
  await until(async () => (await seen()) === 'visible'); await settle();
  [p] = await drawn();
  check('when it closes the piece is back over its box, not loaded again, and can be pressed', (await seen()) === 'visible' && asked.length === loads && !p.note && p.still && near(await boxOf('under'), p), `loads: ${asked.slice(loads).join() || 'none'}, still ${p.still}, note "${p.note}" ${say(await boxOf('under'), p)}`);
  const before = presses.length; await host.mouse.click(...Object.values(await siteFrame('/post').locator('#like').boundingBox().then((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })))); await until(() => presses.length > before, 3000);
  check('a press in it reaches the site again', presses.length === before + 1, presses.slice(before).join()); }
await closeAll();

// 7. A site whose service worker answers for it.
const tab = await context.newPage(); await tab.goto('https://desk.test/other');
await tab.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; }); await sleep(500); await tab.close();
await show('worker', { url: 'https://desk.test/post', selector: '#post' });
const workerOk = await until(async () => { const [x] = await drawn(); return x?.crop && !x.note; }, 5000);
console.log(`NOTE  a site whose service worker answers page loads: the piece ${workerOk ? 'shows' : 'DOES NOT show (the refusal to be framed is not taken off what a worker answers)'}`);
await host.close();
await until(async () => (await setup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)) === 0, 3000);
check('when the app is closed, its script is no longer registered on the site', (await setup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)) === 0);

// 8. Arabic, at a phone's width.
await setup.evaluate(() => chrome.storage.local.set({ config: { language: 'ar' } }));
await open(); await host.setViewportSize({ width: 390, height: 760 });
await app.evaluate(() => { document.documentElement.dir = 'rtl'; });
await app.evaluate(() => Promise.all([1, 2, 3, 4, 5].map((n) => show(`at${n}`, { url: 'https://desk.test/other' })))); await settle();
check('five asked for in the same moment: four are drawn, and the app hears that the first ended', (await drawn()).length === 4 && (await app.evaluate(() => log.join())) === 'at1 ended replaced', `${(await drawn()).length} ${await app.evaluate(() => log.join())}`);
await closeAll();
await show('ar', { url: 'https://my.desk.test/post', selector: '#post' }); await ready(); await settle();
[p] = await drawn();
check('in Arabic at phone width: over its box, cropped, and the buttons named in Arabic', near(await boxOf('ar'), p) && near(await siteFrame('/post').locator('#post').boundingBox(), p.crop) && (await host.locator('.piece-close').getAttribute('aria-label')) === 'أغلق هذا الجزء', say(await boxOf('ar'), p, p.crop));
await shot('arabic');
check('no errors in the host page', errors.length === 0, errors.join(' | '));
await context.close(); site.close(); site.closeAllConnections();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
