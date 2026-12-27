// A browser check with no model: a site changes under a saved source and a saved job, and nobody is left with an empty list.
//   NODE_PATH=$(npm root -g) node tests/browser/drift.mjs        (OA_SHOTS=folder keeps pictures of the panel)
// The test serves its own site, https://shop.test, and changes it half way through. Real sites are not used.
// Proven: a healthy source learns its shape; a harmless change passes quietly; a breaking one marks the
// source stale on the second run; the app's reading says so; the panel shows the mark, and Repair starts
// a conversation with the request; a repaired source is healthy again; a data source falls back to the
// drawn page; a saved job goes the same way; the log export holds the health; Arabic reads right to left.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import https from 'node:https';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28600 + Math.floor(Math.random() * 40), WEB = PORT + 50;
const SHOTS = process.env.OA_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = mkdtempSync(path.join(tmpdir(), 'oa-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=shop.test', '-addext', 'subjectAltName=DNS:shop.test', '-keyout', `${keys}/k.pem`, '-out', `${keys}/c.pem`], { stdio: 'ignore' });

// ---- the stand-in site: orders drawn on the page, stock loaded as data, and one post with a button
const now = { orders: 'first', stock: 'first', button: 'Like' };
let presses = 0;
const ORDERS = {
  first: { count: 10, row: (n) => `<li class="order"><b class="who">Customer ${n}</b> <i class="total">${n * 10} SAR</i></li>` },
  // Harmless: two more orders, and a badge nobody asked for.
  badge: { count: 12, row: (n) => `<li class="order"><b class="who">Customer ${n}</b> <i class="total">${n * 10} SAR</i> <em class="badge">new</em></li>` },
  // Breaking: the total moved to another element.
  moved: { count: 12, row: (n) => `<li class="order"><b class="who">Customer ${n}</b> <span class="amount">${n * 10} SAR</span></li>` },
};
const site = https.createServer({ key: readFileSync(`${keys}/k.pem`), cert: readFileSync(`${keys}/c.pem`) }, (req, res) => {
  const { pathname } = new URL(req.url, 'https://shop.test');
  if (req.method === 'POST') { presses += 1; return res.end('ok'); }
  if (pathname === '/api/stock') {
    const items = Array.from({ length: 9 }, (_, i) => ({ name: `Item ${i + 1}`, [now.stock === 'first' ? 'left' : 'remaining']: i + 1 }));
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ items }));
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  const page = (body) => res.end(`<!doctype html><title>Shop</title><h1>Shop</h1>${body}`);
  if (pathname === '/orders') { const { count, row } = ORDERS[now.orders]; return page(`<ul>${Array.from({ length: count }, (_, i) => row(i + 1)).join('')}</ul>`); }
  if (pathname === '/stock') return page(`<div id="s"></div><script>fetch('/api/stock').then((r) => r.json()).then(({ items }) => { document.getElementById('s').innerHTML = items.map((i) => '<p class="item"><b>' + i.name + '</b> <i>' + (i.left ?? i.remaining) + '</i></p>').join(''); });</script>`);
  if (pathname === '/post') return page(`<button onclick="fetch('/press', { method: 'POST' })">${now.button}</button>`);
  return page('');
}).listen(WEB);

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-drift-')), { headless: false, ignoreHTTPSErrors: true, viewport: { width: 420, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP *.test:443 127.0.0.1:${WEB}`] });
context.setDefaultTimeout(8000);
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);

