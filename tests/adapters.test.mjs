// Unit tests for the adapter runtime. They run against the compiled output in
// dist/ with a fake browser and an in-memory store — no Chrome needed.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  checkContract,
  formatList,
  formatRun,
  getAdapter,
  listAdapters,
  readHealth,
  readLastRuns,
  saveLastRun,
  removeAdapter,
  runAdapter,
  saveAdapter,
  validateSpec,
} from '../dist/adapters/index.js';

const memoryStore = () => {
  const data = new Map();
  return {
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => void data.set(key, structuredClone(value)),
  };
};

const validSpec = () => ({
  id: 'example.posts',
  version: 1,
  title: 'Example posts',
  site: 'example.com',
  kind: 'read',
  source: { url: 'https://www.example.com/feed', waitFor: '.post' },
  extract: {
    items: '.post',
    fields: { title: { sel: 'h2' }, url: { sel: 'a', attr: 'href' }, note: { sel: '.note' } },
  },
  contract: {
    minItems: 2,
    fields: {
      title: { type: 'string', minLength: 2 },
      url: { type: 'url', pattern: '/p/\\d+' },
      note: { type: 'string', required: false },
    },
  },
});

const goodItems = (count = 3) =>
  Array.from({ length: count }, (_, i) => ({ title: `Post ${i}`, url: `https://www.example.com/p/${i}`, note: null }));

const fakeDriver = (raw) => ({
  extract: async () => (raw instanceof Error ? Promise.reject(raw) : raw),
});

test('validateSpec accepts a well-formed read adapter', () => {
  const result = validateSpec(validSpec());
  assert.equal(result.ok, true);
  assert.equal(result.spec.id, 'example.posts');
});

