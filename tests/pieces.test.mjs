// Unit tests for live pieces of sites (oa.piece): which addresses an app may
// show, what is read from a request, the limit, and how a part is cropped.
// They run against dist/ with no Chrome.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  APP_GUIDE, PIECE_LIMIT, PIECE_MARGIN, SDK_SOURCE, createBroker, cropOf, fittingFrame, pieceAddress, pieceFramePolicy, pieceRefused, pieceSites, readPieceAsk, startingFrame,
} from '../dist/apps/index.js';

const box = { x: 16, y: 120, width: 400, height: 300, radius: 12 };

test('the sites are those of the declared sources, each once; a missing source adds none', () => {
  assert.deepEqual(pieceSites([{ site: 'x.com' }, undefined, { site: 'youtube.com' }, { site: 'x.com' }]), ['x.com', 'youtube.com']);
  assert.deepEqual(pieceSites([{ site: "x.com; script-src *" }, { site: 'com' }, { site: '' }]), []);
});

test('only plain https addresses on those sites are allowed', () => {
  const sites = ['x.com', 'salla.sa'];
  for (const address of ['https://x.com/a/status/1', 'https://mobile.x.com/', 'https://s.salla.sa/orders?page=2#top', 'https://X.COM/a']) assert.ok(pieceAddress(address, sites), address);
  for (const address of [
    'http://x.com/', 'https://notx.com/', 'https://x.com.evil.test/', 'https://evil.test/?u=https://x.com/', 'https://x.com@evil.test/', 'https://me:pw@x.com/',
    'https://x.com:8443/', 'javascript:alert(1)', 'data:text/html,hi', 'blob:https://x.com/1', 'chrome-extension://abc/apps/host.html', '//x.com/', 'x.com', '',
  ]) assert.equal(pieceAddress(address, sites), undefined, address);
  assert.equal(pieceAddress('https://x.com/', []), undefined);
  assert.match(pieceRefused(sites), /x\.com, salla\.sa/);
  assert.match(pieceRefused([]), /permissions\.adapters/);
});

test('the frame is held to the same sites by a policy, and nothing else can be written into it', () => {
  assert.equal(pieceFramePolicy(['x.com', 'salla.sa']), 'frame-src https://x.com https://*.x.com https://salla.sa https://*.salla.sa');
  assert.equal(pieceFramePolicy([]), "frame-src 'none'");
  assert.equal(pieceFramePolicy(['x.com *; script-src *']), "frame-src 'none'");
});

test('a request is read: address, part, box', () => {
  const sites = ['x.com'];
  const ask = readPieceAsk({ url: 'https://x.com/a', selector: '  article ', box, frame: 'https://evil.test/' }, sites);
  assert.deepEqual(ask, { url: 'https://x.com/a', selector: 'article', box: { ...box, cutTop: 0, cutBottom: 0, covered: false } });
  assert.ok(!('selector' in readPieceAsk({ url: 'https://x.com/a', selector: ' ', box }, sites)));
  assert.ok(!('selector' in readPieceAsk({ url: 'https://x.com/a', selector: null, box }, sites)));
  assert.throws(() => readPieceAsk({ url: 'https://evil.test/', box }, sites), /on a site this app reads \(x\.com\)/);
  assert.throws(() => readPieceAsk({ box }, sites), /"url" is required/);
  assert.throws(() => readPieceAsk(undefined, sites), /"url" is required/);
  assert.throws(() => readPieceAsk({ url: 'https://x.com/a', selector: 7, box }, sites), /CSS selector/);
  assert.throws(() => readPieceAsk({ url: 'https://x.com/a', selector: 'a'.repeat(501), box }, sites), /500/);
  assert.throws(() => readPieceAsk({ url: 'https://x.com/a' }, sites), /oa\.piece needs an element that is on the page/);
  assert.throws(() => readPieceAsk({ url: 'https://x.com/a', box: { ...box, height: 0 } }, sites), /oa\.piece needs .* size/);
});

function brokerFor() {
  const calls = [];
  const deps = {
    store: { get: async () => undefined, set: async () => undefined },
    language: () => ({ lang: 'en', dir: 'ltr' }),
    adapterSites: async (ids) => { calls.push(['sites', ...ids]); return ['x.com']; },
    showPiece: async (request) => void calls.push(['show', request.id, request.url, request.sites.join()]),
    closePiece: async (id, reason) => void calls.push(['close', id, reason]),
  };
  const manifest = { id: 'a', name: 'A', version: 1, description: '', permissions: { adapters: ['x.following'] }, html: '<p>' };
  return { broker: createBroker(manifest, deps), calls, deps };
}
const drawn = (calls) => calls.filter(([kind]) => kind !== 'sites');
const post = (n) => ({ url: `https://x.com/a/status/${n}`, box });

