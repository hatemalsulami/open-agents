// Start without a terminal: Chromium itself starts the connector through native messaging.
//   NODE_PATH=$(npm root -g) node tests/browser/native-host.mjs
// Three parts run side by side, each with its own browser, port and home folder, because they wait for
// the half-minute alarm and for the idle rule for real. One alone: add its name (use, wrong or life).
import { createRequire } from 'node:module';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createUnframer, frame } from '../../dist/connector/index.js';
const SELF = fileURLToPath(import.meta.url), PARTS = ['use', 'wrong', 'life'], part = process.argv[2];
if (!part) {
  const codes = await Promise.all(PARTS.map((name) => new Promise((resolve) => {
    let out = ''; const child = spawn(process.execPath, [SELF, name], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => { out += c; }); child.stderr.on('data', (c) => { out += c; });
    child.on('close', (code) => { console.log(`=== ${name}\n${out}`); resolve(code); });
  })));
  console.log(codes.every((c) => c === 0) ? 'ALL PARTS PASS' : `FAILED: ${PARTS.filter((_, i) => codes[i] !== 0).join(', ')}`);
  process.exit(codes.every((c) => c === 0) ? 0 : 1);
}
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(SELF), '../..'), PORT = 28700 + PARTS.indexOf(part) * 30 + Math.floor(Math.random() * 30);
const SHOTS = process.env.SHOTS; // a folder for pictures of the Settings group
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await fn()) return true; return false; };
const home = fs.mkdtempSync(path.join(tmpdir(), 'oa-nh-home-')), profile = path.join(home, 'profile');
fs.mkdirSync(profile); fs.mkdirSync(path.join(home, 'elsewhere'));
const manifestFile = path.join(profile, 'NativeMessagingHosts/com.openagent.connector.json');
const LOG = path.join(home, '.openagent/connector.log'), LAUNCHER = path.join(home, '.openagent/native-host.sh');
const env = { ...process.env, HOME: home, OPENAGENT_PORT: String(PORT), OPENAGENT_IDLE_MINUTES: part === 'life' ? '0.4' : '10', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') };
const npm = (script, ...args) => execFileSync('npm', ['run', '--silent', script, '--', ...args], { cwd: EXT, env, encoding: 'utf8' });
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note !== '' ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 320) : ''}`); };

const answers = (host = '127.0.0.1') => new Promise((resolve) => { const r = http.get({ host, port: PORT, agent: false, timeout: 2000 }, (res) => { res.resume(); resolve(true); }); r.on('timeout', () => r.destroy()); r.on('error', () => resolve(false)); });
/** Processes of this check only: those living in its home folder. */
const processes = (script) => fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
  try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(script) && fs.readFileSync(`/proc/${p}/environ`, 'utf8').includes(`HOME=${home}\0`); } catch { return false; }
});

// Chromium gets nothing about the connector from this environment: what it needs must come from the launcher.
const bare = { HOME: path.join(home, 'elsewhere'), PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' };
const context = await chromium.launchPersistentContext(profile, { headless: false, env: bare, viewport: { width: 420, height: 1300 }, deviceScaleFactor: 2, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const openPanel = async () => { const page = await context.newPage(); page.on('pageerror', (e) => errors.push(String(e))); await page.goto(`chrome-extension://${id}/panel/index.html`); return page; };
let panel = await openPanel();
const settings = async () => { await panel.locator('[data-view="settings"]').first().click(); await sleep(900); };
const line = () => panel.locator('#host-line').innerText();
const lineIs = (pattern, ms = 15000) => until(async () => pattern.test(await line()), ms);
const linked = () => panel.evaluate(async () => (await chrome.storage.local.get('connectorStatus')).connectorStatus?.connected === true);
const shot = async (name) => { if (SHOTS) await panel.locator('#connector-host').screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

// An agent app the person uses outside the panel: the connector as its tool server, on stdio.
const waiting = new Map(); let next = 1, rpc = null;
function openApp() {
  const app = spawn(process.execPath, [`${EXT}/connector/server.mjs`], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  readline.createInterface({ input: app.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
  rpc = (method, params) => Promise.race([new Promise((resolve) => { const n = next++; waiting.set(n, resolve); app.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); }), sleep(15000).then(() => ({ error: { message: 'no answer in 15 s' } }))]);
  return app;
}
const reads = async () => { const r = await rpc('tools/call', { name: 'list_tabs', arguments: {} }); return { ok: r.result?.isError === false, text: r.result?.content?.[0]?.text ?? r.error?.message }; };
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
await panel.reload(); await settings();

if (part === 'use') {
console.log('--- nothing installed');
check('Settings says Chrome is not set up, and gives the one command', /not set up/.test(await line()) && (await panel.locator('#host-command').innerText()) === `npm run install-host -- --id ${id}`, await panel.locator('#host-command').innerText());
check('no Start or Stop without the helper', (await panel.locator('#host-start').isHidden()) && (await panel.locator('#host-stop').isHidden()));
check('the old waiting line is still there', /Waiting for the connector/.test(await panel.locator('#connector-status').innerText()));
await shot('missing');
await panel.locator('[data-view="agent"]').first().click();
await panel.fill('#input', 'hello'); await panel.locator('#send').click();
await until(async () => /npm run connector/.test(await panel.locator('#transcript').innerText()), 15000);
check('asking the agent still says to run npm run connector', /not running on this computer.*npm run connector/s.test(await panel.locator('#transcript').innerText()));
check('and nothing was started', !(await answers()) && !fs.existsSync(LOG));

console.log('--- install, then only Chromium acts');
const said = npm('install-host', '--profile', profile);
check('install names each file it wrote', said.includes(`Wrote ${LAUNCHER}`) && said.includes(`Wrote ${manifestFile}`));
check('it worked out this extension\'s id by itself, and allows only that', JSON.stringify(JSON.parse(fs.readFileSync(manifestFile)).allowed_origins) === `["chrome-extension://${id}/"]`, id);
await panel.close(); await sleep(300);
panel = await openPanel(); await settings();
check('with the panel open the connector comes up by itself', await until(linked, 45000));
check('Settings: running, started by Chrome', await lineIs(/started by Chrome/), await line());
check('Stop is offered, the install command is gone', (await panel.locator('#host-stop').isVisible()) && (await panel.locator('#host-install').isHidden()));
await shot('running');
const servers = processes('connector/server.mjs');
check('the connector has no terminal', servers.length > 0 && servers.every((p) => fs.readFileSync(`/proc/${p}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[4] === '0'), `${servers.length} processes`);
await sleep(500);
check('the launcher left, the connector stayed', processes('native-host.mjs').length === 0 && (await answers()));
check('the log is written', /is running on 127\.0\.0\.1.*Chrome started it/s.test(fs.readFileSync(LOG, 'utf8')), fs.readFileSync(LOG, 'utf8').split('\n')[0]);
const outside = Object.values((await import('node:os')).networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal)?.address;
check('it listens on 127.0.0.1 only', outside ? !(await answers(outside)) : true, outside ? `refused on another address of this computer` : 'this computer has no other address');
await panel.locator('[data-view="agent"]').first().click();
await panel.fill('#input', 'TOOL browser_status {}'); await panel.locator('#send').click();
check('the panel\'s agent works through it (stand-in for Claude Code)', await until(async () => /Connected to the browser/.test(await panel.locator('#transcript').innerText()), 20000));

console.log('--- an outside agent app');
const app = openApp();
const page = await context.newPage(); await page.goto('data:text/html,<title>Mine</title><h1>Orders 42</h1>'); await page.bringToFront();
check('it sees the browser\'s tools', (await rpc('tools/list')).result.tools.length > 10);
await panel.close(); await sleep(1000);
let read = await reads();
check('and keeps working after the panel closes', read.ok && /Mine|data:/.test(read.text), read.text);

console.log('--- Stop and Start');
panel = await openPanel(); await settings();
await panel.locator('#host-stop').click();
check('Stop stops it', await until(async () => !(await answers()), 8000) && await lineIs(/Not running/), await line());
check('no process is left behind', await until(async () => processes('connector/server.mjs').filter((p) => p !== String(app.pid)).length === 0, 5000));
await shot('stopped');
read = await reads();
check('the outside app is told, not left hanging', !read.ok && /did not answer/.test(read.text), read.text);
await sleep(34000);
check('it stays stopped past the half-minute check', !(await answers()));
await panel.locator('#host-start').click();
check('Start starts it', await until(linked, 15000) && await lineIs(/started by Chrome/));
read = await reads();
check('the outside app works again without a restart', read.ok, read.text);
await panel.locator('#host-stop').click(); await until(async () => !(await answers()), 8000); await lineIs(/Not running/);
await panel.locator('[data-view="agent"]').first().click();
await panel.fill('#input', 'TOOL browser_status {}'); await panel.locator('#send').click();
check('asking the agent for something starts it too', await until(async () => (await panel.locator('#transcript').innerText()).match(/Connected to the browser/g)?.length >= 1 && (await answers()), 25000));

console.log('--- who may ask');
const homePage = await context.newPage(); await homePage.goto(`chrome-extension://${id}/apps/home.html`);
await homePage.evaluate(() => { chrome.runtime.sendMessage({ type: 'oa-host', want: 'stop' }).catch(() => {}); }); await sleep(1500);
check('a page other than the panel cannot stop it', await answers()); await homePage.close();
const forged = await fetch(`http://127.0.0.1:${PORT}/service/stop`, { method: 'POST', headers: { 'x-openagent': '1' }, body: '{}' });
check('a local request without the secret is refused', forged.status === 403 && (await answers()), forged.status);

console.log('--- Arabic');
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); });
await panel.reload(); await settings(); await lineIs(/كروم/);
const box = await panel.evaluate(() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); return { dir: document.documentElement.dir, stop: at('#host-stop').right, group: at('#connector-host').right, wide: document.documentElement.scrollWidth <= innerWidth }; });
check('right to left: the line in Arabic, the button on the right, nothing cut', box.dir === 'rtl' && /شغّال، وكروم/.test(await line()) && Math.abs(box.stop - box.group) < 2 && box.wide && (await panel.locator('#host-stop').innerText()) === 'وقّف', JSON.stringify(box));
await shot('running-ar');

app.stdin.end();
const gone = npm('uninstall-host', '--profile', profile);
check('uninstall names and removes both files', gone.includes(`Removed ${LAUNCHER}`) && gone.includes(`Removed ${manifestFile}`) && !fs.existsSync(LAUNCHER) && !fs.existsSync(manifestFile));
}

if (part === 'wrong') {
console.log('--- when it goes wrong');
npm('install-host', '--profile', profile);
await panel.reload(); await settings(); await panel.locator('#host-start').click(); await until(linked, 15000); await lineIs(/started by Chrome/);
await panel.locator('#host-stop').click(); await until(async () => !(await answers()), 8000); await lineIs(/Not running/);
const blocker = http.createServer((q, r) => r.end('something else')).listen(PORT, '127.0.0.1'); await sleep(200);
await panel.locator('#host-start').click(); await lineIs(/did not work/);
check('another program on the port: said so, with the log\'s last lines', /uses the port/.test(await panel.locator('#host-why').innerText()) && /\[openagent\]/.test(await panel.locator('#host-log').innerText()), await panel.locator('#host-log').innerText());
await shot('failed'); blocker.closeAllConnections(); await new Promise((r) => blocker.close(r));
const good = fs.readFileSync(LAUNCHER, 'utf8');
fs.writeFileSync(LAUNCHER, good.replace(/^exec '[^']+'/m, "exec '/gone/node'"));
await panel.locator('#host-start').click(); await until(async () => /closed at once/.test(await panel.locator('#host-why').innerText()), 10000);
check('Node moved: said so, with the command again', /closed at once/.test(await panel.locator('#host-why').innerText()) && (await panel.locator('#host-install').isVisible()), await panel.locator('#host-why').innerText());
fs.writeFileSync(LAUNCHER, good);
const allowed = fs.readFileSync(manifestFile, 'utf8');
fs.writeFileSync(manifestFile, allowed.replace(id, 'a'.repeat(32)));
await panel.locator('#host-start').click(); await until(async () => /another copy/.test(await panel.locator('#host-why').innerText()), 10000);
check('Chrome itself refuses an extension the file does not name', /another copy/.test(await panel.locator('#host-why').innerText()), (await panel.evaluate(async () => (await chrome.storage.session.get('connectorHost')).connectorHost.detail)));
fs.writeFileSync(manifestFile, allowed);

console.log('--- one started in a terminal is left alone');
const terminal = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env, stdio: 'ignore' });
await until(linked, 45000); await settings();
check('Settings: running, started outside Chrome, no Stop', await lineIs(/started outside Chrome/) && (await panel.locator('#host-stop').isHidden()), await line());
const direct = spawnSync(LAUNCHER, ['chrome-extension://any/'], { env: bare, input: Buffer.concat([frame({ verb: 'stop' }), frame({ verb: 'start' })].map((f) => Buffer.from(f))) });
const [refused, already] = createUnframer()(direct.stdout);
check('the launcher will not stop it, nor start a second', refused.reason === 'not-ours' && already.startedBy === 'terminal' && (await answers()), JSON.stringify([refused, already]));
terminal.kill(); await until(async () => !(await answers()), 5000);

}

if (part === 'life') {
console.log('--- how long it lives (0.4 minutes here, 10 normally)');
npm('install-host', '--profile', profile);
await panel.reload(); await settings(); await panel.locator('#host-start').click();
check('the connector comes up', await until(linked, 15000) && await lineIs(/started by Chrome/));
const app = openApp(); await rpc('initialize', { clientInfo: { name: 'outside-app', version: '1' } });
await sleep(28000);
check('while the browser is on it stays', await answers());
await context.close();
await sleep(28000);
check('browser closed, outside app still open: it stays', await answers());
app.stdin.end();
check('nobody left: it ends by itself', await until(async () => !(await answers()), 45000), fs.readFileSync(LOG, 'utf8').trim().split('\n').at(-1));
check('and leaves no process and no secret behind', await until(async () => processes('connector/').length === 0, 5000) && !fs.existsSync(path.join(home, '.openagent/connector.json')));

}

check('no page errors', errors.length === 0, errors.join(' | '));
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
await context.close().catch(() => {});
for (const p of processes('connector/server.mjs')) process.kill(Number(p)); // this check's own connectors only
fs.rmSync(home, { recursive: true, force: true });
process.exit(results.every(Boolean) ? 0 : 1);
