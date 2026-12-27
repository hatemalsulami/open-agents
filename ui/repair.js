// The words for a source or a saved job whose site changed: the sentence the
// person reads, and the ready request a Repair button hands to the agent.
// Whether something is stale is decided in dist/adapters and dist/jobs.

import { jobLastWorked } from '../dist/jobs/index.js';
import { locale, t } from './i18n.js';

const day = (iso) => (iso ? new Date(iso).toLocaleDateString(locale(), { dateStyle: 'medium' }) : t('drift.unknownDay'));

/** What an app, the feed and the Apps tab say about a stale source. */
export function sourceProblem(site, health) {
  return t(health.readsPage ? 'drift.problemPage' : health.drift?.maybeSignedOut ? 'drift.problemMaybe' : 'drift.problem', site);
}

/** What changed, as short phrases. */
export function whatChanged(drift) {
  const names = (list) => list.join(t('drift.comma'));
  return [
    drift?.empty ? t('drift.empty') : '',
    drift?.gone?.length ? t('drift.gone', names(drift.gone)) : '',
    drift?.changed?.length ? t('drift.changed', names(drift.changed.map((entry) => entry.field))) : '',
    drift?.few ? t('drift.few', drift.few.now, drift.few.typical) : '',
  ].filter(Boolean).join(t('drift.join')) || t('drift.contract');
}

export const lastWorked = (iso) => t('drift.lastOk', day(iso));

export const sourceRepairRequest = (source, health) =>
  t('drift.askSource', source.id, source.site, day(health.lastOkAt), whatChanged(health.drift));

export const jobProblem = (job) => t('drift.jobProblem', job.site, String(job.health?.missing?.step ?? ''));

export const jobRepairRequest = (job) =>
  t('drift.askJob', job.id, job.site, day(jobLastWorked(job)), String(job.health?.missing?.step ?? ''), job.health?.missing?.what ?? '');
