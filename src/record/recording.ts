// A recording: a walk through a site, kept screen by screen. Each screen has
// a picture, what was done on it, and a note. The agent makes one while it
// works; the person opens it later, edits the notes, and exports it.
//
// Pure: storage is handed in. Pictures are kept apart from the list, one key
// each, so listing recordings never loads a picture.

import type { KeyValueStore } from '../adapters/types.js';

export interface RecordedScreen {
  n: number;
  url: string;
  title: string;
  /** What was done on this screen, in order, in plain words. */
  actions: string[];
  /** What the agent noticed, or what the person wrote later. */
  note: string;
  at: string;
  /** False until a picture was saved for it. */
  hasPicture: boolean;
}

export interface Recording {
  id: string;
  title: string;
  /** Who is making it (a conversation), so the next message carries on. */
  owner: string;
  startedAt: string;
  endedAt: string | null;
  screens: RecordedScreen[];
}

const INDEX = 'recordings.index';
const MAX_RECORDINGS = 30;
const MAX_SCREENS = 60;
const pictureKey = (id: string, n: number): string => `recordings.picture.${id}.${n}`;

const clip = (value: unknown, max: number): string =>
  (typeof value === 'string' ? value : value == null ? '' : String(value)).replace(/\s+/g, ' ').trim().slice(0, max);

/** Two addresses are the same screen when they differ only after the "#". */
const sameScreen = (a: string, b: string): boolean => a.split('#')[0] === b.split('#')[0];

export async function listRecordings(store: KeyValueStore): Promise<Recording[]> {
  const saved = await store.get<Recording[]>(INDEX);
  return Array.isArray(saved) ? saved : [];
}

export async function getRecording(store: KeyValueStore, id: string): Promise<Recording | undefined> {
  return (await listRecordings(store)).find((recording) => recording.id === id);
}

/** The recording a conversation is making now, if any. */
export async function activeRecording(store: KeyValueStore, owner: string): Promise<Recording | undefined> {
  return (await listRecordings(store)).filter((recording) => recording.owner === owner && recording.endedAt === null).at(-1);
}

async function replace(store: KeyValueStore, recording: Recording): Promise<void> {
  const all = await listRecordings(store);
  const at = all.findIndex((entry) => entry.id === recording.id);
  if (at >= 0) all[at] = recording;
  else all.push(recording);
  // The oldest go first, pictures included.
  while (all.length > MAX_RECORDINGS) {
    const dropped = all.shift();
    if (dropped) for (const screen of dropped.screens) await store.set(pictureKey(dropped.id, screen.n), null);
  }
  await store.set(INDEX, all);
}

