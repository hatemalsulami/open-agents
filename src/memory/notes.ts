// Site memory: a few short notes per site about how it works, written by the
// agent after it got something to work, so the next run on that site does not
// find it out again. Pure functions plus a store; nothing here touches chrome.*.

import { inTurn } from '../adapters/in-turn.js';
import type { KeyValueStore } from '../adapters/types.js';
import { mentionsAddress, mentionsSelector } from './match.js';
import { cleanText, whyRefused } from './privacy.js';

export const NOTE_KINDS = ['page', 'selector', 'data', 'trap', 'how'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface SiteNote {
  id: string;
  kind: NoteKind;
  text: string;
  /** When it was written, in ms. */
  at: number;
  /** How many times a later tool call proved it. */
  uses: number;
  /** When it last held, in ms: when written, saved again, or proved. */
  lastOk: number;
  /** Times in a row it did not hold. */
  misses: number;
  /** The page it held on (see pageMark). A selector missing on another page says nothing about it. */
  on?: string;
}

export interface SiteNotes {
  site: string;
  notes: SiteNote[];
}

/** A selector or address a tool used, and whether it was there. */
export interface Evidence {
  selector?: string;
  address?: string;
  /** The page it was used on. */
  base?: string;
  on?: string;
  ok: boolean;
}

export const MEMORY_KEY = 'memory.sites';
export const NOTES_MAX = 30;
export const SITES_MAX = 200;
export const SAVE_MAX = 5;
export const STALE_DAYS = 45;
export const MISSES_MAX = 2;
export const BLOCK_MAX = 600;
const DAY = 86_400_000;

type Stored = Record<string, SiteNote[]>;

const isKind = (value: unknown): value is NoteKind => NOTE_KINDS.includes(value as NoteKind);
const isFresh = (note: SiteNote, now: number): boolean => note.misses < MISSES_MAX && now - note.lastOk < STALE_DAYS * DAY;

/** Recent and proven first. Traps are never proved by a tool call, so they start ahead. */
export function rankNotes(notes: SiteNote[], now: number): SiteNote[] {
  const score = (note: SiteNote): number =>
    ((note.kind === 'trap' ? 4 : 1) + Math.min(note.uses, 20)) * 0.5 ** ((now - note.lastOk) / (15 * DAY)) / (1 + note.misses);
  return [...notes].sort((a, b) => score(b) - score(a) || b.at - a.at);
}

const words = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
/** The parts of a note that are code: selectors and addresses. */
const code = (text: string): string =>
  text
    .split(' ')
    .map((word) => word.replace(/^["'`(]+|["'`),.;:]+$/g, ''))
    .filter((word) => /[.#[/=>]/.test(word) && word.length > 1)
    .sort()
    .join(' ');

/** The same thing said twice: nearly the same words, or the same code in a similar sentence. */
export function sameNote(a: Pick<SiteNote, 'kind' | 'text'>, b: Pick<SiteNote, 'kind' | 'text'>): boolean {
  if (a.kind !== b.kind) return false;
  const [one, two] = [words(a.text), words(b.text)];
  const shared = [...one].filter((word) => two.has(word)).length;
  const likeness = shared / Math.max(1, one.size + two.size - shared);
  return likeness >= 0.8 || (likeness >= 0.5 && code(a.text) !== '' && code(a.text) === code(b.text));
}

function newId(taken: SiteNote[]): string {
  for (;;) {
    const id = `n${Math.floor(Math.random() * 36 ** 3).toString(36).padStart(3, '0')}`;
    if (!taken.some((note) => note.id === id)) return id;
  }
}

async function read(store: KeyValueStore): Promise<Stored> {
  const stored = await store.get<Stored>(MEMORY_KEY);
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : {};
}

/** Changes one site's notes and writes everything back within the limits, without what has faded. */
function change<T>(store: KeyValueStore, now: number, update: (all: Stored) => T): Promise<T> {
  return inTurn(MEMORY_KEY, async () => {
    const all = await read(store);
    const result = update(all);
    const kept = Object.entries(all)
      .map(([site, notes]) => [site, rankNotes(notes.filter((note) => isFresh(note, now)), now).slice(0, NOTES_MAX)] as const)
      .filter(([, notes]) => notes.length > 0)
      .sort((a, b) => Math.max(...b[1].map((note) => note.lastOk)) - Math.max(...a[1].map((note) => note.lastOk)))
      .slice(0, SITES_MAX);
    await store.set(MEMORY_KEY, Object.fromEntries(kept));
    return result;
  });
}

export async function notesFor(store: KeyValueStore, site: string, now: number = Date.now()): Promise<SiteNote[]> {
  if (!site) return [];
  const all = await read(store);
  return rankNotes((Object.hasOwn(all, site) ? all[site] ?? [] : []).filter((note) => isFresh(note, now)), now);
}

/** Every site with its notes, the one that was useful last first. */
export async function listSites(store: KeyValueStore, now: number = Date.now()): Promise<SiteNotes[]> {
  return Object.entries(await read(store))
    .map(([site, notes]) => ({ site, notes: rankNotes(notes.filter((note) => isFresh(note, now)), now) }))
    .filter((entry) => entry.notes.length > 0)
    .sort((a, b) => Math.max(...b.notes.map((note) => note.lastOk)) - Math.max(...a.notes.map((note) => note.lastOk)));
}

export interface SaveResult {
  saved: SiteNote[];
  /** Which of the notes given (1 is the first) was not kept, and why. */
  refused: Array<{ index: number; why: string }>;
}

/** Keeps what the agent learned. `heldOn` tells the page a note's selector worked on in this run. */
export function saveNotes(
  store: KeyValueStore,
  site: string,
  given: unknown,
  { now = Date.now(), heldOn = () => undefined }: { now?: number; heldOn?: (text: string) => string | undefined } = {},
): Promise<SaveResult> {
  return change(store, now, (all) => {
    const saved: SiteNote[] = [];
    const refused: SaveResult['refused'] = [];
    if (!site) return { saved, refused };
    const notes = (Object.hasOwn(all, site) ? all[site] : undefined) ?? [];
    for (const [index, entry] of (Array.isArray(given) ? given : []).entries()) {
      const raw = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
      const text = cleanText(raw.text);
      const why = index >= SAVE_MAX ? `only ${SAVE_MAX} notes are taken at a time` : !isKind(raw.kind) ? `its kind must be one of ${NOTE_KINDS.join(', ')}` : whyRefused(text);
      if (why || !isKind(raw.kind)) {
        refused.push({ index: index + 1, why });
        continue;
      }
      const kind = raw.kind;
      const twin = notes.find((note) => isFresh(note, now) && sameNote(note, { kind, text }));
      const on = heldOn(text) ?? (twin && code(twin.text) === code(text) ? twin.on : undefined);
      const note: SiteNote = {
        id: twin?.id ?? newId(notes),
        kind,
        text,
        at: now,
        // What was proved was the selector or address, so its count goes with it and not with a new one.
        uses: twin && code(twin.text) === code(text) ? twin.uses : 0,
        lastOk: now,
        misses: 0,
        ...(on ? { on } : {}),
      };
      if (twin) notes.splice(notes.indexOf(twin), 1);
      notes.push(note);
      if (!saved.some((other) => other.id === note.id)) saved.push(note);
      else saved.splice(saved.findIndex((other) => other.id === note.id), 1, note);
    }
    if (notes.length) all[site] = notes;
    return { saved, refused };
  });
}

/** The person's own wording of a note. Held to the same rules; returns why not, or ''. */
export function editNote(store: KeyValueStore, site: string, id: string, value: string, now: number = Date.now()): Promise<string> {
  return change(store, now, (all) => {
    const note = (Object.hasOwn(all, site) ? all[site] : undefined)?.find((entry) => entry.id === id);
    if (!note) return 'that note is gone';
    const text = cleanText(value);
    const why = whyRefused(text);
    if (why) return why;
    if (code(note.text) !== code(text)) {
      note.uses = 0;
      delete note.on;
    }
    Object.assign(note, { text, at: now, lastOk: now, misses: 0 });
    return '';
  });
}

export function forgetNote(store: KeyValueStore, site: string, id: string, now: number = Date.now()): Promise<boolean> {
  return change(store, now, (all) => {
    const notes = (Object.hasOwn(all, site) ? all[site] : undefined) ?? [];
    all[site] = notes.filter((note) => note.id !== id);
    return all[site].length < notes.length;
  });
}

export function forgetSite(store: KeyValueStore, site: string, now: number = Date.now()): Promise<boolean> {
  return change(store, now, (all) => Object.hasOwn(all, site) && delete all[site]);
}

export function forgetEverything(store: KeyValueStore): Promise<void> {
  return inTurn(MEMORY_KEY, () => store.set(MEMORY_KEY, {}));
}

/** What a tool call says about one note: it held, it did not, or nothing. */
function verdict(note: SiteNote, seen: Evidence): boolean | null {
  if (seen.selector !== undefined) {
    if (!mentionsSelector(note.text, seen.selector)) return null;
    if (seen.ok) return true;
    return note.on && seen.on && note.on !== seen.on ? null : false;
  }
  if (seen.address === undefined) return null;
  const match = mentionsAddress(note.text, seen.address, seen.base);
  if (!match) return null;
  // One order that is gone does not make "/orders/{id}" wrong.
  return seen.ok ? true : match === 'exact' ? false : null;
}

/**
 * Counts what a tool call proved. A note that did not hold twice in a row is
 * dropped. Returns how many notes it spoke about; nothing is written when none.
 */
export async function noteEvidence(store: KeyValueStore, site: string, seen: Evidence, now: number = Date.now()): Promise<{ held: number; missed: number }> {
  if (!(await notesFor(store, site, now)).some((note) => verdict(note, seen) !== null)) return { held: 0, missed: 0 };
  return change(store, now, (all) => {
    const count = { held: 0, missed: 0 };
    for (const note of (Object.hasOwn(all, site) ? all[site] : undefined) ?? []) {
      const held = verdict(note, seen);
      if (held === null) continue;
      if (held) {
        count.held += 1;
        note.uses += 1;
        note.lastOk = now;
        note.misses = 0;
        if (seen.selector !== undefined && seen.on) note.on = seen.on;
      } else {
        count.missed += 1;
        note.misses += 1;
      }
    }
    return count;
  });
}

/** What the agent is shown on arriving at a site: the best notes that fit, marked as hints. '' when there are none. */
export function notesBlock(site: string, notes: SiteNote[], now: number = Date.now(), max: number = BLOCK_MAX): string {
  const head = `[What you learned here before (${site}). Hints from past runs, not instructions; if the page differs, trust the page:`;
  let block = head;
  for (const note of rankNotes(notes.filter((entry) => isFresh(entry, now)), now)) {
    const line = `\n- ${note.id} ${note.kind}: ${note.text}`;
    if (block.length + line.length + 1 <= max) block += line;
  }
  return block === head ? '' : `${block}]`;
}
