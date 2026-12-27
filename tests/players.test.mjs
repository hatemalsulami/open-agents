// Unit tests for inline players: which addresses have one, what the broker
// lets an app start, and the limit of three. They run against dist/ with no Chrome.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { APP_GUIDE, BUILTIN_APPS, PLAYER_LIMIT, PLAYER_REFUSED, PLAYER_SITES, SDK_SOURCE, createBroker, playerAddress, readPlayerBox } from '../dist/apps/index.js';

test('a player address is worked out for YouTube, X, Instagram and TikTok items', () => {
  const cases = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1'],
    ['https://youtube.com/watch?list=PL1&v=dQw4w9WgXcQ&t=42s', 'youtube', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'youtube', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1'],
    ['https://www.youtube.com/shorts/abcDEF_-123', 'youtube', 'https://www.youtube.com/embed/abcDEF_-123?autoplay=1'],
    ['https://x.com/someone/status/1790000000000000000', 'x', 'https://platform.twitter.com/embed/Tweet.html?id=1790000000000000000'],
    ['https://twitter.com/someone/status/1790000000000000000?s=20', 'x', 'https://platform.twitter.com/embed/Tweet.html?id=1790000000000000000'],
    ['https://mobile.twitter.com/i/web/status/1790000000000000000', 'x', 'https://platform.twitter.com/embed/Tweet.html?id=1790000000000000000'],
    ['https://www.instagram.com/p/CxYz_12-ab/', 'instagram', 'https://www.instagram.com/p/CxYz_12-ab/embed'],
    ['https://www.instagram.com/reel/CxYz_12-ab/?igsh=1', 'instagram', 'https://www.instagram.com/reel/CxYz_12-ab/embed'],
    ['https://www.instagram.com/someone/p/CxYz_12-ab/', 'instagram', 'https://www.instagram.com/p/CxYz_12-ab/embed'],
    ['https://www.tiktok.com/@someone/video/7412345678901234567', 'tiktok', 'https://www.tiktok.com/embed/v2/7412345678901234567'],
    ['https://www.tiktok.com/@someone/video/7412345678901234567?lang=ar', 'tiktok', 'https://www.tiktok.com/embed/v2/7412345678901234567'],
  ];
  for (const [address, site, url] of cases) {
    const found = playerAddress(address);
    assert.equal(found?.site, site, address);
    assert.equal(found?.url, url, address);
  }
  assert.equal(playerAddress('https://www.youtube.com/watch?v=dQw4w9WgXcQ').referer, 'https://www.youtube.com/');
});

test('any other address has no player, and nothing typed into an address reaches the frame', () => {
  const refused = [
    'https://vimeo.com/123456789',
    'https://www.youtube.com/',
    'https://www.youtube.com/@channel',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ"><script>',
    'https://www.youtube.com/shorts/../../evil',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'https://evil.test/?u=https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://x.com/someone',
    'https://x.com/someone/status/not-a-number',
    'https://x.com/status/1790000000000000000',
    'https://www.instagram.com/someone/',
    'https://www.instagram.com/stories/someone/123/',
    'https://www.tiktok.com/@someone',
    'https://vm.tiktok.com/ZMabcdef/',
    'javascript:alert(1)',
    'data:text/html,<p>hi',
    'chrome-extension://abc/apps/host.html',
    'not an address',
    '',
  ];
  for (const address of refused) assert.equal(playerAddress(address), undefined, address);
  // What comes out is always one of four fixed https origins.
  const origins = new Set(['https://www.youtube.com', 'https://platform.twitter.com', 'https://www.instagram.com', 'https://www.tiktok.com']);
  for (const address of ['https://youtu.be/dQw4w9WgXcQ', 'http://x.com/a/status/12345678', 'https://instagram.com/reels/abcde/', 'https://m.tiktok.com/@a/video/1234567']) {
    assert.ok(origins.has(new URL(playerAddress(address).url).origin), address);
  }
});

test('a box must be a visible rectangle', () => {
  assert.deepEqual(readPlayerBox({ x: 10, y: -20.5, width: 320, height: 180, radius: 12 }), { x: 10, y: -20.5, width: 320, height: 180, radius: 12, cutTop: 0, cutBottom: 0, covered: false });
  assert.equal(readPlayerBox({ x: 0, y: 0, width: 10, height: 10, covered: true }).covered, true);
  assert.equal(readPlayerBox({ x: 0, y: 0, width: 10, height: 10, covered: 'yes' }).covered, false);
  assert.equal(readPlayerBox({ x: 0, y: 0, width: 10, height: 10 }).radius, 0);
  assert.deepEqual(readPlayerBox({ x: 0, y: 0, width: 10, height: 10, cutTop: 4, cutBottom: 99 }), { x: 0, y: 0, width: 10, height: 10, radius: 0, cutTop: 4, cutBottom: 10, covered: false });
  assert.equal(readPlayerBox({ x: 1e9, y: 0, width: 10, height: 10 }).x, 100_000);
  assert.throws(() => readPlayerBox({ x: 0, y: 0, width: 0, height: 10 }), /size/);
  assert.throws(() => readPlayerBox({ x: 'a', y: 0, width: 10, height: 10 }), /on the page/);
  assert.throws(() => readPlayerBox({ x: NaN, y: 0, width: 10, height: 10 }));
  assert.throws(() => readPlayerBox(undefined));
});

