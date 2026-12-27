// Sources and saved jobs notice that a site changed: the shape learned, what
// counts as a change, when it is stale, what is said, and the way back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEARN_RUNS, RELEARN_AFTER, formatList, formatRun, healthState, kindOf, listAdapters, readHealth, runAdapter, saveAdapter, validateSpec } from '../dist/adapters/index.js';
import { getJob, jobProblem, noteCheck, noteRun, saveJob, writeJob } from '../dist/jobs/index.js';
import { exportLog } from '../dist/log/index.js';
import { readingFromLastRun } from '../dist/apps/index.js';

const memoryStore = () => {
  const data = new Map();
  return { get: async (key) => structuredClone(data.get(key)), set: async (key, value) => void data.set(key, structuredClone(value)) };
};
const base = (over = {}) => ({
  id: 'shop.orders', version: 1, title: 'Orders', site: 'shop.example', kind: 'read',
  source: { url: 'https://shop.example/orders' },
  extract: { items: '.o', fields: { title: { sel: 'b' }, url: { sel: 'a', attr: 'href' }, price: { sel: '.p' }, note: { sel: '.n' } } },
  contract: { minItems: 2, fields: { title: { type: 'string' }, url: { type: 'url' }, note: { type: 'string', required: false } } },
  ...over,
});
const specOf = (over) => { const made = validateSpec(base(over)); assert.equal(made.ok, true, made.errors?.join()); return made.spec; };
const items = (n = 20, change = {}) => Array.from({ length: n }, (_, i) => ({ title: `Order ${i}`, url: `https://shop.example/o/${i}`, price: `SAR ${100 + i}`, note: 'hi', ...change }));
const page = (list, over = {}) => ({ url: 'https://shop.example/orders', ready: true, itemCount: list.length, items: list, ...over });

/** A source with a store, run on whatever its page gives next. */
const source = (spec = specOf(), store = memoryStore()) => {
  let day = 0;
  const run = async (raw, with_ = spec) => runAdapter(with_, { extract: async (...args) => { const got = typeof raw === 'function' ? raw(...args) : raw; if (got instanceof Error) throw got; return got; } }, { store, now: () => new Date(Date.UTC(2026, 11, ++day)) });
  const learnt = async (list = items()) => { for (let i = 0; i < LEARN_RUNS; i++) assert.equal((await run(page(list))).drift, undefined); };
  return { store, run, learnt, health: async () => (await readHealth(store))[spec.id] };
};

test('drift: kinds of values, in both kinds of digits; times in words are text', () => {
  assert.deepEqual(['https://a.b', '2026-12-01T10:00', '3/4/2026', '1,200.50', 'SAR 120', '١٬٢٠٠ ر.س', '12%', '3h', '12K views', 'Order 5', 'ORD-1'].map(kindOf),
    ['url', 'date', 'date', 'number', 'number', 'number', 'number', 'text', 'text', 'text', 'text']);
});

test('drift: the shape is learned from good runs and holds kinds and counts, no values', async () => {
  const s = source();
  await s.learnt();
  const health = await s.health();
  assert.equal(healthState(health), 'ok');
  assert.deepEqual(health.shape.items, { typical: 20, least: 20 });
  assert.deepEqual(health.shape.fields.price, { present: 1, kind: 'number' });
  assert.equal(health.shape.runs, LEARN_RUNS);
  assert.ok(!JSON.stringify(health).includes('Order'));
});

test('drift: a shape learned from too few runs is not enforced', async () => {
  const s = source();
  for (let i = 1; i < LEARN_RUNS; i++) await s.run(page(items()));
  const result = await s.run(page(items(20, { price: null })));
  assert.equal(result.ok, true);
  assert.notEqual(result.drift?.level, 'breaking');
  assert.equal(healthState(await s.health()), 'ok');
});

test('drift: a few more or fewer items, or a field that appears, passes quietly and is learned', async () => {
  const s = source();
  await s.learnt(items(20, { note: null }));
  const result = await s.run(page(items(16)));
  assert.equal(result.drift.level, 'minor');
  assert.equal(result.problem, undefined);
  assert.match(formatRun(result), /harmless: "note" now has a value; 16 items, usually about 20/);
  const health = await s.health();
  assert.equal(healthState(health), 'ok');
  assert.ok(health.shape.fields.note.present > 0 && health.shape.items.typical < 20);
});

test('drift: a field that was always there goes missing: one bad run is a doubt, two are stale, with the items still given', async () => {
  const s = source();
  await s.learnt();
  const first = await s.run(page(items(20, { price: null })));
  assert.equal(first.ok, true);
  assert.deepEqual([first.drift.level, first.drift.gone, first.problem], ['breaking', ['price'], undefined]);
  assert.match(formatRun(first), /MAY HAVE CHANGED.*price/);
  assert.equal(healthState(await s.health()), 'suspect');
  const second = await s.run(page(items(20, { price: null })));
  assert.equal(second.items.length, 20);
  assert.match(second.problem, /shop\.example changed its page; this source needs repairing/);
  const health = await s.health();
  assert.equal(healthState(health), 'stale');
  assert.equal(health.lastOkAt.slice(0, 10), '2026-12-03', 'the last time it was whole');
  assert.match(formatRun(second), /NEEDS REPAIR.*price.*SAME id/);
});

