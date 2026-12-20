// Keeps the browser running exactly the boost scripts that should be running.
// The browser side is passed in, so this can be tested without a browser.

import type { KeyValueStore } from '../adapters/types.js';
import { activeBoostScripts, type BoostScript } from './boosts.js';

interface RegisteredScript {
  id: string;
  js?: { code?: string }[];
}

/** The part of chrome.userScripts this needs. */
export interface UserScriptsApi {
  getScripts(): Promise<RegisteredScript[]>;
  register(scripts: object[]): Promise<void>;
  unregister(filter: { ids: string[] }): Promise<void>;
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
