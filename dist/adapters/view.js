// Works out how one item is best shown on its own: the site's embeddable
// player or card when a source knows one, and otherwise nothing, in which
// case the caller falls back to the whole page.
export function resolveView(address, rules) {
    for (const rule of rules) {
        if (!rule)
            continue;
        let found;
        try {
            found = new RegExp(rule.match).exec(address);
        }
        catch {
            continue;
        }
        if (!found)
            continue;
        const groups = found;
        const url = rule.to.replace(/\$(\d)/g, (_, index) => encodeURIComponent(groups[Number(index)] ?? ''));
        return { url, shape: rule.shape ?? 'wide', ...(rule.referer ? { referer: rule.referer } : {}) };
    }
    return undefined;
}