test('drift: a good run between two bad ones starts the count again', async () => {
  const s = source();
  await s.learnt();
  await s.run(page(items(20, { price: null })));
  await s.run(page(items()));
  await s.run(page(items(20, { price: null })));
  assert.equal(healthState(await s.health()), 'suspect');
});

test('drift: a field that changes kind, and a contract that used to pass, both break', async () => {
  const s = source();
  await s.learnt();
  const kind = await s.run(page(items(20, { price: 'See details' })));
  assert.deepEqual(kind.drift.changed, [{ field: 'price', was: 'number', now: 'text' }]);
  const failed = await s.run(page(items(20, { url: null })));
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.drift.gone, ['url']);
  assert.ok(failed.problem);
});

test('drift: an optional field that goes is said, not held against the source; so is one that was often missing', async () => {
  const s = source();
  await s.learnt();
  assert.equal((await s.run(page(items(20, { note: null })))).drift.level, 'minor');
  const rare = source();
  await rare.learnt(items(5).map((item, i) => ({ ...item, price: i < 2 ? item.price : null })));
  assert.notEqual((await rare.run(page(items(5, { price: null })))).drift?.level, 'breaking');
});

test('drift: zero items, or far fewer than usual, break; a list that stays short but whole becomes the new normal', async () => {
  const s = source();
  await s.learnt();
  assert.equal((await s.run(page([]))).drift.empty, true);
  const few = await s.run(page(items(3)));
  assert.deepEqual(few.drift.few, { now: 3, typical: 20 });
  assert.ok(few.problem);
  assert.equal(few.items.length, 3, 'the short list is still given: it may be true');
  for (let i = 2; i <= RELEARN_AFTER; i++) await s.run(page(items(3)));
  const health = await s.health();
  assert.equal(healthState(health), 'ok');
  assert.equal(health.shape.items.typical, 3);
});

test('drift: signed out and offline are not the site changing', async () => {
  const s = source();
  await s.learnt();
  for (let i = 0; i < 3; i++) await s.run(page([], { ready: false, signedOut: true }));
  for (let i = 0; i < 3; i++) await s.run(new Error('offline'));
  const health = await s.health();
  assert.equal(healthState(health), 'failing');
  assert.equal(health.failures, 3);
});

test('drift: a source that never worked is failing, not changed', async () => {
  const s = source();
  for (let i = 0; i < 3; i++) await s.run(page([]));
  assert.equal(healthState(await s.health()), 'failing');
});

test('drift: a repaired source is healthy after one good run and learns its shape anew', async () => {
  const s = source();
  await s.learnt();
  for (let i = 0; i < 2; i++) await s.run(page([]));
  assert.equal(healthState(await s.health()), 'stale');
  const repaired = specOf({ version: 2 });
  await s.run(page([]), repaired);
  assert.equal(healthState(await s.health()), 'stale', 'a repair that does not work leaves it stale');
  const good = await s.run(page(items(7)), repaired);
  assert.equal(good.problem, undefined);
  const health = await s.health();
  assert.equal(healthState(health), 'ok');
  assert.deepEqual([health.version, health.shape.runs, health.shape.items.typical], [2, 1, 7]);
});

const dataSpec = (over = {}) => base({
  data: { match: '/api/orders', items: 'data', fields: { title: 't', url: 'u', price: 'p' } }, extract: undefined,
  contract: { minItems: 2, fields: { title: { type: 'string' } } }, ...over,
});

test('drift: a data source may carry the drawn page as its second way, and keeps it when saved again', () => {
  const drawn = { items: '.o', fields: { title: { sel: 'b' } } };
  for (const given of [{ drawn }, { extract: drawn }]) {
    const made = validateSpec(dataSpec(given));
    assert.equal(made.ok, true, made.errors?.join());
    assert.deepEqual(made.spec.drawn, drawn);
    assert.equal(made.spec.extract.items, 'html');
    assert.deepEqual(validateSpec(made.spec).spec, made.spec);
  }
  assert.match(validateSpec(dataSpec({ drawn: { items: '.o', fields: { other: {} } } })).errors.join(), /drawn\.fields\.other.*drawn\.fields must hold "title"/);
  assert.equal(validateSpec(dataSpec()).spec.drawn, undefined);
});