test('validateSpec refuses anything that is not read-only, https and on-site', () => {
  const cases = [
    [{ kind: 'action' }, /kind must be "read"/],
    [{ source: { url: 'http://www.example.com/feed' } }, /https/],
    [{ source: { url: 'https://evil.test/feed' } }, /must be on example\.com/],
    [{ source: { url: 'https://notexample.com/feed' } }, /must be on example\.com/],
    [{ id: 'Bad Id' }, /id must look like/],
    [{ contract: undefined }, /contract must be an object/],
  ];
  for (const [patch, expected] of cases) {
    const result = validateSpec({ ...validSpec(), ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.match(result.errors.join(' '), expected);
  }
});

test('validateSpec refuses bad patterns, unknown contract fields and oversized limits', () => {
  const spec = validSpec();
  spec.contract.fields.url.pattern = '([';
  spec.contract.fields.ghost = { type: 'string' };
  spec.extract.limit = 5000;
  const result = validateSpec(spec);
  assert.equal(result.ok, false);
  const text = result.errors.join(' ');
  assert.match(text, /not a valid regular expression/);
  assert.match(text, /ghost has no matching field/);
  assert.match(text, /extract\.limit/);
});

test('validateSpec drops unknown top-level keys', () => {
  const result = validateSpec({ ...validSpec(), script: 'alert(1)' });
  assert.equal(result.ok, true);
  assert.equal('script' in result.spec, false);
});

test('checkContract keeps valid items and drops a few malformed ones', () => {
  const raw = [...goodItems(9), { title: 'x', url: 'https://www.example.com/p/9', note: null }];
  const report = checkContract(raw, validSpec().contract);
  assert.equal(report.ok, true);
  assert.equal(report.items.length, 9);
  assert.equal(report.dropped, 1);
  assert.equal('note' in report.items[0], false);
});

test('checkContract fails when too many items are malformed', () => {
  const raw = [...goodItems(2), ...Array.from({ length: 6 }, () => ({ title: 'Has title', url: null, note: null }))];
  const report = checkContract(raw, validSpec().contract);
  assert.equal(report.ok, false);
  assert.match(report.violations.join(' '), /6 of 8 items failed/);
  assert.match(report.violations.join(' '), /6× "url" is missing/);
});

test('checkContract fails on wrong-shaped values, not just missing ones', () => {
  const raw = goodItems(4).map((item) => ({ ...item, url: 'https://www.example.com/login' }));
  const report = checkContract(raw, validSpec().contract);
  assert.equal(report.ok, false);
  assert.match(report.violations.join(' '), /does not match/);
});

test('checkContract fails on an empty page', () => {
  const report = checkContract([], validSpec().contract);
  assert.equal(report.ok, false);
  assert.match(report.violations[0], /No items were found/);
});

test('runAdapter returns items and records health on success', async () => {
  const store = memoryStore();
  const spec = validateSpec(validSpec()).spec;
  const raw = { url: spec.source.url, ready: true, itemCount: 3, items: goodItems(3) };
  const result = await runAdapter(spec, fakeDriver(raw), { store, now: () => new Date('2026-12-19T10:00:00Z') });
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 3);
  const health = await readHealth(store);
  assert.equal(health['example.posts'].okCount, 1);
  assert.equal(health['example.posts'].firstOkAt, '2026-12-19T10:00:00.000Z');
});

test('runAdapter reports each failure stage and records it', async () => {
  const store = memoryStore();
  const spec = validateSpec(validSpec()).spec;

  const opened = await runAdapter(spec, fakeDriver(new Error('tab crashed')), { store });
  assert.equal(opened.ok, false);
  assert.equal(opened.stage, 'open');

  const notReady = await runAdapter(spec, fakeDriver({ url: 'https://www.example.com/login', ready: false, itemCount: 0, items: [] }), { store });
  assert.equal(notReady.stage, 'extract');
  assert.match(notReady.violations[0], /not signed in/);

  const broken = await runAdapter(
    spec,
    fakeDriver({ url: spec.source.url, ready: true, itemCount: 3, items: [{ title: null, url: null, note: null }] }),
    { store }
  );
  assert.equal(broken.stage, 'contract');
  assert.equal(broken.sample.length, 1);

  const health = await readHealth(store);
  assert.equal(health['example.posts'].failCount, 3);
  assert.match(health['example.posts'].lastFailure, /^contract:/);
});

test('registry lists built-ins, lets a user adapter override one, and restores it on removal', async () => {
  const store = memoryStore();
  const before = await listAdapters(store);
  assert.deepEqual(before.map((a) => a.id), ['instagram.feed', 'tiktok.following', 'x.following', 'youtube.subscriptions']);
  assert.ok(before.every((a) => a.origin === 'builtin'));

  const builtin = await getAdapter(store, 'youtube.subscriptions');
  const repaired = structuredClone(builtin);
  repaired.extract.items = 'ytd-new-renderer';
  const saved = await saveAdapter(store, repaired);
  assert.equal(saved.ok, true);
  assert.equal(saved.replaced, true);
  assert.equal(saved.spec.version, builtin.version + 1);

  const active = await getAdapter(store, 'youtube.subscriptions');
  assert.equal(active.extract.items, 'ytd-new-renderer');
  assert.equal((await listAdapters(store)).find((a) => a.id === 'youtube.subscriptions').origin, 'user');

  assert.equal(await removeAdapter(store, 'youtube.subscriptions'), true);
  assert.equal((await getAdapter(store, 'youtube.subscriptions')).version, builtin.version);
});

test('registry refuses an invalid adapter and stores nothing', async () => {
  const store = memoryStore();
  const saved = await saveAdapter(store, { ...validSpec(), kind: 'action' });
  assert.equal(saved.ok, false);
  assert.equal(await getAdapter(store, 'example.posts'), undefined);
});

test('every built-in adapter passes its own validation', async () => {
  const store = memoryStore();
  for (const summary of await listAdapters(store)) {
    const spec = await getAdapter(store, summary.id);
    const result = validateSpec(spec);
    assert.equal(result.ok, true, `${summary.id}: ${result.ok ? '' : result.errors.join('; ')}`);
  }
});

test('formatters produce compact text for the agent', async () => {
  const store = memoryStore();
  const spec = validateSpec(validSpec()).spec;
  const ok = await runAdapter(spec, fakeDriver({ url: spec.source.url, ready: true, itemCount: 3, items: goodItems(3) }), { store });
  const text = formatRun(ok, 2);
  assert.match(text, /example\.posts v1 — 3 item\(s\)/);
  assert.match(text, /1\. title: Post 0 \| url: https:\/\/www\.example\.com\/p\/0/);
  assert.match(text, /1 more not shown/);

  const failed = await runAdapter(spec, fakeDriver({ url: spec.source.url, ready: true, itemCount: 0, items: [] }), { store });
  assert.match(formatRun(failed), /FAILED at the contract stage/);
  assert.match(formatRun(failed), /save_adapter/);

  const list = formatList(await listAdapters(store), await readHealth(store));
  assert.match(list, /youtube\.subscriptions v4 \[builtin\].*never run/);
});

test('runAdapter retries once, visibly, when the page did not render, then succeeds', async () => {
  const spec = validateSpec(validSpec()).spec;
  let calls = 0;
  const asked = [];
  const driver = {
    extract: async (_source, _extract, options) => {
      asked.push(options?.visible === true);
      calls += 1;
      return calls === 1
        ? { url: spec.source.url, ready: false, itemCount: 0, items: [] }
        : { url: spec.source.url, ready: true, itemCount: 3, items: goodItems(3) };
    },
  };
  const result = await runAdapter(spec, driver);
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.deepEqual(asked, [false, true]);
});

test('checkContract strips tracking parameters from url fields only', () => {
  const raw = goodItems(3).map((item, i) => ({ ...item, url: `https://www.example.com/p/${i}?v=1&pp=abc&utm_source=x`, note: 'see ?pp=1' }));
  const report = checkContract(raw, validSpec().contract);
  assert.equal(report.items[0].url, 'https://www.example.com/p/0?v=1');
  assert.equal(report.items[0].note, 'see ?pp=1');
});

test('last results survive a failed run and record why it failed', async () => {
  const store = memoryStore();
  const spec = validateSpec(validSpec()).spec;
  const ok = await runAdapter(spec, fakeDriver({ url: spec.source.url, ready: true, itemCount: 3, items: goodItems(3) }));
  await saveLastRun(store, ok);
  const failed = await runAdapter(spec, fakeDriver({ url: spec.source.url, ready: true, itemCount: 0, items: [] }));
  const kept = await saveLastRun(store, failed);
  assert.equal(kept.items.length, 3);
  assert.equal(kept.fetchedAt, ok.fetchedAt);
  assert.equal(kept.failure.stage, 'contract');

  await saveLastRun(store, ok);
  assert.equal((await readLastRuns(store))['example.posts'].failure, undefined);
});

// ---- signed out, filled-in fields, lists that only keep what is on screen

test('a signed-out page fails at once, is not retried, and is not called broken', async () => {
  const spec = { ...validSpec(), source: { ...validSpec().source, signedOut: { sel: '.sign-in' } } };
  let opens = 0;
  const driver = {
    extract: async () => {
      opens += 1;
      return { url: 'https://www.example.com/login', ready: false, signedOut: true, itemCount: 0, items: [] };
    },
  };
  const result = await runAdapter(spec, driver);
  assert.equal(opens, 1);
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'signed-out');
  assert.match(result.violations[0], /^Signed out of example\.com\./);
  const text = formatRun(result);
  assert.match(text, /do not repair/);
  assert.doesNotMatch(text, /FAILED/);
});

