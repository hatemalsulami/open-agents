// What a healthy answer from a source looks like, and whether the latest one
// still looks like it. The first few good runs teach the shape; after that
// every run is compared with it. A site that changed shows as a field that is
// gone or reads as something else, or as far fewer items than usual: twice in
// a row and the source is stale, which is said to the person, to the apps that
// read it and to the agent. Nothing here repairs anything.
//
// Pure: no page, no storage. Only kinds and counts are kept, never a value.

import type { AdapterHealth, AdapterSpec, Drift, LearnedShape, RunResult, ValueKind } from './types.js';

/** Good runs before the shape is held against a source. */
export const LEARN_RUNS = 3;
/** Breaking results in a row that make a source, or a saved job, stale. */
export const STALE_AFTER = 2;
/** Short lists in a row, right in every other way, before short is taken as normal. */
export const RELEARN_AFTER = 5;

/** Under this share of the usual count a list is suspiciously short… */
const FEW_SHARE = 0.25;
/** …but only a list that is normally at least this long. */
const FEW_FROM = 8;
/** Values needed before their kind says anything. */
const KIND_FROM = 3;
/** How likely it may be that a field is missing by chance and still be called gone. */
const BY_CHANCE = 0.001;

type RawItem = Record<string, string | null | undefined>;

const has = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== '';
export const latinDigits = (text: string): string => text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660)).replace(/٬/g, ',').replace(/٫/g, '.');
const MONEY = '(?:SAR|USD|EUR|GBP|AED|KWD|QAR|BHD|OMR|EGP|SR|ر\\.?\\s?س\\.?|ريال|[$€£%])';
const NUMBER = new RegExp(`^${MONEY}?\\s*[-+]?\\d[\\d,.\\s]*${MONEY}?$`, 'i');
const DATE = /^(\d{4}-\d{1,2}-\d{1,2}([T\s].*)?|\d{1,2}\/\d{1,2}\/\d{2,4}(\s.*)?)$/;

