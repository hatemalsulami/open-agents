// A browser check with no model: a source that reads a site's own data keeps the drawn page to fall back on.
//   NODE_PATH=$(npm root -g) node tests/browser/drawn-fallback.mjs        (OA_SHOTS=folder keeps pictures of the panel)
// The test serves its own dashboard, https://desk.test: it loads 60 orders from a JSON address that wants an
// Authorization header and draws 15 of them with fewer columns; half way through the address is renamed.
// Real sites are not used. Proven: suggest_adapter hands over the data with a matched drawn part; a save
// without it is taken and offered it; the source reads 60 with every field; once the address has moved it
// shows the 15 drawn, with the fields the page has and a plain sentence, and Repair is still offered; a
// source from before learns its fallback on a healthy run, once; Arabic reads right to left.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import https from 'node:https';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28800 + Math.floor(Math.random() * 40), WEB = PORT + 50;
const SHOTS = process.env.OA_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = mkdtempSync(path.join(tmpdir(), 'oa-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=desk.test', '-addext', 'subjectAltName=DNS:desk.test', '-keyout', `${keys}/k.pem`, '-out', `${keys}/c.pem`], { stdio: 'ignore' });

// ---- the stand-in dashboard
const TOKEN = 'Bearer secret-token-77';
const now = { address: '/api/v2/orders' };
const seen = { refused: 0, visits: 0 };
const CITIES = ['Riyadh', 'Jeddah', 'Dammam'];
const ORDERS = Array.from({ length: 60 }, (_, i) => ({
  id: 900100 + i, reference_id: 1001 + i, customer: { name: `Customer ${i + 1}`, mobile: `05000000${String(i).padStart(2, '0')}`, city: CITIES[i % 3] },
  total: { amount: 1210.5 + i, currency: 'SAR' }, status: { name: i % 4 ? 'New' : 'Paid' }, payment_method: i % 2 ? 'mada' : 'visa', created_at: `2026-12-${String((i % 27) + 1).padStart(2, '0')} 10:00:00`,
}));
const site = https.createServer({ key: readFileSync(`${keys}/k.pem`), cert: readFileSync(`${keys}/c.pem`) }, (req, res) => {
  const { pathname } = new URL(req.url, 'https://desk.test');
  if (pathname.startsWith('/api/')) {
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== TOKEN) { seen.refused += 1; res.statusCode = 401; return res.end('{"error":"no token"}'); }
    if (pathname !== now.address) { res.statusCode = 404; return res.end('{"error":"gone"}'); }
    return res.end(JSON.stringify({ data: ORDERS }));
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (!pathname.startsWith('/orders')) return res.end('<!doctype html><title>Desk</title>');
  seen.visits += 1;
  // Drawn a moment after the data is in, as real dashboards do.
  return res.end(`<!doctype html><title>Desk orders</title><nav><ul><li class="menu"><a href="/a">Orders</a></li><li class="menu"><a href="/b">Products</a></li><li class="menu"><a href="/c">Customers</a></li></ul></nav>
<h1>Orders</h1><div class="tiles"><div class="tile"><b>60</b> orders today</div><div class="tile"><b>12</b> to be sent</div><div class="tile"><b>3</b> returned back</div></div>
<table class="orders"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody></tbody></table><script>
fetch('${now.address}', { headers: { Authorization: '${TOKEN}' } }).then((r) => r.json()).then(({ data }) => setTimeout(() => {
  document.querySelector('tbody').innerHTML = data.slice(0, 15).map((o) => '<tr class="order"><td>#' + o.reference_id + '</td><td>' + o.customer.name + '</td><td>' + o.total.amount.toLocaleString('en', { minimumFractionDigits: 2 }) + ' SAR</td><td><span class="state">' + o.status.name + '</span></td><td><button>View</button></td></tr>').join('');
}, 700));</script>`);
}).listen(WEB);

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-drawn-')), { headless: false, ignoreHTTPSErrors: true, viewport: { width: 420, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP *.test:443 127.0.0.1:${WEB}`] });
context.setDefaultTimeout(8000);
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);

