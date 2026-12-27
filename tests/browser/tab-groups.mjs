// A browser check with no model: every way an agent starts keeps its tabs in one group of its own.
//   NODE_PATH=$(npm root -g) node tests/browser/tab-groups.mjs
// Four parts, each in a browser of its own, at the same time. PART=tasks|panel|outside|built-in runs one.
// Proven: three tasks get three groups with their names and colours; the person's own tab is never
// grouped, steered by a task or closed; Show tabs brings up the right group; a finished run's group is
// folded; two agent apps outside keep to their own tabs; the built-in agent, the button on a page and
// the builder follow the same rules; Arabic reads right to left.
// Set SHOTS=/some/folder to keep pictures of the panel.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
const PARTS = ['tasks', 'panel', 'outside', 'built-in'], PART = process.env.PART;
if (!PART) {
  const codes = await Promise.all(PARTS.map((part) => new Promise((resolve) => {
    let said = '';
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, PART: part } });
    child.stdout.on('data', (c) => { said += c; }); child.stderr.on('data', (c) => { said += c; });
    child.on('close', (code) => { console.log(`== ${part}\n${said.trimEnd()}`); resolve(code); });
  })));
  console.log(codes.every((code) => code === 0) ? 'ALL PARTS PASS' : 'FAILED');
  process.exit(codes.every((code) => code === 0) ? 0 : 1);
}
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28900 + PARTS.indexOf(PART) * 200 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const SITE = `http://127.0.0.1:${WEB}`, HOME = mkdtempSync(path.join(tmpdir(), 'oa-h-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A stand-in site, and a stand-in model for the built-in agent: "CALL name {json}" lines are called one by one.
const site = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url.endsWith('/chat/completions')) {
      const messages = JSON.parse(body).messages;
      const text = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || '').join('\n'));
      const at = messages.findLastIndex((m) => m.role === 'user');
      const wanted = [...text(messages[at]).matchAll(/^CALL (\S+) (\{.*\})$/gm)];
      const done = messages.slice(at).filter((m) => m.role === 'tool');
      const next = wanted[done.length];
      const message = next
        ? { role: 'assistant', content: null, tool_calls: [{ id: `c${messages.length}`, type: 'function', function: { name: next[1], arguments: next[2] } }] }
        : { role: 'assistant', content: `SAID ${done.map(text).join(' || ').slice(0, 900)}` };
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Page ${req.url}</title><h1>Page ${req.url}</h1><ul>${[1, 2, 3].map((n) => `<li class="i"><a class="l" href="/i/${n}">Item ${n}</a></li>`).join('')}</ul><a target="_blank" href="/popup">Open in its own tab</a>`);
  });
}).listen(WEB);
const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME, OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-groups-')), { headless: false, viewport: { width: 420, height: 900 }, deviceScaleFactor: 2, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
const configure = (config) => panel.evaluate(([c, port]) => chrome.storage.local.set({ config: c, connector: { enabled: true, port } }), [config, PORT]);
await configure({ provider: 'claudecode', language: 'en' });
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);

const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 330) : ''}`); };
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 200; i++) { if (await fn()) return true; await sleep(200); } return false; };
const shot = async (name) => { if (process.env.SHOTS) await panel.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
/** Every site tab with its group, as Chrome has it. */
const strip = () => panel.evaluate(async () => {
  const groups = await chrome.tabGroups.query({});
  return (await chrome.tabs.query({})).map((t) => { const g = groups.find((x) => x.id === t.groupId); return { id: t.id, url: t.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''), active: t.active, group: g ? { id: g.id, title: g.title, color: g.color, collapsed: g.collapsed } : null }; });
});
const at = async (url) => (await strip()).find((t) => t.url === url);
const show = (tabs) => tabs.filter((t) => t.url.startsWith('/')).map((t) => `${t.url}→${t.group ? `${t.group.title}/${t.group.color}${t.group.collapsed ? '/folded' : ''}` : 'none'}`).join(' ');
const person = async (url) => { const page = await context.newPage(); await page.goto(SITE + url); await page.bringToFront(); await sleep(250); return page; };
const states = () => panel.locator('#tasks-list .task').evaluateAll((rows) => rows.map((r) => r.className.replace('task ', '')));
const tab = (name) => panel.evaluate((n) => document.querySelector(`[data-view="${n}"]`).click(), name); // clicked in place, so the person's tab stays in front
/** One message in a conversation of its own, sent from the tab in front; resolves with the events when it has ended. */
const ask = (text, from) => panel.evaluate(([text, from]) => new Promise((resolve) => {
  const port = chrome.runtime.connect({ name: 'panel' }); const events = []; let mine = from?.session;
  const go = async () => { const [front] = from?.tabId ? [{ id: from.tabId }] : from?.session ? [{}] : await chrome.tabs.query({ active: true, currentWindow: true }); port.postMessage({ type: 'start', sessionId: mine, text, tabId: front?.id }); };
  port.onMessage.addListener((m) => {
    if (m.type === 'session_snapshot' && m.focus && !mine) { mine = m.session.id; go(); }
    if (m.type === 'event' && m.sessionId === mine) { events.push(m.event); if (m.event.kind === 'run_logged') { port.disconnect(); resolve({ session: mine, said: events.filter((e) => e.kind === 'assistant' || e.kind === 'error').map((e) => e.text).join('\n') }); } }
  });
  if (mine) go(); else port.postMessage({ type: 'create_session' });
  setTimeout(() => resolve({ session: mine, said: 'TIMED OUT' }), 40000);
}), [text, from]);

