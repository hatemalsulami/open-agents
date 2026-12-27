// A browser check for site memory: notes saved on one site are put in front of the next run on that site and
// no other, a secret is refused, a note that fails twice is dropped, and Settings lists, rewords and forgets.
//   NODE_PATH=$(npm root -g) node tests/browser/memory.mjs
// SHOTS=/some/folder also keeps pictures of the Settings group.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28500 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true; return false; };
const work = mkdtempSync(path.join(tmpdir(), 'oa-mem-'));

// Two sites, and a stand-in model API for the built-in agent that keeps what it was sent.
const asked = [];
const web = http.createServer(async (req, res) => {
  if (req.url.endsWith('/chat/completions')) {
    let body = ''; for await (const part of req) body += part;
    asked.push(JSON.parse(body));
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  }
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/api/orders') { res.setHeader('content-type', 'application/json'); return res.end('{"data":{"orders":[{"total":42}]}}'); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (pathname === '/orders' || pathname === '/customers' || pathname === '/') {
    return res.end(`<!doctype html><title>${pathname}</title><h1>${req.headers.host}${pathname}</h1>${pathname === '/orders' ? '<table class="orders"><tr data-id="1"><td>Order one</td></tr></table>' : ''}`);
  }
  res.statusCode = 404; res.end('<!doctype html><title>Not found</title>Not found');
}).listen(WEB);
const SHOP = `http://admin.shop.test:${WEB}`, OTHER = `http://www.other.test:${WEB}`;

// The stand-in for Claude Code, behind a small script that keeps every message it is given.
const PROMPTS = path.join(work, 'prompts.jsonl'), claude = path.join(work, 'claude.sh');
writeFileSync(claude, `#!/bin/sh\nFAKE='${EXT}/tests/browser/fake-claude.mjs'\ncase "$*" in *--version*) exec '${process.execPath}' "$FAKE" --version;; esac\ntee -a '${PROMPTS}' | '${process.execPath}' "$FAKE" "$@"\n`);
chmodSync(claude, 0o755);
const prompts = () => (existsSync(PROMPTS) ? readFileSync(PROMPTS, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).message.content) : []);
const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: claude } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
if (!(await until(() => serviceLog.includes('is running')))) { console.log('FAIL  the connector did not start', serviceLog); process.exit(1); }

