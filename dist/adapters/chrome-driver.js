// The real browser behind the PageDriver interface: a page that is opened,
// read once, and closed. Normally a background tab; when asked for a visible
// page, a small separate window that does not take focus. Only this file
// touches chrome.* APIs.
import { extractInPage } from './page-extract.js';
const LOAD_TIMEOUT_MS = 20_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForLoad(tabId) {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete')
            return;
        await sleep(200);
    }
    // A page that never reports "complete" may still be readable; the extractor
    // has its own wait, so this is not treated as an error.
}
export function createChromeDriver(options = {}) {
    return {
        async extract(source, extract, { visible = false } = {}) {
            let windowId;
            let tab;
            if (visible) {
                const opened = await chrome.windows.create({ url: source.url, type: 'popup', focused: false, width: 520, height: 760 });
                windowId = opened.id;
                tab = opened.tabs?.[0];
            }
            else {
                tab = await chrome.tabs.create({ url: source.url, active: false });
            }
            if (typeof tab?.id !== 'number')
                throw new Error('Chrome did not open a tab for the adapter.');
            const tabId = tab.id;
            try {
                await options.onTabOpened?.(tabId);
                await waitForLoad(tabId);
                const [injection] = await chrome.scripting.executeScript({
                    target: { tabId },
                    func: extractInPage,
                    args: [source, extract],
                });
                const raw = injection?.result;
                if (!raw || !Array.isArray(raw.items))
                    throw new Error('The page returned nothing — it may have blocked the extension.');
                return raw;
            }
            finally {
                if (typeof windowId === 'number')
                    await chrome.windows.remove(windowId).catch(() => undefined);
                else
                    await chrome.tabs.remove(tabId).catch(() => undefined);
            }
        },
    };
}
export function createChromeStore() {
    return {
        async get(key) {
            const found = await chrome.storage.local.get(key);
            return found[key];
        },
        async set(key, value) {
            await chrome.storage.local.set({ [key]: value });
        },
    };
}
