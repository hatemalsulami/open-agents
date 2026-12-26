"use strict";
// What a boost's script is given as `site`. Runs in the separate world boosts
// run in, before the site's first script, and is joined to site-shim.ts (in the
// site's own world) by a private port. All boosts on a page share one port and
// one watcher of the page, so a boost needs neither of its own.
//
// On a page that was already open when a boost was allowed there is no shim:
// joining the two after the site's code has run would let the site listen in.
// There, page changes come from the browser itself, go() loads the address, and
// data() starts with the next load.
//
// Loaded as a plain script, so it has no imports or exports.
(function siteBridge() {
    const g = globalThis;
    if (g.__openAgentSite)
        return;
    // ---- joining the shim
    const channel = new MessageChannel();
    let joined = false;
    const ask = () => {
        if (!joined)
            joined = !window.dispatchEvent(new MessageEvent('openagent:ask', { ports: [channel.port2], cancelable: true }));
    };
    // A page that already has a body may have scripts running: too late to join safely.
    if (!document.body && !document.scripts.length) {
        ask();
        if (!joined) {
            window.addEventListener('openagent:shim', ask);
            const gate = new MutationObserver((records) => {
                for (const record of records)
                    for (const node of record.addedNodes) {
                        if (!(node instanceof Element) || ['HEAD', 'META', 'TITLE'].includes(node.tagName) || (node.tagName === 'STYLE' && !node.hasAttribute('onload')))
                            continue;
                        gate.disconnect();
                        window.removeEventListener('openagent:shim', ask);
                        return;
                    }
            });
            gate.observe(document, { childList: true, subtree: true });
        }
    }
    const guard = (report, run) => {
        try {
            run();
        }
        catch (error) {
            report(error);
        }
    };
    // ---- page changes and the site's answers
    const pages = new Set();
    const answers = new Map();
    let lastAddress = location.href;
    let nextId = 1;
    const moved = (address) => {
        if (address === lastAddress)
            return;
        lastAddress = address;
        for (const fn of [...pages])
            fn(address);
    };
    channel.port1.onmessage = ({ data }) => {
        if (data.kind === 'page')
            moved(data.url);
        else if (data.kind === 'data')
            answers.get(data.id)?.(data.value, { url: data.url });
    };
    if (!joined)
        g.navigation?.addEventListener('currententrychange', () => { if (!joined)
            moved(location.href); });
    const watches = new Set();
    const keeps = new Set();
    let timer;
    const look = (watch) => {
        for (const element of document.querySelectorAll(watch.selector)) {
            if (watch.seen.has(element))
                continue;
            watch.seen.add(element);
            watch.found(element);
        }
    };
    const putBack = (kept) => {
        if (kept.element.isConnected)
            return;
        const home = kept.within ? document.querySelector(kept.within) : kept.parent?.isConnected ? kept.parent : document.body;
        if (!home)
            return; // its place is not there yet
        const now = Date.now();
        kept.times = [...kept.times.filter((time) => now - time < 3000), now];
        if (kept.times.length > 30) {
            keeps.delete(kept);
            kept.report(new Error('site.keep gave up: the site removed the element 30 times in 3 seconds. Add it to document.body instead of inside the site\'s own containers.'));
            return;
        }
        home.insertBefore(kept.element, kept.next?.parentNode === home ? kept.next : null);
    };
    const observer = new MutationObserver(() => {
        for (const kept of [...keeps])
            putBack(kept); // at once, before the page is painted without it
        if (watches.size && timer === undefined) {
            timer = setTimeout(() => {
                timer = undefined;
                for (const watch of [...watches])
                    look(watch);
            }, 50);
        }
    });
    const observe = () => {
        if (!watches.size && !keeps.size)
            return observer.disconnect();
        // Only the attributes some selector asks about are watched.
        const names = new Set();
        for (const { selector } of watches) {
            if (selector.includes('.'))
                names.add('class');
            if (selector.includes('#'))
                names.add('id');
            for (const [, name] of selector.matchAll(/\[\s*([\w-]+)/g))
                names.add(name);
        }
        observer.observe(document, { childList: true, subtree: true, ...(names.size ? { attributeFilter: [...names] } : {}) });
    };
    g.__openAgentSite = (report) => {
        const callable = (fn, what) => {
            if (typeof fn !== 'function')
                throw new TypeError(`${what} needs a function to call.`);
        };
        return Object.freeze({
            onPage(fn) {
                callable(fn, 'site.onPage(fn)');
                const call = (address) => guard(report, () => fn(address));
                pages.add(call);
                return () => void pages.delete(call);
            },
            go(path) {
                const url = new URL(path, location.href);
                if (url.origin !== location.origin || !/^https?:$/.test(url.protocol))
                    throw new Error(`site.go only moves within this site: ${String(path).slice(0, 200)}`);
                if (joined)
                    channel.port1.postMessage({ kind: 'go', path: url.href });
                else
                    location.assign(url.href);
            },
            data(match, fn) {
                callable(fn, 'site.data(match, fn)');
                const pattern = Object.prototype.toString.call(match) === '[object RegExp]' ? match : null;
                if (!pattern && (typeof match !== 'string' || !match))
                    throw new TypeError('site.data(match, fn) needs part of an address, or a regular expression.');
                const id = nextId++;
                answers.set(id, (json, about) => guard(report, () => fn(json, about)));
                // Without g and y, which make a pattern remember where it stopped.
                if (joined)
                    channel.port1.postMessage(pattern ? { kind: 'data', id, text: pattern.source, flags: pattern.flags.replace(/[gy]/g, '') } : { kind: 'data', id, text: match });
                else
                    console.warn('[OpenAgent] site.data starts once this page is loaded again.');
                return () => void answers.delete(id);
            },
            when(selector, fn) {
                callable(fn, 'site.when(selector, fn)');
                const watch = { selector, seen: new WeakSet(), found: (element) => guard(report, () => fn(element)) };
                document.querySelector(selector); // a bad selector is the boost's error, said at once
                watches.add(watch);
                observe();
                look(watch);
                return () => { watches.delete(watch); observe(); };
            },
            keep(element, parent) {
                if (!(element instanceof Element))
                    throw new TypeError('site.keep(element) needs an element.');
                for (const kept of keeps)
                    if (kept.element === element)
                        keeps.delete(kept);
                const kept = { element, parent: element.parentNode, next: element.nextSibling, within: parent, times: [], report };
                keeps.add(kept);
                observe();
                putBack(kept);
                return () => { keeps.delete(kept); observe(); };
            },
        });
    };
})();
