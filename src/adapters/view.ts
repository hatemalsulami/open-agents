// Works out how one item is best shown on its own: the site's embeddable
// player or card when a source knows one, and otherwise nothing, in which
// case the caller falls back to the whole page.

import type { ViewRule } from './types.js';

export interface ResolvedView {
  url: string;
  shape: 'wide' | 'tall' | 'card';
  referer?: string;
}

export function resolveView(address: string, rules: ReadonlyArray<ViewRule | undefined>): ResolvedView | undefined {
  for (const rule of rules) {
    if (!rule) continue;
    let found: RegExpExecArray | null;
    try {
      found = new RegExp(rule.match).exec(address);
    } catch {
      continue;
    }
    if (!found) continue;
    const groups = found;
    const url = rule.to.replace(/\$(\d)/g, (_, index: string) => encodeURIComponent(groups[Number(index)] ?? ''));
    return { url, shape: rule.shape ?? 'wide', ...(rule.referer ? { referer: rule.referer } : {}) };
  }
  return undefined;
}
