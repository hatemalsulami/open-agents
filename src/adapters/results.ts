// The last result of each adapter, kept so a feed can be shown instantly and
// refreshed on demand. A failed run keeps the previous items and records why
// it failed — stale data with a warning beats an empty screen.

import type { Item, KeyValueStore, RunResult } from './types.js';
import { inTurn } from './in-turn.js';

const RESULTS_KEY = 'adapters.results';
const MAX_ITEMS = 60;

export interface LastRun {
  /** When items were last fetched successfully. */
  fetchedAt?: string;
  items: Item[];
  /** Set when the most recent run failed; cleared by the next success. */
  failure?: { at: string; stage: string; reason: string };
}

type LastRuns = Record<string, LastRun>;

export async function readLastRuns(store: KeyValueStore): Promise<LastRuns> {
  return (await store.get<LastRuns>(RESULTS_KEY)) ?? {};
}

export function saveLastRun(store: KeyValueStore, result: RunResult): Promise<LastRun> {
  return inTurn(RESULTS_KEY, () => writeLastRun(store, result));
}

async function writeLastRun(store: KeyValueStore, result: RunResult): Promise<LastRun> {
  const all = await readLastRuns(store);
  const previous = all[result.adapterId];
  const next: LastRun = result.ok
    ? { fetchedAt: result.fetchedAt, items: result.items.slice(0, MAX_ITEMS) }
    : {
        ...(previous?.fetchedAt ? { fetchedAt: previous.fetchedAt } : {}),
        items: previous?.items ?? [],
        failure: { at: result.fetchedAt, stage: result.stage, reason: result.violations[0] ?? 'Unknown failure' },
      };
  all[result.adapterId] = next;
  await store.set(RESULTS_KEY, all);
  return next;
}
