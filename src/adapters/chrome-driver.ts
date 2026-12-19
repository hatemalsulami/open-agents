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
}
interface ChromeApi {
  tabs: {
    create(props: { url: string; active: boolean }): Promise<ChromeTab>;
    get(tabId: number): Promise<ChromeTab>;
    remove(tabId: number): Promise<void>;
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
    if (tab.status === 'complete') return;
    await sleep(200);
  }
  // A page that never reports "complete" may still be readable; the extractor
  // has its own wait, so this is not treated as an error.
}

export interface ChromeDriverOptions {
  /** Called with the new tab id so the caller can group or track it. */
  onTabOpened?: (tabId: number) => void | Promise<void>;
}

export function createChromeDriver(options: ChromeDriverOptions = {}): PageDriver {
  return {
    async extract(source: SourceSpec, extract: ExtractSpec, { visible = false } = {}): Promise<RawExtraction> {
      let windowId: number | undefined;
      let tab: ChromeTab | undefined;
      if (visible) {
        const opened = await chrome.windows.create({ url: source.url, type: 'popup', focused: false, width: 520, height: 760 });
        windowId = opened.id;
        tab = opened.tabs?.[0];
      } else {
        tab = await chrome.tabs.create({ url: source.url, active: false });
      }
      if (typeof tab?.id !== 'number') throw new Error('Chrome did not open a tab for the adapter.');
      const tabId = tab.id;
      try {
        await options.onTabOpened?.(tabId);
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