/** What one value is. "3h" and "12K views" are text: sites reword those all the time. */
export function kindOf(value: string): Exclude<ValueKind, 'mixed'> {
  const text = latinDigits(value.trim());
  if (/^https?:\/\//i.test(text)) return 'url';
  if (DATE.test(text)) return 'date';
  return NUMBER.test(text) ? 'number' : 'text';
}

interface FieldSeen {
  present: number;
  kind?: ValueKind;
}

/** How often each field is there in these items, and what it holds. */
function look(items: readonly RawItem[], names: readonly string[]): Record<string, FieldSeen> {
  const seen: Record<string, FieldSeen> = {};
  for (const name of names) {
    const values = items.map((item) => item[name]).filter(has);
    const kinds = new Map<Exclude<ValueKind, 'mixed'>, number>();
    for (const value of values) kinds.set(kindOf(value), (kinds.get(kindOf(value)) ?? 0) + 1);
    const [top, times] = [...kinds].sort((a, b) => b[1] - a[1])[0] ?? ['text', 0];
    seen[name] = {
      present: items.length ? values.length / items.length : 0,
      ...(values.length >= KIND_FROM ? { kind: times / values.length >= 0.8 ? top : 'mixed' } : {}),
    };
  }
  return seen;
}

const fieldNames = (spec: AdapterSpec): string[] => Object.keys(spec.data?.fields ?? spec.extract.fields);

/** The shape after one more good run. Recent runs weigh more, so it follows a site that moves slowly. */
export function learn(shape: LearnedShape | undefined, spec: AdapterSpec, items: readonly RawItem[]): LearnedShape {
  const now = look(items, fieldNames(spec));
  const weight = Math.max(1 / ((shape?.runs ?? 0) + 1), 0.2);
  const blend = (before: number, latest: number): number => Math.round((before + (latest - before) * weight) * 1000) / 1000;
  const fields: LearnedShape['fields'] = {};
  for (const [name, seen] of Object.entries(now)) {
    const before = shape?.fields[name];
    const kind = !seen.kind ? before?.kind : !before?.kind || before.kind === seen.kind ? seen.kind : 'mixed';
    fields[name] = { present: before ? blend(before.present, seen.present) : seen.present, ...(kind ? { kind } : {}) };
  }
  return {
    runs: (shape?.runs ?? 0) + 1,
    items: shape ? { typical: blend(shape.items.typical, items.length), least: Math.min(shape.items.least, items.length) } : { typical: items.length, least: items.length },
    fields,
  };
}

/** Compares one answer with the contract and with the shape learned. `raw` is what the page gave, before the contract dropped anything. */
export function findDrift(spec: AdapterSpec, health: AdapterHealth | undefined, result: RunResult, raw: readonly RawItem[]): Drift {
  const drift: Drift = { level: 'fine', gone: [], changed: [], notes: [] };
  if (!result.ok && result.stage !== 'extract' && result.stage !== 'contract') return drift;
  // A source that never worked did not change: it was never right.
  const worked = Boolean(health?.lastOkAt);
  const shape = health?.shape && health.shape.runs >= LEARN_RUNS && health.version === spec.version ? health.shape : undefined;
  const items: readonly RawItem[] = result.ok ? result.items : raw;

  if (!items.length) drift.empty = true;
  else {
    const now = look(items, fieldNames(spec));
    for (const [name, seen] of Object.entries(now)) {
      const rule = spec.contract.fields[name];
      const usual = shape?.fields[name];
      const needed = rule !== undefined && rule.required !== false;
      // Said to be optional by whoever wrote the source: worth a word, not a repair.
      const optional = rule?.required === false;
      const chance = usual ? (1 - Math.min(usual.present, 0.95)) ** items.length : 1;
      if (seen.present <= 0.05 && (needed || chance < BY_CHANCE)) {
        if (optional) drift.notes.push(`the optional field "${name}" is no longer there`);
        else drift.gone.push(name);
        continue;
      }
      if (shape && (!usual || usual.present === 0) && seen.present > 0) drift.notes.push(`"${name}" now has a value`);
      const was = usual?.kind ?? (needed && rule.type === 'url' ? 'url' : undefined);
      if (!was || was === 'mixed' || !seen.kind || seen.kind === was) continue;
      if (optional || seen.kind === 'mixed') drift.notes.push(`"${name}" no longer always reads as ${was}`);
      else drift.changed.push({ field: name, was, now: seen.kind });
    }
    if (shape) {
      const { typical, least } = shape.items;
      if (typical >= FEW_FROM && items.length < typical * FEW_SHARE && items.length < least) drift.few = { now: items.length, typical: Math.round(typical) };
      else if (result.ok && items.length !== Math.round(typical)) drift.notes.push(`${items.length} items, usually about ${Math.round(typical)}`);
    }
  }
  const broke = !result.ok || drift.gone.length > 0 || drift.changed.length > 0 || drift.few !== undefined;
  drift.level = broke && worked ? 'breaking' : drift.notes.length ? 'minor' : 'fine';
  // Nothing of the page came up and the source cannot tell a signed-out page: it may be either.
  if (drift.empty && !spec.source.signedOut) drift.maybeSignedOut = true;
  return drift;
}

/** A source's record after one more run. */
export function nextHealth(spec: AdapterSpec, before: AdapterHealth | undefined, result: RunResult, drift: Drift): AdapterHealth {
  const next: AdapterHealth = { ...(before ?? { okCount: 0, failCount: 0 }) };
  if (next.version !== spec.version) {
    // Repaired, or replaced: what the old one brought says nothing about this one.
    delete next.shape;
    next.short = 0;
    next.version = spec.version;
  }
  const breaking = drift.level === 'breaking';
  const onlyShort = result.ok && breaking && !drift.gone.length && !drift.changed.length;
  next.short = onlyShort ? (next.short ?? 0) + 1 : 0;
  const settled = onlyShort && next.short >= RELEARN_AFTER;

  if (result.ok && (!breaking || settled)) {
    next.okCount += 1;
    next.lastOkAt = result.fetchedAt;
    next.firstOkAt ??= result.fetchedAt;
    next.shape = learn(settled ? undefined : next.shape, spec, result.items);
    next.short = 0;
    next.failures = 0;
    next.breaks = 0;
    delete next.staleSince;
    delete next.drift;
    delete next.readsPage;
    delete next.pageItems;
    return next;
  }

  next.failCount += 1;
  next.lastFailAt = result.fetchedAt;
  next.lastFailure = result.ok ? `drift: ${sayDrift(drift)}` : `${result.stage}: ${result.violations[0] ?? 'unknown'}`;
  // Being signed out is the person's to mend and says nothing about the source.
  if (result.ok || result.stage !== 'signed-out') next.failures = (next.failures ?? 0) + 1;
  if (breaking) {
    next.breaks = (next.breaks ?? 0) + 1;
    next.drift = drift;
    if (next.breaks >= STALE_AFTER) next.staleSince ??= result.fetchedAt;
  }
  return next;
}

export type HealthState = 'new' | 'ok' | 'suspect' | 'stale' | 'failing';

/** stale: broke twice in a row. suspect: broke once. failing: the last run failed for another reason, or it never worked. */
export function healthState(health: AdapterHealth | undefined): HealthState {
  if (!health || (health.okCount === 0 && health.failCount === 0)) return 'new';
  if (health.staleSince) return 'stale';
  if (health.breaks) return 'suspect';
  return (health.lastFailAt ?? '') > (health.lastOkAt ?? '') ? 'failing' : 'ok';
}

/** What changed, in words for the agent and the log. */
export function sayDrift(drift: Drift, readsPage = false): string {
  const parts = [
    drift.empty ? (readsPage ? 'the data it read no longer comes, though the page still draws the list' : 'nothing it reads is on the page any more') : '',
    drift.gone.length ? `these fields went missing: ${drift.gone.join(', ')}` : '',
    drift.changed.length ? `these fields changed kind: ${drift.changed.map((entry) => `${entry.field} (was ${entry.was}, now ${entry.now})`).join(', ')}` : '',
    drift.few ? `${drift.few.now} item(s) instead of about ${drift.few.typical}` : '',
  ].filter(Boolean);
  return parts.join('; ') || 'the items no longer meet the contract';
}

/** The sentence an app or an agent is given for a stale source; undefined for any other. The panel has its own, translated. */
export function staleProblem(site: string, health: AdapterHealth | undefined): string | undefined {
  if (!health?.staleSince) return undefined;
  if (health.readsPage) {
    const showing = health.pageItems ? `showing the ${health.pageItems} the page draws; the full list needs a repair.` : 'it may show less, and the full list needs a repair.';
    return `${site} changed the data this source reads, so it is read from the drawn page: ${showing}`;
  }
  if (health.drift?.maybeSignedOut) return `${site} changed its page; this source needs repairing. (If you are signed out of ${site}, sign in first.)`;
  return `${site} changed its page; this source needs repairing.`;
}