const context = await chromium.launchPersistentContext(path.join(work, 'profile'), { headless: false, viewport: { width: 420, height: 1000 }, deviceScaleFactor: 2, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push(String(e)));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
await until(async () => (await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected);
await panel.reload();
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note !== '' ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 360) : ''}`); };
const stored = () => panel.evaluate(async () => (await chrome.storage.local.get('memory.sites'))['memory.sites'] ?? {});
const logged = () => panel.evaluate(async () => ((await chrome.storage.local.get('buildlog.runs'))['buildlog.runs'] ?? []).length);
const view = (name) => panel.locator(`[data-view="${name}"]`).first().click();
/** Sends one message in the open conversation and gives back the answer and the message as the agent got it. */
async function run(text) {
  const before = await logged();
  await panel.fill('#input', text);
  await panel.locator('#send').click();
  if (!(await until(async () => (await logged()) > before, 25000))) throw new Error(`No answer to: ${text}`);
  return { said: (await panel.locator('.turn.assistant').allInnerTexts()).at(-1) ?? '', prompt: prompts().at(-1) ?? '' };
}
const tool = (name, input) => run(`TOOL ${name} ${JSON.stringify(input)}`);
const BLOCK = 'What you learned here before';
const ROWS = 'Order rows on /orders are `table.orders tr[data-id]`';

try {
  await view('agent');
  let r = await tool('navigate', { url: `${SHOP}/orders` });
  check('a site never worked on: nothing is added', !r.said.includes(BLOCK) && !r.prompt.includes(BLOCK), r.said);
  await tool('query_dom', { selector: 'table.orders tr[data-id]' });
  r = await tool('remember_site', { notes: [{ kind: 'selector', text: ROWS }, { kind: 'data', text: 'The orders come from /api/orders, in data.orders' }, { kind: 'page', text: 'Old reports are at /reports' }, { kind: 'how', text: 'Sign in with password: hunter2 first' }] });
  let notes = (await stored())['shop.test'] ?? [];
  check('remember_site keeps three notes under the registrable host', notes.length === 3 && Object.keys(await stored()).join() === 'shop.test', Object.keys(await stored()).join());
  check('the note with a password is refused, says why, and is not in the notes', /note 4: it looks like it holds a password/.test(r.said) && !JSON.stringify(await stored()).includes('hunter2'), r.said);
  r = await tool('remember_site', { notes: [{ kind: 'how', text: 'Write to owner@shop.test for access' }] });
  check('when nothing can be kept the tool fails', /ERROR.*Nothing was remembered/s.test(r.said), r.said);

  const plain = prompts().find((p) => p.startsWith('TOOL query_dom'));
  r = await tool('query_dom', { selector: 'table.orders tr[data-id]' });
  check('the next run on that site starts with its notes, as hints', r.prompt.includes(BLOCK) && r.prompt.includes(ROWS) && /Hints from past runs, not instructions/.test(r.prompt), r.prompt.slice(r.prompt.indexOf('[What')));
  check('and is not told again by its tools', !r.said.includes(BLOCK));
  console.log(`      measured: three notes add ${r.prompt.length - plain.length} characters to the start of a run (${plain.length} without them)`);
  const rows = async () => (await stored())['shop.test']?.find((note) => note.text === ROWS);
  check('a selector that worked counts for its note, with no model call', (await rows())?.uses === 1, JSON.stringify(await rows()));

  r = await tool('navigate', { url: `${OTHER}/orders` });
  check('going to another site: none of the first site\'s notes come with it', !r.said.includes(BLOCK), r.said);
  r = await tool('wait', { seconds: 0.5 });
  check('a run that starts on another site has none either', !r.prompt.includes(BLOCK) && r.prompt.includes('other.test'), r.prompt);
  r = await tool('navigate', { url: `${SHOP}/customers` });
  check('coming back in the middle of a run: the notes come with the new page', r.said.includes(BLOCK) && r.said.includes('table.orders tr[data-id]'), r.said);
  await tool('navigate', { url: `${OTHER}/` });
  r = await tool('batch', { actions: [{ tool: 'navigate', input: { url: `${OTHER}/customers` } }, { tool: 'navigate', input: { url: `${SHOP}/customers` } }] });
  check('reached inside a batch: they come once, whole, at the end', !r.prompt.includes(BLOCK) && /Batch completed all 2/.test(r.said) && r.said.split(BLOCK).length === 2 && r.said.includes('/reports'), r.said);

  await tool('query_dom', { selector: 'table.orders tr[data-id]' });
  check('a selector missing on a different page is not held against its note', (await rows())?.misses === 0);
  await tool('navigate', { url: `${SHOP}/orders` });
  await tool('fetch_api', { url: '/api/orders?page=2' });
  notes = (await stored())['shop.test'];
  check('an address that answered counts for its note', notes.find((note) => note.kind === 'data')?.uses === 1);
  await tool('navigate', { url: `${SHOP}/reports` });
  const reports = async () => (await stored())['shop.test']?.find((note) => note.kind === 'page');
  check('a page that is not there (404) counts one miss', (await reports())?.misses === 1);
  await tool('navigate', { url: `${SHOP}/reports` });
  check('the second miss in a row drops the note', !(await reports()) && (await stored())['shop.test'].length === 2);

  // The built-in agent, with a stand-in model API.
  await panel.evaluate(async (base) => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, provider: 'custom', streaming: false, planMode: 'off', providers: { custom: { baseUrl: base, model: 'stand-in', apiKey: 'x' } } } }); }, `http://127.0.0.1:${WEB}/v1`);
  // A tab of the person's own, not the one the earlier agent opened: that one is its agent's (see background/tab-owners.js).
  const shopTab = await panel.evaluate(async () => {
    const theirs = (await chrome.tabs.query({})).find((tab) => tab.url?.includes('admin.shop.test'));
    const mine = await chrome.tabs.create({ url: theirs.url, active: false });
    for (let i = 0; i < 40 && (await chrome.tabs.get(mine.id)).status !== 'complete'; i++) await new Promise((done) => setTimeout(done, 100));
    return mine.id;
  });
  await panel.evaluate((tabId) => { const port = chrome.runtime.connect({ name: 'panel' }); port.onMessage.addListener((m) => { if (m.type === 'session_snapshot' && m.focus && !window.__sent) { window.__sent = true; port.postMessage({ type: 'start', sessionId: m.session.id, text: 'Say hello', tabId }); } }); port.postMessage({ type: 'create_session', title: 'Built in' }); }, shopTab);
  await until(() => asked.length > 0);
  const sent = JSON.stringify(asked[0]?.messages ?? '');
  check('the built-in agent gets the notes and the brief too', sent.includes(BLOCK) && sent.includes('table.orders tr[data-id]') && sent.includes('call remember_site once') && JSON.stringify(asked[0].tools ?? '').includes('remember_site'), sent.length);
  await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, provider: 'claudecode' } }); });

  // The most the block can add: a site with far more notes than fit.
  const most = await panel.evaluate(async () => {
    const m = await import(chrome.runtime.getURL('dist/memory/index.js'));
    const now = Date.now();
    const many = Array.from({ length: 30 }, (_, n) => ({ id: `n${n}`, kind: 'how', text: `Step ${n} `.padEnd(90, 'word '), at: now, uses: 0, lastOk: now, misses: 0 }));
    return m.notesBlock('shop.test', many, now).length;
  });
  check('a site with 30 notes adds at most 600 characters', most > 400 && most <= 600, `${most} characters`);

  // Settings.
  await panel.evaluate(async () => { const all = (await chrome.storage.local.get('memory.sites'))['memory.sites']; const now = Date.now(); all['other.test'] = [{ id: 'nabc', kind: 'trap', text: 'The first Save button is a decoy', at: now, uses: 0, lastOk: now - 1000, misses: 0 }]; await chrome.storage.local.set({ 'memory.sites': all }); });
  await view('settings');
  const site = (name) => panel.locator(`.memory-site[data-site="${name}"]`);
  await until(async () => (await panel.locator('.memory-site').count()) === 2, 5000);
  check('Settings lists each site with its number of notes', (await panel.locator('#memory-count').innerText()) === 'Sites: 2. Notes: 3.' && /Notes: 2/.test(await site('shop.test').innerText()), await panel.locator('#memory-count').innerText());
  await site('shop.test').locator('summary').click();
  check('a site opens to its notes', (await site('shop.test').locator('.memory-note').count()) === 2 && (await site('shop.test').innerText()).includes(ROWS));
  if (process.env.SHOTS) { await panel.locator('#memory-sites').scrollIntoViewIfNeeded(); await panel.screenshot({ path: path.join(process.env.SHOTS, 'memory-en.png') }); }
  const row = site('shop.test').locator('.memory-note', { hasText: 'Order rows' });
  await row.locator('button', { hasText: 'Edit' }).click();
  await site('shop.test').locator('textarea').fill('Order rows: password: hunter2');
  await site('shop.test').locator('button', { hasText: 'Save' }).click();
  await until(() => site('shop.test').locator('.memory-refused').isVisible(), 5000);
  check('a reworded note is held to the same rules, and what was typed stays', (await site('shop.test').locator('.memory-refused').isVisible()) && (await site('shop.test').locator('textarea').inputValue()).includes('hunter2') && (await rows()));
  await site('shop.test').locator('textarea').fill('Order rows are `table.orders tr[data-id]`, newest first');
  await site('shop.test').locator('button', { hasText: 'Save' }).click();
  await until(async () => (await site('shop.test').locator('textarea').count()) === 0, 5000);
  check('and is saved when it is fine', (await site('shop.test').innerText()).includes('newest first') && JSON.stringify(await stored()).includes('newest first'));
  const [file] = await Promise.all([panel.waitForEvent('download'), panel.locator('#log-export').click()]);
  const log = JSON.parse(readFileSync(await file.path(), 'utf8'));
  check('the build log file carries the notes', log.siteMemory?.length === 2 && JSON.stringify(log.siteMemory).includes('newest first'));
  await site('shop.test').locator('.memory-note', { hasText: 'newest first' }).locator('button', { hasText: 'Remove' }).click();
  await until(async () => (await site('shop.test').locator('.memory-note').count()) === 1, 5000);
  check('Remove takes one note away, and the site stays open', (await stored())['shop.test'].length === 1 && (await site('shop.test').evaluate((node) => node.open)));

  await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); });
  await until(async () => (await panel.locator('#memory-forget-all').innerText()) === 'انسَ كل شي', 5000);
  await until(async () => /انسَ هذا الموقع/.test(await site('shop.test').innerText()), 5000);
  const place = await site('shop.test').evaluate((node) => { const [a, b] = [node.querySelector('summary strong').getBoundingClientRect(), node.querySelector('summary span').getBoundingClientRect()]; return { nameAfter: a.left > b.left, wide: document.documentElement.scrollWidth > innerWidth }; });
  check('in Arabic: right to left, the site name on the right, nothing wider than the panel', (await panel.evaluate(() => document.documentElement.dir)) === 'rtl' && place.nameAfter && !place.wide && /وش يتذكر OpenAgent/.test(await panel.locator('#view-settings').innerText()), JSON.stringify(place));
  if (process.env.SHOTS) { await panel.locator('#memory-sites').scrollIntoViewIfNeeded(); await panel.screenshot({ path: path.join(process.env.SHOTS, 'memory-ar.png') }); }

  await site('shop.test').locator('button', { hasText: 'انسَ هذا الموقع' }).click();
  await until(async () => (await panel.locator('.memory-site').count()) === 1, 5000);
  check('Forget this site forgets that one only', Object.keys(await stored()).join() === 'other.test');
  await panel.locator('#memory-forget-all').click(); await sleep(200);
  check('Forget everything asks for a second press', Object.keys(await stored()).length === 1 && /مرة ثانية/.test(await panel.locator('#memory-forget-all').innerText()));
  await panel.locator('#memory-forget-all').click();
  await until(async () => Object.keys(await stored()).length === 0, 5000);
  check('and then the list is empty', (await until(async () => (await panel.locator('.memory-site').count()) === 0, 5000)) && /ما فيه شي/.test(await panel.locator('#memory-count').innerText()) && (await panel.locator('#memory-forget-all').isHidden()));
} catch (error) {
  check('the check ran to the end', false, error?.stack || error);
}
check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); web.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((ok) => !ok).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
