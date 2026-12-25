// A browser check: a person's own picture in an app, and the Fast switch in the builder and the home page.
//   NODE_PATH=$(npm root -g) node tests/browser/image-fast.mjs
// No model: the stand-in for Claude Code is wrapped so that the arguments it was started with are written down.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28400 + Math.floor(Math.random() * 90);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const print = (line) => process.stdout.write(`${line}\n`);
const work = fs.mkdtempSync(path.join(tmpdir(), 'oa-if-'));

// ---- the stand-in for Claude Code, wrapped to write down how it was started
const startsLog = path.join(work, 'starts.log');
const wrapper = path.join(work, 'claude-logged.mjs');
fs.writeFileSync(wrapper, `#!/usr/bin/env node\nimport fs from 'node:fs';\nif (!process.argv.includes('--version')) fs.appendFileSync(${JSON.stringify(startsLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');\nawait import(${JSON.stringify('file://' + path.join(EXT, 'tests/browser/fake-claude.mjs'))});\n`);
fs.chmodSync(wrapper, 0o755);
const starts = () => (fs.existsSync(startsLog) ? fs.readFileSync(startsLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
const effortOf = (args) => (args.includes('--effort') ? args[args.indexOf('--effort') + 1] : 'none');

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: fs.mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_EFFORT: '', OPENAGENT_CLAUDE: wrapper } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const profile = fs.mkdtempSync(path.join(tmpdir(), 'oa-if-p-'));
const launch = () => chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1200, height: 900 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
let context = await launch();
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const ext = (page) => `chrome-extension://${id}/${page}`;
const errors = [];
const watch = (page, name) => { page.on('pageerror', (e) => errors.push(`${name} ${e}`)); return page; };
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); print(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).slice(0, 320) : ''}`); };
const until = async (fn, ms = 15000) => { for (let i = 0; i < ms / 200; i++) { if (await fn().catch(() => false)) return true; await sleep(200); } return false; };

let panel = watch(await context.newPage(), 'panel');
await panel.goto(ext('panel/index.html'));
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);

// ---- files to choose from, drawn in the browser so the check needs no picture library
const draw = (width, height, type) => panel.evaluate(async ([w, h, kind]) => {
  const canvas = new OffscreenCanvas(w, h); const c = canvas.getContext('2d');
  const fill = c.createLinearGradient(0, 0, w, h); fill.addColorStop(0, '#0a3d62'); fill.addColorStop(1, '#f6b93b'); c.fillStyle = fill; c.fillRect(0, 0, w, h);
  const blob = await canvas.convertToBlob({ type: kind, quality: 0.9 });
  return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(blob); });
}, [width, height, type]);
const file = (name, data) => { const at = path.join(work, name); fs.writeFileSync(at, data); return at; };
const wide = file('wide.png', Buffer.from(await draw(3000, 2000, 'image/png'), 'base64'));
const tall = file('tall.jpg', Buffer.from(await draw(1000, 2500, 'image/jpeg'), 'base64'));
const small = file('small.png', Buffer.from(await draw(400, 300, 'image/png'), 'base64'));
const notes = file('notes.txt', 'These are notes, not a picture.');
const fake = file('fake.png', 'Named like a picture, but it is text.');
const huge = file('huge.png', Buffer.alloc(15_000_001));

// ---- two apps that keep a picture named "background"
const html = `<body><h1 id="title">Start page</h1><button id="pick">Pick</button><button id="small">Small</button><button id="remove">Remove</button><img id="bg" alt=""><div id="css" style="block-size:60px"></div><p id="out">loading</p>
<script>(async () => { await oa.ready(); const $ = (id) => document.getElementById(id);
const blobWorks = (address) => new Promise((resolve) => { try { const bytes = Uint8Array.from(atob(address.split(',')[1]), (c) => c.charCodeAt(0)); const img = new Image(); img.onload = () => resolve(true); img.onerror = () => resolve(false); img.src = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' })); } catch { resolve(false); } });
const show = async (address, from) => { if (address) { $('bg').src = address; await $('bg').decode().catch(() => {}); $('css').style.backgroundImage = 'url(' + JSON.stringify(address) + ')'; } else { $('bg').removeAttribute('src'); $('css').style.backgroundImage = ''; }
  $('out').textContent = JSON.stringify({ from, has: !!address, width: address ? $('bg').naturalWidth : 0, height: address ? $('bg').naturalHeight : 0, kind: address ? address.slice(0, 15) : '', chars: address ? address.length : 0, blob: address ? await blobWorks(address) : null }); };
const act = (from, work) => async () => { try { await show(await work(), from); } catch (error) { $('out').textContent = JSON.stringify({ from, error: error.message }); } };
window.act = act; window.show = show;
$('pick').onclick = act('pick', () => oa.pickImage('background'));
$('small').onclick = act('small', () => oa.pickImage('background', { maxSize: 800 }));
$('remove').onclick = act('remove', async () => { await oa.removeImage('background'); return oa.image('background'); });
await act('load', () => oa.image('background'))();
// Asking with no click behind it, when the check has left a note to: six seconds on, since the browser counts a click for five.
const auto = await oa.storage.get('auto'); if (auto) { await oa.storage.set('auto', null); await new Promise((r) => setTimeout(r, 6000)); act('auto', () => oa.pickImage(auto))(); } })();</script></body>`;
await panel.evaluate(async (page) => {
  const { saveApp, approveApp, getApp } = await import('../dist/apps/index.js');
  const { createChromeStore } = await import('../dist/adapters/index.js');
  const store = createChromeStore();
  for (const appId of ['start-page', 'other-page']) {
    const saved = await saveApp(store, { id: appId, name: appId, description: 'A page with a picture of your own.', permissions: { adapters: [] }, html: page });
    if (!saved.ok) throw new Error(saved.errors.join(' '));
    await approveApp(store, await getApp(store, appId));
  }
}, html);

const openApp = async (appId) => {
  const page = watch(await context.newPage(), appId);
  await page.goto(ext(`apps/host.html?id=${appId}`));
  return page;
};
const sandbox = (page) => page.frames().find((frame) => frame.url().endsWith('apps/sandbox.html'));
const out = async (page, from) => {
  let last = null;
  await until(async () => { last = JSON.parse(await sandbox(page).locator('#out').innerText()); return !from || last.from === from; }, 12000);
  return last;
};
/** Presses a button in the app and gives the file chooser that opens a file. */
const choose = async (page, button, filePath) => {
  await sandbox(page).locator('#out').evaluate((el) => { el.textContent = '{"from":"waiting"}'; });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), sandbox(page).locator(button).click()]);
  await chooser.setFiles(filePath);
};
/**
 * Has the app ask for a picture a while after it loads, so that no click of the person's is behind the request.
 * The page is left alone meanwhile: to the browser, a look from this script counts as a click.
 */
const askOnLoad = async (page, name) => {
  await sandbox(page).evaluate((picture) => oa.storage.set('auto', picture), name);
  await page.reload();
  await sleep(8500);
};
const kept = () => panel.evaluate(async () => {
  const { createBrowserPictureStore } = await import('../dist/apps/index.js');
  const store = createBrowserPictureStore();
  return { 'start-page': await store.names('start-page'), 'other-page': await store.names('other-page') };
});

let app = await openApp('start-page');
let said = await out(app, 'load');
check('an app with no picture yet gets null from oa.image(name)', said.has === false && !said.error, JSON.stringify(said));
let report = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'oa-app-inspect', app: 'start-page' }));
check('the self-check does not count the unfilled picture slot as a broken picture', report?.wide?.images === 0 && report.wide.problems.length === 0, JSON.stringify(report?.wide && { images: report.wide.images, shown: report.wide.imagesShown, problems: report.wide.problems }));

await choose(app, '#pick', wide);
said = await out(app, 'pick');
check('a click in the app opens the file chooser in the host page, and the chosen picture shows', said.has && said.width > 0 && (await sandbox(app).locator('#bg').evaluate((img) => img.complete && img.naturalWidth > 0)), JSON.stringify(said));
check('a 3000×2000 picture is scaled down to 1920 on its longest side, in shape', said.width === 1920 && said.height === 1280, `${said.width}×${said.height}`);
check('it comes back re-encoded, as a data: address (WebP)', said.kind === 'data:image/webp', `${said.kind}… ${Math.round(said.chars / 1024)} KB of text`);
check('the address works as a CSS background too', /^url\("data:image\/webp/.test(await sandbox(app).locator('#css').evaluate((el) => getComputedStyle(el).backgroundImage)));
print(`NOTE  a blob: address made inside the sandbox ${said.blob ? 'also loads' : 'does NOT load'} as a picture`);
report = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'oa-app-inspect', app: 'start-page' }));
check('the self-check sees one picture, shown, and no problems', report?.wide?.images === 1 && report.wide.imagesShown === 1 && report.wide.problems.length === 0 && report.calls.some((call) => call.method === 'pictures.pick' && call.result === 'ok'), JSON.stringify(report?.wide && { images: report.wide.images, shown: report.wide.imagesShown, problems: report.wide.problems }));
const stored = await panel.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
check('the picture is kept in IndexedDB, not in chrome.storage.local', !stored.includes('data:image/webp') && (await kept())['start-page'].join() === 'background', `${stored.length} chars in storage.local; kept: ${JSON.stringify(await kept())}`);

await app.reload();
said = await out(app, 'load');
check('still there after the app tab reloads', said.has && said.width === 1920 && said.height === 1280, JSON.stringify(said));

await choose(app, '#small', tall);
said = await out(app, 'small');
check('{maxSize: 800} on a 1000×2500 picture gives 320×800, written over the same name', said.width === 320 && said.height === 800 && (await kept())['start-page'].length === 1, `${said.width}×${said.height}`);
await choose(app, '#pick', small);
said = await out(app, 'pick');
check('a picture smaller than the limit is not scaled up', said.width === 400 && said.height === 300, `${said.width}×${said.height}`);
await choose(app, '#pick', wide);
await out(app, 'pick');

for (const [name, filePath, words] of [['a text file', notes, /not a picture/], ['text named .png', fake, /not a picture/], ['a file over 15 MB', huge, /over 15 MB/]]) {
  await choose(app, '#pick', filePath);
  said = await out(app, 'pick');
  check(`${name} is refused, with a sentence the app can show`, words.test(said.error || ''), JSON.stringify(said));
}
await app.reload();
said = await out(app, 'load');
check('a refusal leaves the kept picture as it was', said.has && said.width === 1920, JSON.stringify(said));

// Asked without a click behind it: the host asks first, in its own dialog.
await askOnLoad(app, 'second');
check('asked without a click, the host shows its own dialog first', (await app.locator('#pick').isVisible()) && /wants a picture/.test(await app.locator('#pick-title').innerText()), await app.locator('#pick-title').innerText().catch(() => ''));
await app.locator('#pick-no').click();
said = await out(app, 'auto');
check('"Not now" gives the app null and keeps nothing', said.has === false && !said.error && (await kept())['start-page'].join() === 'background', JSON.stringify(said));
await askOnLoad(app, 'second');
{
  const [chooser] = await Promise.all([app.waitForEvent('filechooser', { timeout: 8000 }), app.locator('#pick-yes').click()]);
  await chooser.setFiles(small);
}
said = await out(app, 'auto');
check('"Choose a picture" there opens the chooser, and a second name is kept', said.has && said.width === 400 && (await kept())['start-page'].sort().join() === 'background,second', JSON.stringify(said));

// Another app, same name.
const other = await openApp('other-page');
said = await out(other, 'load');
check('another app asking for the same name gets nothing', said.has === false, JSON.stringify(said));
await sandbox(other).locator('#remove').click();
await out(other, 'remove');
await app.reload();
said = await out(app, 'load');
check('and its removeImage does not touch the first app\'s picture', said.has && said.width === 1920, JSON.stringify(said));
await choose(other, '#pick', small);
said = await out(other, 'pick');
check('the other app keeps its own picture under the same name', said.width === 400 && (await kept())['other-page'].join() === 'background', JSON.stringify(await kept()));
check('an address is still not a name: oa.image(url) is refused as before', /only use addresses/.test(await sandbox(app).evaluate(() => oa.image('https://example.com/a.png').then(() => '', (error) => error.message))));

// The limit: eight names per app.
await panel.evaluate(async () => {
  const { createBrowserPictureStore } = await import('../dist/apps/index.js');
  const store = createBrowserPictureStore();
  const one = await store.read('start-page', 'second');
  for (let i = 0; i < 6; i++) await store.write('start-page', `extra${i}`, one);
});
const ninth = await sandbox(app).evaluate(() => oa.pickImage('ninth').then(() => 'picked', (error) => error.message));
check('a ninth picture is refused before any chooser opens', /at most 8/.test(ninth) && (await app.locator('#pick').isHidden()), ninth);

// A browser restart.
await context.close(); context = await launch();
panel = watch(await context.newPage(), 'panel'); await panel.goto(ext('panel/index.html')); await sleep(400);
app = await openApp('start-page');
said = await out(app, 'load');
check('still there after the browser restarts', said.has && said.width === 1920 && said.height === 1280, JSON.stringify(said));

// In Arabic.
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); });
await askOnLoad(app, 'background');
check('in Arabic the dialog is right to left and says اختر صورة', (await app.evaluate(() => document.documentElement.dir)) === 'rtl' && (await app.locator('#pick-yes').innerText()) === 'اختر صورة' && /يبي صورة/.test(await app.locator('#pick-title').innerText()), await app.locator('#pick-title').innerText());
await app.keyboard.press('Escape');
said = await out(app, 'auto');
check('Escape closes it and nothing is chosen', said.has === false && (await app.locator('#pick').isHidden()), JSON.stringify(said));
await choose(app, '#pick', notes);
said = await out(app, 'pick');
check('a refusal is said in Arabic', /مو صورة/.test(said.error || ''), said.error);
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'en' } }); });

// removeImage, then removing the app.
await app.reload(); await out(app, 'load');
await sandbox(app).locator('#remove').click();
said = await out(app, 'remove');
await app.reload();
const after = await out(app, 'load');
check('gone after removeImage, and still gone after a reload', said.has === false && after.has === false && !(await kept())['start-page'].includes('background'), JSON.stringify(await kept()));
await panel.evaluate(async () => {
  const { removeApp } = await import('../dist/apps/index.js');
  const { createChromeStore } = await import('../dist/adapters/index.js');
  await removeApp(createChromeStore(), 'start-page');
});
const left = await kept();
check('removing the app removes every picture it kept, and no other app\'s', left['start-page'].length === 0 && left['other-page'].join() === 'background', JSON.stringify(left));
await app.close(); await other.close().catch(() => {});

// ---------------------------------------------------------------- Fast
await panel.reload(); await sleep(600);
await panel.locator('[data-view="agent"]').first().click().catch(() => {});
const home = watch(await context.newPage(), 'home');
await home.goto(ext('apps/home.html'));
let builder = watch(await context.newPage(), 'builder');
await builder.goto(ext('apps/builder.html?ask=create'));
const talk = (page) => page.frameLocator('#panel');
const pressed = (locator) => locator.getAttribute('aria-pressed');
await until(() => talk(builder).locator('#quick').isVisible(), 8000);
check('with Claude Code chosen, the home page shows the Fast switch', (await home.locator('#quick').isVisible()) && (await home.locator('#quick').innerText()) === 'Fast' && /thinking less/.test(await home.locator('#quick').getAttribute('title')));
check('and so does the builder', await talk(builder).locator('#quick').isVisible());
check('both start off, like the panel\'s', (await pressed(home.locator('#quick'))) === 'false' && (await pressed(talk(builder).locator('#quick'))) === 'false' && (await pressed(panel.locator('#quick'))) === 'false');

await panel.locator('#quick').click();
await until(async () => (await pressed(home.locator('#quick'))) === 'true' && (await pressed(talk(builder).locator('#quick'))) === 'true', 4000);
check('turned on in the panel, it turns on in the home page and the builder without a reload', (await pressed(home.locator('#quick'))) === 'true' && (await pressed(talk(builder).locator('#quick'))) === 'true');
await home.locator('#quick').click();
await until(async () => (await pressed(panel.locator('#quick'))) === 'false', 4000);
check('turned off in the home page, it turns off in the panel and the builder', (await pressed(panel.locator('#quick'))) === 'false' && (await pressed(talk(builder).locator('#quick'))) === 'false' && (await panel.evaluate(() => chrome.storage.local.get('agent.quick')))['agent.quick'] === false);
await builder.close();

// A request started from the home page, Fast on.
const finished = (page) => until(async () => /wait:/.test(await talk(page).locator('#transcript').innerText()), 30000);
await home.locator('#quick').click();
await until(async () => (await pressed(panel.locator('#quick'))) === 'true', 4000);
let before = starts().length;
await home.fill('#want', 'TOOL wait {"seconds":1}');
await home.locator('#go').click();
await home.waitForURL(/builder\.html/);
await finished(home);
let fresh = starts().slice(before);
check('a request from the home page, Fast on, starts Claude Code with --effort low', fresh.length === 1 && effortOf(fresh[0]) === 'low', fresh.map((args) => `effort ${effortOf(args)}`).join(', ') || 'no start');
check('on the same model: no --model is passed', fresh.length === 1 && !fresh[0].includes('--model'));
check('the builder it became shows Fast on', (await pressed(talk(home).locator('#quick'))) === 'true');

// Off in the panel; the next request in that builder is back to normal.
await panel.locator('#quick').click();
await until(async () => (await pressed(talk(home).locator('#quick'))) === 'false', 4000);
before = starts().length;
const sayInBuilder = async (page, text) => {
  await talk(page).locator('#transcript').evaluate((el) => { el.dataset.mark = String(el.innerText.length); });
  await talk(page).locator('#input').fill(text);
  await talk(page).locator('#input').press('Enter');
  await until(async () => talk(page).locator('#transcript').evaluate((el) => /wait:/.test(el.innerText.slice(Number(el.dataset.mark)))), 30000);
};
await sayInBuilder(home, 'TOOL wait {"seconds":1}');
fresh = starts().slice(before);
check('turned off in the panel, the next request in the builder starts without --effort', fresh.length === 1 && effortOf(fresh[0]) === 'none' && fresh[0].includes('--resume'), fresh.map((args) => `effort ${effortOf(args)}${args.includes('--resume') ? ', same conversation' : ''}`).join('; ') || 'no start');

// On with the builder's own switch.
await talk(home).locator('#quick').click();
await until(async () => (await pressed(panel.locator('#quick'))) === 'true', 4000);
before = starts().length;
await sayInBuilder(home, 'TOOL wait {"seconds":1}');
fresh = starts().slice(before);
check('turned on in the builder, its next request starts with --effort low, and the panel follows', fresh.length === 1 && effortOf(fresh[0]) === 'low' && (await pressed(panel.locator('#quick'))) === 'true', fresh.map((args) => `effort ${effortOf(args)}`).join(', ') || 'no start');

// A builder opened with the request already in its address (Customize, Remix and the home page do this).
builder = watch(await context.newPage(), 'builder');
before = starts().length;
await builder.goto(ext(`apps/builder.html?${new URLSearchParams({ ask: 'create', say: 'TOOL wait {"seconds":1}', send: '1' })}`));
await finished(builder);
fresh = starts().slice(before);
check('a builder that sends its request as it opens carries Fast too', fresh.length === 1 && effortOf(fresh[0]) === 'low', fresh.map((args) => `effort ${effortOf(args)}`).join(', ') || 'no start');
const runs = await panel.evaluate(async () => Object.values(await chrome.storage.local.get(null)).flat().filter((entry) => entry && typeof entry === 'object' && 'request' in entry && 'steps' in entry).map((run) => !!run.quick));
check('the build log marks which of these requests were Fast', runs.length >= 4 && runs.filter(Boolean).length === runs.length - 1, runs.join(','));

// Another agent chosen: the switch is not offered.
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, provider: 'anthropic', providers: { anthropic: { apiKey: 'test-key', model: 'claude-sonnet-5-6' } } } }); });
await builder.reload();
await home.goto(ext('apps/home.html'));
await until(() => talk(builder).locator('#model').isVisible(), 8000); await sleep(500);
check('with another agent chosen, the home page hides the switch', await home.locator('#quick').isHidden());
check('and so does the builder', await talk(builder).locator('#quick').isHidden());
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, provider: 'claudecode' } }); });
await until(() => home.locator('#quick').isVisible(), 4000);
check('choosing Claude Code again brings it back in the home page without a reload', await home.locator('#quick').isVisible());
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); });
await home.reload(); await until(() => home.locator('#quick').isVisible(), 4000);
check('in Arabic the home page\'s switch says سريع', (await home.locator('#quick').innerText()) === 'سريع' && (await home.evaluate(() => document.documentElement.dir)) === 'rtl');
await home.setViewportSize({ width: 360, height: 800 });
check('at 360px wide the home page does not scroll sideways', await home.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill();
print(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
