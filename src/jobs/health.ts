// Whether a saved job still finds what it presses. The same rule as for a
// source: one miss may be a slow page, two in a row mean the site changed.

import { STALE_AFTER } from '../adapters/health.js';
import type { Job } from './jobs.js';

export interface JobHealth {
  lastOkAt?: string;
  /** Runs in a row that stopped because a step's element was not there. */
  misses: number;
  staleSince?: string;
  /** The step that could not be done last time. Its words are the saved ones, with no value filled in. */
  missing?: { step: number; says: string; what: string; at: string };
}

/** How a run ended, as far as the job's health goes. A run that failed for another reason says nothing. */
export type JobEnd = { ok: true } | { ok: false; missing: { step: number; what: string } };

export function nextJobHealth(job: Job, end: JobEnd, at: string): JobHealth {
  if (end.ok) return { lastOkAt: at, misses: 0 };
  const misses = (job.health?.misses ?? 0) + 1;
  const staleSince = job.health?.staleSince ?? (misses >= STALE_AFTER ? at : undefined);
  return {
    ...(job.health?.lastOkAt ? { lastOkAt: job.health.lastOkAt } : {}),
    misses,
    ...(staleSince ? { staleSince } : {}),
    missing: { ...end.missing, says: job.steps[end.missing.step - 1]?.says ?? '', at },
  };
}

/** The last time the job is known to have fitted its site: a run, a dry run that passed, or when it was made. */
export function jobLastWorked(job: Job): string {
  return job.health?.lastOkAt ?? (job.check?.state === 'ok' ? job.check.at : job.createdAt);
}

/** One sentence for whoever runs a stale job; undefined for any other. */
export function jobProblem(job: Job): string | undefined {
  if (!job.health?.staleSince) return undefined;
  const missing = job.health.missing;
  return `${job.site || 'The site'} changed its page; this saved job needs repairing.${missing ? ` Step ${missing.step} no longer finds ${missing.what}.` : ''}`;
}
