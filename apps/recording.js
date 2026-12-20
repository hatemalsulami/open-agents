// A recording's own page: the walk screen by screen, with the notes open to
// editing, each picture ready to copy, and the whole thing as one file. What a
// recording is, and how it is changed, is decided in dist/record.

import { createChromeStore } from '../dist/adapters/index.js';
import { editRecording, exportRecordingHtml, getPicture, getRecording, removeRecording, stopRecording } from '../dist/record/index.js';
import { applyLanguage, getLanguage, isRtl, t } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';

const store = createChromeStore();
const id = new URLSearchParams(location.search).get('id') || '';
const $ = (name) => document.getElementById(name);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const fileName = (title, tail) => `${(title || 'recording').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'recording'}${tail}`;

function download(name, href) {
  const link = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(link);
  link.click();
  link.remove();
}

/** A picture on the clipboard, as PNG, which is what design tools and documents take when pasted. */
async function copyPicture(dataUrl) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

async function screenCard(recording, screen) {
  const card = el('li', 'screen');
  card.dataset.screen = String(screen.n);
  const picture = screen.hasPicture ? await getPicture(store, recording.id, screen.n) : undefined;

  const left = el('div');
  if (picture) left.append(Object.assign(el('img', 'shot'), { src: picture, alt: screen.title, loading: 'lazy' }));
  else left.append(el('div', 'no-shot', t('rec.noPicture')));

  const right = el('div');
  const heading = el('h2');
  heading.append(el('span', 'number', String(screen.n)), document.createTextNode(screen.title || screen.url));
  const url = el('p', 'url', screen.url);
  url.dir = 'ltr';
  right.append(heading, url);
  if (screen.actions.length) {
    const list = el('ol', 'actions');
    list.append(...screen.actions.map((action) => el('li', '', action)));
    right.append(el('h3', '', t('rec.done')), list);
  }
  const note = Object.assign(el('textarea', 'note'), { value: screen.note, placeholder: t('rec.notePlaceholder') });
  note.addEventListener('change', () => editRecording(store, recording.id, { note: { n: screen.n, text: note.value } }));
  right.append(el('h3', '', t('rec.note')), note);

  const row = el('div', 'row');
  const said = el('span', 'said');
  if (picture) {
    const copy = el('button', 'button quiet small', t('rec.copy'));
    copy.dataset.action = 'copy';
    copy.addEventListener('click', async () => {
      try { await copyPicture(picture); said.textContent = t('rec.copied'); } catch { said.textContent = t('rec.copyFailed'); }
    });
    row.append(copy);
  }
  const drop = el('button', 'button quiet small danger', t('rec.removeScreen'));
  drop.dataset.action = 'remove-screen';
  drop.addEventListener('click', async () => { await editRecording(store, recording.id, { removeScreen: screen.n }); render(); });
  row.append(drop, said);
  right.append(row);

  card.append(left, right);
  return card;
}

async function render() {
  const recording = await getRecording(store, id);
  if (!recording) {
    document.title = 'OpenAgent';
    $('title').hidden = true;
    for (const name of ['export', 'pictures', 'remove', 'stop', 'live']) $(name).hidden = true;
    $('screens').replaceChildren();
    $('empty').textContent = t('rec.missing');
    $('empty').hidden = false;
    return;
  }
  document.title = recording.title;
  if (document.activeElement !== $('title')) $('title').value = recording.title;
  $('meta').textContent = t('rec.meta', new Date(recording.startedAt).toLocaleString(getLanguage()), recording.screens.length);
  $('stop').hidden = $('live').hidden = recording.endedAt !== null;
  $('empty').hidden = recording.screens.length > 0;
  $('empty').textContent = t('rec.noScreens');
  // Keep what the person is typing: only rebuild when the screens themselves changed.
  const shape = JSON.stringify(recording.screens.map((screen) => [screen.n, screen.title, screen.actions, screen.hasPicture, screen.at]));
  if (shape !== render.shape || !document.activeElement?.classList.contains('note')) {
    render.shape = shape;
    $('screens').replaceChildren(...(await Promise.all(recording.screens.map((screen) => screenCard(recording, screen)))));
  }
}

$('title').addEventListener('change', async () => { await editRecording(store, id, { title: $('title').value }); render(); });
$('stop').addEventListener('click', async () => { await stopRecording(store, id); render(); });
$('remove').addEventListener('click', async () => {
  if (!confirm(t('rec.removeConfirm'))) return;
  await removeRecording(store, id);
  render();
});
$('export').addEventListener('click', async () => {
  const recording = await getRecording(store, id);
  const html = await exportRecordingHtml(store, id, { lang: getLanguage(), dir: isRtl() ? 'rtl' : 'ltr', screen: t('rec.screen'), done: t('rec.done'), note: t('rec.note') });
  if (!recording || !html) return;
  const href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  download(fileName(recording.title, '.html'), href);
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
});
$('pictures').addEventListener('click', async () => {
  const recording = await getRecording(store, id);
  if (!recording) return;
  for (const screen of recording.screens) {
    const picture = screen.hasPicture ? await getPicture(store, id, screen.n) : undefined;
    if (!picture) continue;
    download(fileName(recording.title, `-${String(screen.n).padStart(2, '0')}.jpg`), picture);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
});

// A recording still being made fills in as the agent works.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes['recordings.index']) render();
});

const config = await loadConfig();
applyLanguage(config.language || 'auto');
render();