test('a page that is neither ready nor signed out is still opened a second time, visibly', async () => {
  const seen = [];
  const driver = {
    extract: async (_source, _extract, options) => {
      seen.push(options?.visible === true);
      return { url: 'https://www.example.com/feed', ready: false, itemCount: 0, items: [] };
    },
  };
  const result = await runAdapter(validSpec(), driver);
  assert.deepEqual(seen, [false, true]);
  assert.equal(result.stage, 'extract');
});

test('a missing field is built from another one, and a present one is left alone', async () => {
  const { applyFallbacks, BUILTIN_ADAPTERS } = await import('../dist/adapters/index.js');
  const youtube = BUILTIN_ADAPTERS.find((spec) => spec.id === 'youtube.subscriptions');
  const filled = applyFallbacks(
    [
      { title: 'A', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3s', thumbnail: null },
      { title: 'B', url: 'https://www.youtube.com/shorts/abcdefghijk', thumbnail: null },
      { title: 'C', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumbnail: 'https://i.ytimg.com/real.jpg' },
      { title: 'D', url: null, thumbnail: null },
    ],
    youtube.extract.fields,
  );
  assert.deepEqual(filled.map((item) => item.thumbnail), [
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
    'https://i.ytimg.com/real.jpg',
    null,
  ]);
});

test('built-in adapters pass their own validation', async () => {
  const { BUILTIN_ADAPTERS } = await import('../dist/adapters/index.js');
  for (const spec of BUILTIN_ADAPTERS) {
    const checked = validateSpec(structuredClone(spec));
    assert.deepEqual(checked.ok ? [] : checked.errors, [], spec.id);
    assert.deepEqual(checked.spec, spec, `${spec.id} survives validation unchanged`);
  }
});

test('validateSpec refuses malformed signedOut, key, clickEach and fallback', () => {
  const spec = validSpec();
  spec.source.signedOut = { url: '(' };
  spec.extract.key = 'nope';
  spec.extract.clickEach = 5;
  spec.extract.fields.note.fallback = { from: 'note', match: 'x', to: 'y' };
  const result = validateSpec(spec);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 4);
});

