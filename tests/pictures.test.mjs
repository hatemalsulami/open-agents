// A person's own pictures in an app: the rules, and what the broker allows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  APP_GUIDE,
  PICTURE_LIMITS,
  SDK_SOURCE,
  createBroker,
  createMemoryPictureStore,
  exportApp,
  fitWithin,
  pictureName,
  pictureSide,
  refuseFile,
  removeApp,
  roomFor,
  saveApp,
} from '../dist/apps/index.js';

const memoryStore = () => {
  const data = new Map();
  return { get: async (key) => structuredClone(data.get(key)), set: async (key, value) => void data.set(key, structuredClone(value)) };
};
const app = (id = 'start-page') => ({ id, name: 'Start page', version: 1, description: 'A start page.', permissions: { adapters: [] }, html: '<body><p>hi</p></body>' });
const PICTURE = 'data:image/webp;base64,AAAA';

function brokerFor(id, pictures = createMemoryPictureStore(), choose = async () => PICTURE) {
  const asked = [];
  const deps = { store: memoryStore(), pictures, choosePicture: async (side) => (asked.push(side), choose(side)), language: () => ({ lang: 'en', dir: 'ltr' }) };
  return { broker: createBroker(app(id), deps), asked, pictures };
}

test('a picture name is short and can never be an address', () => {
  assert.equal(pictureName('background'), 'background');
  assert.equal(pictureName('Logo_2'), 'logo_2');
  for (const bad of ['', 'a b', 'https://site.test/a.png', 'data:image/png;base64,AA', '../x', 'x'.repeat(41), '-x', 5, null]) {
    assert.throws(() => pictureName(bad), /short name/);
  }
});

test('the longest side defaults to 1920 and stays within bounds', () => {
  assert.equal(pictureSide(undefined), 1920);
  assert.equal(pictureSide('800'), 1920);
  assert.equal(pictureSide(800), 800);
  assert.equal(pictureSide(10), PICTURE_LIMITS.minSide);
  assert.equal(pictureSide(99999), PICTURE_LIMITS.maxSide);
  assert.equal(pictureSide(NaN), 1920);
});

test('a picture is scaled down to fit, keeps its shape, and is never scaled up', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1920), { width: 1920, height: 1440 });
  assert.deepEqual(fitWithin(3000, 4000, 1920), { width: 1440, height: 1920 });
  assert.deepEqual(fitWithin(800, 600, 1920), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(1920, 1080, 1920), { width: 1920, height: 1080 });
  assert.deepEqual(fitWithin(10000, 3, 100), { width: 100, height: 1 });
});

test('a file is refused by kind and size before it is read', () => {
  assert.equal(refuseFile({ type: 'image/jpeg', size: 2_000_000 }), null);
  assert.equal(refuseFile({ type: 'text/plain', size: 10 }), 'not-image');
  assert.equal(refuseFile({ type: '', size: 10 }), 'not-image');
  assert.equal(refuseFile({ type: 'application/pdf', size: 10 }), 'not-image');
  assert.equal(refuseFile({ type: 'image/png', size: 15_000_001 }), 'too-large');
  assert.equal(refuseFile({ type: 'image/png', size: 15_000_000 }), null);
});

test('an app keeps eight pictures at most; a kept name can be written over', () => {
  const eight = Array.from({ length: 8 }, (_, i) => `p${i}`);
  assert.equal(roomFor(eight.slice(0, 7), 'new'), true);
  assert.equal(roomFor(eight, 'new'), false);
  assert.equal(roomFor(eight, 'p3'), true);
});

test('the broker keeps a chosen picture, gives it back, and removes it', async () => {
  const { broker, asked } = brokerFor('start-page');
  assert.equal(await broker.handle('pictures.get', { name: 'background' }), null);
  assert.equal(await broker.handle('pictures.pick', { name: 'background', maxSize: 800 }), PICTURE);
  assert.deepEqual(asked, [800]);
  assert.equal(await broker.handle('pictures.get', { name: 'background' }), PICTURE);
  assert.equal(await broker.handle('pictures.remove', { name: 'background' }), true);
  assert.equal(await broker.handle('pictures.get', { name: 'background' }), null);
  assert.equal(await broker.handle('pictures.remove', { name: 'background' }), false);
});

