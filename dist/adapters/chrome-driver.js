// The real browser behind the PageDriver interface: a page that is opened,
// read once, and closed. Normally a background tab; when asked for a visible
// page, a small separate window that does not take focus. Only this file
// touches chrome.* APIs.
import { mapItems } from './data-extract.js';
import { extractInPage } from './page-extract.js';
const LOAD_TIMEOUT_MS = 20_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForLoad(tabId) {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const tab = await chrome.tabs.get(tabId);
        // The blank page the tab starts on is "complete" too. With several tabs
        // opening at once the real page can take a moment to begin, so only the
        // real page counts.
        if (tab.status === 'complete' && /^https?:/.test(tab.url ?? ''))
            return;
        await sleep(200);
    }
    // A page that never reports "complete" may still be readable; the extractor
    // has its own wait, so this is not treated as an error.
}
// A tab sent to a site while its first blank page is still loading can lose
// that navigation and sit blank for good. It showed up as roughly one read in
// twenty failing when two sources were read at the same moment.
async function waitForBlank(tabId) {
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
        if ((await chrome.tabs.get(tabId)).status === 'complete')
            return;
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
function keepPageDrawing() {
    const w = window;
    if (w.__openAgentAwake)
        return;
    w.__openAgentAwake = true;
    let next = 0;
    const timers = new Map();
    window.requestAnimationFrame = (callback) => {
        const id = ++next;
        timers.set(id, setTimeout(() => {
            timers.delete(id);
            callback(performance.now());
        }, 16));
        return id;
    };
    window.cancelAnimationFrame = (id) => {
        clearTimeout(timers.get(id));
        timers.delete(id);
    };
    let lastY = window.scrollY;
    setInterval(() => {
        if (!document.hidden || window.scrollY === lastY)
            return; // a visible page sends its own
        lastY = window.scrollY;
        document.dispatchEvent(new Event('scroll', { bubbles: true }));
        window.dispatchEvent(new Event('scroll'));
    }, 100);
}
// The note-taking itself is note-answers.ts: a file Chrome runs in the page's
// own script world before any of the page's scripts, for as long as it is
// registered here. Registered for one site, for the length of one read.
let noting = 0;
async function whileNoting(pageUrl, work) {
    const id = `oa-note-${Date.now()}-${++noting}`;
    await chrome.scripting.registerContentScripts([
        { id, js: ['dist/adapters/note-answers.js'], matches: [`${new URL(pageUrl).origin}/*`], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false },
    ]);
    try {
        return await work();
    }
    finally {
        await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => undefined);
    }
}
// Runs inside the page: what it has loaded so far that a pattern matches.
function readAnswers(match) {
    const seen = window.__openAgentSeen ?? [];
    const pattern = match === null ? null : new RegExp(match);
    return seen.filter((entry) => entry.method === 'GET' && (!pattern || pattern.test(entry.url))).map((entry) => ({ url: entry.url, body: pattern ? entry.body : entry.body.slice(0, 400_000) }));
}
// Runs inside the page: the next pages of the matched list.
function readMore(match, param, pages) {
    const more = window.__openAgentMore;
    return more ? more(match, param, pages) : Promise.resolve([]);
}
const inPage = (tabId, func, args) => chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args }).then(([injection]) => injection?.result);
/** Reads a data source from a page that has loaded with the note-taking in place. */
async function extractData(tabId, source, data) {
    const deadline = Date.now() + Math.min(source.timeoutMs ?? 12_000, 30_000);
    let answers = [];
    for (;;) {
        answers = (await inPage(tabId, readAnswers, [data.match])) ?? [];
        if (answers.length || Date.now() > deadline)
            break;
        await sleep(300);
    }
    const url = (await chrome.tabs.get(tabId)).url ?? source.url;
    const signedOut = source.signedOut?.url ? new RegExp(source.signedOut.url).test(url) : false;
    if (!answers.length)
        return { ready: false, url, itemCount: 0, items: [], ...(signedOut ? { signedOut: true } : {}) };
    const bodies = [answers[0].body];
    if (data.more)
        bodies.push(...((await inPage(tabId, readMore, [data.match, data.more.param, data.more.pages])) ?? []));
    const items = [];
    for (const body of bodies) {
        try {
            items.push(...mapItems(JSON.parse(body), data));
        }
        catch {
            // an answer that is not JSON after all holds no items
        }
    }
    return { ready: true, url, itemCount: items.length, items: items.slice(0, 500) };
}
/** The lists a page draws, each with everything readable in its rows. Nothing readable: none. */
export async function seeDrawn(tabId) {
    try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content-script.js'] });
        const answer = (await chrome.tabs.sendMessage(tabId, { __openAgent: true, name: 'drawn_lists', input: {} }));
        return answer?.ok && Array.isArray(answer.result) ? answer.result : [];
    }
    catch {
        return []; // the page moved on, or takes no scripts
    }
}
// The data is in before the page has drawn it: a moment is given, and no more.
const DRAW_LOOKS = 6;
const DRAW_WAIT_MS = 500;
async function lookAtDrawn(tabId, items, onDrawn) {
    for (let look = 1; look <= DRAW_LOOKS; look++) {
        if (onDrawn(await seeDrawn(tabId), items))
            return;
        if (look < DRAW_LOOKS)
            await sleep(DRAW_WAIT_MS);
    }
}
/**
 * Reloads a tab with the note-taking in place and returns the JSON answers
 * the page loaded: what a data source could be built on.
 */
