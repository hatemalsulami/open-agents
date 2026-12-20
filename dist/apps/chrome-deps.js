// The browser side of the broker, for an extension page. This is the only
// file under src/apps that touches chrome.* or the network.
import { createChromeDriver, createChromeStore, getAdapter, readLastRuns, runAdapter, saveLastRun, } from '../adapters/index.js';
import { readingFromLastRun } from './readings.js';
// Most sites refuse to be shown inside another page. For frames inside an
// app's own tab, and nowhere else, those refusals are taken off, so the app
// can show the real page beside itself. Rule ids are kept clear of any other
// rules the extension has.
const FRAMING_RULE_BASE = 700_000;
export async function allowFramingInTab(tabId) {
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
export const appPageUrl = (id) => chrome.runtime.getURL(`${HOST_PAGE}?id=${encodeURIComponent(id)}`);
/**
 * Opens the app as its own tab, or brings its tab forward when it is already
 * open. After a change, `fresh` makes an open tab load the new version.
 */
export async function openAppTab(id, { fresh = false } = {}) {
    const url = appPageUrl(id);
    const open = (await chrome.tabs.query({})).find((tab) => tab.url === url);
    if (open?.id === undefined) {
        await chrome.tabs.create({ url, active: true });
        return;
    }
    if (fresh)
        await chrome.tabs.reload(open.id);
    await chrome.tabs.update(open.id, { active: true });
    if (open.windowId !== undefined)
        await chrome.windows.update(open.windowId, { focused: true });
}
function asDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('The picture could not be read.'));
        reader.readAsDataURL(blob);
    });
}
export function createChromeBrokerDeps(language, pane) {
    const store = createChromeStore();
    const images = new Map();
    const fetchImage = async (url) => {
        const response = await fetch(url, { credentials: 'omit' });
        if (!response.ok)
            throw new Error(`The picture could not be loaded (${response.status}).`);
        const blob = await response.blob();
        if (!blob.type.startsWith('image/'))
            throw new Error('That address is not a picture.');
        if (blob.size > IMAGE_BYTES)
            throw new Error('That picture is too large.');
        return asDataUrl(blob);
    };
    return {
        store,
        language,
        ...pane,
        async runAdapter(id) {
            const spec = await getAdapter(store, id);
            if (!spec)
                return { ok: false, items: [], problem: `No source named "${id}" is installed.` };
            const result = await runAdapter(spec, createChromeDriver(), { store });
            return readingFromLastRun(await saveLastRun(store, result));
        },
        async lastReading(id) {
            return readingFromLastRun((await readLastRuns(store))[id]);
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
