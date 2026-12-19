// Turns run results into the compact text an agent reads. One line per item,
// no JSON punctuation — every character here is paid for in tokens.

import type { AdapterSummary } from './registry.js';
import type { AdapterHealth, RunResult } from './types.js';

const FIELD_CHARS = 220;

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
  return `${result.adapterId} v${result.version} — ${result.items.length} item(s)${dropped}:\n${lines.join('\n')}${more}`;
}

export function formatList(adapters: AdapterSummary[], health: Record<string, AdapterHealth>): string {
  if (adapters.length === 0) return 'No adapters are installed.';
  const lines = adapters.map((adapter) => {
    const record = health[adapter.id];
    let state = 'never run';
    if (record) {
      const lastOk = record.lastOkAt ?? '';
      const lastFail = record.lastFailAt ?? '';
      state = lastFail > lastOk ? `BROKEN (${record.lastFailure ?? 'unknown'})` : `working, last ok ${lastOk}`;
    }
    return `- ${adapter.id} v${adapter.version} [${adapter.origin}] ${adapter.title} — fields: ${adapter.fields.join(', ')} — ${state}`;
  });
  return `Adapters (run one with run_adapter — it costs no model calls):\n${lines.join('\n')}`;
}