test('nothing is kept when the person chooses nothing, or when what comes back is not a picture', async () => {
  const closed = brokerFor('start-page', undefined, async () => null);
  assert.equal(await closed.broker.handle('pictures.pick', { name: 'background' }), null);
  assert.deepEqual(await closed.pictures.names('start-page'), []);
  const wrong = brokerFor('start-page', undefined, async () => 'data:text/html,<p>x');
  await assert.rejects(wrong.broker.handle('pictures.pick', { name: 'background' }), /not a picture/);
  assert.deepEqual(await wrong.pictures.names('start-page'), []);
  const refused = brokerFor('start-page', undefined, async () => { throw new Error('That file is not a picture.'); });
  await assert.rejects(refused.broker.handle('pictures.pick', { name: 'background' }), /not a picture/);
  // The refusal leaves the app free to ask again.
  await assert.rejects(refused.broker.handle('pictures.pick', { name: 'background' }), /not a picture/);
});

test('the ninth picture is refused before the person is asked; a bad name too', async () => {
  const { broker, asked } = brokerFor('start-page');
  for (let i = 0; i < 8; i++) await broker.handle('pictures.pick', { name: `p${i}` });
  await assert.rejects(broker.handle('pictures.pick', { name: 'p8' }), /at most 8/);
  assert.equal(asked.length, 8);
  assert.equal(await broker.handle('pictures.pick', { name: 'p0' }), PICTURE);
  await assert.rejects(broker.handle('pictures.pick', { name: 'https://x.test/a.png' }), /short name/);
  await assert.rejects(broker.handle('pictures.get', { name: '../other-app' }), /short name/);
});

test('one app cannot read or remove another app\'s picture', async () => {
  const pictures = createMemoryPictureStore();
  const mine = brokerFor('start-page', pictures).broker;
  const other = brokerFor('other-app', pictures).broker;
  await mine.handle('pictures.pick', { name: 'background' });
  assert.equal(await other.handle('pictures.get', { name: 'background' }), null);
  assert.equal(await other.handle('pictures.remove', { name: 'background' }), false);
  assert.equal(await mine.handle('pictures.get', { name: 'background' }), PICTURE);
});

test('only one chooser at a time', async () => {
  let release;
  const { broker } = brokerFor('start-page', undefined, () => new Promise((resolve) => { release = resolve; }));
  const first = broker.handle('pictures.pick', { name: 'a' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await assert.rejects(broker.handle('pictures.pick', { name: 'b' }), /still being chosen/);
  release(PICTURE);
  assert.equal(await first, PICTURE);
});

test('an app\'s file carries no picture, and removing an app works where there is no IndexedDB', async () => {
  const store = memoryStore();
  assert.equal((await saveApp(store, app())).ok, true);
  const file = await exportApp(store, 'start-page');
  assert.equal(/data:image|pictures/.test(file), false);
  assert.equal(await removeApp(store, 'start-page'), true);
});

test('the library and the guide name the three calls, and an address still loads as before', () => {
  for (const call of ['pickImage', 'removeImage', "call('pictures.get'", "call('image', { url: ref })"]) assert.ok(SDK_SOURCE.includes(call), call);
  assert.doesNotThrow(() => new Function(SDK_SOURCE));
  const state = APP_GUIDE.indexOf('keep small private state between visits');
  const own = APP_GUIDE.indexOf('oa.pickImage("background")');
  assert.ok(state > 0 && own > state && own - state < 200, 'the picture guidance follows the state guidance');
  assert.ok(APP_GUIDE.includes('oa.removeImage("background")') && APP_GUIDE.includes('oa.image("background")'));
});