test('sources that finish at the same moment do not undo each other', async () => {
  // A store slow enough that both saves read before either writes.
  const data = new Map();
  const slow = {
    get: async (key) => (await new Promise((r) => setTimeout(r, 5)), structuredClone(data.get(key))),
    set: async (key, value) => (await new Promise((r) => setTimeout(r, 5)), void data.set(key, structuredClone(value))),
  };
  const ok = (adapterId) => ({ ok: true, adapterId, version: 1, fetchedAt: '2026-12-20T00:00:00.000Z', items: [{ title: adapterId }] });
  await Promise.all([saveLastRun(slow, ok('one.feed')), saveLastRun(slow, ok('two.feed'))]);
  assert.deepEqual(Object.keys(await readLastRuns(slow)).sort(), ['one.feed', 'two.feed']);
});

test('each built-in source knows how to show one item alone', async () => {
  const { BUILTIN_ADAPTERS, resolveView } = await import('../dist/adapters/index.js');
  const rules = BUILTIN_ADAPTERS.map((spec) => spec.view);
  const cases = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3s', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1', 'wide'],
    ['https://www.youtube.com/shorts/abcdefghijk', 'https://www.youtube.com/embed/abcdefghijk?autoplay=1', 'wide'],
    ['https://x.com/someone/status/1234567890', 'https://platform.twitter.com/embed/Tweet.html?id=1234567890&dnt=true', 'card'],
    ['https://www.instagram.com/p/Cabc_12-x/', 'https://www.instagram.com/p/Cabc_12-x/embed/', 'card'],
    ['https://www.instagram.com/someone/reel/Cxyz/', 'https://www.instagram.com/reel/Cxyz/embed/', 'card'],
    ['https://www.tiktok.com/@someone/video/7412345678901234567', 'https://www.tiktok.com/player/v1/7412345678901234567?autoplay=1', 'tall'],
  ];
  for (const [address, url, shape] of cases) {
    const found = resolveView(address, rules);
    assert.equal(found?.url, url, address);
    assert.equal(found?.shape, shape, address);
  }
  assert.equal(resolveView('https://example.com/article/1', rules), undefined);
});

test('a source may say how to show one item, and a wrong rule is refused', async () => {
  const { BUILTIN_ADAPTERS } = await import('../dist/adapters/index.js');
  const spec = structuredClone(BUILTIN_ADAPTERS[0]);
  assert.equal(validateSpec(spec).spec.view.shape, 'wide');
  spec.view = { match: '(', to: 'http://not-https.test/$1', shape: 'round' };
  const refused = validateSpec(spec);
  assert.equal(refused.ok, false);
  assert.equal(refused.errors.length, 3);
});