test('drift: a stale data source is read from the drawn page, says so, and goes back to its data', async () => {
  const spec = validateSpec(dataSpec({ drawn: { items: '.o', fields: { title: { sel: 'b' } } } })).spec;
  const s = source(spec);
  const good = items(20).map(({ note: _note, ...rest }) => rest);
  await s.learnt(good);
  let asked = [];
  const broken = (_source, extract, options) => { asked.push(options.data ? (options.visible ? 'data, shown' : 'data') : 'page'); return options.data ? page([], { ready: false }) : page(items(8).map(({ title }) => ({ title }))); };
  const first = await s.run(broken);
  assert.equal(first.ok, false, 'one bad run is not enough to give up on the data');
  asked = [];
  const second = await s.run(broken);
  assert.deepEqual([second.ok, second.fromPage, second.items.length], [true, true, 8]);
  assert.match(second.problem, /changed the data.*drawn page/);
  assert.match(formatRun(second), /read from the drawn page instead/);
  assert.match(formatList([{ ...spec, origin: 'user', fields: [] }], await readHealth(s.store)), /NEEDS REPAIR since.*drawn page meanwhile/);
  asked = [];
  await s.run(broken);
  assert.deepEqual(asked, ['data', 'page'], 'the data gets one quiet try once it is known to be stale');
  const back = await s.run(page(good));
  assert.deepEqual([back.ok, back.fromPage, back.problem], [true, undefined, undefined]);
  assert.equal(healthState(await s.health()), 'ok');
});

test('drift: with no drawn page, or one that does not work either, the failure stands', async () => {
  for (const over of [{}, { drawn: { items: '.o', fields: { title: { sel: 'b' } } } }]) {
    const s = source(validateSpec(dataSpec(over)).spec);
    await s.learnt(items());
    await s.run(page([], { ready: false }));
    const result = await s.run(page([], { ready: false }));
    assert.equal(result.ok, false);
    assert.match(result.problem, /changed its page/);
    assert.equal((await s.health()).readsPage, undefined);
  }
});

test('drift: what an app reads carries the sentence, with the items, unless it is signed out or offline', () => {
  const last = { fetchedAt: '2026-12-01', items: [{ title: 'A' }] };
  assert.deepEqual(readingFromLastRun(last, 'X changed'), { ok: true, items: last.items, fetchedAt: last.fetchedAt, problem: 'X changed' });
  assert.equal(readingFromLastRun({ ...last, failure: { at: '', stage: 'contract', reason: 'No items' } }, 'X changed').problem, 'X changed');
  assert.equal(readingFromLastRun({ ...last, failure: { at: '', stage: 'signed-out', reason: 'Signed out' } }, 'X changed').problem, 'Signed out');
  assert.deepEqual(readingFromLastRun(undefined, 'X changed'), { ok: false, items: [], problem: 'X changed' });
  assert.equal('problem' in readingFromLastRun(last), false);
});

const like = () => writeJob({ id: 'like', name: 'Like', inputs: [{ name: 'post', example: 'https://shop.example/p/secret-1' }], steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', target: { tag: 'button', label: 'Like' } }] }).job;
const missed = { ok: false, missing: { step: 2, what: 'button "Like"' } };

test('drift: a job is stale after its element is missing twice in a row; a good run, a passing dry run or saving it again clears that', async () => {
  const store = memoryStore();
  await saveJob(store, like());
  await noteRun(store, 'like', 'Stopped', 1, missed);
  await noteRun(store, 'like', 'Done', 2, { ok: true });
  await noteRun(store, 'like', 'Stopped', 3, missed);
  await noteRun(store, 'like', 'Stopped: offline', 4);
  assert.equal(jobProblem(await getJob(store, 'like')), undefined);
  await noteRun(store, 'like', 'Stopped', 5, missed);
  assert.match(jobProblem(await getJob(store, 'like')), /shop\.example changed its page; this saved job needs repairing\. Step 2 no longer finds button "Like"/);
  await noteCheck(store, 'like', 'failed', 'no');
  assert.ok((await getJob(store, 'like')).health.staleSince);
  await noteCheck(store, 'like', 'ok', 'yes');
  assert.equal(jobProblem(await getJob(store, 'like')), undefined);
  for (const at of [6, 7]) await noteRun(store, 'like', 'Stopped', at, missed);
  await saveJob(store, like());
  assert.equal((await getJob(store, 'like')).health, undefined);
});

test('drift: the build log carries the health of sources and jobs, and no values', async () => {
  const s = source();
  assert.equal((await saveAdapter(s.store, base())).ok, true);
  await s.learnt();
  for (let i = 0; i < 2; i++) await s.run(page(items(20, { price: null })));
  await saveJob(s.store, like());
  for (const at of [1, 2]) await noteRun(s.store, 'like', 'Stopped at https://shop.example/p/secret-1', at, missed);
  const { health } = await exportLog(s.store, {});
  assert.deepEqual([health.sources[0].id, health.sources[0].site, health.sources[0].state, health.sources[0].runs, health.sources[0].drift.gone], ['shop.orders', 'shop.example', 'stale', LEARN_RUNS + 2, ['price']]);
  assert.deepEqual([health.jobs[0].id, health.jobs[0].state, health.jobs[0].missing.step], ['like', 'stale', 2]);
  assert.ok(!/secret-1|Order \d/.test(JSON.stringify(health)));
  assert.match(formatList(await listAdapters(s.store), await readHealth(s.store)), /shop\.orders.*NEEDS REPAIR.*price/);
});
