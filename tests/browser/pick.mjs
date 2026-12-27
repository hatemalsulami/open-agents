// Browser check for pick by clicking, with no model:
//   NODE_PATH=$(npm root -g) node tests/browser/pick.mjs
// A stand-in shop page (hashed class names, a nav, a list of similar cards) is served locally, the
// extension is loaded in Chromium, and the widget is driven with real pointer and key events. The
// widget lives in a closed shadow root, so it is read through the browser's own inspection protocol.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28400 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HASHES = ['a8f3k', 'k29dj', 'k2j9d', 'p0o9i', 'q8w2e', 'x7f3a', 'z81kq', 'm3n4b', '9x8f2', 'c4r5d', 'h3j2k', 'w9e8r', 't5y6u'];
const NAV = ['Home', 'Orders', 'Products', 'Customers'];
const CARDS = ['Blue shirt', 'Red scarf', 'Green hat', 'Grey socks', 'White belt'];
const PAGE = (n) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Shop ${n}</title>
<style>body{font:16px system-ui;margin:0} nav ul{display:flex;gap:24px;list-style:none;margin:0;padding:16px 24px;background:#eee} main{padding:24px}
.grid_9x8f2{display:grid;grid-template-columns:repeat(5,150px);gap:16px;list-style:none;padding:0} .card_c4r5d{border:1px solid #ccc;padding:16px 12px;height:110px;box-sizing:border-box}
.card_c4r5d span{display:block;margin-bottom:12px} #promo{margin-top:24px;padding:20px;background:#fde;width:400px}</style>
<div class="shell_a8f3k"><header class="top_k29dj"><nav class="nav_k2j9d" aria-label="Main"><ul class="list_p0o9i">
${NAV.map((name, i) => `<li class="item_q8w2e"><a class="link_x7f3a" href="/${i + 1}">${name}</a></li>`).join('')}</ul></nav></header>
<main class="main_z81kq"><h1>Shop, page ${n}</h1><section class="shelf_m3n4b"><h2>Recommended</h2><ul class="grid_9x8f2">
${CARDS.map((name) => `<li class="card_c4r5d"><span class="name_h3j2k">${name}</span><button class="buy_w9e8r">Buy</button></li>`).join('')}</ul></section>
<div class="promo_t5y6u" id="promo">Big sale this week</div></main></div>
<script>window.seen = []; for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown']) { document.addEventListener(type, (e) => seen.push(type + ':' + e.target.tagName)); }
for (const el of document.querySelectorAll('a, button, li')) el.addEventListener('click', () => seen.push('own:' + el.tagName));</script>`;
const site = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE(req.url.replace(/\D/g, '') || '1')); }).listen(WEB);
const LOG = path.join(mkdtempSync(path.join(tmpdir(), 'oa-pick-log-')), 'agent.log');
const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/pick-agent.mjs'), PICK_AGENT_LOG: LOG } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const prompts = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
const profile = mkdtempSync(path.join(tmpdir(), 'oa-pick-'));
const context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1100, height: 800 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
const page = await context.newPage(); page.on('pageerror', (e) => errors.push('page ' + e));
const HOME = `http://127.0.0.1:${WEB}/1`;
await page.goto(HOME); await page.bringToFront();
const cdp = await context.newCDPSession(page);
await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note !== '' ? '  — ' + String(note).slice(0, 400) : ''}`); };
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); }; // SHOTS=/some/dir keeps pictures
const until = async (fn, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { if (await fn()) return true; await sleep(100); } return false; };

// ---- reading and pressing what is inside the widget's closed shadow root
const textOf = (node) => (node.nodeType === 3 ? node.nodeValue : (node.children || []).map(textOf).join(''));
async function parts() {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  let host = null;
  const seek = (node) => { if (node.localName === 'openagent-widget') host = node; for (const kid of node.children || []) seek(kid); };
  seek(root);
  const out = [];
  if (!host?.shadowRoots?.[0]) return { host, all: out };
  const walk = (node) => {
    if (node.nodeType === 1) {
      const attrs = {}; for (let i = 0; i < (node.attributes || []).length; i += 2) attrs[node.attributes[i]] = node.attributes[i + 1];
      out.push({ id: node.nodeId, tag: node.localName, cls: attrs.class || '', attrs, text: textOf(node).trim() });
    }
    for (const kid of node.children || []) walk(kid);
  };
  walk(host.shadowRoots[0]);
  const hostAttrs = {}; for (let i = 0; i < (host.attributes || []).length; i += 2) hostAttrs[host.attributes[i]] = host.attributes[i + 1];
  return { host: { id: host.nodeId, attrs: hostAttrs }, all: out };
}
/** A rendered part by tag.class and, if given, its text; null when it is not there or not shown. */
async function part(query, text) {
  const [tag, cls] = query.split('.');
  for (const node of (await parts()).all) {
    if ((tag && node.tag !== tag) || (cls && !node.cls.split(' ').includes(cls)) || (text !== undefined && !node.text.includes(text))) continue;
    try {
      const { model } = await cdp.send('DOM.getBoxModel', { nodeId: node.id });
      const [x1, y1, , , x3, y3] = model.border;
      return { ...node, x: x1, y: y1, width: x3 - x1, height: y3 - y1 };
    } catch { /* not shown */ }
  }
  return null;
}
const press = async (query, text) => { const node = await part(query, text); if (!node) throw new Error(`not shown: ${query} ${text ?? ''}`); await page.mouse.click(node.x + node.width / 2, node.y + node.height / 2); await sleep(250); return node; };
const boxes = async () => { const out = []; for (const node of (await parts()).all.filter((n) => n.cls === 'oa-box' && !('hidden' in n.attrs))) { try { const [x1, y1, , , x3, y3] = (await cdp.send('DOM.getBoxModel', { nodeId: node.id })).model.border; out.push({ x: x1, y: y1, width: x3 - x1, height: y3 - y1 }); } catch { /* not shown */ } } return out; };
const rectOf = (selector, index = 0) => page.evaluate(([s, i]) => { const r = document.querySelectorAll(s)[i].getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, [selector, index]);
const same = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) < 1.5);
const over = async (selector, index = 0, dx = 0.5, dy = 0.5) => { const r = await rectOf(selector, index); await page.mouse.move(r.x + r.width * dx, r.y + r.height * dy, { steps: 3 }); await sleep(150); return r; };
const shown = (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => getComputedStyle(el).display !== 'none'), selector);
const seen = () => page.evaluate(() => window.seen.splice(0));
const boosts = async () => Object.values((await panel.evaluate(() => chrome.storage.local.get('boosts.user')))['boosts.user'] || {});
const mine = async () => (await boosts()).find((b) => b.id === 'my-changes-127-0-0-1');
const noHash = (selector) => !HASHES.some((hash) => selector.includes(hash));
const openBox = async () => { if (await part('div.card')) return; await press('button.fab'); await press('button.act-ask'); };
const startPick = async () => { await openBox(); await press('button.pickbtn'); await until(async () => !!(await part('div.oa-hint'))); };

// ---- 1. pick mode
await until(async () => !!(await part('button.fab')));
await openBox();
check('the box has a Pick control', !!(await part('button.pickbtn', 'Pick a part of the page')));
await startPick();
check('Pick starts pick mode: a hint is shown and the box steps aside', !!(await part('div.oa-hint', 'Esc cancels')) && !(await part('div.card')));
let r = await over('nav a', 1);
let b = await boxes();
let tag = await part('div.oa-tag');
check('the part under the pointer is outlined', b.length === 1 && same(b[0], r), JSON.stringify(b));
await shot('1-picking');
check('with a label saying what it is and its size', tag?.text === `Link · ${Math.round(r.width)} × ${Math.round(r.height)}`, tag?.text);
r = await over('nav a', 3);
check('the hint moves out of the way of what it would cover', same((await boxes())[0], r) && (await part('div.oa-hint')).y > 400, JSON.stringify(await boxes()));
r = await over('.card_c4r5d button', 2);
b = await boxes(); tag = await part('div.oa-tag');
check('the outline follows the pointer', b.length === 1 && same(b[0], r) && /^Button · /.test(tag?.text), tag?.text);
await page.keyboard.press('ArrowUp'); await sleep(150);
b = await boxes(); tag = await part('div.oa-tag');
check('arrow up widens to the parent', same(b[0], await rectOf('.card_c4r5d', 2)) && /^List item · /.test(tag?.text), tag?.text);
await page.keyboard.press('ArrowUp'); await sleep(150);
check('and again to its parent', same((await boxes())[0], await rectOf('.grid_9x8f2')) && /^List · /.test((await part('div.oa-tag'))?.text));
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await sleep(150);
check('arrow down narrows back', same((await boxes())[0], r) && /^Button · /.test((await part('div.oa-tag'))?.text));
await page.keyboard.press('Escape'); await sleep(250);
check('Escape cancels: no outline, no hint, the box is back', (await boxes()).length === 0 && !(await part('div.oa-hint')) && !!(await part('button.pickbtn')));
await page.mouse.click(5, 300); await sleep(100);
check('after cancelling, the page gets its clicks again', (await seen()).includes('click:MAIN'));

// ---- 2. a click picks, and the page never sees it
await startPick();
await over('nav a', 1);
await seen(); // what the page saw of the presses on the box itself does not count
await page.mouse.down(); await page.mouse.up(); await sleep(400);
const got = await seen();
check('the page\'s own click does not fire (no handler ran, the link was not followed)', got.length === 0 && page.url() === HOME, got.join(',') + ' ' + page.url());
check('the box says what was picked in plain words', !!(await part('div.what', 'You picked: Link “Orders”')), (await part('div.what'))?.text);
check('and offers Hide this and "What should change?"', !!(await part('button.hide', 'Hide this')) && (await part('form.pickform'))?.text === 'Change it' && (await parts()).all.some((n) => n.tag === 'input' && n.attrs.placeholder === 'What should change?'));
await shot('2-picked');
check('a list item offers this one or all like it, with the count', !!(await part('label', 'This one')) && !!(await part('label', 'All 4 like it')), (await part('fieldset.scope'))?.text);
check('the picked part stays outlined', same((await boxes())[0], await rectOf('nav a', 1)));

// ---- 3. Hide this: no model, at once, kept, undone
await press('button.hide', 'Hide this');
await until(async () => (await shown('nav a'))[1] === false);
check('Hide this hides it on the open page at once', (await shown('nav a')).join() === 'true,false,true,true', (await shown('nav a')).join());
let boost = await mine();
check('it is one boost for the site, made through the boosts module', boost?.name === 'My changes to 127.0.0.1' && boost.site === '127.0.0.1' && boost.hide.length === 1 && boost.script === '', JSON.stringify(boost));
check('the selector uses a stable attribute, not a hashed class', boost?.hide[0] === 'a[href="/2"]', boost?.hide[0]);
check('no agent was started', prompts().length === 0, prompts().length);
await shot('4-hidden');
check('the box says it is hidden and offers Undo', !!(await part('div.note', 'Hidden.')) && !!(await part('button.hide', 'Undo')));
await panel.reload(); await panel.locator('[data-view="apps"]').first().click().catch(() => {}); await sleep(600);
check('it shows in the Apps list like any boost', (await panel.locator('body').innerText()).includes('My changes to 127.0.0.1'));
await page.bringToFront();
await press('button.hide', 'Undo');
await until(async () => (await shown('nav a'))[1] === true);
check('Undo brings it back', (await shown('nav a')).every(Boolean) && !(await mine()), JSON.stringify(await mine()));
check('and the part is picked again, ready for something else', !!(await part('button.hide', 'Hide this')) && !!(await part('div.note', 'It is back.')));
await press('button.hide', 'Hide this');
await until(async () => (await shown('nav a'))[1] === false);
await page.reload(); await until(async () => !!(await part('button.fab')));
check('hidden again, it stays hidden after a reload', (await shown('nav a')).join() === 'true,false,true,true', (await shown('nav a')).join());
await page.goto(`http://127.0.0.1:${WEB}/3`); await sleep(400);
check('and on the site\'s other pages', (await shown('nav a')).join() === 'true,false,true,true');
await page.goto(HOME); await until(async () => !!(await part('button.fab')));

// ---- 4. all like it
await startPick();
await over('.card_c4r5d', 1, 0.5, 0.95); // the card itself, below its button
await page.mouse.down(); await page.mouse.up(); await sleep(400);
check('a card: "List item", this one or all 5 like it', !!(await part('div.what', 'List item “Red scarf Buy”')) && !!(await part('label', 'All 5 like it')), (await part('div.what'))?.text);
await press('label', 'All 5 like it');
b = await boxes();
const cards = []; for (let i = 0; i < 5; i++) cards.push(await rectOf('.card_c4r5d', i));
await shot('3-all');
check('choosing all outlines the whole set', b.length === 5 && cards.every((card) => b.some((box) => same(box, card))), b.length);
await press('button.hide', 'Hide this');
await until(async () => (await shown('.card_c4r5d')).every((on) => !on));
check('Hide this hides the whole set', (await shown('.card_c4r5d')).join() === 'false,false,false,false,false' && (await shown('h2, #promo')).every(Boolean), (await shown('.card_c4r5d')).join());
boost = await mine();
const setSelector = boost?.hide[1] || '';
check('the same boost now holds both, the set by structure and not by hashed classes', boost?.hide.length === 2 && noHash(setSelector) && !/nth/.test(setSelector), boost?.hide.join(' | '));
check('that selector matches exactly the five cards', await page.evaluate((s) => { const found = [...document.querySelectorAll(s)]; return found.length === 5 && found.every((el) => el.classList.contains('card_c4r5d')); }, setSelector), setSelector);
await page.reload(); await until(async () => !!(await part('button.fab')));
check('and stays hidden after a reload', (await shown('.card_c4r5d')).every((on) => !on));
check('still no agent was started', prompts().length === 0);

// ---- 5. with the keyboard alone
await page.goto(`http://127.0.0.1:${WEB}/4`); await until(async () => !!(await part('button.fab')));
await openBox();
await cdp.send('DOM.focus', { nodeId: (await part('button.pickbtn')).id });
await page.keyboard.press('Enter'); await until(async () => !!(await part('div.oa-hint')));
await seen();
// The first stop is the hint's own Cancel button; the next is the page's first link.
for (let i = 0; i < 3 && !(await boxes()).length; i++) { await page.keyboard.press('Tab'); await sleep(200); }
check('keyboard: Pick is reachable, and Tab outlines what holds the focus', same((await boxes())[0], await rectOf('nav a', 0)), JSON.stringify(await boxes()));
await page.keyboard.press('ArrowUp'); await sleep(100);
await page.keyboard.press('Enter'); await sleep(400);
check('keyboard: arrow up then Enter picks the list item, and the link is not followed', !!(await part('div.what', 'List item “Home”')) && page.url().endsWith('/4') && (await seen()).length === 0, (await part('div.what'))?.text);
await page.keyboard.press('Escape'); await sleep(200);
check('Escape in the field drops the pick', (await boxes()).length === 0 && !!(await part('button.pickbtn')));

// ---- 6. anything else goes to the agent, with the part's details first
await page.goto(HOME); await until(async () => !!(await part('button.fab')));
await startPick();
await over('#promo');
await page.mouse.down(); await page.mouse.up(); await sleep(400);
check('a part with an id is picked', !!(await part('div.what', 'Section “Big sale this week”')), (await part('div.what'))?.text);
await page.keyboard.type('make it stand out'); // the field has the focus after a pick
await page.keyboard.press('Enter');
await until(() => prompts().length === 1, 30000);
if (!prompts().length) console.log('      box:', (await part('div.card'))?.text, '| status:', JSON.stringify((await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus), '| log:', serviceLog.slice(-400));
await until(async () => !!(await part('div.say', 'saved it')), 30000);
const sent = prompts()[0];
check('the request reaches the agent with the picked part up front', !!sent && sent.prompt.startsWith('[Picked on the page.') && sent.prompt.includes('use `#promo`') && sent.prompt.includes('<div>') && sent.prompt.includes('Big sale this week') && /440 × \d+ px/.test(sent.prompt) && sent.prompt.includes('div#promo.promo_t5y6u') && /\n\nmake it stand out\n/.test(sent.prompt), sent?.prompt.slice(0, 300));
check('on the normal agent, not the quick one the box uses', sent?.quickModel === false && !sent.prompt.includes('do NOT call read_page first'));
check('the agent could go straight to try_boost and save_boost with that selector', sent?.selector === '#promo' && /^try_boost: Tried on/.test(sent.calls[0]) && !/ERROR/.test(sent.calls.join(' ')), sent?.calls.map((c) => c.slice(0, 160)).join(' || '));
const saved = (await boosts()).find((x) => x.id === 'pick-check');
check('and what it saved is on the page', saved?.css.includes('#promo') && (await until(() => page.evaluate(() => getComputedStyle(document.querySelector('#promo')).outlineColor === 'rgb(255, 0, 0)'))), saved?.css);
check('the box shows what was asked and the answer', !!(await part('div.asked', 'make it stand out')) && !!(await part('div.say', 'Changed #promo and saved it.')));
await openBox();
await cdp.send('DOM.focus', { nodeId: (await parts()).all.find((n) => n.tag === 'textarea').id });
await page.keyboard.type('hello'); await page.keyboard.press('Enter');
await until(() => prompts().length === 2, 30000);
check('while a plain request in the box still takes the quick path', prompts()[1]?.quickModel === true && !prompts()[1].prompt.startsWith('[Picked'), JSON.stringify(prompts()[1])?.slice(0, 120));
await until(async () => !!(await part('div.say', 'No pick')), 15000);

// ---- 7. Arabic
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' }, 'boosts.user': {}, 'boosts.active': [] }); });
await page.goto(`http://127.0.0.1:${WEB}/2`); await until(async () => !!(await part('button.fab')));
await openBox();
const dirOf = async (node) => (await cdp.send('CSS.getComputedStyleForNode', { nodeId: node.id })).computedStyle.find((p) => p.name === 'direction').value;
const hostDir = (await parts()).host.attrs.dir;
const pickButton = await part('button.pickbtn');
const pickDir = await dirOf(pickButton);
check('in Arabic: the box reads right to left, "اختر جزء من الصفحة"', hostDir === 'rtl' && pickButton?.text.includes('اختر جزء من الصفحة') && pickDir === 'rtl', `${hostDir} ${pickDir} ${pickButton?.text}`);
await press('button.pickbtn'); await until(async () => !!(await part('div.oa-hint')));
r = await over('nav a', 2);
tag = await part('div.oa-tag');
check('the label is in Arabic and the outline still sits on the part', tag?.text.startsWith('رابط · ') && same((await boxes())[0], r) && !!(await part('div.oa-hint', 'للإلغاء')), tag?.text);
await page.mouse.down(); await page.mouse.up(); await sleep(400);
await shot('5-arabic');
check('picked: اخترت, هذا بس, كل اللي مثله (4), أخفِه, وش تبي يتغيّر؟', !!(await part('div.what', 'اخترت: رابط “Products”')) && !!(await part('label', 'هذا بس')) && !!(await part('label', 'كل اللي مثله (4)')) && !!(await part('button.hide', 'أخفِه')) && (await parts()).all.some((n) => n.attrs.placeholder === 'وش تبي يتغيّر؟'), (await part('div.pick'))?.text);
const hideButton = await part('button.hide', 'أخفِه'); const again = await part('button.link', 'اختر غيره');
check('the buttons are laid out right to left', hideButton.x > again.x, `${hideButton?.x} ${again?.x}`);
await press('button.hide', 'أخفِه');
await until(async () => (await shown('nav a'))[2] === false);
check('hiding works, and the boost is named in Arabic', (await shown('nav a'))[2] === false && (await mine())?.name === 'تغييراتي على 127.0.0.1' && !!(await part('button.hide', 'تراجع')), (await mine())?.name);

check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(0);
