import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeRecording, editRecording, exportRecordingHtml, getPicture, listRecordings,
  noteScreen, recordCapture, removeRecording, startRecording, stopRecording,
} from '../dist/record/index.js';

const memory = () => { const data = new Map(); return { get: async (k) => data.get(k) ?? undefined, set: async (k, v) => { if (v === null) data.delete(k); else data.set(k, v); }, data }; };
const PIC = (n) => `data:image/jpeg;base64,PIC${n}`;

test('record: an action stays with the screen it was done on, and the picture shows where it led', async () => {
  const store = memory();
  const rec = await startRecording(store, { title: 'Sign up', owner: 's1', now: 1000 });
  await recordCapture(store, rec.id, { url: 'https://shop.test/', title: 'Welcome', action: 'Opened https://shop.test/', picture: PIC(1) });
  await recordCapture(store, rec.id, { url: 'https://shop.test/signup', title: 'Create account', action: 'Clicked link "Start free"', picture: PIC(2) });
  await recordCapture(store, rec.id, { url: 'https://shop.test/signup', title: 'Create account', action: 'Typed "Sara" into Your name', picture: PIC(3) });
  await recordCapture(store, rec.id, { url: 'https://shop.test/signup#top', title: 'Create account', action: '', picture: PIC(4) });
  await recordCapture(store, rec.id, { url: 'https://shop.test/verify', title: 'Verify', action: 'Clicked button "Create account"', picture: PIC(5) });
  const [saved] = await listRecordings(store);
  assert.deepEqual(saved.screens.map((s) => [s.n, s.title, s.actions]), [
    [1, 'Welcome', ['Clicked link "Start free"']],
    [2, 'Create account', ['Typed "Sara" into Your name', 'Clicked button "Create account"']],
    [3, 'Verify', []],
  ]);
  // The form's picture is the filled one, not the empty one.
  assert.equal(await getPicture(store, rec.id, 2), PIC(4));
  assert.equal(await getPicture(store, rec.id, 3), PIC(5));
});

test('record: notes go to the screen in view, and a stopped recording takes nothing more', async () => {
  const store = memory();
  const rec = await startRecording(store, { title: 'Walk', owner: 's1' });
  assert.equal(await noteScreen(store, rec.id, 'nothing yet'), undefined);
  await recordCapture(store, rec.id, { url: 'https://a.test/', title: 'A', action: 'Opened it' });
  await noteScreen(store, rec.id, 'The button is hard to see.');
  await noteScreen(store, rec.id, 'No price shown.');
  const stopped = await stopRecording(store, rec.id);
  assert.equal(stopped.screens[0].note, 'The button is hard to see. No price shown.');
  assert.ok(stopped.endedAt);
  assert.equal(await recordCapture(store, rec.id, { url: 'https://a.test/b', title: 'B', action: 'x' }), undefined);
  assert.equal(await activeRecording(store, 's1'), undefined);
});

test('record: a conversation has one open recording, found again by its owner', async () => {
  const store = memory();
  const first = await startRecording(store, { title: 'One', owner: 's1' });
  await startRecording(store, { title: 'Other', owner: 's2' });
  assert.equal((await activeRecording(store, 's1')).id, first.id);
  const second = await startRecording(store, { title: 'Two', owner: 's1' });
  assert.equal((await activeRecording(store, 's1')).id, second.id);
  assert.ok((await listRecordings(store)).find((r) => r.id === first.id).endedAt);
});

test('record: the person can rename, rewrite a note, drop a screen and delete, pictures included', async () => {
  const store = memory();
  const rec = await startRecording(store, { title: 'Walk', owner: 's1' });
  await recordCapture(store, rec.id, { url: 'https://a.test/', title: 'A', action: '', picture: PIC(1) });
  await recordCapture(store, rec.id, { url: 'https://a.test/b', title: 'B', action: 'Clicked', picture: PIC(2) });
  await editRecording(store, rec.id, { title: 'Sign-up walk', note: { n: 2, text: 'Mine' } });
  const edited = await editRecording(store, rec.id, { removeScreen: 1 });
  assert.equal(edited.title, 'Sign-up walk');
  assert.deepEqual(edited.screens.map((s) => [s.n, s.note]), [[2, 'Mine']]);
  assert.equal(await getPicture(store, rec.id, 1), undefined);
  await removeRecording(store, rec.id);
  assert.deepEqual(await listRecordings(store), []);
  assert.equal([...store.data.keys()].some((k) => k.startsWith('recordings.picture.')), false);
});

test('record: the export is one page with the pictures inside, and page text cannot break it', async () => {
  const store = memory();
  const rec = await startRecording(store, { title: 'Walk <script>alert(1)</script>', owner: 's1' });
  await recordCapture(store, rec.id, { url: 'https://a.test/?q="><img src=x>', title: 'A & B', action: 'Typed "<b>" into Name', picture: PIC(1) });
  await recordCapture(store, rec.id, { url: 'https://a.test/next', title: 'Next', action: 'Clicked "Go"', picture: PIC(2) });
  await noteScreen(store, rec.id, 'ملاحظة');
  const html = await exportRecordingHtml(store, rec.id, { lang: 'ar', dir: 'rtl', screen: 'الشاشة', done: 'ما تم', note: 'ملاحظة' });
  assert.match(html, /^<!doctype html><html lang="ar" dir="rtl">/);
  assert.ok(html.includes(PIC(1)) && html.includes(PIC(2)));
  assert.equal(/<script|<img src=x|<b>/.test(html), false);
  assert.ok(html.includes('الشاشة 2: Next') && html.includes('Clicked &quot;Go&quot;'));
  assert.equal(/https?:\/\/(?!a\.test)/.test(html.replace(/data:[^"]+/g, '')), false);
});
