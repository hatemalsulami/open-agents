// The list of apps as an agent reads it.
export function formatAppList(apps) {
    if (!apps.length)
        return 'No apps yet.';
    return apps
        .map((app) => `${app.id} — ${app.name} v${app.version} (${app.origin}${app.approved ? '' : ', waiting for the user to allow it'}). ` +
        `${app.description} Reads: ${app.adapters.join(', ') || 'nothing'}.`)
        .join('\n');
}
