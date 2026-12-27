// The browser side of the broker, for an extension page. This is the only
// file under src/apps that touches chrome.* or the network.

import {
  createChromeDriver,
  createChromeStore,
  getAdapter,
  listAdapters,
  readHealth,
  readLastRuns,
  resolveView,
  runAdapter,
  saveLastRun,
  staleProblem,
} from '../adapters/index.js';
import type { LastRun } from '../adapters/results.js';
import type { AdapterHealth } from '../adapters/index.js';
import { boostAppliesTo } from './boosts.js';
import { registerSiteWorld, SITE_BRIDGE_FILE, syncBoostScripts, syncSiteWorld, type ScriptingApi, type UserScriptsApi } from './boost-scripts.js';
import { getJob, readyToAct } from '../jobs/index.js';
import type { AdapterReading, BrokerDeps, JobCard } from './broker.js';
import { pieceSites, type Pieces } from './pieces.js';
import type { Players } from './players.js';
import { createBrowserPictureStore } from './pictures.js';
import { getApp, isApproved } from './registry.js';
import { readingFromLastRun } from './readings.js';

interface AppTab {
  id?: number;
  url?: string;
  windowId?: number;
}

declare const chrome: {
  runtime: { getURL(path: string): string; sendMessage(message: unknown): Promise<unknown> };
  tabs: {
    create(options: { url: string; active?: boolean }): Promise<AppTab>;
    query(filter: Record<string, never>): Promise<AppTab[]>;
    update(tabId: number, options: { active: boolean }): Promise<AppTab>;
    reload(tabId: number): Promise<void>;
  };
  windows: { update(windowId: number, options: { focused: boolean }): Promise<unknown> };
  /** Absent until the person lets the extension run scripts on sites (a switch on its page in chrome://extensions). */
  userScripts?: UserScriptsApi & {
    execute?(injection: { target: { tabId: number }; js: ({ code: string } | { file: string })[]; world: 'USER_SCRIPT' }): Promise<unknown>;
  };
  scripting: ScriptingApi;
  declarativeNetRequest: {
    getSessionRules(): Promise<Array<{ id: number; condition: { tabIds?: number[] } }>>;
    updateSessionRules(change: { removeRuleIds?: number[]; addRules?: unknown[] }): Promise<void>;
  };
};

// Most sites refuse to be shown inside another page. For frames inside an
// app's own tab, and nowhere else, those refusals are taken off, so the app
// can show the real page beside itself. Rule ids are kept clear of any other
// rules the extension has.
const FRAMING_RULE_BASE = 700_000;

export async function allowFramingInTab(tabId: number): Promise<void> {
  const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
  const stale = (await chrome.declarativeNetRequest.getSessionRules())
    .filter((rule) => rule.id >= FRAMING_RULE_BASE && !(rule.condition.tabIds ?? []).some((id) => open.has(id)))
    .map((rule) => rule.id);
  const id = FRAMING_RULE_BASE + (tabId % 200_000);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [...stale, id],
    addRules: [
      {
        id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
            { header: 'content-security-policy-report-only', operation: 'remove' },
          ],
        },
        condition: { tabIds: [tabId], resourceTypes: ['sub_frame'] },
      },
    ],
  });
}

const IMAGE_BYTES = 1_500_000;
const HOST_PAGE = 'apps/host.html';

export const appPageUrl = (id: string): string => chrome.runtime.getURL(`${HOST_PAGE}?id=${encodeURIComponent(id)}`);

/**
 * Opens the app as its own tab, or brings its tab forward when it is already
 * open. After a change, `fresh` makes an open tab load the new version.
 */
export async function openAppTab(id: string, { fresh = false } = {}): Promise<void> {
  const url = appPageUrl(id);
  const open = (await chrome.tabs.query({})).find((tab) => tab.url === url);
  if (open?.id === undefined) {
    await chrome.tabs.create({ url, active: true });
    return;
  }
  if (fresh) await chrome.tabs.reload(open.id);
  await chrome.tabs.update(open.id, { active: true });
  if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true });
}

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The picture could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** What the host page is asked to show for one item. */
export interface PaneRequest {
  /** The address to load in the pane. */
  url: string;
  /** The item's own address, for "open on the site". */
  original: string;
  /** side: the whole page beside the app. Otherwise a pop-up of that shape. */
  shape: 'side' | 'wide' | 'tall' | 'card';
}

