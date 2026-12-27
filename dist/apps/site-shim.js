"use strict";
// Runs INSIDE the site, in the site's own script world, before any of the
// site's scripts. It is the only part of a boost that does, it is always this
// same file, and it knows three things: tell when the site moves to another
// page, move the site to an address of its own, and copy the JSON answers the
// site itself asks for. A boost's own code never runs here.
//
// The other half is site-bridge.ts, in the separate world boosts run in. The
// two are joined by a private message port handed over before the site's first
// script can run, so the site can neither see the port nor speak on it. What
// the port needs is taken from the browser now, before the site can replace it.
//
// A request's headers are never read. Anything in an address or an answer that
// looks like a password or a token is covered before it leaves this file.
//
// Loaded as a plain script, so it has no imports or exports.
(function siteShim() {
    const w = window;
    if (w.__openAgentShim)
        return;
    Object.defineProperty(w, '__openAgentShim', { value: true, configurable: true });
    const MAX_ANSWER = 1_000_000;
    const MAX_KEPT = 5_000_000;
    const MAX_KEPT_COUNT = 40;
    const SETTLE_MS = 1500;
    const HIDDEN = '[hidden]';
    const SECRET_NAME = /token|secret|passw|pwd|authori[sz]ation|api[-_]?key|jwt|cookie|credential|session[-_]?id|signature/i;
    const SECRET_VALUE = /^(?:Bearer\s+\S{8,}|eyJ[\w-]{5,}\.[\w-]+\.[\w-]*)/;
    const JSON_TYPE = /^application\/(?:[\w.+-]*\+)?json\b/i;
    const apply = Reflect.apply;
    const dataOf = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get);
    // ---- the handover: only possible until the site's first script is due
    const take = (event) => {
        const port = event.ports?.[0];
        if (!port)
            return;
        event.preventDefault();
        window.removeEventListener('openagent:ask', take);
        serve(port);
    };
    window.addEventListener('openagent:ask', take);
    // The browser reports new nodes before it runs a script among them, so this
    // closes the door while the site still has no code running.
    const gate = new MutationObserver((records) => {
        for (const record of records)
            for (const node of record.addedNodes) {
                if (!(node instanceof Element) || ['HEAD', 'META', 'TITLE'].includes(node.tagName) || (node.tagName === 'STYLE' && !node.hasAttribute('onload')))
                    continue;
                gate.disconnect();
                window.removeEventListener('openagent:ask', take);
                delete w.__openAgentShim;
                return;
            }
    });
    gate.observe(document, { childList: true, subtree: true });
    window.dispatchEvent(new Event('openagent:shim'));
    function serve(port) {
        const post = port.postMessage.bind(port);
        const watches = [];
        const kept = [];
        let keptSize = 0;
        // ---- page changes
        let last = location.href;
        const moved = () => {
            if (location.href === last)
                return;
            last = location.href;
            post({ kind: 'page', url: last });
        };
        for (const name of ['pushState', 'replaceState']) {
            const real = History.prototype[name];
            History.prototype[name] = function (...args) {
                apply(real, this, args);
                moved();
            };
        }
        window.addEventListener('popstate', moved);
        window.addEventListener('hashchange', moved);
        // ---- moving the site
        const go = (path) => {
            const url = new URL(path, location.href);
            if (url.origin !== location.origin || !/^https?:$/.test(url.protocol) || url.href === location.href)
                return;
            if (url.hash && url.pathname === location.pathname && url.search === location.search) {
                location.hash = url.hash;
                return;
            }
            // A site whose router does not listen would be left showing the old page
            // under the new address. If nothing is redrawn, load the address instead.
            let redrawn = false;
            const ours = (node) => !!(node instanceof Element ? node : node.parentElement)?.closest('[id^="oa-"], [class^="oa-"], [class*=" oa-"]');
            const watch = new MutationObserver((records) => { if (records.some((record) => !ours(record.target) && ![...record.addedNodes].some(ours)))
                redrawn = true; });
            watch.observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
            history.pushState(null, '', url.href);
            window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
            setTimeout(() => {
                watch.disconnect();
                if (!redrawn && location.href === url.href)
                    location.reload();
            }, SETTLE_MS);
        };
        // ---- the site's own answers
        const safeAddress = (address) => {
            const url = new URL(address, location.href);
            url.username = url.password = url.hash = '';
            for (const name of [...url.searchParams.keys()]) {
                if (SECRET_NAME.test(name) || SECRET_VALUE.test(url.searchParams.get(name) ?? ''))
                    url.searchParams.set(name, 'hidden');
            }
            return url.href;
        };
        const safeData = (value) => {
            if (typeof value === 'string')
                return SECRET_VALUE.test(value) ? HIDDEN : value;
            if (Array.isArray(value))
                return value.map(safeData);
            if (typeof value !== 'object' || value === null)
                return value;
            return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, SECRET_NAME.test(name) && (typeof inner === 'string' || (typeof inner === 'object' && inner !== null)) ? HIDDEN : safeData(inner)]));
        };
        const deliver = (watch, answer) => {
            try {
                if (watch.match(answer.url))
                    post({ kind: 'data', id: watch.id, url: answer.url, value: safeData(JSON.parse(answer.body)) });
            }
            catch {
                // not JSON after all, or nested too deeply to copy
            }
        };
        const note = (address, body) => {
            if (!body || body.length > MAX_ANSWER)
                return;
            const answer = { url: safeAddress(address), body };
            kept.push(answer);
            keptSize += body.length;
            while (kept.length > MAX_KEPT_COUNT || keptSize > MAX_KEPT)
                keptSize -= kept.shift().body.length;
            for (const watch of watches)
                deliver(watch, answer);
        };
        /** The text of a copy of the answer, given up as soon as it is over the limit. */
        const readCopy = async (copy) => {
            const reader = copy.body?.getReader();
            if (!reader)
                return '';
            const decoder = new TextDecoder();
            let text = '';
            for (;;) {
                const { done, value } = await reader.read();
                if (done)
                    return text + decoder.decode();
                text += decoder.decode(value, { stream: true });
                if (text.length > MAX_ANSWER) {
                    void reader.cancel();
                    return '';
                }
            }
        };
        const realFetch = window.fetch;
        window.fetch = function (...args) {
            const answer = apply(realFetch, this, args);
            // The site gets its own promise back, untouched; this only looks on.
            answer.then((response) => {
                if (!response.ok || !JSON_TYPE.test(response.headers.get('content-type') ?? '') || Number(response.headers.get('content-length')) > MAX_ANSWER)
                    return;
                const address = response.url || (args[0] instanceof Request ? args[0].url : String(args[0]));
                return readCopy(response.clone()).then((body) => note(address, body));
            }).catch(() => undefined);
            return answer;
        };
        const realSend = XMLHttpRequest.prototype.send;
        const followed = new WeakSet();
        XMLHttpRequest.prototype.send = function (...args) {
            if (!followed.has(this)) {
                followed.add(this);
                this.addEventListener('load', () => {
                    try {
                        if (this.status < 200 || this.status > 299 || !JSON_TYPE.test(this.getResponseHeader('content-type') ?? ''))
                            return;
                        note(this.responseURL, this.responseType === '' || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : '');
                    }
                    catch {
                        // never let looking on break the site
                    }
                });
            }
            apply(realSend, this, args);
        };
        // ---- what the bridge may ask for, and nothing else
        port.addEventListener('message', (event) => {
            const message = dataOf(event);
            try {
                if (message.kind === 'go')
                    go(String(message.path));
                else if (message.kind === 'data') {
                    const text = String(message.text);
                    const pattern = typeof message.flags === 'string' ? new RegExp(text, message.flags) : null;
                    const watch = { id: Number(message.id), match: (address) => (pattern ? pattern.test(address) : address.includes(text)) };
                    watches.push(watch);
                    for (const answer of [...kept])
                        deliver(watch, answer);
                }
            }
            catch {
                // a bad request from a boost never breaks the site
            }
        });
        port.start();
    }
})();