export async function startRecording(
  store: KeyValueStore,
  { title, owner, now = Date.now(), id }: { title: string; owner: string; now?: number; id?: string },
): Promise<Recording> {
  // One at a time for a conversation: starting again closes the one before.
  const open = await activeRecording(store, owner);
  if (open) await replace(store, { ...open, endedAt: new Date(now).toISOString() });
  const recording: Recording = {
    id: id ?? `rec-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: clip(title, 120) || 'Recording',
    owner,
    startedAt: new Date(now).toISOString(),
    endedAt: null,
    screens: [],
  };
  await replace(store, recording);
  return recording;
}

export interface Capture {
  url: string;
  title: string;
  /** What was just done, in plain words; empty when the screen was only looked at. */
  action: string;
  /** A data: address of the picture; left out when none could be taken. */
  picture?: string;
  now?: number;
}

/**
 * Adds what just happened. An action belongs to the screen it was done on;
 * the picture shows where it led. So: same screen, the action is added and
 * the picture renewed (a filled form replaces an empty one); a new screen,
 * the action goes to the screen that was left and a new one is opened.
 */
export async function recordCapture(store: KeyValueStore, id: string, capture: Capture): Promise<RecordedScreen | undefined> {
  const recording = await getRecording(store, id);
  if (!recording || recording.endedAt !== null) return undefined;
  const action = clip(capture.action, 240);
  const last = recording.screens.at(-1);
  let screen: RecordedScreen;
  if (last && sameScreen(last.url, capture.url)) {
    screen = last;
    if (action) screen.actions.push(action);
    screen.title = clip(capture.title, 160) || screen.title;
  } else {
    if (last && action) last.actions.push(action);
    if (recording.screens.length >= MAX_SCREENS) return undefined;
    screen = {
      n: (last?.n ?? 0) + 1,
      url: clip(capture.url, 500),
      title: clip(capture.title, 160),
      actions: [],
      note: '',
      at: new Date(capture.now ?? Date.now()).toISOString(),
      hasPicture: false,
    };
    recording.screens.push(screen);
  }
  if (capture.picture) {
    await store.set(pictureKey(id, screen.n), capture.picture);
    screen.hasPicture = true;
  }
  await replace(store, recording);
  return screen;
}

/** Adds to the note of the screen being looked at now. */
export async function noteScreen(store: KeyValueStore, id: string, text: string): Promise<RecordedScreen | undefined> {
  const recording = await getRecording(store, id);
  const screen = recording?.screens.at(-1);
  if (!recording || !screen) return undefined;
  const note = clip(text, 600);
  if (note) screen.note = screen.note ? `${screen.note} ${note}` : note;
  await replace(store, recording);
  return screen;
}

export async function stopRecording(store: KeyValueStore, id: string, now = Date.now()): Promise<Recording | undefined> {
  const recording = await getRecording(store, id);
  if (!recording) return undefined;
  if (recording.endedAt === null) recording.endedAt = new Date(now).toISOString();
  await replace(store, recording);
  return recording;
}

/** The person's own edits, made in the recording's page. */
export async function editRecording(
  store: KeyValueStore,
  id: string,
  change: { title?: string; note?: { n: number; text: string }; removeScreen?: number },
): Promise<Recording | undefined> {
  const recording = await getRecording(store, id);
  if (!recording) return undefined;
  if (change.title !== undefined) recording.title = clip(change.title, 120) || recording.title;
  if (change.note) {
    const screen = recording.screens.find((entry) => entry.n === change.note?.n);
    if (screen) screen.note = clip(change.note.text, 2000);
  }
  if (change.removeScreen !== undefined) {
    recording.screens = recording.screens.filter((entry) => entry.n !== change.removeScreen);
    await store.set(pictureKey(id, change.removeScreen), null);
  }
  await replace(store, recording);
  return recording;
}

export async function removeRecording(store: KeyValueStore, id: string): Promise<void> {
  const all = await listRecordings(store);
  const gone = all.find((recording) => recording.id === id);
  if (!gone) return;
  for (const screen of gone.screens) await store.set(pictureKey(id, screen.n), null);
  await store.set(INDEX, all.filter((recording) => recording.id !== id));
}

export async function getPicture(store: KeyValueStore, id: string, n: number): Promise<string | undefined> {
  const picture = await store.get<string | null>(pictureKey(id, n));
  return typeof picture === 'string' && picture.startsWith('data:image/') ? picture : undefined;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);

export interface ExportWords {
  lang: string;
  dir: 'ltr' | 'rtl';
  screen: string;
  done: string;
  note: string;
}

/** The whole recording as one page that needs nothing else: pictures are inside it. */
export async function exportRecordingHtml(store: KeyValueStore, id: string, words: ExportWords): Promise<string | undefined> {
  const recording = await getRecording(store, id);
  if (!recording) return undefined;
  const parts: string[] = [];
  for (const screen of recording.screens) {
    const picture = screen.hasPicture ? await getPicture(store, id, screen.n) : undefined;
    parts.push(
      `<section><h2>${escapeHtml(words.screen)} ${screen.n}: ${escapeHtml(screen.title || screen.url)}</h2>` +
        `<p class="url">${escapeHtml(screen.url)}</p>` +
        (picture ? `<img alt="${escapeHtml(screen.title)}" src="${picture}">` : '') +
        (screen.actions.length ? `<h3>${escapeHtml(words.done)}</h3><ol>${screen.actions.map((action) => `<li>${escapeHtml(action)}</li>`).join('')}</ol>` : '') +
        (screen.note ? `<h3>${escapeHtml(words.note)}</h3><p>${escapeHtml(screen.note)}</p>` : '') +
        '</section>',
    );
  }
  return (
    `<!doctype html><html lang="${escapeHtml(words.lang)}" dir="${words.dir}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(recording.title)}</title>` +
    '<style>body{font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-inline-size:960px;padding:24px;color:#1c2330}' +
    'section{margin-block:32px;padding-block-end:24px;border-block-end:1px solid #dde1e7}h1{font-size:28px}h2{font-size:20px;margin-block-end:4px}' +
    'h3{font-size:14px;margin-block:16px 4px;color:#556}.url{color:#667;font-size:13px;margin:0 0 12px;word-break:break-all}' +
    'img{max-inline-size:100%;border:1px solid #dde1e7;border-radius:10px}</style></head><body>' +
    `<h1>${escapeHtml(recording.title)}</h1><p class="url">${escapeHtml(recording.startedAt.slice(0, 10))} · ${recording.screens.length}</p>` +
    parts.join('') +
    '</body></html>'
  );
}