export interface Pane {
  show(request: PaneRequest): Promise<void> | void;
  close(): Promise<void> | void;
}

const REFERER_RULE_BASE = 900_000;
/** Inline players keep a rule of their own, so a pop-up and a player in one tab do not undo each other. */
const PLAYER_REFERER_RULE_BASE = 1_000_000;

/** Tells a player inside this tab which page it is shown on; some refuse to start otherwise. */
async function setFrameReferer(tabId: number, frameUrl: string, referer: string, base = REFERER_RULE_BASE): Promise<void> {
  const id = base + (tabId % 100_000);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [
      {
        id,
        priority: 2,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }] },
        condition: { tabIds: [tabId], resourceTypes: ['sub_frame'], urlFilter: `||${new URL(frameUrl).hostname}^` },
      },
    ],
  });
}

/** Asks the person, in the app's own tab but outside the app, whether a job may run with these values. */
export type ConfirmJob = (job: JobCard, values: Record<string, string>) => Promise<boolean>;

/** The sentence an app shows for a stale source. The host page gives one in the person's language. */
export type SayStale = (site: string, health: AdapterHealth) => string | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * Reads every source of an approved app again and keeps the results, so the
 * app opens with fresh data. Sources are read one after another.
 */
export async function refreshAppSources(appId: string): Promise<{ read: number; failed: number } | null> {
  const store = createChromeStore();
  const app = await getApp(store, appId);
  if (!app || !app.refresh || !(await isApproved(store, app))) return null;
  let read = 0;
  let failed = 0;
  for (const id of app.permissions.adapters) {
    const spec = await getAdapter(store, id);
    if (!spec) continue;
    const result = await runAdapter(spec, createChromeDriver(), { store }).catch(() => null);
    if (result) await saveLastRun(store, result);
    if (result?.ok) read += 1;
    else failed += 1;
  }
  return { read, failed };
}

export function createChromeBrokerDeps(
  language: BrokerDeps['language'],
  pane: Pane,
  tabId?: number,
  confirmJob: ConfirmJob = async () => false,
  players?: Players,
  pieces?: Pieces,
  sayStale: SayStale = staleProblem,
): BrokerDeps {
  const store = createChromeStore();
  const reading = async (id: string, last: LastRun | undefined): Promise<AdapterReading> => {
    const health = (await readHealth(store))[id];
    const site = health?.staleSince ? (await getAdapter(store, id))?.site ?? id : '';
    return readingFromLastRun(last, health?.staleSince ? sayStale(site, health) : undefined);
  };
  const images = new Map<string, Promise<string>>();

  const fetchImage = async (url: string): Promise<string> => {
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error(`The picture could not be loaded (${response.status}).`);
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) throw new Error('That address is not a picture.');
    if (blob.size > IMAGE_BYTES) throw new Error('That picture is too large.');
    return asDataUrl(blob);
  };

  return {
    store,
    language,
    confirmJob,
    pictures: createBrowserPictureStore(),
    // The host page puts its own chooser here; without one, nothing can be chosen.
    choosePicture: async () => null,
    async askModel(prompt) {
      const reply = await chrome.runtime.sendMessage({ type: 'oa-app-ask', prompt });
      if (!isRecord(reply) || reply.ok !== true) {
        throw new Error(isRecord(reply) && typeof reply.text === 'string' ? reply.text : 'The AI could not be reached.');
      }
      return String(reply.text ?? '');
    },
    async jobCard(id) {
      const job = await getJob(store, id);
      if (!job) return undefined;
      return {
        id: job.id,
        name: job.name,
        description: job.description,
        site: job.site,
        inputs: job.inputs.map((input) => ({ name: input.name, description: input.description })),
        ...(readyToAct(job) ? {} : { unchecked: true }),
      };
    },
    async runJob(id, values) {
      const reply = await chrome.runtime.sendMessage({ type: 'oa-job-run', id, values, own: true });
      return isRecord(reply)
        ? { ok: reply.ok === true, text: String(reply.text ?? '') }
        : { ok: false, text: 'The job could not be started.' };
    },
    async showView(original) {
      // The site's own player or post card when a source knows one; the
      // whole page beside the app when none does.
      const specs = await Promise.all((await listAdapters(store)).map((summary) => getAdapter(store, summary.id)));
      const found = resolveView(original, specs.map((spec) => spec?.view));
      if (found?.referer && tabId !== undefined) await setFrameReferer(tabId, found.url, found.referer).catch(() => undefined);
      await pane.show(found ? { url: found.url, original, shape: found.shape } : { url: original, original, shape: 'side' });
    },
    async closeView() {
      await pane.close();
    },
    async showPlayer(request) {
      if (!players) throw new Error('This page cannot show a player.');
      if (request.referer && tabId !== undefined) {
        await setFrameReferer(tabId, request.url, request.referer, PLAYER_REFERER_RULE_BASE).catch(() => undefined);
      }
      await players.show(request);
    },
    async closePlayer(id, reason) {
      await players?.close(id, reason);
    },
    async adapterSites(ids) {
      return pieceSites(await Promise.all(ids.map((id) => getAdapter(store, id))));
    },
    async showPiece(request) {
      if (!pieces) throw new Error('This page cannot show a piece of a site.');
      await pieces.show(request);
    },
    async closePiece(id, reason) {
      await pieces?.close(id, reason);
    },
    async runAdapter(id) {
      const spec = await getAdapter(store, id);
      if (!spec) return { ok: false, items: [], problem: `No source named "${id}" is installed.` };
      const result = await runAdapter(spec, createChromeDriver(), { store });
      return reading(id, await saveLastRun(store, result));
    },
    async lastReading(id) {
      return reading(id, (await readLastRuns(store))[id]);
    },
    async openUrl(url) {
      await chrome.tabs.create({ url, active: true });
    },
    fetchImage(url) {
      let pending = images.get(url);
      if (!pending) {
        pending = fetchImage(url);
        images.set(url, pending);
        pending.catch(() => images.delete(url));
      }
      return pending;
    },
  };
}

