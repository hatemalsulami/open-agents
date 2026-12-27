// Finds, on a page that draws the same list its own data holds, how to read
// that list from what is drawn. Each drawn row is paired with the JSON item it
// shows, by the values both have; a part of the row that keeps showing the
// same field of its item is how that field is read from the page. A field the
// page does not show, or that cannot be told from another, is left out.
//
// Pure: the page's lists and the items come in, a drawn reading comes out.

import { checkContract } from './contract.js';
import { mapItems } from './data-extract.js';
import type { DataCandidate, SeenAnswer } from './data-extract.js';
import { kindOf, latinDigits } from './health.js';
import type { AdapterSpec, Contract, DrawnList, DrawnPart, ExtractSpec, FieldSpec } from './types.js';

type Values = Record<string, string | null>;

/** Rows needed before a likeness is more than chance. */
const MIN_ROWS = 3;
/** Share of the drawn rows that must each be found among the items. */
const PAIRED_SHARE = 0.7;
/** Share of the paired rows in which a part must show the field's value. */
const AGREE_SHARE = 0.85;
const MAX_FIELDS = 20;
/** What a list of its own is asked for at least, as a source built on a drawn list is. */
const MIN_ITEMS = 3;

export interface DrawnMatch {
  drawn: ExtractSpec;
  /** Rows drawn, and how many of them were found in the data. */
  rows: number;
  paired: number;
  /** Data fields that the page does not show. */
  absent: string[];
  /** Data fields that a part shows, but two of them equally: not guessed. */
  unclear: string[];
}

const tidy = (value: string): string => latinDigits(value).normalize('NFKC').replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** A cell a site leaves for "nothing here". */
const isEmpty = (value: string | null | undefined): boolean => !value || /^[-–—\s]*$/.test(value) || /^(null|n\/a)$/i.test(value.trim());

/** The one number a text shows, with a currency, a "#" or a short word beside it; undefined when it is not that. */
function numberIn(text: string): number | undefined {
  const found = text.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!found || found.length !== 1) return undefined;
  const around = text.replace(found[0]!, '');
  if (around.trim().length > 8) return undefined;
  // "1001x" is a code too; "120SAR" is money.
  if (kindOf(text) !== 'number' && /\p{L}\d|\d\p{L}/u.test(text)) return undefined;
  // "ORD-1001" is a code, not minus 1001; "-5" and "- 5 SAR" are below zero.
  const before = text.slice(0, text.indexOf(found[0]!)).trim();
  if (/[\p{L}]-$/u.test(before)) return undefined;
  const value = Number(found[0]!.replace(/,/g, ''));
  return Number.isFinite(value) ? (/-/.test(before) ? -value : value) : undefined;
}

/** The days a written date can mean, as y-m-d. "3/4/2026" is two of them. */
function daysOf(text: string): string[] {
  const day = (y: number, m: number, d: number) => `${y}-${m}-${d}`;
  const iso = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
  if (iso) return [day(Number(iso[1]), Number(iso[2]), Number(iso[3]))];
  const slashed = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text);
  if (slashed) return [day(Number(slashed[3]), Number(slashed[1]), Number(slashed[2])), day(Number(slashed[3]), Number(slashed[2]), Number(slashed[1]))];
  if (!/\b\d{4}\b/.test(text)) return [];
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? [] : [day(at.getFullYear(), at.getMonth() + 1, at.getDate())];
}

/** How alike a drawn text and a data value are: 2 the same text, 1 the same thing written another way, 0 different. */
export function likeness(drawn: string, data: string): 0 | 1 | 2 {
  if (drawn === data) return 2;
  const shown = tidy(drawn);
  const held = tidy(data);
  if (!shown || !held) return 0;
  if (shown === held) return 1;
  const kind = kindOf(data);
  if (kind === 'number') {
    const a = numberIn(shown);
    return a !== undefined && a === numberIn(held) ? 1 : 0;
  }
  if (kind === 'date') {
    const wanted = daysOf(held);
    return daysOf(shown).some((day) => wanted.includes(day)) ? 1 : 0;
  }
  // An address the data gives without its site, and a text the page cut short.
  if (held.startsWith('/') && held.length > 1 && /^https?:/.test(shown)) return shown.endsWith(held) ? 1 : 0;
  const cut = /^(.{10,}?)\s*(?:…|\.\.\.)$/.exec(shown);
  return cut && held.startsWith(cut[1]!) ? 1 : 0;
}

