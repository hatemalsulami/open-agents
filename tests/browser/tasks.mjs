// A browser check, and the pattern for new ones: start the connector with a stand-in for Claude Code,
// load the extension in Chromium, drive the panel, print PASS/FAIL lines.
//   NODE_PATH=$(npm root -g) node tests/browser/tasks.mjs
// Set REAL=/path/to/claude to run the last part with a real Claude Code instead of the stand-in.
// The task list: several tasks at once, three at a time, each in a tab of its own, on one board.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28300 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const REAL = process.env.REAL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const site = http.createServer((req, res) => {
  const n = req.url.replace(/\D/g, '') || '0';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>Page ${n}</title><h1>Page ${n}</h1><p>Page ${n} has ${Number(n) * 7 + 3} orders waiting.</p>`);
}).listen(WEB);
const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, ...(REAL ? {} : { HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')) }), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: REAL || path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const profile = mkdtempSync(path.join(tmpdir(), 'oa-tasks-'));
const launch = () => chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 420, height: 1100 }, deviceScaleFactor: 2, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
let context = await launch();
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const mine = await context.newPage(); await mine.goto(`http://127.0.0.1:${WEB}/99`);
let panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);
await mine.bringToFront(); // the tab the person is "using"
const results = []; const check = (name, ok, note = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).slice(0, 320) : ''}`); };
const states = () => panel.locator('#tasks-list .task').evaluateAll((rows) => rows.map((r) => r.className.replace('task ', '')));
const until = async (fn, ms = 60000) => { for (let i = 0; i < ms / 250; i++) { if (await fn()) return true; await sleep(250); } return false; };

await panel.locator('[data-view="tasks"]').first().click();
check('a Tasks tab, empty to begin with', /No tasks yet/.test(await panel.locator('#tasks-tally').innerText()) && (await panel.locator('#tasks-actions').isHidden()));
if (!REAL) {
  const lines = [1, 2, 3, 4].map((n) => `http://127.0.0.1:${WEB}/${n}`);
  await panel.fill('#tasks-input', `- ${lines[0]}\n\n2. ${lines[1]}\n${lines[2]}\n${lines[2]}\n${lines[3]}\nTOOL wait {"seconds":30}`);
  await panel.locator('#tasks-form button').click();
  await until(async () => (await states()).filter((s) => s === 'working').length === 3, 8000);
  let s = await states();
  check('five tasks from six lines: three working, two waiting their turn', s.length === 5 && s.filter((x) => x === 'working').length === 3 && s.filter((x) => x === 'queued').length === 2, s.join(','));
  check('the tally says so', /3 working · 2 waiting/.test(await panel.locator('#tasks-tally').innerText()), await panel.locator('#tasks-tally').innerText());
  check('a waiting task can be skipped, a working one stopped', (await panel.locator('.task.queued button').first().innerText()) === 'Skip' && (await panel.locator('.task.working button', { hasText: 'Stop' }).count()) === 3);
  await until(async () => (await states()).filter((x) => x === 'done').length === 5, 60000);
  s = await states();
  check('all five finish: the waiting ones took their turn', s.length === 5 && s.every((x) => x === 'done'), s.join(','));
  const said = await panel.locator('.task.done .task-said').allInnerTexts();
  check('each row shows what its agent said', said.length === 5 && said.every((t) => t.length > 10), said.map((t) => t.slice(0, 40)).join(' | '));
  const tabs = await panel.evaluate(() => chrome.tabs.query({}).then((all) => all.map((t) => t.url)));
  check('each task worked in a tab of its own', [1, 2, 3, 4].every((n) => tabs.includes(`http://127.0.0.1:${WEB}/${n}`)), tabs.filter((u) => u.startsWith('http')).join(' '));
  check('the tab the person was using was left alone', mine.url() === `http://127.0.0.1:${WEB}/99`, mine.url());
  await panel.locator('.task.done button', { hasText: 'Open' }).first().click(); await sleep(600);
  check('Open shows that task\'s conversation in the Agent tab', (await panel.locator('#view-agent').isVisible()) && /127\.0\.0\.1|wait/.test(await panel.locator('#transcript').innerText()));
  // Skipping a waiting task and stopping all. These tasks never finish by themselves, however slow the machine is.
  await panel.locator('[data-view="tasks"]').first().click();
  await panel.fill('#tasks-input', Array.from({ length: 5 }, (_, i) => `HOLD ${i + 1}`).join('\n'));
  await panel.locator('#tasks-form button').click();
  await until(async () => (await states()).filter((x) => x === 'working').length === 3, 8000);
  s = await states();
  check('working tasks are listed before waiting and finished ones', s.slice(0, 3).every((x) => x === 'working') && s[3] === 'queued' && s.at(-1) === 'done', s.join(','));
  await panel.locator('.task.queued button', { hasText: 'Skip' }).first().click();
  await until(async () => (await states()).includes('stopped'), 15000);
  s = await states();
  check('Skip takes a waiting task out of the line', s.filter((x) => x === 'queued').length === 1 && s.filter((x) => x === 'stopped').length === 1, s.join(','));
  await panel.locator('.task.working button', { hasText: 'Stop' }).first().click();
  await until(async () => (await states()).filter((x) => x === 'stopped').length === 2 && !(await states()).includes('queued'), 15000);
  s = await states();
  check('Stop ends a working task, and the one waiting takes its place', s.filter((x) => x === 'stopped').length === 2 && s.filter((x) => x === 'working').length === 3 && !s.includes('queued'), s.join(','));
  await panel.locator('#tasks-stop-all').click();
  await until(async () => !(await states()).some((x) => x === 'working' || x === 'queued'), 20000);
  s = await states();
  check('Stop all ends the working ones and skips the waiting ones', !s.includes('working') && !s.includes('queued') && s.filter((x) => x === 'stopped').length === 5, s.join(','));
  await context.close(); context = await launch();
  panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e)); await panel.goto(`chrome-extension://${id}/panel/index.html`); await panel.locator('[data-view="tasks"]').first().click(); await sleep(900);
  s = await states();
  check('the board is still there after the browser restarts', s.length === 10 && s.filter((x) => x === 'done').length === 5 && s.filter((x) => x === 'stopped').length === 5, s.join(','));
  await panel.locator('#tasks-clear').click(); await sleep(500);
  check('Clear finished empties the board', (await states()).length === 0 && /No tasks yet/.test(await panel.locator('#tasks-tally').innerText()));
  // Stopped in the same moment as they were given: none of them has a run to stop yet.
  await panel.evaluate(() => { const port = chrome.runtime.connect({ name: 'panel' }); port.postMessage({ type: 'tasks_start', texts: ['HOLD a', 'HOLD b', 'HOLD c', 'HOLD d'] }); port.postMessage({ type: 'tasks_stop' }); });
  await until(async () => (await states()).length === 4 && (await states()).every((x) => x === 'stopped'), 12000);
  s = await states();
  check('Stop all pressed before the tasks have got going stops them too', s.length === 4 && s.every((x) => x === 'stopped'), s.join(','));
  // A little later: the connector has been asked to start them and has not answered yet.
  for (const ms of [40, 120, 250, 500]) {
    await panel.evaluate((ms) => new Promise((resolve) => { const port = chrome.runtime.connect({ name: 'panel' }); port.postMessage({ type: 'tasks_clear' }); port.postMessage({ type: 'tasks_start', texts: ['HOLD a', 'HOLD b', 'HOLD c'] }); setTimeout(() => { port.postMessage({ type: 'tasks_stop' }); resolve(); }, ms); }), ms);
    await until(async () => (await states()).length === 3 && (await states()).every((x) => x === 'stopped'), 8000);
    s = await states();
    check(`and ${ms} ms after they were given`, s.length === 3 && s.every((x) => x === 'stopped'), s.join(','));
  }
  await panel.evaluate(() => { const port = chrome.runtime.connect({ name: 'panel' }); port.postMessage({ type: 'tasks_stop' }); port.postMessage({ type: 'tasks_clear' }); }); await sleep(500);
  await panel.locator('[data-view="agent"]').first().click(); await sleep(400);
  check('and keeps the conversations', (await panel.locator('#sessions .session').count()) >= 10, await panel.locator('#sessions .session').count());
  await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); }); await panel.reload(); await panel.locator('[data-view="tasks"]').first().click(); await sleep(500);
  check('in Arabic: right to left, المهام, ابدأ', (await panel.evaluate(() => document.documentElement.dir)) === 'rtl' && (await panel.locator('[data-view="tasks"]').first().innerText()) === 'المهام' && (await panel.locator('#tasks-form button').innerText()) === 'ابدأ' && /ما فيه مهام/.test(await panel.locator('#tasks-tally').innerText()));
} else {
  const t0 = Date.now();
  await panel.fill('#tasks-input', [1, 2, 3, 4].map((n) => `Open http://127.0.0.1:${WEB}/${n} and tell me how many orders are waiting there. Answer with the number only.`).join('\n'));
  await panel.locator('#tasks-form button').click();
  await until(async () => (await states()).length === 4 && (await states()).every((x) => x === 'done' || x === 'failed'), 400000);
  const all = Date.now() - t0;
  const said = await panel.locator('.task .task-said').allInnerTexts();
  check('real agent: four tasks, each answers with its own page\'s number', [10, 17, 24, 31].every((n) => said.some((t) => t.includes(String(n)))), `${(all / 1000).toFixed(0)} s for all four | ${said.map((t) => t.slice(0, 30)).join(' | ')} | ${(await states()).join(',')}`);
  check('the tab the person was using was left alone', mine.url() === `http://127.0.0.1:${WEB}/99`);
}
check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(0);