// ------------------------------------------------------------ boost scripts

/**
 * Brings the browser's registered scripts in line with the boosts that are
 * on and allowed, and starts a newly allowed one in tabs of its site that are
 * already open. Resolves to false when the browser does not let this
 * extension run scripts on sites yet.
 */
export function applyBoostScripts(): Promise<boolean> {
  // One at a time: saving a boost changes several stored things at once, and
  // two rounds side by side would both register the same scripts.
  applying = applying.then(applyNow, applyNow);
  return applying;
}

let applying: Promise<boolean> = Promise.resolve(false);

async function applyNow(): Promise<boolean> {
  const api = typeof chrome.userScripts?.getScripts === 'function' ? chrome.userScripts : null;
  // The site object has to be there before the boosts that use it.
  if (api) await syncSiteWorld(createChromeStore(), api, chrome.scripting).catch((error: unknown) => console.warn('[OpenAgent] the site object could not be set up', error));
  const { available, started } = await syncBoostScripts(createChromeStore(), api);
  if (!available || !started.length || typeof api?.execute !== 'function') return available;
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id == null || !tab.url) continue;
    let host: string;
    try {
      host = new URL(tab.url).hostname;
    } catch {
      continue;
    }
    for (const script of started) {
      if (!boostAppliesTo(script.site, host)) continue;
      // A tab that cannot be scripted (still loading, an error page) picks the boost up on its next load.
      await api.execute({ target: { tabId: tab.id }, js: [...(script.usesSite ? [{ file: SITE_BRIDGE_FILE }] : []), { code: script.code }], world: 'USER_SCRIPT' }).catch(() => undefined);
    }
  }
  return true;
}

/** Gives one host the `site` object while a boost is being tried there. Returns what takes it off again. */
export async function startSiteTrial(host: string): Promise<() => Promise<void>> {
  const set = (matches: string[]): Promise<void> => registerSiteWorld('site-trial', matches, chrome.userScripts!, chrome.scripting, false);
  await set([`*://${host}/*`]);
  return () => set([]).catch(() => undefined);
}

/** Whether the browser lets this extension run boost scripts. */
export async function boostScriptsAvailable(): Promise<boolean> {
  try {
    await chrome.userScripts!.getScripts();
    return true;
  } catch {
    return false;
  }
}
