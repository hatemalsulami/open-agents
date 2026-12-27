// What Settings says about how the connector was started, and which buttons
// make sense. No DOM and no chrome.* here: main.js draws it.

/** Reasons with a sentence of their own (host.why.<reason>); the rest share one. */
const REASONS = new Set(['forbidden', 'quit', 'port', 'port-taken', 'ended', 'no-answer', 'still-running', 'not-ours']);
/** Installing again is what mends these. */
const REINSTALL = new Set(['forbidden', 'quit', 'port', 'unknown']);

const quote = (value) => `"${String(value).replace(/(["\\$`])/g, '\\$1')}"`;

/** The one line to paste. With the folder in it once the connector has said where it lives. */
export function installCommand(extensionId, serverPath) {
  const folder = /^(\/.+)\/connector\/server\.mjs$/.exec(serverPath || '')?.[1];
  return `${folder ? `cd ${quote(folder)} && ` : ''}npm run install-host -- --id ${extensionId}`;
}

/**
 * @param {{host?: {state: string, startedBy?: string, reason?: string, detail?: string, lines?: string[]}, connected?: boolean}} input
 * @returns {{line: string, on: boolean, why: string|null, detail: string, lines: string[], install: boolean, start: boolean, stop: boolean}}
 */
export function hostView({ host, connected = false }) {
  const view = { line: 'host.checking', on: false, why: null, detail: '', lines: [], install: false, start: false, stop: false };
  switch (host?.state) {
    case 'running': {
      const by = ['chrome', 'app'].includes(host.startedBy) ? host.startedBy : 'terminal';
      return { ...view, line: `host.by.${by}`, on: true, stop: by === 'chrome' };
    }
    case 'missing':
      return { ...view, line: connected ? 'host.byOther' : 'host.missing', on: connected, install: true };
    case 'stopped':
      return { ...view, line: 'host.stopped', start: true };
    case 'failed': {
      const reason = REASONS.has(host.reason) ? host.reason : 'unknown';
      return { ...view, line: 'host.failed', why: `host.why.${reason}`, detail: host.detail || '', lines: host.lines || [], install: REINSTALL.has(reason), start: true };
    }
    default:
      return view;
  }
}
