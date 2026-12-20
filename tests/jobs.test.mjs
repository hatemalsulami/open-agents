import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ENOUGH, buildJob, fillStep, getJob, listJobs, markSaved, noteRun, pickTarget, readTrace, removeJob, saveJob, sayStep, scoreTarget, traceStep,
} from '../dist/jobs/index.js';

const memory = () => { const data = new Map(); return { get: async (k) => data.get(k) ?? undefined, set: async (k, v) => { data.set(k, structuredClone(v)); }, data }; };
const BOX = { tag: 'input', type: 'search', name: 'q', placeholder: 'Search' };

async function searched(store, owner = 's1') {
  await traceStep(store, owner, { tool: 'navigate', input: { url: 'https://www.shop.test/' }, on: 'about:blank', says: 'Opened https://www.shop.test/' }, 1);
  await traceStep(store, owner, { tool: 'type_text', input: { ref: 'ref4', text: 'red shoes', press_enter: true }, target: BOX, on: 'https://www.shop.test/', says: 'Typed "red shoes" into "Search" and pressed Enter' }, 2);
  await traceStep(store, owner, { tool: 'click', input: { ref: 'ref9' }, target: { tag: 'button', text: 'Newest first' }, on: 'https://www.shop.test/s?q=red+shoes', says: 'Clicked button "Newest first"' }, 3);
  return readTrace(store, owner);
}

test('jobs: what was done becomes steps, and the value that changes becomes an input', async () => {
  const store = memory();
  const trace = await searched(store);
  const built = buildJob({ name: 'Search the shop', inputs: [{ name: 'query', value: 'red shoes', description: 'What to look for' }] }, trace, 5000);
  assert.equal(built.ok, true);
  const { job } = built;
  assert.equal(job.id, 'search-the-shop');
  assert.equal(job.site, 'shop.test');
  assert.deepEqual(job.steps.map((s) => s.tool), ['navigate', 'type_text', 'click']);
  // A ref from one reading of a page is never kept; the lasting description is.
  assert.deepEqual(job.steps[1].input, { text: '{{query}}', press_enter: true });
  assert.deepEqual(job.steps[1].target, BOX);
  assert.equal(job.steps[1].says, 'Typed "{{query}}" into "Search" and pressed Enter');
  assert.deepEqual(job.inputs, [{ name: 'query', description: 'What to look for', example: 'red shoes' }]);

  const filled = fillStep(job.steps[1], { query: 'blue hat' });
  assert.deepEqual(filled, { ok: true, input: { text: 'blue hat', press_enter: true } });
  assert.deepEqual(fillStep(job.steps[1], {}), { ok: false, missing: ['query'] });
  assert.equal(sayStep(job.steps[1], { query: 'blue hat' }), 'Typed "blue hat" into "Search" and pressed Enter');
});

test('jobs: a value inside an address is found in its encoded forms and encoded again when run', async () => {
  const trace = [{ tool: 'navigate', input: { url: 'https://shop.test/s?q=red+shoes&lang=ar' }, on: 'about:blank', says: 'Opened https://shop.test/s?q=red+shoes&lang=ar', at: 1 }];
  const built = buildJob({ name: 'Open results', inputs: [{ name: 'query', value: 'red shoes' }] }, trace);
  assert.equal(built.ok, true);
  assert.equal(built.job.steps[0].input.url, 'https://shop.test/s?q={{query}}&lang=ar');
  assert.equal(fillStep(built.job.steps[0], { query: 'قهوة & شاي' }).input.url, `https://shop.test/s?q=${encodeURIComponent('قهوة & شاي')}&lang=ar`);
});

test('jobs: a job that did not start by opening a page starts at the page its first step was on', async () => {
  const trace = [{ tool: 'click', input: {}, target: { tag: 'a', text: 'Orders' }, on: 'https://shop.test/dashboard', says: 'Clicked link "Orders"', at: 1 }];
  const built = buildJob({ name: 'Orders' }, trace);
  assert.deepEqual(built.job.steps.map((s) => [s.tool, s.input.url ?? '']), [['navigate', 'https://shop.test/dashboard'], ['click', '']]);
});

test('jobs: what cannot be saved is said plainly', async () => {
  const store = memory();
  assert.match(buildJob({ name: 'Nothing' }, []).errors[0], /Do the task first/);
  const trace = await searched(store);
  assert.match(buildJob({ name: '', inputs: [] }, trace).errors[0], /needs a name/);
  assert.match(buildJob({ name: 'X', inputs: [{ name: 'Query', value: 'red shoes' }] }, trace).errors[0], /lower-case/);
  // An input whose value was never used cannot be changed next time.
  assert.match(buildJob({ name: 'X', inputs: [{ name: 'query', value: 'green socks' }] }, trace).errors[0], /was not typed, chosen or opened/);
  assert.match(buildJob({ name: 'X', keep: [2, 9] }, trace).errors[0], /step\(s\) 9/);
  assert.match(buildJob({ name: 'X', keep: [] }, trace).errors[0], /Do the task first/);
});

