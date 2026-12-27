// Hands tool calls from the protocol side to the extension and brings the
// results back. The extension asks for work (a long poll); a call waits here
// until it is collected, answered, or times out.
export const OTHER_BROWSER = 'Another browser on this computer is already connected to the OpenAgent connector. Only one browser can be ' +
    'driven at a time: turn the switch off in that browser (OpenAgent → Settings), or use that browser.';
export const NOT_CONNECTED = 'OpenAgent is not connected to this bridge. In Chrome, open the OpenAgent side panel → Settings and turn on ' +
    '"Let Claude Code and Gemini CLI use this browser". Chrome must be running. Then try again.';
export function createQueue(options = {}) {
    const callTimeoutMs = options.callTimeoutMs ?? 120_000;
    const pollHoldMs = options.pollHoldMs ?? 20_000;
    const presenceMs = options.presenceMs ?? 45_000;
    const now = options.now ?? Date.now;
    let nextId = 1;
    let lastPollAt = 0;
    /** The browser being driven. Others are turned away while it keeps asking for work. */
    let owner;
    let tools = [];
    let onToolsChanged;
    const waiting = [];
    const answers = new Map();
    let poller;
    const connected = () => lastPollAt > 0 && now() - lastPollAt < presenceMs;
    return {
        connected,
        tools: () => (connected() ? tools : []),
        /**
         * Decides whether a browser may use the connector. The first browser to
         * ask is the one driven; another is refused until the first has stopped
         * asking for work for `presenceMs`, and then takes its place.
         */
        admit(browser) {
            if (owner === browser)
                return true;
            if (owner !== undefined && connected())
                return false;
            owner = browser;
            // The newcomer's tools are not known yet, and work meant for the old
            // browser must not be handed to it.
            tools = [];
            waiting.length = 0;
            poller?.(null);
            poller = undefined;
            return true;
        },
        onToolsChanged(listener) {
            onToolsChanged = listener;
        },
        /** The driven browser says it is leaving (its switch was turned off), so another can take over at once. */
        release(browser) {
            if (owner !== browser)
                return;
            owner = undefined;
            lastPollAt = 0;
            tools = [];
            poller?.(null);
            poller = undefined;
            onToolsChanged?.();
        },
        /** The extension announces what it can do. */
        hello(definitions) {
            const changed = JSON.stringify(definitions.map((tool) => tool.name)) !== JSON.stringify(tools.map((t) => t.name));
            tools = definitions;
            lastPollAt = now();
            if (changed)
                onToolsChanged?.();
        },
        needsHello: () => tools.length === 0,
        /** The extension asks for the next call; resolves with null when there is none. */
        poll() {
            lastPollAt = now();
            const ready = waiting.shift();
            if (ready)
                return Promise.resolve(ready);
            poller?.(null); // only one poll is held at a time
            return new Promise((resolve) => {
                const timer = setTimeout(() => {
                    if (poller === done)
                        poller = undefined;
                    resolve(null);
                }, pollHoldMs);
                const done = (call) => {
                    clearTimeout(timer);
                    resolve(call);
                };
                poller = done;
            });
        },
        /** The extension reports the result of a call. */
        answer(id, outcome) {
            const resolve = answers.get(id);
            if (!resolve)
                return false;
            answers.delete(id);
            resolve(outcome);
            return true;
        },
        /** The protocol side asks for a tool to be run in the browser. */
        call(name, input, run, client) {
            if (!connected())
                return Promise.resolve({ ok: false, text: NOT_CONNECTED });
            const call = { id: nextId++, name, input, ...(run ? { run } : client ? { client } : {}) };
            return new Promise((resolve) => {
                const timer = setTimeout(() => {
                    answers.delete(call.id);
                    const index = waiting.indexOf(call);
                    if (index >= 0)
                        waiting.splice(index, 1);
                    resolve({ ok: false, text: `The browser did not answer "${name}" in time. ${connected() ? '' : NOT_CONNECTED}`.trim() });
                }, callTimeoutMs);
                answers.set(call.id, (outcome) => {
                    clearTimeout(timer);
                    resolve(outcome);
                });
                if (poller) {
                    const deliver = poller;
                    poller = undefined;
                    deliver(call);
                }
                else {
                    waiting.push(call);
                }
            });
        },
    };
}