test('the broker takes the sites from the declared sources, and answers with an id alone', async () => {
  const { broker, calls } = brokerFor();
  assert.deepEqual(await broker.handle('piece', { ...post(1), sites: ['evil.test'], selector: 'article' }), { id: 's1' });
  assert.deepEqual(calls, [['sites', 'x.following'], ['show', 's1', 'https://x.com/a/status/1', 'x.com']]);
  await assert.rejects(broker.handle('piece', { url: 'https://evil.test/', box, sites: ['evil.test'] }), /site this app reads/);
  assert.equal(drawn(calls).length, 1);
});

test('at most four pieces: a fifth ends the oldest, a closed one frees its place, a refused one ends nobody', async () => {
  assert.equal(PIECE_LIMIT, 4);
  const { broker, calls, deps } = brokerFor();
  for (const n of [1, 2, 3, 4]) await broker.handle('piece', post(n));
  await assert.rejects(broker.handle('piece', { url: 'http://x.com/', box }));
  assert.equal(drawn(calls).filter(([kind]) => kind === 'close').length, 0);
  await broker.handle('piece', post(5));
  assert.deepEqual(drawn(calls).slice(-2).map((c) => c.slice(0, 3)), [['close', 's1', 'replaced'], ['show', 's5', 'https://x.com/a/status/5']]);
  assert.equal(await broker.handle('piece.close', { id: 's3' }), true);
  assert.equal(await broker.handle('piece.close', { id: 's3' }), false);
  assert.equal(await broker.handle('piece.close', { id: 's1' }), false);
  await broker.handle('piece', post(6));
  assert.equal(drawn(calls).at(-2)[0], 'close');
  assert.equal(drawn(calls).at(-2)[2], 'closed');
  // One that could not be drawn does not count.
  await broker.handle('piece.close', { id: 's6' });
  deps.showPiece = async () => { throw new Error('cannot'); };
  await assert.rejects(broker.handle('piece', post(7)), /cannot/);
  deps.showPiece = async () => undefined;
  const before = drawn(calls).length;
  await broker.handle('piece', post(8));
  assert.equal(drawn(calls).length, before);
});

test('the frame is as wide as the box, and grows to hold the part and room for a sticky header', () => {
  assert.deepEqual(startingFrame({ width: 400, height: 300 }), { width: 400, height: 800 });
  assert.deepEqual(startingFrame({ width: 100, height: 9000 }), { width: 320, height: 4000 });
  const frame = { width: 400, height: 800 };
  assert.deepEqual(fittingFrame(frame, { width: 368, height: 150 }), frame);
  assert.deepEqual(fittingFrame(frame, { width: 700, height: 900 }), { width: 700, height: 900 + PIECE_MARGIN * 2 });
  assert.deepEqual(fittingFrame(frame, { width: 1e6, height: 1e6 }), { width: 2400, height: 4000 });
});

test('the crop is the part itself; a wide one is drawn smaller, a tiny one keeps what is around it', () => {
  const frame = { width: 400, height: 800 };
  assert.deepEqual(cropOf(box, frame, { x: 16, y: 160, width: 368, height: 150 }), { x: 16, y: 160, width: 368, height: 150, scale: 1 });
  assert.equal(cropOf(box, { width: 800, height: 800 }, { x: 0, y: 160, width: 800, height: 150 }).scale, 0.5);
  assert.equal(cropOf(box, { width: 2400, height: 800 }, { x: 0, y: 160, width: 2400, height: 150 }).scale, 0.5);
  // A lone 40 by 20 button is shown with its surroundings.
  assert.deepEqual(cropOf(box, frame, { x: 100, y: 200, width: 40, height: 20 }), { x: 40, y: 170, width: 160, height: 80, scale: 1 });
  assert.deepEqual(cropOf(box, frame, { x: 390, y: 0, width: 10, height: 10 }), { x: 240, y: 0, width: 160, height: 80, scale: 1 });
  // What lies outside the frame is not shown as something else.
  assert.deepEqual(cropOf(box, frame, { x: 0, y: 700, width: 400, height: 300 }), { x: 0, y: 700, width: 400, height: 100, scale: 1 });
});

test('the library and the guide know about oa.piece, right after oa.player', () => {
  assert.doesNotThrow(() => new Function(SDK_SOURCE));
  assert.match(SDK_SOURCE, /piece: \(\(\) =>/);
  assert.ok(APP_GUIDE.indexOf('oa.piece(') > APP_GUIDE.indexOf('player.ended.then'));
  assert.ok(APP_GUIDE.indexOf('oa.piece(') < APP_GUIDE.indexOf('await oa.open(url)'));
});
