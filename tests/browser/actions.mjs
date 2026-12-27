// A browser check with no model: an app gets an action (like, save) without the agent doing it first.
//   NODE_PATH=$(npm root -g) node tests/browser/actions.mjs
// A stand-in site has a feed whose posts have Like and Save buttons, and counts every press.
// The stand-in for Claude Code calls the tools: write a job, dry-run it, wire it to an app.
// Proven: writing and dry-running press nothing; a wrong or unclear target is reported; an app
// cannot press an unchecked job; and the person's own press, after their yes, lands exactly once.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28400 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const SITE = `http://127.0.0.1:${WEB}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const print = (line) => process.stdout.write(`${line}\n`);

// The stand-in site. Every press, and anything else that is not a plain read, is kept.
const presses = [];
const buttons = (n) => `<button class="like" aria-label="Like" onclick="press(${n},'like')">♥</button> <button class="save" onclick="press(${n},'save')">Save</button>`;
const SCRIPT = `<script>function press(post, what){ fetch('/press?post=' + post + '&what=' + what, { method: 'POST' }); event.target.disabled = true; }</script>`;
const site = http.createServer((req, res) => {
  const url = new URL(req.url, SITE);
  if (req.method !== 'GET') { presses.push(`${url.searchParams.get('what')}:${url.searchParams.get('post')}`); res.end('ok'); return; }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  const post = /^\/post\/(\d+)$/.exec(url.pathname)?.[1];
  if (post) res.end(`<!doctype html><title>Post ${post}</title><h1>Post ${post}</h1><p>Words of post ${post}.</p>${buttons(post)}${SCRIPT}`);
  else res.end(`<!doctype html><title>Feed</title><h1>Feed</h1>${[1, 2, 3].map((n) => `<article data-post="${n}"><a href="/post/${n}">Post ${n}</a> ${buttons(n)}</article>`).join('')}${SCRIPT}`);
}).listen(WEB);

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const profile = mkdtempSync(path.join(tmpdir(), 'oa-actions-'));
const context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 420, height: 1100 }, deviceScaleFactor: 1, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const panel = await context.newPage(); panel.on('pageerror', (e) => errors.push('panel ' + e));
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate((port) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } }), PORT);
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.reload(); await sleep(500);
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); print(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 420) : ''}`); };
const until = async (fn, ms = 60000) => { for (let i = 0; i < ms / 250; i++) { if (await fn()) return true; await sleep(250); } return false; };

// One conversation in the Agent tab; each message is one tool call by the stand-in agent.
await panel.locator('[data-view="agent"]').first().click();
let calls = 0;
const tool = async (name, args = {}) => {
  calls += 1;
  await panel.fill('#input', `TOOL ${name} ${JSON.stringify(args)}`);
  await panel.locator('#send').click();
  const said = () => panel.locator('#transcript').innerText();
  const marks = async () => ((await said()).match(/PID \d+ /g) || []).length;
  if (!(await until(async () => (await marks()) >= calls, 90000))) return `NO ANSWER to ${name}`;
  await sleep(300);
  const text = await said();
  return text.slice(text.lastIndexOf('PID '));
};
const job = (jobId) => panel.evaluate(async (wanted) => ((await chrome.storage.local.get('jobs.saved'))['jobs.saved'] || []).find((j) => j.id === wanted), jobId);
const likeJob = (label) => ({
  id: 'like-post', name: 'Like a post', description: 'Presses Like on one post.',
  inputs: [{ name: 'post', example: `${SITE}/post/1`, description: 'The post' }],
  steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', target: { tag: 'button', label }, says: 'Press Like' }],
});

// 1. Written, not done.
let out = await tool('write_job', likeJob('Likee'));
let saved = await job('like-post');
check('a job is written from a description of the page, in the same step form', /Wrote "Like a post"/.test(out) && saved?.authored === true && saved.steps.length === 2 && saved.steps[1].tool === 'click' && saved.site === '127.0.0.1', out);
check('writing a job presses nothing', presses.length === 0, presses.join(','));
out = await tool('run_job', { id: 'like-post', inputs: { post: `${SITE}/post/1` } });
check('the agent cannot run a written job it has not dry-run', /ERROR/.test(out) && /has not passed a dry run/.test(out) && presses.length === 0, out);

// 2. The app is wired before the job is checked: the self-check says so, and the app cannot press.
const html = `<body><h1>My feed</h1><p>Post 2 from the feed, with its own Like button.</p><button id="like">Like post 2</button><p id="out"></p><script>
document.getElementById('like').addEventListener('click', async () => { const r = await oa.act('like-post', { post: '${SITE}/post/2' }); document.getElementById('out').textContent = (r.ok ? 'OK ' : 'NO ') + r.text; });
</script></body>`;
out = await tool('save_app', { app: { id: 'my-feed-actions', name: 'Feed with actions', description: 'Like from the app.', permissions: { adapters: [], jobs: ['like-post'] }, html } });
check('the app self-check says its button calls a job that was never dry-run', /oa\.act\("like-post"\)/.test(out) && /NEVER DRY-RUN/.test(out), out);
const app = context.pages().find((p) => p.url().includes('apps/host.html')) ?? (await context.waitForEvent('page'));
app.on('pageerror', (e) => errors.push('app ' + e));
await app.bringToFront();
await app.locator('#allow').click();
const frame = app.frameLocator('#frame');
const appSays = () => frame.locator('#out').innerText();
await frame.locator('#like').click();
await until(async () => (await appSays()).length > 0, 8000);
check('an app cannot press an unchecked job: no question is shown and nothing is pressed', /^NO .*has not been checked/.test(await appSays()) && (await app.locator('#act').isHidden()) && presses.length === 0, await appSays());

// 3. The dry run reports a wrong target and an unclear one, pressing nothing.
await panel.bringToFront();
out = await tool('dry_run_job', { id: 'like-post' });
saved = await job('like-post');
check('dry run: a wrong target is reported as not found, with what is on the page', /nothing was pressed/.test(out) && /Press Like — NOT FOUND/.test(out) && /button "Like"/.test(out) && /FAILED/.test(out) && saved.check?.state === 'failed', out);
check('dry run: the address was really opened', /opened \(http:\/\/127\.0\.0\.1:\d+\/post\/1\)/.test(out), out);
out = await tool('write_job', { id: 'like-on-feed', name: 'Like on the feed', steps: [{ tool: 'navigate', url: `${SITE}/feed` }, { tool: 'click', target: { label: 'Like' } }] });
out = await tool('dry_run_job', { id: 'like-on-feed' });
check('dry run: a target that fits three buttons is reported as unclear', /FOUND 3 TIMES/.test(out) && /FAILED/.test(out) && (await job('like-on-feed')).check?.state === 'failed', out);
check('the failed dry runs pressed nothing', presses.length === 0, presses.join(','));

// 4. Fixed, by the element's ref from the page as the agent reads it, and dry-run until found.
await tool('navigate', { url: `${SITE}/post/1` });
out = await tool('find', { query: 'Like' });
const ref = /\[(ref\d+)\][^\n]*Like/.exec(out)?.[1] ?? /(ref\d+)/.exec(out)?.[1];
out = await tool('write_job', { ...likeJob('unused'), steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', ref, says: 'Press Like' }] });
saved = await job('like-post');
check('a step can name its element by the ref the agent sees; it is described, not pressed', /Wrote/.test(out) && saved.steps[1].target?.label === 'Like' && saved.steps[1].target?.tag === 'button' && saved.steps[1].input.ref === undefined && presses.length === 0, `${ref} ${JSON.stringify(saved.steps[1])} ${out}`);
check('writing a job again clears its old dry run', saved.check === undefined);
out = await tool('dry_run_job', { id: 'like-post', inputs: { post: `${SITE}/post/3` } });
saved = await job('like-post');
check('dry run: every step found exactly once, on another post than the one looked at', /Press Like — FOUND once/.test(out) && /PASSED\./.test(out) && saved.check?.state === 'ok', out);
check('the passing dry run pressed nothing either', presses.length === 0, presses.join(','));
out = await tool('list_jobs');
check('list_jobs says which written jobs an app can use', /like-post[^\n]*Written and dry-run/.test(out) && /like-on-feed[^\n]*NOT DRY-RUN/.test(out), out);
out = await tool('check_app', { id: 'my-feed-actions' });
check('the app self-check no longer complains about the job', !/DRY-RUN/.test(out) && !/like-post/.test(out.split('What it asked')[0]), out);

// 5. The person presses. No first, then yes: one press, on the post the button named.
await app.bringToFront();
if (await app.locator('#allow').isVisible()) await app.locator('#allow').click();
await frame.locator('#like').click();
await until(() => app.locator('#act').isVisible(), 8000);
const asked = await app.locator('#act').innerText();
check('pressing the app\'s button asks first, showing the job and the exact address', /Like a post/.test(asked) && asked.includes(`${SITE}/post/2`) && presses.length === 0, asked);
await app.locator('#act-no').click();
await until(async () => /said no/.test(await appSays()), 8000);
await sleep(1500);
check('No: nothing is pressed', /^NO The person said no/.test(await appSays()) && presses.length === 0, await appSays());
await frame.locator('#like').click();
await until(() => app.locator('#act').isVisible(), 8000);
await app.locator('#act-yes').click();
await until(async () => /^OK /.test(await appSays()), 30000);
await sleep(3500);
check('Yes: Like is pressed exactly once, on post 2', presses.length === 1 && presses[0] === 'like:2', `${presses.join(',')} | ${await appSays()}`);
const open = await panel.evaluate(() => chrome.tabs.query({}).then((all) => all.map((t) => t.url)));
check('the job worked in a tab of its own and closed it', !open.includes(`${SITE}/post/2`), open.filter((u) => u.startsWith('http')).join(' '));

// 6. A second action added by a small edit: Save, on the feed itself, by a selector with an input in it.
await panel.bringToFront();
await tool('write_job', { id: 'save-on-feed', name: 'Save a post', inputs: [{ name: 'post_id', example: '3' }], steps: [{ tool: 'navigate', url: `${SITE}/feed` }, { tool: 'click', target: { selector: '[data-post="{{post_id}}"] button.save' } }] });
out = await tool('dry_run_job', { id: 'save-on-feed' });
check('dry run: a selector with an input names one of the three Save buttons', /FOUND once/.test(out) && /PASSED\./.test(out) && presses.length === 1, out);
out = await tool('edit_app', { id: 'my-feed-actions', jobs: ['save-on-feed'], edits: [{ find: '<p id="out"></p>', replace: `<button id="save">Save post 3</button><p id="out"></p><script>document.addEventListener('click', async (e) => { if (e.target.id !== 'save') return; const r = await oa.act('save-on-feed', { post_id: '3' }); document.getElementById('out').textContent = (r.ok ? 'OK ' : 'NO ') + r.text; });</script>` }] });
const edited = await panel.evaluate(async () => ((await chrome.storage.local.get('apps.user'))['apps.user'] || {})['my-feed-actions']?.permissions);
check('edit_app adds the job to the app\'s permissions with the button', /Applied 1 edit/.test(out) && JSON.stringify(edited?.jobs) === '["like-post","save-on-feed"]' && !/DRY-RUN/.test(out), `${JSON.stringify(edited)} ${out}`);
await app.bringToFront();
await until(() => app.locator('#allow').isVisible(), 8000);
check('an app that asks for one more job must be allowed again', await app.locator('#allow').isVisible());
await app.locator('#allow').click();
await frame.locator('#save').click();
await until(() => app.locator('#act').isVisible(), 8000);
await app.locator('#act-yes').click();
await until(async () => /^OK /.test(await appSays()), 30000);
await sleep(3500);
check('Save is pressed once, on post 3 and no other', presses.length === 2 && presses[1] === 'save:3', presses.join(','));

// 7. What the person sees in the panel, in both languages.
await panel.bringToFront();
await panel.locator('[data-view="apps"]').first().click(); await sleep(800);
const cards = () => panel.locator('[data-group="jobs"] [data-check]').evaluateAll((all) => all.map((p) => `${p.dataset.check}: ${p.textContent}`));
let shown = await cards();
check('the Apps tab says which written jobs were checked', shown.length === 3 && shown.filter((s) => /^ok: .*checked on the site without pressing/.test(s)).length === 2 && shown.some((s) => /^failed: .*not checked on the site yet/.test(s)), shown.join(' | '));
await panel.evaluate(async () => { const c = (await chrome.storage.local.get('config')).config; await chrome.storage.local.set({ config: { ...c, language: 'ar' } }); }); await panel.reload(); await panel.locator('[data-view="apps"]').first().click(); await sleep(800);
shown = await cards();
check('and in Arabic, right to left', (await panel.evaluate(() => document.documentElement.dir)) === 'rtl' && shown.some((s) => /بدون ما يضغط شي/.test(s)) && shown.some((s) => /ما تأكّد منها/.test(s)), shown.join(' | '));

check('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); service.kill(); site.close();
print(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(0);
