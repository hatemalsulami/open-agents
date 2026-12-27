// Turns run results into the compact text an agent reads. One line per item,
// no JSON punctuation — every character here is paid for in tokens.

import { STALE_AFTER, healthState, sayDrift } from './health.js';
import type { AdapterSummary } from './registry.js';
import type { AdapterHealth, AdapterSpec, RunResult } from './types.js';

const FIELD_CHARS = 220;

/** What to tell the agent about an answer that no longer looks like the ones before it. */
function driftLines(result: RunResult): string {
  const drift = result.drift;
  if (!drift || drift.level === 'fine') return '';
  if (drift.level === 'minor') return `\nDifferent from before, and harmless: ${drift.notes.join('; ')}.`;
  const what = sayDrift(drift, result.ok && result.fromPage);
  if (!result.problem) return `\nTHE SITE MAY HAVE CHANGED: ${what}. Seen once; ${STALE_AFTER} times in a row marks the source as needing repair.`;
  const page = result.ok && result.fromPage ? ` The ${result.items.length} item(s) above were read from the drawn page instead, so they may be fewer and carry fewer fields.${result.absent?.length ? ` Not on the page, so not in these items: ${result.absent.join(', ')}.` : ''} Say so when you show them, and never fill in what is absent.` : '';
  return (
    `\nNEEDS REPAIR: ${result.problem} What changed: ${what}.${page} ` +
    'Tell the user; repair it only when they ask: open its page, call suggest_adapter, then save_adapter under the SAME id with the SAME field names (apps read them by name) and run_adapter to prove it. ' +
    'A field the site truly dropped: say so to the user, and mark it "required": false in the contract.' +
    (drift.few ? ' If the list really is this short now, nothing is broken: say so.' : '')
  );
}

export function formatRun(result: RunResult, limit = 20): string {
  if (!result.ok && result.stage === 'signed-out') {
    return (
      `Adapter "${result.adapterId}" v${result.version} could not run: ${result.violations[0] ?? 'the user is signed out.'}\n` +
      'The adapter is not broken, so do not repair it. Tell the user to sign in to the site, then run it again.'
    );
  }
  if (!result.ok) {
    const sample = result.sample.length > 0 ? `\nSample of what came back: ${JSON.stringify(result.sample)}` : '';
    return (
      `Adapter "${result.adapterId}" v${result.version} FAILED at the ${result.stage} stage:\n` +
      result.violations.map((line) => `- ${line}`).join('\n') +
      sample +
      driftLines(result) +
      '\nIf the user is signed in, the site has probably changed: inspect the page (find / query_dom), ' +
      'then fix the selectors with save_adapter and run it again.'
    );
  }

  const shown = result.items.slice(0, limit);
  const lines = shown.map((item, index) => {
    const parts = Object.entries(item).map(([key, value]) => `${key}: ${value.slice(0, FIELD_CHARS)}`);
    return `${index + 1}. ${parts.join(' | ')}`;
  });
  const more = result.items.length > shown.length ? `\n(${result.items.length - shown.length} more not shown)` : '';
  const dropped = result.dropped > 0 ? ` (${result.dropped} malformed item(s) dropped)` : '';
  return `${result.adapterId} v${result.version} — ${result.items.length} item(s)${dropped}:\n${lines.join('\n')}${more}${driftLines(result)}`;
}

/** Whether a data source has the drawn page to fall back on, in a few words; nothing for one that reads the page anyway. */
function fallbackWords(reads: string | undefined, fields: string[] | undefined, health: AdapterHealth | undefined, version: number): string {
  if (reads !== 'data') return '';
  if (fields) return `fallback: the drawn page (${fields.join(', ')})`;
  const looked = health?.looked?.version === version ? health.looked : undefined;
  if (!looked) return 'no fallback yet: looked for on its next good run';
  return looked.missing?.length
    ? `no fallback: its page does not show ${looked.missing.map((name) => `"${name}"`).join(', ')}, which the contract requires`
    : 'no fallback: its page was not seen drawing this list';
}

/** The same as a sentence under a run. */
export function sayFallback(spec: AdapterSpec, health: AdapterHealth | undefined): string {
  const words = fallbackWords(spec.data ? 'data' : 'page', spec.drawn && Object.keys(spec.drawn.fields), health, spec.version);
  return words && `\nIf the site's data ever moves: ${words}.`;
}

export function formatList(adapters: AdapterSummary[], health: Record<string, AdapterHealth>): string {
  if (adapters.length === 0) return 'No adapters are installed.';
  const lines = adapters.map((adapter) => {
    const record = health[adapter.id];
    let state = 'never run';
    if (record) {
      const lastOk = record.lastOkAt ?? '';
      const lastFail = record.lastFailAt ?? '';
      const health = healthState(record);
      state = health === 'stale' ? `NEEDS REPAIR since ${record.staleSince}, last ok ${lastOk}: ${record.drift ? sayDrift(record.drift, record.readsPage) : 'the site changed'}${record.readsPage ? ' (read from the drawn page meanwhile)' : ''}`
        : health === 'suspect' ? `MAY HAVE CHANGED (one bad run), last ok ${lastOk}: ${record.drift ? sayDrift(record.drift) : record.lastFailure ?? 'unknown'}`
        : lastFail > lastOk ? `BROKEN (${record.lastFailure ?? 'unknown'})` : `working, last ok ${lastOk}`;
    }
    const fallback = fallbackWords(adapter.reads, adapter.fallback, record, adapter.version);
    return `- ${adapter.id} v${adapter.version} [${adapter.origin}] ${adapter.title} — fields: ${adapter.fields.join(', ')} — ${state}${fallback ? ` — ${fallback}` : ''}`;
  });
  return `Adapters (run one with run_adapter — it costs no model calls):\n${lines.join('\n')}`;
}