test('jobs: keep picks steps by number, and the next job starts after the saved ones', async () => {
  const store = memory();
  const trace = await searched(store);
  const built = buildJob({ name: 'Just search', keep: [1, 2], inputs: [{ name: 'query', value: 'red shoes' }] }, trace);
  assert.deepEqual(built.job.steps.map((s) => s.tool), ['navigate', 'type_text']);
  await markSaved(store, 's1', [1, 2], built.job.id);
  assert.deepEqual((await readTrace(store, 's1')).map((s) => s.job ?? null), ['just-search', 'just-search', null]);
  // Another conversation has its own trace.
  assert.deepEqual(await readTrace(store, 's2'), []);
});

test('jobs: only what a saved job can do again is traced, and a trace does not grow without end', async () => {
  const store = memory();
  await traceStep(store, 's1', { tool: 'read_page', input: {}, on: 'https://a.test/', says: '' });
  assert.deepEqual(await readTrace(store, 's1'), []);
  for (let i = 0; i < 50; i++) await traceStep(store, 's1', { tool: 'press_key', input: { key: 'Tab' }, on: 'https://a.test/', says: `Pressed Tab ${i}` }, i);
  const trace = await readTrace(store, 's1');
  assert.equal(trace.length, 40);
  assert.equal(trace.at(-1).says, 'Pressed Tab 49');
});

test('jobs: saved, replaced by id, counted when run, removed', async () => {
  const store = memory();
  const trace = await searched(store);
  const { job } = buildJob({ name: 'Search the shop', inputs: [{ name: 'query', value: 'red shoes' }] }, trace);
  await saveJob(store, job);
  await saveJob(store, { ...job, description: 'Again' });
  assert.equal((await listJobs(store)).length, 1);
  assert.equal((await getJob(store, job.id)).description, 'Again');
  await noteRun(store, job.id, 'Done: 3 steps', 9000);
  const ran = await getJob(store, job.id);
  assert.deepEqual([ran.runs, ran.lastResult, ran.lastRunAt], [1, 'Done: 3 steps', new Date(9000).toISOString()]);
  await removeJob(store, job.id);
  assert.deepEqual(await listJobs(store), []);
});

test('jobs: an element is taken for a target only when it is clearly the one', () => {
  assert.ok(scoreTarget(BOX, { tag: 'input', type: 'search', name: 'q', placeholder: 'Find anything' }) >= ENOUGH);
  // Same kind of element with nothing in common is not it.
  assert.equal(scoreTarget(BOX, { tag: 'input', type: 'search', name: 'email' }), 0);
  assert.equal(scoreTarget(BOX, { tag: 'input', type: 'text', name: 'q' }), 0);
  assert.equal(scoreTarget({ tag: 'button', text: 'Buy' }, { tag: 'a', text: 'Buy' }), 0);
  // A role alone is too little.
  assert.ok(scoreTarget({ tag: 'div', role: 'button', text: 'Save' }, { tag: 'div', role: 'button', text: 'Cancel' }) < ENOUGH);
  assert.ok(scoreTarget({ tag: 'div', role: 'button', text: 'Save' }, { tag: 'div', role: 'button', text: 'Save' }) >= ENOUGH);
});

test('jobs: among elements that read the same, the one in the same place is taken', () => {
  const reply = { tag: 'button', text: 'Post reply' };
  const page = [{ ref: 'a', target: reply }, { ref: 'x', target: { tag: 'button', text: 'Cancel' } }, { ref: 'b', target: reply }, { ref: 'c', target: reply }];
  assert.equal(pickTarget({ ...reply, nth: 1 }, page).ref, 'b');
  assert.equal(pickTarget(reply, page).ref, 'a');
  // Fewer of them than when it was saved: not guessed.
  assert.equal(pickTarget({ ...reply, nth: 5 }, page), undefined);
  assert.equal(pickTarget({ tag: 'button', text: 'Delete' }, page), undefined);
  // A stronger match wins over place.
  assert.equal(pickTarget({ tag: 'button', text: 'Post reply', id: 'r2', nth: 0 }, [{ ref: 'a', target: reply }, { ref: 'b', target: { ...reply, id: 'r2' } }]).ref, 'b');
});

test('jobs: a whole address as an input is taken as given, but only on the job\'s own site', () => {
  const step = { tool: 'navigate', input: { url: '{{post}}' }, says: 'Opened {{post}}' };
  assert.deepEqual(fillStep(step, { post: 'https://community.test/p/7?x=a b' }, 'community.test'), { ok: true, input: { url: 'https://community.test/p/7?x=a b' } });
  assert.equal(fillStep(step, { post: 'https://forum.community.test/p/7' }, 'community.test').ok, true);
  assert.match(fillStep(step, { post: 'https://evil.test/p/7' }, 'community.test').problem, /must be an address on community\.test/);
  assert.match(fillStep(step, { post: 'https://notcommunity.test/p/7' }, 'community.test').problem, /must be an address on/);
  assert.match(fillStep(step, { post: 'javascript:alert(1)' }, 'community.test').problem, /web address/);
  assert.deepEqual(fillStep(step, {}, 'community.test'), { ok: false, missing: ['post'] });
});
