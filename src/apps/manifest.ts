// Validates an app before it is stored. Anything not listed here is dropped,
// so an imported file cannot smuggle extra fields into storage.

import { readRefreshPlan } from './refresh.js';
import type { AppManifest } from './types.js';

export const APP_LIMITS = { htmlBytes: 300_000, adapters: 20, jobs: 10, name: 60, description: 240 };

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ADAPTER_ID = /^[a-z0-9]+(\.[a-z0-9_]+)+$/;

export type ManifestCheck = { ok: true; app: AppManifest } | { ok: false; errors: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function validateApp(input: unknown): ManifestCheck {
  if (!isRecord(input)) return { ok: false, errors: ['The app must be an object.'] };
  const errors: string[] = [];

  const id = typeof input.id === 'string' ? input.id : '';
  if (!ID.test(id) || id.length > 60) errors.push('"id" must be lowercase words joined by dashes, e.g. "calm-feed".');

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > APP_LIMITS.name) errors.push(`"name" is required (at most ${APP_LIMITS.name} characters).`);

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > APP_LIMITS.description) {
    errors.push(`"description" may be at most ${APP_LIMITS.description} characters.`);
  }

  const version = typeof input.version === 'number' && Number.isInteger(input.version) && input.version > 0
    ? input.version
    : 1;

  const permissions = isRecord(input.permissions) ? input.permissions : {};
  const rawAdapters = Array.isArray(permissions.adapters) ? permissions.adapters : [];
  const adapters = [...new Set(rawAdapters.filter((value): value is string => typeof value === 'string'))];
  if (adapters.length !== rawAdapters.length) errors.push('"permissions.adapters" must be a list of distinct adapter ids.');
  if (adapters.some((value) => !ADAPTER_ID.test(value))) errors.push('Every adapter id must look like "site.capability".');
  if (adapters.length > APP_LIMITS.adapters) errors.push(`An app may read at most ${APP_LIMITS.adapters} adapters.`);

  const rawJobs = Array.isArray(permissions.jobs) ? permissions.jobs : [];
  const jobs = [...new Set(rawJobs.filter((value): value is string => typeof value === 'string'))];
  if (jobs.length !== rawJobs.length || jobs.some((value) => !ID.test(value))) {
    errors.push('"permissions.jobs" must be a list of distinct saved-job ids, as list_jobs shows them.');
  }
  if (jobs.length > APP_LIMITS.jobs) errors.push(`An app may run at most ${APP_LIMITS.jobs} saved jobs.`);
  const model = permissions.model === true;

  const refresh = readRefreshPlan(input.refresh);
  errors.push(...refresh.errors);
  if (refresh.plan && adapters.length === 0) errors.push('"refresh" needs at least one adapter to read.');

  const html = typeof input.html === 'string' ? input.html : '';
  if (!html.trim()) errors.push('"html" is required: the app\'s whole page.');
  if (new TextEncoder().encode(html).length > APP_LIMITS.htmlBytes) {
    errors.push(`"html" may be at most ${APP_LIMITS.htmlBytes} bytes.`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    app: {
      id,
      name,
      version,
      description,
      permissions: { adapters: adapters.sort(), ...(model ? { model: true } : {}), ...(jobs.length ? { jobs: jobs.sort() } : {}) },
      html,
      ...(refresh.plan ? { refresh: refresh.plan } : {}),
    },
  };
}