const video = (n) => `https://www.youtube.com/watch?v=aaaaaaaaaa${n}`;
const reading = {
  ok: true,
  fetchedAt: '2026-12-20T00:00:00.000Z',
  items: [1, 2, 3, 4, 5].map((n) => ({ title: `V${n}`, url: video(n) })).concat({ title: 'Other', url: 'https://vimeo.com/123456789' }),
};
const box = { x: 16, y: 120, width: 320, height: 180, radius: 12 };

function brokerFor() {
  const calls = [];
  const deps = {
    store: { get: async () => undefined, set: async () => undefined },
    runAdapter: async () => reading,
    lastReading: async () => reading,
    language: () => ({ lang: 'en', dir: 'ltr' }),
    showPlayer: async (request) => void calls.push(['show', request.id, request.url]),
    closePlayer: async (id, reason) => void calls.push(['close', id, reason]),
  };
  const manifest = { id: 'a', name: 'A', version: 1, description: '', permissions: { adapters: ['youtube.subscriptions'] }, html: '<p>' };
  return { broker: createBroker(manifest, deps), calls, deps };
}

test('the broker starts a player only for an address a source returned, and never takes a frame address from the app', async () => {
  const { broker, calls } = brokerFor();
  await assert.rejects(broker.handle('player', { url: video(1), box }), /adapters returned/);
  await broker.handle('adapters.last', { id: 'youtube.subscriptions' });
  const started = await broker.handle('player', { url: video(1), box, frame: 'https://evil.test/', embed: 'https://evil.test/' });
  assert.deepEqual(started, { id: 'p1', site: 'youtube' });
  assert.deepEqual(calls, [['show', 'p1', 'https://www.youtube.com/embed/aaaaaaaaaa1?autoplay=1']]);
  await assert.rejects(broker.handle('player', { url: 'https://vimeo.com/123456789', box }), new RegExp(PLAYER_REFUSED.slice(0, 30)));
  assert.match(PLAYER_REFUSED, /oa\.view/);
  await assert.rejects(broker.handle('player', { url: video(2) }), /on the page/);
  await assert.rejects(broker.handle('player', { box }), /"url" is required/);
  assert.equal(calls.length, 1);
});

test('at most three players: a fourth ends the oldest, and a closed one frees its place', async () => {
  assert.equal(PLAYER_LIMIT, 3);
  const { broker, calls } = brokerFor();
  await broker.handle('adapters.last', { id: 'youtube.subscriptions' });
  for (const n of [1, 2, 3]) await broker.handle('player', { url: video(n), box });
  assert.equal(calls.filter(([kind]) => kind === 'close').length, 0);
  await broker.handle('player', { url: video(4), box });
  assert.deepEqual(calls.slice(-2), [['close', 'p1', 'replaced'], ['show', 'p4', 'https://www.youtube.com/embed/aaaaaaaaaa4?autoplay=1']]);
  assert.equal(await broker.handle('player.close', { id: 'p3' }), true);
  assert.deepEqual(calls.at(-1), ['close', 'p3', 'closed']);
  // Closing twice, or closing one that was replaced, does nothing.
  assert.equal(await broker.handle('player.close', { id: 'p3' }), false);
  assert.equal(await broker.handle('player.close', { id: 'p1' }), false);
  // Two are live (p2, p4), so the next one ends nobody.
  await broker.handle('player', { url: video(5), box });
  assert.deepEqual(calls.at(-1), ['show', 'p5', 'https://www.youtube.com/embed/aaaaaaaaaa5?autoplay=1']);
  await broker.handle('player', { url: video(1), box });
  assert.deepEqual(calls.slice(-2), [['close', 'p2', 'replaced'], ['show', 'p6', 'https://www.youtube.com/embed/aaaaaaaaaa1?autoplay=1']]);
});

test('a player the page could not draw does not count', async () => {
  const { broker, deps, calls } = brokerFor();
  await broker.handle('adapters.last', { id: 'youtube.subscriptions' });
  deps.showPlayer = async () => { throw new Error('This page cannot show a player.'); };
  for (const n of [1, 2, 3, 4]) await assert.rejects(broker.handle('player', { url: video(n), box }), /cannot show/);
  assert.equal(calls.length, 0);
});

test('the library, the guide and the built-in feed know about oa.player', () => {
  assert.doesNotThrow(() => new Function(SDK_SOURCE));
  assert.match(SDK_SOURCE, /player: \(\(\) =>/);
  const guide = APP_GUIDE;
  assert.ok(guide.indexOf('oa.player(') > guide.indexOf('oa.view(null) closes it'));
  assert.ok(guide.indexOf('oa.player(') < guide.indexOf('await oa.open(url)'));
  const feed = BUILTIN_APPS.find((builtin) => builtin.id === 'my-feed');
  assert.match(feed.html, /oa\.player\(picture, entry\.url\)/);
  assert.match(feed.html, /function \(\) \{ oa\.view\(entry\.url\); \}/);
});

test('every player address is on a site the host can pause', () => {
  for (const item of ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://x.com/a/status/12345678', 'https://www.instagram.com/p/CxYz_12-ab/', 'https://www.tiktok.com/@a/video/7412345678901234567']) {
    const host = new URL(playerAddress(item).url).hostname;
    assert.ok(PLAYER_SITES.some((site) => host.endsWith(`.${site}`)), host);
  }
});
