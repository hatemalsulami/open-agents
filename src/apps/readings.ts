// Turns what the adapter runtime keeps into what an app is handed.

import type { LastRun } from '../adapters/results.js';
import type { AdapterReading } from './broker.js';

export function readingFromLastRun(last: LastRun | undefined): AdapterReading {
  if (!last) return { ok: false, items: [] };
  return {
    ok: !last.failure && Boolean(last.fetchedAt),
    items: last.items,
    ...(last.fetchedAt ? { fetchedAt: last.fetchedAt } : {}),
    ...(last.failure ? { problem: last.failure.reason } : {}),
  };
}
