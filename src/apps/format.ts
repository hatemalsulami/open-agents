// The list of apps as an agent reads it.

import type { AppSummary } from './types.js';

export function formatAppList(apps: AppSummary[]): string {
  if (!apps.length) return 'No apps yet.';
  return apps
    .map(
      (app) =>
        `${app.id} — ${app.name} v${app.version} (${app.origin}${app.approved ? '' : ', waiting for the user to allow it'}). ` +
        `${app.description} Reads: ${app.adapters.join(', ') || 'nothing'}.` +
        (app.model ? ' Sorts with the model.' : '') +
        (app.jobs.length ? ` May run jobs: ${app.jobs.join(', ')}.` : '') +
        (app.refresh ? ` Refreshes ${app.refresh.at ? `daily at ${app.refresh.at}` : `every ${app.refresh.everyMinutes} minutes`}.` : ''),
    )
    .join('\n');
}
