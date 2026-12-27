// Turns what the adapter runtime keeps into what an app is handed.

import type { LastRun } from '../adapters/results.js';
import type { AdapterReading } from './broker.js';

/**
 * `stale` is the sentence for a source whose site changed. It takes the place
 * of the technical reason, and it is given beside whatever items there are.
 * A run that failed for a reason of its own (signed out, no network) says that.
 */
export function readingFromLastRun(last: LastRun | undefined, stale?: string): AdapterReading {
  const own = last?.failure && last.failure.stage !== 'extract' && last.failure.stage !== 'contract' ? last.failure.reason : undefined;
  const problem = own ?? stale ?? last?.failure?.reason;
  if (!last) return { ok: false, items: [], ...(problem ? { problem } : {}) };
  return {
    ok: !last.failure && Boolean(last.fetchedAt),
    items: last.items,
    ...(last.fetchedAt ? { fetchedAt: last.fetchedAt } : {}),
    ...(problem ? { problem } : {}),
  };
}
