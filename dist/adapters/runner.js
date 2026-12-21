// Runs one adapter: open → extract → check the contract → record health.
// No model is involved anywhere in this path; that is the whole point.
import { checkContract } from './contract.js';
const HEALTH_KEY = 'adapters.health';
const SAMPLE_SIZE = 3;
export async function readHealth(store) {
    return (await store.get(HEALTH_KEY)) ?? {};
}
async function recordHealth(store, result) {
    const all = await readHealth(store);
    const health = all[result.adapterId] ?? { okCount: 0, failCount: 0 };
    if (result.ok) {
        health.okCount += 1;
        health.lastOkAt = result.fetchedAt;
        health.firstOkAt ??= result.fetchedAt;
    }
    else {
        health.failCount += 1;
        health.lastFailAt = result.fetchedAt;
        health.lastFailure = `${result.stage}: ${result.violations[0] ?? 'unknown'}`;
    }
    all[result.adapterId] = health;
    await store.set(HEALTH_KEY, all);
}
export async function runAdapter(spec, driver, options = {}) {
    const fetchedAt = (options.now?.() ?? new Date()).toISOString();
    const base = { adapterId: spec.id, version: spec.version, fetchedAt };
    const fail = (stage, violations, raw) => ({
        ok: false,
        ...base,
        stage,
        violations,
        sample: raw?.items.slice(0, SAMPLE_SIZE) ?? [],
    });
    let result;
    let raw;
    try {
        raw = await driver.extract(spec.source, spec.extract);
        // Some sites draw nothing while their tab is hidden. The quiet background
        // tab is tried first; if it comes back empty, the page is opened once more
        // where it can be seen, which separates "not drawn" from a real breakage.
        if (!raw.ready)
            raw = await driver.extract(spec.source, spec.extract, { visible: true });
    }
    catch (err) {
        result = fail('open', [err instanceof Error ? err.message : String(err)]);
        if (options.store)
            await recordHealth(options.store, result);
        return result;
    }
    if (!raw.ready) {
        result = fail('extract', [
            `The page (${raw.url}) never showed the expected content. ` +
                'Either the user is not signed in to this site, or its layout changed and the selectors need repair.',
        ], raw);
    }
    else {
        const report = checkContract(raw.items, spec.contract);
        result = report.ok
            ? { ok: true, ...base, items: report.items, dropped: report.dropped }
            : fail('contract', report.violations, raw);
    }
    if (options.store)
        await recordHealth(options.store, result);
    return result;
}