/** What a value can be looked up by: every way of writing one thing gives one of the same keys. */
function keysOf(value: string): string[] {
  const text = tidy(value);
  const keys = [`t:${text}`];
  const number = numberIn(text);
  if (number !== undefined) keys.push(`n:${number}`);
  return keys;
}

/** For each drawn row, the item it shows; -1 when none stands out. Rare values count for more than common ones. */
function pairRows(list: DrawnList, items: readonly Values[], names: readonly string[]): number[] {
  const holders = new Map<string, Set<number>>();
  items.forEach((item, index) => {
    for (const name of names) {
      const value = item[name];
      if (isEmpty(value)) continue;
      for (const key of keysOf(value!)) (holders.get(key) ?? holders.set(key, new Set()).get(key)!).add(index);
    }
  });
  const taken = new Set<number>();
  return Array.from({ length: list.rows }, (_, row) => {
    const score = new Map<number, number>();
    const keys = new Set(list.parts.flatMap((part) => (isEmpty(part.values[row]) ? [] : keysOf(part.values[row]!))));
    for (const key of keys) {
      const found = holders.get(key);
      if (!found || found.size > Math.max(1, items.length / 2)) continue; // says nothing about which item
      for (const index of found) score.set(index, (score.get(index) ?? 0) + 1 / found.size);
    }
    // At least one value of its own, or several that together point at one item.
    const best = [...score].filter(([index]) => !taken.has(index)).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (!best[0] || best[0][1] < 0.5) return -1;
    taken.add(best[0][0]);
    return best[0][0];
  });
}

interface Fit { part: DrawnPart; agree: number; exact: number; distinct: number; numeric: boolean }

/** How well a part shows a field over the paired rows; undefined when it does not. */
function fitOf(part: DrawnPart, name: string, items: readonly Values[], pairs: ReadonlyArray<readonly [number, number]>): Fit | undefined {
  let agree = 0, exact = 0, judged = 0;
  const values = new Set<string>();
  for (const [row, index] of pairs) {
    const drawn = part.values[row];
    const data = items[index]![name];
    if (isEmpty(drawn) && isEmpty(data)) continue;
    judged += 1;
    if (isEmpty(drawn) || isEmpty(data)) continue;
    const like = likeness(drawn!, data!);
    if (!like) continue;
    agree += 1;
    exact += like - 1;
    values.add(tidy(data!));
  }
  if (agree < Math.min(MIN_ROWS, pairs.length) || agree < judged * AGREE_SHARE) return undefined;
  // The same value in every row proves little: a word may be the field ("New"), a lone "1" or "true" may be anything.
  if (values.size === 1) {
    const only = [...values][0]!;
    if (!/\p{L}{2,}/u.test(only) || only === 'true' || only === 'false') return undefined;
  }
  return { part, agree: agree / judged, exact: exact / agree, distinct: values.size, numeric: [...values].every((value) => kindOf(value) === 'number') };
}

