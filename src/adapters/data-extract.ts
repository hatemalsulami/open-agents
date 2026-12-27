// Reading a site's own data: pure helpers. The browser part (seeing what the
// page loads) is in chrome-driver; this file only walks the answers.

import type { DataSpec } from './types.js';

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Follows a dot path ("data.orders", "customer.name", "items.0.name"). "" is the value itself. */
export function pathGet(value: Json, path: string): Json {
  if (path === '') return value;
  let at: Json = value;
  for (const part of path.split('.')) {
    if (Array.isArray(at)) at = at[Number(part)];
    else if (isObj(at)) at = at[part];
    else return undefined;
  }
  return at;
}

/** A value as the text an item carries: plain values as they are, a money or name object by its obvious part. */
export function asText(value: Json): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isObj(value)) {
    for (const key of ['name', 'title', 'label', 'text', 'value', 'amount', 'formatted']) {
      const inner = value[key];
      if (typeof inner === 'string' || typeof inner === 'number') return String(inner);
    }
  }
  return null;
}

/** The items of one answer, each as field → text. Not a list at that path: no items. */
export function mapItems(answer: Json, spec: Pick<DataSpec, 'items' | 'fields'>): Array<Record<string, string | null>> {
  const list = pathGet(answer, spec.items);
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map((item) => Object.fromEntries(Object.entries(spec.fields).map(([name, path]) => [name, asText(pathGet(item, path))])));
}

/** One request the page made, as seen from inside it. */
export interface SeenAnswer {
  url: string;
  body: string;
}

export interface DataCandidate {
  /** The request's address, as the page asked for it. */
  url: string;
  /** A regular expression that finds that request again. */
  match: string;
  /** Path to the list inside the answer. */
  items: string;
  count: number;
  /** Field name → path, for the plain values of one item. */
  fields: Record<string, string>;
  /** One item's values, to judge by. */
  sample: Record<string, string | null>;
  /** The page-number parameter, when the address has one. */
  pageParam?: string;
}

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PAGE_PARAMS = ['page', 'p', 'pageNumber', 'page_number', 'pageIndex'];

function listsIn(value: Json, path: string, depth: number, found: Array<{ path: string; list: Array<Record<string, Json>> }>): void {
  if (Array.isArray(value)) {
    const objects = value.filter(isObj);
    if (objects.length >= 3 && objects.length === value.length) found.push({ path, list: objects });
    return;
  }
  if (!isObj(value) || depth <= 0) return;
  for (const [key, inner] of Object.entries(value)) listsIn(inner, path ? `${path}.${key}` : key, depth - 1, found);
}

function fieldsOf(item: Record<string, Json>): Record<string, string> {
  const fields: Record<string, string> = {};
  const add = (name: string, path: string) => {
    const clean = name.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40);
    if (clean && !(clean in fields) && Object.keys(fields).length < 20) fields[clean] = path;
  };
  for (const [key, value] of Object.entries(item)) {
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') add(key, key);
    else if (isObj(value)) {
      if (asText(value) !== null) add(key, key);
      // One level in: "customer.name", "total.amount".
      for (const [inner, innerValue] of Object.entries(value)) {
        if (typeof innerValue === 'string' || typeof innerValue === 'number') add(`${key}_${inner}`, `${key}.${inner}`);
      }
    }
  }
  return fields;
}

/**
 * The lists found in what a page loaded, richest first: each is something a
 * source can read. An answer that is not JSON, or holds no list, gives nothing.
 */
export function suggestData(seen: SeenAnswer[]): DataCandidate[] {
  const candidates: DataCandidate[] = [];
  for (const answer of seen) {
    let json: Json;
    try {
      json = JSON.parse(answer.body);
    } catch {
      continue;
    }
    const found: Array<{ path: string; list: Array<Record<string, Json>> }> = [];
    listsIn(json, '', 3, found);
    for (const { path, list } of found) {
      const first = list[0]!;
      const fields = fieldsOf(first);
      if (Object.keys(fields).length < 2) continue;
      let pathname = answer.url;
      let pageParam: string | undefined;
      try {
        const parsed = new URL(answer.url);
        pathname = parsed.pathname;
        pageParam = PAGE_PARAMS.find((name) => parsed.searchParams.has(name));
      } catch {
        // keep the address as it is
      }
      candidates.push({
        url: answer.url,
        // Numbers in the path (an id, a version) may change; the words do not.
        match: escapeRe(pathname).replace(/\d{4,}/g, '\\d+') + '(\\?|$)',
        items: path,
        count: list.length,
        fields,
        sample: mapItems(json, { items: path, fields })[0] ?? {},
        ...(pageParam ? { pageParam } : {}),
      });
    }
  }
  return candidates.sort((a, b) => Object.keys(b.fields).length * Math.min(b.count, 20) - Object.keys(a.fields).length * Math.min(a.count, 20)).slice(0, 5);
}