const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 420) : ''}`); };
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 200; i++) { if (await fn()) return true; await sleep(200); } return false; };
const view = (name) => panel.locator(`.tab[data-view="${name}"]`).click();
const said = () => panel.locator('#transcript').innerText();
const marks = async () => ((await said()).match(/PID \d+ /g) || []).length;
const tool = async (name, args = {}) => {
  await panel.bringToFront(); await view('agent');
  const before = await marks();
  await panel.fill('#input', `TOOL ${name} ${JSON.stringify(args)}`);
  await panel.locator('#send').click();
  if (!(await until(async () => (await marks()) > before, 60000))) return `NO ANSWER to ${name}`;
  await sleep(200);
  const text = await said();
  return text.slice(text.lastIndexOf('PID '));
};
const stored = (key) => panel.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const health = async (source) => (await stored('adapters.health'))?.[source] ?? {};
const shot = async (name) => { if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

// 1. A healthy source learns what it looks like, and is held to it only after that.
const orders = (total) => ({
  id: 'shop.orders', version: 1, title: 'Shop orders', site: 'shop.test', kind: 'read', source: { url: 'https://shop.test/orders', timeoutMs: 3000 },
  extract: { items: 'li.order', fields: { who: { sel: '.who' }, total: { sel: total } } },
  contract: { minItems: 1, fields: { who: { type: 'string' }, total: { type: 'string' } } },
});
let out = await tool('save_adapter', { spec: orders('.total') });
for (let i = 0; i < 6 && ((await health('shop.orders')).shape?.runs ?? 0) < 3; i++) out = await tool('run_adapter', { id: 'shop.orders' });
let h = await health('shop.orders');
check('a healthy source learns its shape over its first good runs', h.shape?.runs === 3 && h.shape.items.typical === 10 && h.shape.fields.who?.present === 1 && h.shape.fields.total?.kind === 'number' && !h.staleSince, JSON.stringify(h.shape));

// The app that reads it.
const html = `<body><h1>Orders</h1><button id="go">Read</button><p id="out"></p><script>
document.getElementById('go').addEventListener('click', async () => { const o = document.getElementById('out'); o.textContent = ''; const r = await oa.adapters.run('shop.orders'); o.textContent = JSON.stringify({ ok: r.ok, n: r.items.length, problem: r.problem || '' }); });
</script></body>`;
await tool('save_app', { app: { id: 'orders-app', name: 'Orders app', description: 'Shows orders.', permissions: { adapters: ['shop.orders'] }, html } });
const app = context.pages().find((p) => p.url().includes('apps/host.html')) ?? (await context.waitForEvent('page'));
app.on('pageerror', (e) => errors.push('app ' + e));
await app.bringToFront(); await sleep(500);
if (await app.locator('#allow').isVisible()) await app.locator('#allow').click();
const frame = app.frameLocator('#frame');
const appReads = async () => {
  await app.bringToFront(); await frame.locator('#go').click();
  await until(async () => (await frame.locator('#out').innerText()).startsWith('{'), 30000);
  return JSON.parse((await frame.locator('#out').innerText()) || '{}');
};

// 2. A harmless change: two more orders and a new badge.
now.orders = 'badge';
let reading = await appReads();
h = await health('shop.orders');
check('a harmless change passes quietly, and the shape follows it', reading.ok && reading.n === 12 && reading.problem === '' && !h.staleSince && !h.breaks && h.shape.runs === 4 && h.shape.items.typical > 10, `${JSON.stringify(reading)} ${JSON.stringify(h.shape)}`);
await panel.bringToFront(); await view('apps'); await sleep(600);
check('nothing asks for repair while the source is healthy', (await panel.locator('[data-stale], [data-mark="stale"]').count()) === 0);

// 3. A breaking change: the total is gone.
now.orders = 'moved';
reading = await appReads(); h = await health('shop.orders');
check('one breaking run is kept in mind, not announced', h.breaks === 1 && !h.staleSince && !/needs repairing/.test(reading.problem), `${JSON.stringify(reading)} breaks ${h.breaks}`);
reading = await appReads(); h = await health('shop.orders');
check('the second in a row marks the source stale and names the field', h.breaks === 2 && Boolean(h.staleSince) && h.drift?.gone?.join() === 'total', JSON.stringify(h.drift));
check('the app is told in a sentence, not with an empty list', reading.problem === 'shop.test changed its page; this source needs repairing.', JSON.stringify(reading));
out = await tool('list_adapters');
check('list_adapters tells the agent what needs repair', /NEEDS REPAIR/.test(out) && /total/.test(out), out);
out = await tool('run_adapter', { id: 'shop.orders' });
check('run_adapter tells the agent what drifted', /total/.test(out) && /repair/i.test(out), out);

// 4. A data source whose answer renamed a field: read from the drawn page meanwhile, and it says so.
const stock = { id: 'shop.stock', version: 1, title: 'Shop stock', site: 'shop.test', kind: 'read', source: { url: 'https://shop.test/stock', timeoutMs: 3000 }, data: { match: '/api/stock', items: 'items', fields: { name: 'name', left: 'left' } }, drawn: { items: 'p.item', fields: { name: { sel: 'b' }, left: { sel: 'i' } } }, contract: { minItems: 1, fields: { name: { type: 'string' }, left: { type: 'string' } } } };
out = await tool('save_adapter', { spec: stock });
for (let i = 0; i < 6 && ((await health('shop.stock')).shape?.runs ?? 0) < 3; i++) out = await tool('run_adapter', { id: 'shop.stock' });
now.stock = 'renamed';
await tool('run_adapter', { id: 'shop.stock' });
out = await tool('run_adapter', { id: 'shop.stock' });
h = await health('shop.stock');
const last = (await stored('adapters.results'))?.['shop.stock'];
check('a stale data source is read from the drawn page, and says it was', Boolean(h.staleSince) && h.readsPage === true && /page/.test(out) && last?.items?.length === 9 && last.items[4].left === '5', `${out} ${JSON.stringify(last?.items?.[4])}`);

// 5. A saved job whose button was renamed.
await tool('write_job', { id: 'like-post', name: 'Like the post', steps: [{ tool: 'navigate', url: 'https://shop.test/post' }, { tool: 'click', target: { tag: 'button', label: 'Like' }, says: 'Press Like' }] });
await tool('dry_run_job', { id: 'like-post' });
out = await tool('run_job', { id: 'like-post' });
const job = async () => ((await stored('jobs.saved')) ?? []).find((one) => one.id === 'like-post');
await until(() => presses === 1, 3000);
check('the saved job works while its button is there', presses === 1 && !(await job()).health?.staleSince, out);
now.button = 'Applaud';
await tool('run_job', { id: 'like-post' });
const once = await job();
out = await tool('run_job', { id: 'like-post' });
const twice = await job();
check('a job is stale after its step finds nothing twice in a row, and says which step', !once.health?.staleSince && Boolean(twice.health?.staleSince) && twice.health.missing?.step === 2 && /NEEDS REPAIR/.test(out) && presses === 1, `${JSON.stringify(twice.health)} ${out}`);

// 6. What the person sees, and the way back.
await view('apps');
const row = panel.locator('.repair-row[data-stale="shop.orders"]');
await row.waitFor();
check('the Apps tab lists the sources that need repair, and marks the app and the job', (await panel.locator('.repair-row').count()) === 2 && (await panel.locator('[data-mark="stale"]').count()) === 2, await row.innerText());
await shot('apps-en');
await view('feed'); await sleep(500);
check('the feed says it beside the source', /needs repairing/.test(await panel.locator('[data-source="shop.orders"] [data-stale]').innerText()));
const file = await panel.evaluate(async () => { const log = await import(chrome.runtime.getURL('dist/log/index.js')); const store = (await import(chrome.runtime.getURL('dist/adapters/index.js'))).createChromeStore(); return log.exportLog(store, {}); });
check('the build log export holds the health of sources and jobs', file.health?.sources?.find((s) => s.id === 'shop.orders')?.state === 'stale' && file.health.jobs.find((j) => j.id === 'like-post')?.state === 'stale', JSON.stringify(file.health?.jobs));

const setLanguage = async (language) => { await panel.evaluate(async (lang) => { const { config } = await chrome.storage.local.get('config'); await chrome.storage.local.set({ config: { ...config, language: lang } }); }, language); await panel.reload(); await sleep(600); await panel.bringToFront(); await view('apps'); await row.waitFor(); };
await setLanguage('ar');
const box = await row.boundingBox(), button = await row.locator('[data-action="repair"]').boundingBox();
check('in Arabic it reads right to left, with the button on the left', (await panel.evaluate(() => document.documentElement.dir)) === 'rtl' && /يحتاج إصلاح/.test(await row.innerText()) && button.x + button.width / 2 < box.x + box.width / 2, await row.innerText());
check('and nothing is wider than the panel', await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await shot('apps-ar');
await setLanguage('en');

const asked = async (words) => { await until(async () => words.test(await said()), 8000); return said(); };
const sessions = () => panel.locator('#sessions > *').count();
const before = await sessions();
await row.locator('[data-action="repair"]').click();
let talk = await asked(/Repair my source/);
check('Repair starts a conversation of its own with the ready request', /Repair my source shop\.orders for shop\.test: it last worked on .+; these fields went missing: total/.test(talk) && !/PID/.test(talk) && (await sessions()) > before, talk);
await until(() => panel.locator('#stop').isHidden(), 30000);

// 7. The agent saves the source again with the new place of the total.
out = await tool('save_adapter', { spec: { ...orders('.amount'), version: 2 } });
out = await tool('run_adapter', { id: 'shop.orders' });
h = await health('shop.orders');
reading = await appReads();
check('a repaired source is healthy again, and the app no longer complains', !h.staleSince && !h.breaks && reading.ok && reading.n === 12 && reading.problem === '', `${JSON.stringify(reading)} ${JSON.stringify(h)}`);
await panel.bringToFront(); await view('apps');
check('its mark is gone from the panel', await until(async () => (await row.count()) === 0, 5000));

const jobRepair = panel.locator('[data-group="jobs"] [data-action="repair"]');
await jobRepair.click();
talk = await asked(/Repair my saved job/);
check('the job has the same Repair path', /Repair my saved job like-post for shop\.test: .*step 2 no longer finds/.test(talk), talk);
await until(() => panel.locator('#stop').isHidden(), 30000);
await tool('write_job', { id: 'like-post', name: 'Like the post', steps: [{ tool: 'navigate', url: 'https://shop.test/post' }, { tool: 'click', target: { tag: 'button', label: 'Applaud' }, says: 'Press Applaud' }] });
await tool('dry_run_job', { id: 'like-post' });
check('a job rewritten and dry-run is healthy again, with nothing pressed', !(await job()).health?.staleSince && presses === 1, JSON.stringify((await job()).health));

check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
