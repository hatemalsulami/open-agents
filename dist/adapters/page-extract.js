// Runs INSIDE the target page. Chrome serializes this function and injects it,
// so it must be fully self-contained: no imports, no references to anything
// outside its own body. It only reads the DOM (plus the optional pre-clicks and
// scrolling an adapter asks for) and returns plain JSON.
export async function extractInPage(source, extract) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const list = (sel) => (Array.isArray(sel) ? sel : [sel]);
    const first = (root, sel) => {
        for (const candidate of list(sel)) {
            try {
                const found = root.querySelector(candidate);
                if (found)
                    return found;
            }
            catch {
                // an invalid selector simply does not match
            }
        }
        return null;
    };
    const all = (root, sel) => {
        for (const candidate of list(sel)) {
            try {
                const found = root.querySelectorAll(candidate);
                if (found.length > 0)
                    return Array.from(found);
            }
            catch {
                // an invalid selector simply does not match
            }
        }
        return [];
    };
    const read = (el, attr) => {
        let value;
        if (!attr || attr === 'text') {
            value = el.textContent;
        }
        else if (attr === 'href' || attr === 'src') {
            // The property (not the attribute) is already resolved to an absolute URL.
            const resolved = el[attr];
            value = typeof resolved === 'string' && resolved ? resolved : el.getAttribute(attr);
        }
        else {
            value = el.getAttribute(attr);
        }
        if (value === null)
            return null;
        const clean = value.replace(/\s+/g, ' ').trim();
        return clean === '' ? null : clean.slice(0, 2000);
    };
    // 1. Wait for the page to show what we came for.
    const timeoutMs = Math.min(source.timeoutMs ?? 10_000, 30_000);
    const waitFor = source.waitFor ?? extract.items;
    const deadline = Date.now() + timeoutMs;
    // A signed-out page is recognised as soon as it shows, so nobody waits out
    // the timeout to be told to sign in.
    const signedOutNow = () => {
        const signs = source.signedOut;
        if (!signs || document.readyState === 'loading')
            return false;
        if (signs.sel && first(document, signs.sel) !== null)
            return true;
        if (!signs.url)
            return false;
        try {
            return new RegExp(signs.url).test(location.href);
        }
        catch {
            return false;
        }
    };
    let ready = first(document, waitFor) !== null;
    while (!ready && Date.now() < deadline) {
        if (signedOutNow())
            return { url: location.href, ready: false, signedOut: true, itemCount: 0, items: [] };
        await sleep(250);
        ready = first(document, waitFor) !== null;
    }
    // 2. Optional pre-clicks (e.g. switching to a "Following" tab).
    if (ready && source.clickFirst) {
        for (const sel of source.clickFirst) {
            const target = first(document, sel);
            if (target instanceof HTMLElement) {
                target.click();
                await sleep(1200);
            }
        }
    }
    // 3. Read the items, scrolling for more when the adapter asks for it.
    const limit = Math.min(extract.limit ?? 50, 200);
    const scrolls = Math.min(source.scrolls ?? 0, 20);
    const clickedElements = new WeakSet();
    const clickedKeys = new Set();
    const readField = (el, name) => {
        const field = extract.fields[name];
        if (!field)
            return null;
        const target = field.sel ? first(el, field.sel) : el;
        return target ? read(target, field.attr) : null;
    };
    // Clicks the adapter's per-item control once in every item not handled
    // before, then gives the page a moment to redraw. Items are remembered by
    // their key when there is one, because a page may rebuild an item's element
    // when it redraws, and a second click would undo the first.
    const prepare = async () => {
        const sel = extract.clickEach;
        if (!sel)
            return;
        let pressed = 0;
        for (const el of all(document, extract.items).slice(0, 200)) {
            if (extract.key) {
                const id = readField(el, extract.key);
                if (!id || clickedKeys.has(id))
                    continue;
                clickedKeys.add(id);
            }
            else {
                if (clickedElements.has(el))
                    continue;
                clickedElements.add(el);
            }
            const target = first(el, sel);
            if (target instanceof HTMLElement) {
                target.click();
                pressed += 1;
            }
        }
        if (pressed > 0)
            await sleep(300);
    };
    const readItem = (el) => {
        const item = {};
        for (const name of Object.keys(extract.fields))
            item[name] = readField(el, name);
        return item;
    };
    let found = 0;
    let items = [];
    if (ready && extract.key) {
        // A list that keeps only the items near the screen: collect at every step,
        // one screen at a time so nothing in between is skipped, and count each
        // item once. An item without its key cannot be told apart and is left out.
        const key = extract.key;
        const byKey = new Map();
        const collect = async () => {
            await prepare();
            for (const el of all(document, extract.items)) {
                if (byKey.size >= limit)
                    return;
                const item = readItem(el);
                const id = item[key];
                if (id && !byKey.has(id))
                    byKey.set(id, item);
            }
        };
        await collect();
        // Three steps in a row with nothing new means the list has ended, or the
        // page is not showing more: stop rather than spend the remaining steps.
        let idle = 0;
        for (let i = 0; i < scrolls && byKey.size < limit && idle < 3; i++) {
            const before = byKey.size;
            window.scrollBy(0, Math.max(window.innerHeight, 600));
            await sleep(450);
            await collect();
            idle = byKey.size > before ? 0 : idle + 1;
        }
        items = [...byKey.values()];
        found = items.length;
    }
    else if (ready) {
        for (let i = 0; i < scrolls; i++) {
            if (all(document, extract.items).length >= limit)
                break;
            window.scrollTo(0, document.documentElement.scrollHeight);
            await sleep(900);
        }
        await prepare();
        const elements = all(document, extract.items);
        found = elements.length;
        items = elements.slice(0, limit).map(readItem);
    }
    return { url: location.href, ready, itemCount: found, items };
}
