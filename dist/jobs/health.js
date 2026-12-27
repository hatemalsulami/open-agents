// Whether a saved job still finds what it presses. The same rule as for a
// source: one miss may be a slow page, two in a row mean the site changed.
import { STALE_AFTER } from '../adapters/health.js';
export function nextJobHealth(job, end, at) {
    if (end.ok)
        return { lastOkAt: at, misses: 0 };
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
export function jobLastWorked(job) {
    return job.health?.lastOkAt ?? (job.check?.state === 'ok' ? job.check.at : job.createdAt);
}
/** One sentence for whoever runs a stale job; undefined for any other. */
export function jobProblem(job) {
    if (!job.health?.staleSince)
        return undefined;
    const missing = job.health.missing;
    return `${job.site || 'The site'} changed its page; this saved job needs repairing.${missing ? ` Step ${missing.step} no longer finds ${missing.what}.` : ''}`;
}
