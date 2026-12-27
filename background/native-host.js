// Extension side of "start without a terminal": asks the small program the
// person installed with "npm run install-host" to start or stop the connector.
// Someone who never installed it loses nothing: Chrome says there is no such
// program, and everything goes on as before.

const HOST = 'com.openagent.connector'; // the same name as in src/connector/native-host.ts
/** What Settings shows. Session storage: it is only true until the browser closes. */
export const HOST_KEY = 'connectorHost';
const HELD_KEY = 'connectorHostHeld';
const ANSWER_MS = 25000; // a first start on a cold computer takes a few seconds
const RETRY_MS = 5 * 60 * 1000;

const session = async (key) => (await chrome.storage.session.get(key))[key];

/** Why Chrome closed the line, from the words it uses. */
export function whyClosed(message = '') {
  if (/not found|not registered/i.test(message)) return 'missing';
  if (/forbidden/i.test(message)) return 'forbidden';
  if (/exited|failed to start|communicating/i.test(message)) return 'quit';
  return 'unknown';
}

/** Opens a line, asks each word in turn, closes it. Rejects with a `why`. */
function ask(...verbs) {
  return new Promise((resolve, reject) => {
    const give = (why, detail = '') => reject(Object.assign(new Error(detail || why), { why, detail }));
    if (!chrome.runtime.connectNative) return give('missing');
    const answers = [];
    const port = chrome.runtime.connectNative(HOST);
    const timer = setTimeout(() => {
      port.disconnect();
      give('silent');
    }, ANSWER_MS);
    port.onMessage.addListener((message) => {
      answers.push(message);
      if (answers.length < verbs.length) return;
      clearTimeout(timer);
      port.disconnect();
      resolve(answers);
    });
    port.onDisconnect.addListener(() => {
      const said = chrome.runtime.lastError?.message || '';
      clearTimeout(timer);
      give(whyClosed(said), said);
    });
    for (const verb of verbs) port.postMessage({ verb });
  });
}

const save = async (state) => {
  // Asked every half minute while nothing answers: only news is worth writing down.
  const before = await session(HOST_KEY);
  if (state.state !== 'failed' && before?.state === state.state && before.startedBy === state.startedBy) return state;
  await chrome.storage.session.set({ [HOST_KEY]: { at: Date.now(), ...state } });
  return state;
};
const failed = (reason, detail = '', lines = []) => ({ state: 'failed', reason, detail: String(detail).slice(0, 300), lines });

/** Runs one word and records what it means for the person. */
async function run(verb, port) {
  try {
    const [reply, log] = await ask(verb, 'log');
    const lines = Array.isArray(log?.lines) ? log.lines.map(String) : [];
    if (reply?.running && reply.port !== port) return save(failed('port', `${reply.port} / ${port}`, lines));
    if (reply?.ok === false) return save(failed(String(reply.reason || 'unknown'), reply.detail, lines));
    if (reply?.running) return save({ state: 'running', startedBy: String(reply.startedBy) });
    if (reply?.startedBy === 'other') return save(failed('port-taken', '', lines));
    // Not running: if the last start failed, that is still what the person needs to read.
    const before = await session(HOST_KEY);
    return save(verb === 'status' && before?.state === 'failed' ? { ...before, lines } : { state: 'stopped' });
  } catch (error) {
    return save(error.why === 'missing' ? { state: 'missing' } : failed(error.why || 'unknown', error.detail));
  }
}

let starting = null;
/** The start going on now, if there is one. */
export const hostStarting = () => starting;

/**
 * Has Chrome start the connector. Resolves to true when it is running. By
 * itself it respects the Stop button and does not hammer a start that failed;
 * `asked` is for when the person wants something that needs it.
 */
export function startThroughHost(port, { asked = false } = {}) {
  starting ??= (async () => {
    if (asked) await chrome.storage.session.remove(HELD_KEY);
    else {
      if (await session(HELD_KEY)) return false;
      const last = await session(HOST_KEY);
      if (last?.state === 'failed' && Date.now() - last.at < RETRY_MS) return false;
    }
    return (await run('start', port)).state === 'running';
  })().finally(() => { starting = null; });
  return starting;
}

/** The Stop button. It stays stopped until Start, the switch, or a request to the agent. */
export async function stopThroughHost(port) {
  await chrome.storage.session.set({ [HELD_KEY]: true });
  return run('stop', port);
}

export const releaseHold = () => chrome.storage.session.remove(HELD_KEY);
export const lookAtHost = (port) => starting ?? run('status', port);