const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note && !ok ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 2500) : ''}`); };
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 200; i++) { if (await fn()) return true; await sleep(200); } return false; };
const view = (name) => panel.locator(`.tab[data-view="${name}"]`).click();
const said = () => panel.locator('#transcript').innerText();
const marks = async () => ((await said()).match(/PID \d+ /g) || []).length;
/** Calls a tool as the agent does, and gives back the answer the agent got (the panel keeps its first 4,000 characters). */
const tool = async (name, args = {}) => {
  await panel.bringToFront(); await view('agent');
  const before = await marks();
  await panel.fill('#input', `TOOL ${name} ${JSON.stringify(args)}`);
  await panel.locator('#send').click();
  if (!(await until(async () => (await marks()) > before, 60000))) return `NO ANSWER to ${name}`;
  await sleep(200);
  return panel.locator('details.step pre').last().evaluate((node) => node.textContent);
};
const stored = (key) => panel.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const health = async (source) => (await stored('adapters.health'))?.[source] ?? {};
const saved = async (source) => (await stored('adapters.user'))?.[source];
const lastRun = async (source) => (await stored('adapters.results'))?.[source];
const shot = async (name) => { if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

// 1. The agent looks at the page once.
await tool('navigate', { url: 'https://desk.test/orders' });
let out = await tool('suggest_adapter');
const line = out.split('\n').find((text) => text.includes('spec: {') && text.includes('"data":'));
const offered = line ? JSON.parse(line.slice(line.indexOf('{'))) : {};
const drawnFields = offered.drawn?.fields ?? {};
check('suggest_adapter gives the data list with the matched drawn list beside it', offered.data?.match.includes('orders') && /tr/.test(offered.drawn?.items) && ['reference_id', 'customer_name', 'total_amount', 'status_name'].every((name) => name in drawnFields), out);
check('fields the page does not draw are named and left out', /not on the page: .*customer_mobile/.test(out) && !['id', 'customer_mobile', 'customer_city', 'payment_method', 'created_at'].some((name) => name in drawnFields), out);
check('the field its contract requires is one the page shows', Object.keys(offered.contract?.fields ?? {}).every((name) => name in drawnFields), JSON.stringify(offered.contract));
check('no value and no token is kept from the look', !/secret-token|Customer \d/.test(JSON.stringify([await panel.evaluate(() => chrome.storage.session.get('adapters.drawnSeen')), await saved('desk.orders')])));

// 2. A save without the drawn part is taken, and told about it, in the agent's own field names.
const fields = { number: 'reference_id', customer: 'customer.name', mobile: 'customer.mobile', city: 'customer.city', total: 'total.amount', status: 'status.name', payment: 'payment_method' };
const spec = { ...offered, id: 'desk.orders', title: 'Desk orders', source: { url: 'https://desk.test/orders', timeoutMs: 3000 }, data: { ...offered.data, fields }, contract: { minItems: 3, fields: { number: { type: 'string' }, customer: { type: 'string' } } } };
delete spec.drawn;
out = await tool('save_adapter', { spec });
const given = out.includes('"drawn": {') ? JSON.parse(out.slice(out.indexOf('"drawn": ') + 9, out.lastIndexOf('}') + 1)) : {};
check('a data source saved without "drawn" is taken, and offered the matched one', /Saved adapter "desk\.orders"/.test(out) && Object.keys(given.fields ?? {}).sort().join() === 'customer,number,status,total' && (await saved('desk.orders')) && !(await saved('desk.orders')).drawn, out);
out = await tool('save_adapter', { spec: { ...spec, drawn: { ...given, fields: { ...given.fields, nonsense: { sel: 'b' } } } } });
check('a drawn part is held to the usual rules', /refused/i.test(out) && /drawn\.fields\.nonsense/.test(out), out);
out = await tool('save_adapter', { spec: { ...spec, drawn: given } });
check('with it, it is saved', /keeps the drawn page to fall back on/.test(out) && (await saved('desk.orders')).drawn?.fields.number, out);

// 3. Healthy: all sixty, every field.
out = await tool('run_adapter', { id: 'desk.orders' });
let last = await lastRun('desk.orders');
check('the source reads all 60 with every field', last?.items.length === 60 && last.items.every((item) => Object.keys(fields).every((name) => item[name])) && last.items[59].mobile === '0500000059', `${last?.items.length} ${JSON.stringify(last?.items[0])}`);
check('run_adapter says it has a fallback', /fallback: the drawn page \(customer, number, status, total\)/.test(out), out);

// 4. A source from before this existed, and one whose required field the page does not show.
const old = { ...(await saved('desk.orders')), id: 'desk.old', title: 'Old orders', version: 3 }; delete old.drawn;
const quiet = { ...old, id: 'desk.quiet', title: 'Quiet orders' };
const blind = { ...old, id: 'desk.blind', title: 'Mobiles', contract: { minItems: 3, fields: { mobile: { type: 'string' } } } };
await panel.evaluate(async (added) => { const all = (await chrome.storage.local.get('adapters.user'))['adapters.user']; for (const one of added) all[one.id] = one; await chrome.storage.local.set({ 'adapters.user': all }); }, [old, quiet, blind]);
out = await tool('list_adapters');
check('list_adapters tells which sources have a fallback', /desk\.orders .*fallback: the drawn page \(/.test(out) && /desk\.old .*no fallback yet/.test(out) && !/youtube\.\S+ .*fallback/.test(out), out);
let visits = seen.visits;
const tabs = context.pages().length;
await tool('run_adapter', { id: 'desk.old' });
const learned = await saved('desk.old');
check('an old source learns its fallback on a healthy run, in the tab that run opened', learned.version === 3 && Object.keys(learned.drawn?.fields ?? {}).sort().join() === 'customer,number,status,total' && seen.visits === visits + 1 && context.pages().length === tabs, `${JSON.stringify(learned)} visits ${seen.visits - visits}`);
check('and still reads all 60', (await lastRun('desk.old'))?.items.length === 60);
// Apps and the feed read a source from their own page, with no agent about.
await panel.evaluate(async () => { const a = await import(chrome.runtime.getURL('dist/adapters/index.js')); const store = a.createChromeStore(); await a.runAdapter(await a.getAdapter(store, 'desk.quiet'), a.createChromeDriver(), { store }); });
check('it is learned as well when an app or the feed reads the source', Object.keys((await saved('desk.quiet')).drawn?.fields ?? {}).length === 4, JSON.stringify(await saved('desk.quiet')));
await tool('run_adapter', { id: 'desk.blind' });
const looked = (await health('desk.blind')).looked;
out = await tool('list_adapters');
check('when the page does not show what it requires, nothing is stored, and why is said', !(await saved('desk.blind')).drawn && looked?.missing?.join() === 'mobile' && /desk\.blind .*no fallback: its page does not show "mobile"/.test(out), `${JSON.stringify(looked)} ${out}`);

// The app that reads the first one.
const html = `<body><h1>Orders</h1><button id="go">Read</button><p id="out"></p><script>
document.getElementById('go').addEventListener('click', async () => { const o = document.getElementById('out'); o.textContent = ''; const r = await oa.adapters.run('desk.orders'); o.textContent = JSON.stringify({ ok: r.ok, n: r.items.length, first: r.items[0], problem: r.problem || '' }); });
</script></body>`;
await tool('save_app', { app: { id: 'orders-app', name: 'Orders app', description: 'Shows orders.', permissions: { adapters: ['desk.orders'] }, html } });
const app = context.pages().find((p) => p.url().includes('apps/host.html')) ?? (await context.waitForEvent('page'));
app.on('pageerror', (e) => errors.push('app ' + e));
await app.bringToFront(); await sleep(500);
if (await app.locator('#allow').isVisible()) await app.locator('#allow').click();
const frame = app.frameLocator('#frame');
const appReads = async () => {
  await app.bringToFront(); await frame.locator('#go').click();
  await until(async () => (await frame.locator('#out').innerText()).startsWith('{'), 40000);
  return JSON.parse((await frame.locator('#out').innerText()) || '{}');
};
let reading = await appReads();
check('the app gets the 60, with nothing to say', reading.ok && reading.n === 60 && reading.problem === '', JSON.stringify(reading));

// 5. The site renames the address its data comes from.
now.address = '/api/v3/sales';
out = await tool('run_adapter', { id: 'desk.orders' });
check('one bad run is not enough to give up on the data', !(await health('desk.orders')).staleSince && !(await health('desk.orders')).readsPage, out);
out = await tool('run_adapter', { id: 'desk.orders' });
let h = await health('desk.orders');
last = await lastRun('desk.orders');
check('on the second it is stale, and the reading is the 15 the page draws', Boolean(h.staleSince) && h.readsPage === true && h.pageItems === 15 && last.items.length === 15, `${JSON.stringify(h)} ${last.items.length}`);
check('with the fields the page has, and none made up', JSON.stringify(Object.entries(last.items[1]).sort()) === JSON.stringify([['customer', 'Customer 2'], ['number', '#1002'], ['status', 'New'], ['total', '1,211.50 SAR']]), JSON.stringify(last.items[1]));
check('the agent is told in plain words, and what is absent', /showing the 15 the page draws; the full list needs a repair/.test(out) && /not in these items: city, mobile, payment/.test(out), out);
reading = await appReads();
check('the app gets the 15 and the sentence', reading.ok && reading.n === 15 && !('mobile' in reading.first) && reading.problem === 'desk.test changed the data this source reads. Showing the 15 the page draws; the full list needs a repair.', JSON.stringify(reading));
out = await tool('list_adapters');
check('list_adapters says it needs repair and reads the page meanwhile', /desk\.orders .*NEEDS REPAIR.*drawn page meanwhile.*fallback/.test(out), out);
await tool('run_adapter', { id: 'desk.old' }); out = await tool('run_adapter', { id: 'desk.old' });
check('the learned fallback works the same', (await lastRun('desk.old')).items.length === 15 && /showing the 15/.test(out), out);

// 6. What the person sees.
await panel.bringToFront(); await view('apps');
const row = panel.locator('.repair-row[data-stale="desk.orders"]');
await row.waitFor();
check('Needs repair keeps offering Repair while the fallback is in use', (await row.locator('[data-action="repair"]').isVisible()) && /Showing the 15 the page draws; the full list needs a repair/.test(await row.innerText()) && /the data it read no longer comes/.test(await row.innerText()) && !/on the page any more/.test(await row.innerText()), await row.innerText());
await shot('fallback-en');
const setLanguage = async (language) => { await panel.evaluate(async (lang) => { const { config } = await chrome.storage.local.get('config'); await chrome.storage.local.set({ config: { ...config, language: lang } }); }, language); await panel.reload(); await sleep(600); await panel.bringToFront(); await view('apps'); await row.waitFor(); };
await setLanguage('ar');
const box = await row.boundingBox(), button = await row.locator('[data-action="repair"]').boundingBox();
check('in Arabic it reads right to left, with the button on the left', (await panel.evaluate(() => document.documentElement.dir)) === 'rtl' && /اللي ظاهر في الصفحة \(15\)، والقائمة الكاملة تحتاج إصلاح/.test(await row.innerText()) && button.x + button.width / 2 < box.x + box.width / 2, await row.innerText());
check('and nothing is wider than the panel', await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await shot('fallback-ar');
await setLanguage('en');
await row.locator('[data-action="repair"]').click();
check('Repair starts the conversation', await until(async () => /Repair my source desk\.orders for desk\.test/.test(await said()), 8000), await said());
await until(() => panel.locator('#stop').isHidden(), 30000);

// 7. Mended: the same source with the new address reads everything again.
out = await tool('save_adapter', { spec: { ...spec, version: 9, data: { ...spec.data, match: '/api/v3/sales' }, drawn: given } });
out = await tool('run_adapter', { id: 'desk.orders' });
h = await health('desk.orders');
check('a repaired source reads the 60 again and drops the sentence', (await lastRun('desk.orders')).items.length === 60 && !h.staleSince && !h.readsPage && !h.pageItems && !/NEEDS REPAIR/.test(out), `${JSON.stringify(h)} ${out}`);
check('the site was always asked the way its page asks', seen.refused === 0, seen.refused);
check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