export async function seeAnswers(tabId, settleMs = 3500) {
    const url = (await chrome.tabs.get(tabId)).url ?? '';
    if (!/^https?:/.test(url))
        return [];
    return whileNoting(url, async () => {
        await chrome.tabs.reload(tabId);
        await sleep(400);
        await waitForLoad(tabId);
        await sleep(settleMs);
        return (await inPage(tabId, readAnswers, [null])) ?? [];
    });
}
export function createChromeDriver(options = {}) {
    return {
        async extract(source, extract, { visible = false, data, onDrawn } = {}) {
            // The page is opened blank and then sent to the source, so that the
            // listener below is in place before the real page starts loading.
            let windowId;
            let tab;
            if (visible) {
                const opened = await chrome.windows.create({ url: 'about:blank', type: 'popup', focused: false, width: 520, height: 760 });
                windowId = opened.id;
                tab = opened.tabs?.[0];
            }
            else {
                tab = await chrome.tabs.create({ url: 'about:blank', active: false });
            }
            if (typeof tab?.id !== 'number')
                throw new Error('Chrome did not open a tab for the adapter.');
            const tabId = tab.id;
            const onUpdated = (updatedId, info) => {
                if (updatedId !== tabId || info.status !== 'loading')
                    return;
                chrome.scripting
                    .executeScript({
                    target: { tabId },
                    world: 'MAIN',
                    injectImmediately: true,
                    func: keepPageDrawing,
                    args: [],
                })
                    .catch(() => undefined); // the blank first page, or a page that refuses scripts
            };
            chrome.tabs.onUpdated.addListener(onUpdated);
            try {
                await options.onTabOpened?.(tabId);
                await waitForBlank(tabId);
                if (data) {
                    return await whileNoting(source.url, async () => {
                        await chrome.tabs.update(tabId, { url: source.url });
                        await sleep(300);
                        await waitForLoad(tabId);
                        const raw = await extractData(tabId, source, data);
                        if (onDrawn && raw.items.length)
                            await lookAtDrawn(tabId, raw.items, onDrawn);
                        return raw;
                    });
                }
                await chrome.tabs.update(tabId, { url: source.url });
                await sleep(300); // let the blank page give way before polling for "complete"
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
                chrome.tabs.onUpdated.removeListener(onUpdated);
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
