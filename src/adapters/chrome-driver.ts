// The real browser behind the PageDriver interface: a page that is opened,
// read once, and closed. Normally a background tab; when asked for a visible
// page, a small separate window that does not take focus. Only this file
// touches chrome.* APIs.

import { extractInPage } from './page-extract.js';
import type { ExtractSpec, KeyValueStore, PageDriver, RawExtraction, SourceSpec } from './types.js';

// The slice of the extension API used here, declared locally to avoid a
// dependency on a full typings package.
interface ChromeTab {
  id?: number;
  status?: string;
  url?: string;
}
interface ChromeApi {
  tabs: {
    create(props: { url: string; active: boolean }): Promise<ChromeTab>;
    get(tabId: number): Promise<ChromeTab>;
    update(tabId: number, props: { url: string }): Promise<ChromeTab>;
    remove(tabId: number): Promise<void>;
    onUpdated: {
      addListener(listener: (tabId: number, info: { status?: string }) => void): void;
      removeListener(listener: (tabId: number, info: { status?: string }) => void): void;
    };
  };
  windows: {
    create(props: { url: string; type: 'popup'; focused: boolean; width: number; height: number }): Promise<{
      id?: number;
      tabs?: ChromeTab[];
    }>;
    remove(windowId: number): Promise<void>;
  };
  scripting: {
    executeScript(injection: {
      target: { tabId: number };
      func: (...args: never[]) => unknown;
      args: unknown[];
      world?: 'MAIN';
      injectImmediately?: boolean;
    }): Promise<Array<{ result?: unknown }>>;
  };
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
}
declare const chrome: ChromeApi;

const LOAD_TIMEOUT_MS = 20_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitForLoad(tabId: number): Promise<void> {
  const deadline = Date.now() + LOAD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    // The blank page the tab starts on is "complete" too. With several tabs
    // opening at once the real page can take a moment to begin, so only the
    // real page counts.
    if (tab.status === 'complete' && /^https?:/.test(tab.url ?? '')) return;
    await sleep(200);
  }
  // A page that never reports "complete" may still be readable; the extractor
  // has its own wait, so this is not treated as an error.
}

// A tab sent to a site while its first blank page is still loading can lose
// that navigation and sit blank for good. It showed up as roughly one read in
// twenty failing when two sources were read at the same moment.
async function waitForBlank(tabId: number): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    if ((await chrome.tabs.get(tabId)).status === 'complete') return;
    await sleep(40);
  }
}

// Runs INSIDE the page, in the page's own script world, as it starts loading.
// Chrome never fires animation frames in a tab that is not on screen, and
// sites that draw their lists on animation frames (YouTube does) then show an
// empty shell for as long as the tab stays hidden. Timers do still run there,
// so animation frames are rebuilt on a timer. Scroll events are part of
// drawing too, so a hidden page that is scrolled never hears about it, and a
// list that keeps only on-screen items (X does) never shows the next ones:
// they are sent from a timer whenever the page has in fact moved. Proven on X
// on 2026-12-20: 11 posts without, 40 with. Self-contained: it is serialized.
function keepPageDrawing(): void {
  const w = window as unknown as { __openAgentAwake?: boolean };
  if (w.__openAgentAwake) return;
  w.__openAgentAwake = true;
  let next = 0;
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    const id = ++next;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        callback(performance.now());
      }, 16),
    );
    return id;
  };
  window.cancelAnimationFrame = (id: number): void => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  let lastY = window.scrollY;
  setInterval(() => {
    if (!document.hidden || window.scrollY === lastY) return; // a visible page sends its own
    lastY = window.scrollY;
    document.dispatchEvent(new Event('scroll', { bubbles: true }));
    window.dispatchEvent(new Event('scroll'));
  }, 100);
}

export interface ChromeDriverOptions {
  /** Called with the new tab id so the caller can group or track it. */
  onTabOpened?: (tabId: number) => void | Promise<void>;
}

export function createChromeDriver(options: ChromeDriverOptions = {}): PageDriver {
  return {
    async extract(source: SourceSpec, extract: ExtractSpec, { visible = false } = {}): Promise<RawExtraction> {
      // The page is opened blank and then sent to the source, so that the
      // listener below is in place before the real page starts loading.
      let windowId: number | undefined;
      let tab: ChromeTab | undefined;
      if (visible) {
        const opened = await chrome.windows.create({ url: 'about:blank', type: 'popup', focused: false, width: 520, height: 760 });
        windowId = opened.id;
        tab = opened.tabs?.[0];
      } else {
        tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      }
      if (typeof tab?.id !== 'number') throw new Error('Chrome did not open a tab for the adapter.');
      const tabId = tab.id;
      const onUpdated = (updatedId: number, info: { status?: string }): void => {
        if (updatedId !== tabId || info.status !== 'loading') return;
        chrome.scripting
          .executeScript({
            target: { tabId },
            world: 'MAIN',
            injectImmediately: true,
            func: keepPageDrawing as (...args: never[]) => unknown,
            args: [],
          })
          .catch(() => undefined); // the blank first page, or a page that refuses scripts
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
      try {
        await options.onTabOpened?.(tabId);
        await waitForBlank(tabId);
        await chrome.tabs.update(tabId, { url: source.url });
        await sleep(300); // let the blank page give way before polling for "complete"
        await waitForLoad(tabId);
        const [injection] = await chrome.scripting.executeScript({
          target: { tabId },
          func: extractInPage as (...args: never[]) => unknown,
          args: [source, extract],
        });
        const raw = injection?.result as RawExtraction | undefined;
        if (!raw || !Array.isArray(raw.items)) throw new Error('The page returned nothing — it may have blocked the extension.');
        return raw;
      } finally {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        if (typeof windowId === 'number') await chrome.windows.remove(windowId).catch(() => undefined);
        else await chrome.tabs.remove(tabId).catch(() => undefined);
      }
    },
  };
}

export function createChromeStore(): KeyValueStore {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const found = await chrome.storage.local.get(key);
      return found[key] as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      await chrome.storage.local.set({ [key]: value });
    },
  };
}
