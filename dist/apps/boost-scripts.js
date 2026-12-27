// Keeps the browser running exactly the boost scripts that should be running.
// The browser side is passed in, so this can be tested without a browser.
import { activeBoostScripts } from './boosts.js';
const PREFIX = 'boost:';
/** Which addresses a boost's site covers: the host and its subdomains. */
export const boostMatches = (site) => [`*://${site}/*`, `*://*.${site}/*`];
export async function syncBoostScripts(store, api) {
    if (!api)
        return { available: false, started: [] };
    const wanted = await activeBoostScripts(store);
    let registered;
    try {
        registered = (await api.getScripts()).filter((script) => script.id.startsWith(PREFIX));
    }
    catch {
        return { available: false, started: [] };
    }
    const running = new Map(registered.map((script) => [script.id, script.js?.[0]?.code ?? '']));
    const wantedIds = new Set(wanted.map((script) => PREFIX + script.id));
    const stale = registered
        .map((script) => script.id)
        .filter((id) => !wantedIds.has(id) || running.get(id) !== wanted.find((script) => PREFIX + script.id === id)?.code);
    if (stale.length)
        await api.unregister({ ids: stale });
    const started = wanted.filter((script) => running.get(PREFIX + script.id) !== script.code);
    if (started.length) {
        await api.register(started.map((script) => ({
            id: PREFIX + script.id,
            matches: boostMatches(script.site),
            js: [{ code: script.code }],
            runAt: 'document_idle',
            world: 'USER_SCRIPT',
        })));
    }
    return { available: true, started };
}
// ---- the `site` object
//
// It has two halves, both fixed files of this extension. The half in the site's
// own world goes through chrome.scripting and not chrome.userScripts on
// purpose: that call takes only files packed with the extension, never text, so
// there is no way for a boost's code to end up there.
export const SITE_SHIM_FILE = 'dist/apps/site-shim.js';
export const SITE_BRIDGE_FILE = 'dist/apps/site-bridge.js';
const siteShim = (id, matches, keep) => ({ id, js: [SITE_SHIM_FILE], matches, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: keep });
const siteBridge = (id, matches) => ({ id, js: [{ file: SITE_BRIDGE_FILE }], matches, runAt: 'document_start', world: 'USER_SCRIPT' });
/**
 * Puts the two halves on exactly the sites that have a running boost using
 * `site`, or under `id` on the addresses given. An empty list takes them off.
 */
export async function registerSiteWorld(id, matches, userScripts, scripting, keep = true) {
    const same = (script) => [...(script?.matches ?? [])].sort().join() === [...matches].sort().join();
    // Asked first: it fails when the browser does not allow scripts on sites, and then nothing is put there.
    const bridge = (await userScripts.getScripts()).find((script) => script.id === id);
    const shim = (await scripting.getRegisteredContentScripts()).find((script) => script.id === id);
    if (!same(shim)) {
        if (shim)
            await scripting.unregisterContentScripts({ ids: [id] });
        if (matches.length)
            await scripting.registerContentScripts([siteShim(id, matches, keep)]);
    }
    if (!same(bridge)) {
        if (bridge)
            await userScripts.unregister({ ids: [id] });
        if (matches.length)
            await userScripts.register([siteBridge(id, matches)]);
    }
}
export async function syncSiteWorld(store, userScripts, scripting) {
    const sites = new Set((await activeBoostScripts(store)).filter((script) => script.usesSite).map((script) => script.site));
    await registerSiteWorld('site-world', [...sites].flatMap(boostMatches), userScripts, scripting);
}