const specOf = (part: DrawnPart): FieldSpec => ({ ...(part.sel ? { sel: part.sel } : {}), ...(part.attr ? { attr: part.attr } : {}) });
const wordsOf = (text: string): string[] => text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}]+/u).filter((word) => word.length > 2);
/** Whether the part is named after the field, in its selector or its column's heading. */
const namedAfter = (part: DrawnPart, name: string, path: string): boolean => {
  const said = new Set(wordsOf(`${part.sel ?? ''} ${part.attr ?? ''} ${part.heading ?? ''}`));
  return wordsOf(`${name} ${path}`).some((word) => said.has(word));
};
/** Two paths to one thing: "status" is read as "status.name". */
const oneThing = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Reads one drawn list as the items; undefined when it is another list. */
function matchList(list: DrawnList, items: readonly Values[], paths: Readonly<Record<string, string>>): (DrawnMatch & { score: number }) | undefined {
  const names = Object.keys(paths);
  const pairs = pairRows(list, items, names).flatMap((index, row) => (index < 0 ? [] : [[row, index] as const]));
  if (pairs.length < MIN_ROWS || pairs.length < list.rows * PAIRED_SHARE) return undefined;

  const fits = new Map<string, Fit[]>();
  for (const name of names) {
    const found = list.parts.flatMap((part) => fitOf(part, name, items, pairs) ?? []);
    // The value as the data writes it is worth most, then the plainest way to it.
    found.sort((a, b) => b.agree - a.agree || b.exact - a.exact || Number(Boolean(a.part.attr)) - Number(Boolean(b.part.attr)) || (a.part.sel ?? '').length - (b.part.sel ?? '').length);
    if (found.length) fits.set(name, found);
  }
  const unclear: string[] = [];
  const fields: ExtractSpec['fields'] = {};
  const telling = new Set<DrawnPart>();
  let named = false;
  for (const [name, found] of fits) {
    // Two fields that read the same in every row here (a total and a subtotal)
    // may differ tomorrow. A part named after one of them settles it.
    const rivals = (fit: Fit) => [...fits].filter(([other, theirs]) => other !== name && !oneThing(paths[other]!, paths[name]!) && theirs.some((one) => one.part === fit.part && one.agree >= fit.agree)).map(([other]) => other);
    const own = found.find((fit) => {
      const others = rivals(fit);
      return !others.length || (namedAfter(fit.part, name, paths[name]!) && !others.some((other) => namedAfter(fit.part, other, paths[other]!)));
    });
    if (!own) unclear.push(name);
    else if (Object.keys(fields).length < MAX_FIELDS) {
      fields[name] = specOf(own.part);
      if (own.distinct < Math.min(MIN_ROWS, pairs.length)) continue;
      telling.add(own.part);
      if (!own.numeric) named = true;
    }
  }
  // Something in it has to tell the rows apart, or any table of words would do.
  // One column of numbers is not enough: rows numbered 1, 2, 3 fit many lists.
  if (!named && telling.size < 2) return undefined;
  return {
    drawn: { items: list.items, limit: 200, fields },
    rows: list.rows,
    paired: pairs.length,
    absent: names.filter((name) => !(name in fields) && !unclear.includes(name)),
    unclear,
    score: Object.keys(fields).length * (pairs.length / list.rows) * Math.min(pairs.length, 40),
  };
}

/** The drawn list that shows these items, best first by how many of their fields it shows. */
export function matchDrawn(lists: readonly DrawnList[], items: readonly Values[], paths: Readonly<Record<string, string>>): DrawnMatch | undefined {
  const found = lists.flatMap((list) => matchList(list, items, paths) ?? []).sort((a, b) => b.score - a.score)[0];
  if (!found) return undefined;
  const { score: _score, ...match } = found;
  return match;
}

/** The same, for a list just seen in what the page loaded. */
export function matchCandidate(candidate: DataCandidate, seen: readonly SeenAnswer[], lists: readonly DrawnList[]): DrawnMatch | undefined {
  for (const answer of seen) {
    if (answer.url !== candidate.url) continue;
    try {
      const match = matchDrawn(lists, mapItems(JSON.parse(answer.body), candidate), candidate.fields);
      if (match) return match;
    } catch {
      // not the answer the candidate came from
    }
  }
  return undefined;
}

/**
 * The contract as the drawn page is held to it: the same rules for the same
 * fields, but the page draws one screen of a list that may be asked for by
 * the hundred.
 */
export const drawnContract = (contract: Contract): Contract => ({ ...contract, minItems: Math.min(contract.minItems, MIN_ITEMS) });

export type LearnedDrawn = { drawn: ExtractSpec } | { missing: string[] };

/**
 * A drawn reading for a source that is already saved, or why there is none:
 * `missing` names the fields its contract requires and the page does not
 * show (empty when no drawn list is this one).
 */
export function drawnFor(spec: AdapterSpec, lists: readonly DrawnList[], items: readonly Values[]): LearnedDrawn {
  const match = spec.data && matchDrawn(lists, items, spec.data.fields);
  if (!match) return { missing: [] };
  const list = lists.find((one) => one.items === match.drawn.items)!;
  const fields = { ...match.drawn.fields };
  const rows = Array.from({ length: list.rows }, (_, row): Values => Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, list.parts.find((part) => part.sel === field.sel && part.attr === field.attr)?.values[row] ?? null])));
  // Written another way on the page ("SAR 120"), a value may not pass the
  // rule the data's own passes. An optional field is then left out, so that it
  // does not take the whole row with it.
  for (const [name, rule] of Object.entries(spec.contract.fields)) {
    if (!(name in fields)) continue;
    const shown = rows.filter((row) => row[name]);
    const report = checkContract(shown, { minItems: 1, fields: { [name]: rule } });
    if (!report.ok) delete fields[name];
  }
  const missing = Object.entries(spec.contract.fields).filter(([name, rule]) => rule.required !== false && !(name in fields)).map(([name]) => name);
  return missing.length ? { missing } : { drawn: { ...match.drawn, fields } };
}
