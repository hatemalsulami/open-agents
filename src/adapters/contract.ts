// Contract checking: the difference between "the adapter returned something"
// and "the adapter returned what it promised". Silent wrong data is the failure
// this exists to prevent.

import type { Contract, FieldRule, Item } from './types.js';

export interface ContractReport {
  ok: boolean;
  items: Item[];
  dropped: number;
  violations: string[];
}

const DEFAULT_MIN_VALID_RATIO = 0.8;
const MAX_REPORTED = 5;

function checkField(name: string, value: string | null | undefined, rule: FieldRule): string | null {
  const required = rule.required !== false;
  if (value === null || value === undefined || value === '') {
    return required ? `"${name}" is missing` : null;
  }
  if (rule.minLength !== undefined && value.length < rule.minLength) {
    return `"${name}" is shorter than ${rule.minLength} characters`;
  }
  if (rule.type === 'url' && !/^https?:\/\//i.test(value)) {
    return `"${name}" is not an absolute URL`;
  }
  if (rule.pattern !== undefined && !new RegExp(rule.pattern).test(value)) {
    return `"${name}" does not match ${rule.pattern}`;
  }
  return null;
}

const TRACKING_PARAMS = /^(utm_\w+|pp|si|feature|ref_src|ref_url)$/;

/** Drops tracking parameters so links are short, stable and comparable. */
export function cleanUrl(value: string): string {
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return value;
  }
}

/** Splits raw items into valid ones and reasons, then judges the run as a whole. */
export function checkContract(raw: Array<Record<string, string | null>>, contract: Contract): ContractReport {
  const items: Item[] = [];
  const reasons = new Map<string, number>();

  for (const candidate of raw) {
    let problem: string | null = null;
    for (const [name, rule] of Object.entries(contract.fields)) {
      problem = checkField(name, candidate[name], rule);
      if (problem) break;
    }
    if (problem) {
      reasons.set(problem, (reasons.get(problem) ?? 0) + 1);
      continue;
    }
    const clean: Item = {};
    for (const [key, value] of Object.entries(candidate)) {
      if (typeof value !== 'string' || value === '') continue;
      clean[key] = contract.fields[key]?.type === 'url' ? cleanUrl(value) : value;
    }
    items.push(clean);
  }

  const dropped = raw.length - items.length;
  const violations: string[] = [];
  const ratio = raw.length === 0 ? 0 : items.length / raw.length;
  const minRatio = contract.minValidRatio ?? DEFAULT_MIN_VALID_RATIO;

  if (raw.length === 0) {
    violations.push('No items were found on the page — the item selector matches nothing.');
  } else if (items.length < contract.minItems) {
    violations.push(`Only ${items.length} valid item(s); the contract requires at least ${contract.minItems}.`);
  }
  if (raw.length > 0 && ratio < minRatio) {
    violations.push(
      `${dropped} of ${raw.length} items failed the contract (${Math.round(ratio * 100)}% valid, needs ${Math.round(minRatio * 100)}%).`
    );
  }
  if (violations.length > 0) {
    const top = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_REPORTED);
    for (const [reason, count] of top) violations.push(`${count}× ${reason}`);
  }

  return { ok: violations.length === 0, items, dropped, violations };
}
