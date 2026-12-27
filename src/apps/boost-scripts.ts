// Keeps the browser running exactly the boost scripts that should be running.
// The browser side is passed in, so this can be tested without a browser.

import type { KeyValueStore } from '../adapters/types.js';
import { activeBoostScripts, type BoostScript } from './boosts.js';

interface RegisteredScript {
  id: string;
  js?: { code?: string }[];
  matches?: string[];
}

/** The part of chrome.userScripts this needs. */
export interface UserScriptsApi {
  getScripts(): Promise<RegisteredScript[]>;
  register(scripts: object[]): Promise<void>;
  unregister(filter: { ids: string[] }): Promise<void>;
}

/** The part of chrome.scripting this needs. */
export interface ScriptingApi {
  getRegisteredContentScripts(): Promise<{ id: string; matches?: string[] }[]>;
  registerContentScripts(scripts: object[]): Promise<void>;
  unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
}

export interface BoostScriptSync {
  /** False when the browser does not let this extension run scripts on sites yet. */
  available: boolean;
  /** Scripts that were not running before this call, or whose code changed. */
  started: BoostScript[];
}

const PREFIX = 'boost:';

/** Which addresses a boost's site covers: the host and its subdomains. */
export const boostMatches = (site: string): string[] => [`*://${site}/*`, `*://*.${site}/*`];

export async function syncBoostScripts(store: KeyValueStore, api: UserScriptsApi | null): Promise<BoostScriptSync> {
  if (!api) return { available: false, started: [] };
  const wanted = await activeBoostScripts(store);
  let registered: RegisteredScript[];
  try {
    registered = (await api.getScripts()).filter((script) => script.id.startsWith(PREFIX));
  } catch {
    return { available: false, started: [] };
  }
  const running = new Map(registered.map((script) => [script.id, script.js?.[0]?.code ?? '']));
  const wantedIds = new Set(wanted.map((script) => PREFIX + script.id));

  const stale = registered
    .map((script) => script.id)
    .filter((id) => !wantedIds.has(id) || running.get(id) !== wanted.find((script) => PREFIX + script.id === id)?.code);
  if (stale.length) await api.unregister({ ids: stale });

  const started = wanted.filter((script) => running.get(PREFIX + script.id) !== script.code);
  if (started.length) {
    await api.register(
      started.map((script) => ({
        id: PREFIX + script.id,
        matches: boostMatches(script.site),
        js: [{ code: script.code }],
        runAt: 'document_idle',
        world: 'USER_SCRIPT',
      }))
    );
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

const siteShim = (id: string, matches: string[], keep: boolean): object => ({ id, js: [SITE_SHIM_FILE], matches, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: keep });
const siteBridge = (id: string, matches: string[]): object => ({ id, js: [{ file: SITE_BRIDGE_FILE }], matches, runAt: 'document_start', world: 'USER_SCRIPT' });

/**
 * Puts the two halves on exactly the sites that have a running boost using
 * `site`, or under `id` on the addresses given. An empty list takes them off.
 */
export async function registerSiteWorld(id: string, matches: string[], userScripts: UserScriptsApi, scripting: ScriptingApi, keep = true): Promise<void> {
  const same = (script: { matches?: string[] } | undefined): boolean => [...(script?.matches ?? [])].sort().join() === [...matches].sort().join();
  // Asked first: it fails when the browser does not allow scripts on sites, and then nothing is put there.
  const bridge = (await userScripts.getScripts()).find((script) => script.id === id);
  const shim = (await scripting.getRegisteredContentScripts()).find((script) => script.id === id);
  if (!same(shim)) {
    if (shim) await scripting.unregisterContentScripts({ ids: [id] });
    if (matches.length) await scripting.registerContentScripts([siteShim(id, matches, keep)]);
  }
  if (!same(bridge)) {
    if (bridge) await userScripts.unregister({ ids: [id] });
    if (matches.length) await userScripts.register([siteBridge(id, matches)]);
  }
}

export async function syncSiteWorld(store: KeyValueStore, userScripts: UserScriptsApi, scripting: ScriptingApi): Promise<void> {
  const sites = new Set((await activeBoostScripts(store)).filter((script) => script.usesSite).map((script) => script.site));
  await registerSiteWorld('site-world', [...sites].flatMap(boostMatches), userScripts, scripting);
}