check('this Chromium has tab groups in headless mode', await panel.evaluate(() => typeof chrome.tabGroups?.query === 'function'));

let tabs; const of = (url) => tabs.find((t) => t.url === url);
if (PART === 'tasks') {
// ------------------------------------------------ three tasks, three groups
await person('/mine');
await tab('tasks');
await panel.evaluate((lines) => { const box = document.getElementById('tasks-input'); box.value = lines; document.getElementById('tasks-form').requestSubmit(); }, [1, 2, 3].map((n) => `${SITE}/task-${n}`).join('\n'));
await until(async () => (await Promise.all([1, 2, 3].map((n) => at(`/task-${n}`)))).every((t) => t?.group));
tabs = await strip();
let tasks = [1, 2, 3].map((n) => tabs.find((t) => t.url === `/task-${n}`));
check('three tasks started together: three groups', new Set(tasks.map((t) => t?.group?.id)).size === 3 && tasks.every((t) => t?.group), show(tabs));
check('each is named after its task, 30 characters at most', tasks.every((t, i) => t?.group?.title === `127.0.0.1:${WEB}/task-${i + 1}` && t.group.title.length <= 30));
check('each has a colour of its own', new Set(tasks.map((t) => t?.group?.color)).size === 3);
check('the group is open while its task works', tasks.every((t) => t?.group?.collapsed === false) && (await states()).some((s) => s === 'working'), (await states()).join(','));
await until(async () => (await states()).filter((s) => s === 'done').length === 3);
await until(async () => (await Promise.all([1, 2, 3].map((n) => at(`/task-${n}`)))).every((t) => t?.group?.collapsed));
tasks = await Promise.all([1, 2, 3].map((n) => at(`/task-${n}`)));
check('finished: the tabs stay, their groups are folded', tasks.every((t) => t?.group?.collapsed === true), show(await strip()));
check('the person\'s own tab is in no group and still in front', (await at('/mine'))?.group === null && (await at('/mine'))?.active === true);
const labels = await panel.locator('#tasks-list [data-action="show-tabs"]').allTextContents();
check('each task says how many tabs it has', labels.length === 3 && labels.every((l) => l === 'Show tabs (1)'), labels.join(' | '));
await shot('tasks-en');

const row = (n) => panel.locator('#tasks-list .task', { hasText: `/task-${n}` }).locator('[data-action="show-tabs"]');
await row(2).evaluate((b) => b.click());
await until(async () => (await at('/task-2'))?.active);
tasks = await Promise.all([1, 2, 3].map((n) => at(`/task-${n}`)));
check('Show tabs opens that task\'s group and brings its tab up, and only that one', tasks[1].active && !tasks[1].group.collapsed && tasks[0].group.collapsed && tasks[2].group.collapsed, show(await strip()));

// ------------------------------------------------ Arabic
await configure({ provider: 'claudecode', language: 'ar' }); await sleep(800);
await tab('tasks'); await sleep(300);
const ar = await panel.evaluate(() => { const row = document.querySelector('#tasks-list .task'); const button = row.querySelector('[data-action="show-tabs"]'); const first = row.querySelector('.task-buttons button'); return { dir: document.documentElement.dir, text: button.textContent, toTheLeft: button.getBoundingClientRect().right < first.getBoundingClientRect().left, wide: document.documentElement.scrollWidth <= innerWidth }; });
check('in Arabic: right to left, ورّني التابات', ar.dir === 'rtl' && ar.text === 'ورّني التابات (١)' && ar.toTheLeft && ar.wide, JSON.stringify(ar));
await shot('tasks-ar');
// Chrome stops an extension's worker when it likes; the next message starts a new one with an empty memory.
const cdp = await context.newCDPSession(panel); await cdp.send('ServiceWorker.enable'); await sleep(1200); await cdp.send('ServiceWorker.stopAllWorkers'); await sleep(500);
await panel.reload(); await sleep(1000); await tab('tasks'); await sleep(300);
await person('/after-sleep');
await row(3).evaluate((b) => b.click());
check('after the worker was stopped the tabs are still known, and Show tabs works', (await until(async () => (await at('/task-3'))?.active, 5000)) && (await at('/task-3')).group?.collapsed === false && (await panel.locator('#tasks-list [data-action="show-tabs"]').count()) === 3);
 await tab('agent'); await sleep(300); await shot('agent-ar');
check('and in the conversation list', /^ورّني التابات \(/.test(await panel.locator('#sessions .session-tabs').first().textContent()));
}
if (PART === 'panel') {
// ------------------------------------------------ the Agent tab, with Claude Code
const mine2 = await person('/mine-claude');
const claude = await ask(`TOOL batch ${JSON.stringify({ actions: [{ tool: 'open_tab', input: { url: `${SITE}/claude-1` } }, { tool: 'open_tab', input: { url: `${SITE}/claude-2` } }] })}`);
await sleep(500); tabs = await strip();
const c1 = tabs.find((t) => t.url === '/claude-1'), c2 = tabs.find((t) => t.url === '/claude-2');
check('Claude Code from the panel: both tabs it opened in one group, folded at the end', c1?.group && c1.group.id === c2?.group?.id && c1.group.collapsed, show(tabs));
check('the page the person sent it from is in no group', tabs.find((t) => t.url === '/mine-claude')?.group === null && mine2.url() === `${SITE}/mine-claude`);
await tab('agent'); await sleep(300);
const pill = panel.locator(`#sessions .session-tabs[data-session="${claude.session}"]`);
check('the conversation list shows its count', (await pill.textContent()) === 'Show tabs (2)', await pill.textContent());
await pill.evaluate((b) => b.click()); await until(async () => (await at('/claude-2'))?.active);
check('Show tabs there brings up the last tab it opened', (await at('/claude-2'))?.active === true && (await at('/claude-2')).group.collapsed === false);
await shot('agent-en');
await ask('TOOL list_tabs {}', { session: claude.session }); await sleep(1500);
check('a group is not folded while the person is looking at it', (await at('/claude-2'))?.group.collapsed === false && (await at('/claude-2')).active);
await mine2.bringToFront();
check('it folds once they have left it', await until(async () => (await at('/claude-2'))?.group.collapsed === true, 5000));
const closing = await ask(`TOOL batch ${JSON.stringify({ actions: [{ tool: 'open_tab', input: { url: `${SITE}/closer` } }, { tool: 'close_tab', input: { tab_id: (await at('/mine-claude')).id } }] })}`);
check('an agent may not close the tab the person is on', /user's own tab/.test(closing.said) && !!(await at('/mine-claude')), closing.said);
const stealing = await ask(`TOOL switch_tab ${JSON.stringify({ tab_id: c1.id })}`);
check('nor work in a tab another conversation opened', /belongs to another agent/.test(stealing.said), stealing.said);

// A click that makes the page open a tab, and a source read in a tab nobody sees.
const before = new Set((await strip()).map((t) => t.id));
const clicker = await ask(`TOOL batch ${JSON.stringify({ actions: [{ tool: 'open_tab', input: { url: `${SITE}/with-link` } }, { tool: 'find', input: { query: 'Open in its own tab' } }, { tool: 'click', input: { ref: 'ref1' } }, { tool: 'wait', input: { seconds: 1 } }] })}`);
tabs = await strip();
const popup = tabs.find((t) => t.url === '/popup');
const counted = await panel.locator(`#sessions .session-tabs[data-session="${clicker.session}"]`).textContent().catch(() => '');
check('a tab opened by a page the agent clicked on is in its group and counted', popup?.group && popup.group.id === tabs.find((t) => t.url === '/with-link')?.group?.id && counted === 'Show tabs (2)', `${counted} ${popup ? '' : clicker.said}`);
await mine2.bringToFront(); await sleep(1200);
const grouped = []; const watch = setInterval(async () => { try { for (const t of await strip()) if (!before.has(t.id) && t.url.startsWith('https://source.test')) grouped.push(!!t.group); } catch {} }, 60);
// A source must be an https site, so this one is answered here.
await context.route('https://source.test/**', (route) => route.fulfill({ contentType: 'text/html', body: `<title>Source</title>${[1, 2, 3].map((n) => `<article><a href="/i/${n}">Item number ${n}</a></article>`).join('')}` }));
const spec = { id: 'standin.items', version: 1, title: 'Stand-in items', site: 'source.test', kind: 'read', source: { url: 'https://source.test/list', waitFor: 'article' }, extract: { items: 'article', limit: 10, key: 'url', fields: { title: { sel: 'a' }, url: { sel: 'a', attr: 'href' } } }, contract: { minItems: 1, minValidRatio: 0.5, fields: { title: { type: 'string', minLength: 2 }, url: { type: 'url' } } } };
const saved = await ask(`TOOL save_adapter ${JSON.stringify({ spec })}`);
const reading = await ask('TOOL run_adapter {"id":"standin.items"}'); clearInterval(watch);
check('a tab opened only to read a source is in no group, and closed after', /Item number 1/.test(reading.said) && grouped.length > 0 && grouped.every((g) => !g) && !(await at('https://source.test/list')), `${grouped.length} looks; ${reading.said.slice(0, 120)} ${/Item number 1/.test(reading.said) ? '' : saved.said}`);
check('and is not counted', (await panel.locator(`#sessions .session-tabs[data-session="${reading.session}"]`).count()) === 0);

}
if (PART === 'outside') {
// ------------------------------------------------ two agent apps outside, at once
const outside = async (name) => {
  const child = spawn(process.execPath, [`${EXT}/connector/server.mjs`], { env: { ...process.env, HOME, OPENAGENT_PORT: String(PORT) }, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map(); let next = 1;
  readline.createInterface({ input: child.stdout }).on('line', (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  const rpc = (method, params) => new Promise((resolve) => { const n = next++; waiting.set(n, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  await rpc('initialize', { clientInfo: { name, version: '1' } });
  return { child, call: async (tool, input = {}) => { const r = (await rpc('tools/call', { name: tool, arguments: input })).result; return (r.isError ? 'ERROR ' : '') + r.content[0].text; } };
};
// The minute and a half after which a quiet app counts as finished is cut to four seconds here.
await worker.evaluate(() => { const real = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms === 90000 ? 4000 : ms, ...rest); });
await person('/mine-outside');
const A = await outside('claude-code'), B = await outside('claude-code');
await Promise.all([A.call('open_tab', { url: `${SITE}/a-1` }), B.call('open_tab', { url: `${SITE}/b-1` })]);
await Promise.all([A.call('open_tab', { url: `${SITE}/a-2` }), B.call('open_tab', { url: `${SITE}/b-2` })]);
tabs = await strip();
check('two agent apps connected at once: a group each, named and told apart', of('/a-1')?.group?.id === of('/a-2')?.group?.id && of('/b-1')?.group?.id === of('/b-2')?.group?.id && of('/a-1')?.group && of('/a-1').group.id !== of('/b-1').group?.id && [of('/a-1'), of('/b-1')].map((t) => t.group.title).sort().join() === 'Claude Code,Claude Code 2' && of('/a-1').group.color !== of('/b-1').group.color, show(tabs.filter((t) => /^\/[ab]-/.test(t.url))));
const [readA, readB] = await Promise.all([A.call('get_page_text'), B.call('get_page_text')]);
check('each reads its own page', /Page \/a-2/.test(readA) && /Page \/b-2/.test(readB), `${readA.slice(0, 40)} | ${readB.slice(0, 40)}`);
await A.call('navigate', { url: `${SITE}/a-3` });
check('one moving on leaves the other where it was', /Page \/b-2/.test(await B.call('get_page_text')) && !!(await at('/a-3')) && !!(await at('/b-2')));
const [sw, cl] = [await A.call('switch_tab', { tab_id: of('/b-1').id }), await A.call('close_tab', { tab_id: of('/b-1').id })];
check('neither may switch to or close the other\'s tab', /^ERROR .*another agent/.test(sw) && /^ERROR .*another agent/.test(cl) && !!(await at('/b-1')), sw);
const listed = await A.call('list_tabs');
check('nor sees them listed', !/\/b-[12]/.test(listed) && /\/a-1 \(opened by you\)/.test(listed) && /belong to other agents/.test(listed));
check('an agent may close a tab it opened', /^Closed/.test(await A.call('close_tab', { tab_id: of('/a-1').id })) && !(await at('/a-1')));
check('the person\'s tab is as it was', (await at('/mine-outside'))?.group === null && (await at('/mine-outside'))?.active);
const chips = await panel.locator('#sessions .session-pair', { hasText: 'Claude Code' }).allTextContents();
check('both are in the conversation list with their tabs', chips.length === 2 && chips.some((c) => /Show tabs \(1\)/.test(c)) && chips.some((c) => /Show tabs \(2\)/.test(c)), chips.join(' | '));

check('an outside app that has gone quiet counts as finished: folded', await until(async () => (await at('/b-1'))?.group?.collapsed === true, 12000), show((await strip()).filter((t) => /^\/[ab]-/.test(t.url))));
await B.call('get_page_text');
check('it opens again when that app comes back, on its own tab', (await at('/b-1'))?.group?.collapsed === false && /Page \/b-2/.test(await B.call('get_page_text')));

A.child.kill(); B.child.kill();
}
if (PART === 'built-in') {
// ------------------------------------------------ the built-in agent, the button on a page, the builder
await configure({ provider: 'custom', language: 'en', resolvedLanguage: 'en', approvalMode: 'auto', streaming: false, planMode: 'off', providers: { custom: { baseUrl: `${SITE}/v1`, model: 'stand-in', apiKey: 'x' } } });
await person('/mine-builtin');
const built = await ask(`Compare prices\nCALL open_tab {"url":"${SITE}/built-1"}\nCALL open_tab {"url":"${SITE}/built-2"}`);
await sleep(500); tabs = await strip();
check('built-in agent: its two tabs in one folded group, the person\'s tab in none', of('/built-1')?.group && of('/built-1').group.id === of('/built-2')?.group?.id && of('/built-1').group.collapsed && of('/mine-builtin')?.group === null, `${show(tabs.filter((t) => /built/.test(t.url)))} ${built.said.slice(0, 80)}`);
const front = (await at('/mine-builtin')).id;
const [one, two] = await Promise.all([ask('First\nCALL wait {"seconds":4}\nCALL get_page_text {}', { tabId: front }), sleep(1200).then(() => ask(`Second\nCALL navigate {"url":"${SITE}/second"}`, { tabId: front }))]);
check('two of them sent from the same page: the second gets a tab of its own', /mine-builtin/.test(one.said) && !!(await at('/mine-builtin')) && (await at('/second'))?.group?.title.startsWith('Second'), `${one.said.slice(0, 60)} | ${two.said.slice(0, 60)}`);

const mine3 = await person('/mine-widget');
const isolated = await context.newCDPSession(mine3);
const worlds = []; isolated.on('Runtime.executionContextCreated', (e) => worlds.push(e.context)); await isolated.send('Runtime.enable'); await sleep(300);
const own = worlds.find((w) => w.origin?.startsWith('chrome-extension://') || w.name === 'OpenAgent — AI Browser Agent');
await isolated.send('Runtime.evaluate', { contextId: own?.id, expression: `chrome.runtime.connect({ name: 'widget' }).postMessage({ type: 'ask', text: ${JSON.stringify(`From the page\nCALL open_tab {"url":"${SITE}/widget-1"}`)} })` });
await until(async () => (await at('/widget-1'))?.group?.collapsed);
check('asked from the button on a page: same rules', (await at('/widget-1'))?.group?.title.startsWith('From the page') && (await at('/mine-widget'))?.group === null, show((await strip()).filter((t) => /widget/.test(t.url))));

const builder = await context.newPage(); await builder.goto(`chrome-extension://${id}/apps/builder.html`); await builder.bringToFront(); await sleep(600);
await ask(`Build it\nCALL navigate {"url":"${SITE}/for-builder"}`); await sleep(300); tabs = await strip();
check('asked from the builder: the builder tab stays, in no group; the agent works in its own', tabs.find((t) => t.url.includes('/apps/builder.html'))?.group === null && of('/for-builder')?.group?.title.startsWith('Build it'), show(tabs.filter((t) => /builder/.test(t.url))));
// The builder's own conversation, sent from its own box: "Show tabs" is in its header, where the conversation list is not shown.
const talk = builder.frameLocator('#panel'), showIt = builder.locator('#show-tabs');
await builder.reload(); await builder.bringToFront(); await sleep(1000); // a conversation of its own again: the one made above was opened by another page
check('the builder\'s conversation has no tab yet: no Show tabs, though other conversations have some', await showIt.isHidden());
await talk.locator('#input').fill(`Make a page\nCALL open_tab {"url":"${SITE}/made-1"}\nCALL open_tab {"url":"${SITE}/made-2"}`); await talk.locator('#send').click();
await until(async () => (await at('/made-2'))?.group?.collapsed && (await showIt.isVisible()));
check('once its agent has opened two: Show tabs (2)', (await showIt.isVisible()) && (await showIt.textContent()) === 'Show tabs (2)' && (await showIt.getAttribute('title')).startsWith('Show the tabs of "'), await showIt.textContent());
if (process.env.SHOTS) await builder.screenshot({ path: path.join(process.env.SHOTS, 'builder-en.png') });
await showIt.click();
check('it opens that agent\'s group and brings its last tab up', await until(async () => { const t = await at('/made-2'); return t?.active && t.group.collapsed === false; }, 5000), show((await strip()).filter((t) => /made/.test(t.url))));
await panel.evaluate(async (ids) => chrome.tabs.remove(ids), (await strip()).filter((t) => /^\/made/.test(t.url)).map((t) => t.id));
check('and is gone when those tabs are closed', await until(() => showIt.isHidden(), 5000));
await panel.evaluate(async () => { const { config } = await chrome.storage.local.get('config'); await chrome.storage.local.set({ config: { ...config, language: 'ar', resolvedLanguage: 'ar' } }); });
await builder.setViewportSize({ width: 390, height: 800 }); await builder.reload(); await sleep(1000);
await talk.locator('#input').fill(`Make another\nCALL open_tab {"url":"${SITE}/made-3"}`); await talk.locator('#send').click(); await until(async () => (await at('/made-3'))?.group?.collapsed); await sleep(300); // while it works, the blank tab it started in counts too
const arabic = await builder.evaluate(() => { const b = document.getElementById('show-tabs').getBoundingClientRect(), h = document.getElementById('talk-title').getBoundingClientRect(); return { text: document.getElementById('show-tabs').textContent, left: b.right <= h.left, fits: document.documentElement.scrollWidth <= innerWidth }; });
check('in Arabic at phone width: ورّني التابات, at the far left of the header, nothing cut', arabic.text === 'ورّني التابات (١)' && arabic.left && arabic.fits, JSON.stringify(arabic));
if (process.env.SHOTS) await builder.screenshot({ path: path.join(process.env.SHOTS, 'builder-ar.png') });
await panel.evaluate(async () => { const { config } = await chrome.storage.local.get('config'); await chrome.storage.local.set({ config: { ...config, language: 'en', resolvedLanguage: 'en' } }); });

const blank = await ask('Just say hello'); await sleep(500);
check('a run that opened nothing leaves no empty tab behind', !(await strip()).some((t) => t.url === 'about:blank' && t.group), blank.said);

}
check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
