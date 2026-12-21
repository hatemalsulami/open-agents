// Extension side of the connector: lets an agent app on this computer (Claude
// Code, Gemini CLI) use this browser's tools. Off until the user turns it on.
//
// The extension asks the local connector script for work, runs each tool call
// with the same executor the built-in agent uses, and posts the result back.
// It only ever talks to 127.0.0.1.

import { TOOL_DEFINITIONS, executeTool } from './tools.js';
import { createScope } from './scope.js';

const SETTINGS_KEY = 'connector';
const STATUS_KEY = 'connectorStatus';
const ALARM = 'openagent-connector';
export const DEFAULT_PORT = 8791;

// Tools that only make sense inside the built-in agent's own run.
const NOT_OFFERED = new Set(['spawn_agent', 'open_canvas', 'zen_mode', 'extract_artifact']);
const tools = TOOL_DEFINITIONS.filter((tool) => !NOT_OFFERED.has(tool.name));

const ctx = {
  tabId: null,
  setTabId: (id) => { ctx.tabId = id; },
  onTabOpened: async () => {},
  scope: createScope(),
  limits: { pageChars: 16000 },
  cdpMode: 'off',
};

let looping = false;
let connected = null;

async function readSettings() {
  const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] || {};
  const port = Number(stored.port);
  return { enabled: stored.enabled === true, port: port >= 1024 && port <= 65535 ? port : DEFAULT_PORT };
}

async function setStatus(next) {
  if (connected === next) return;
  connected = next;
  await chrome.storage.local.set({ [STATUS_KEY]: { connected: next, at: new Date().toISOString() } });
}

async function post(port, path, body, timeoutMs) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-openagent': '1' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Connector answered ${response.status}`);
  return response.json();
}

/** Calls act on the tab the agent last used, or the one the user is looking at. */
async function ensureTab() {
  if (ctx.tabId != null) {
    try {
      await chrome.tabs.get(ctx.tabId);
      return;
    } catch {
      ctx.tabId = null;
    }
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id != null) ctx.tabId = tab.id;
}

async function run(call) {
  if (!tools.some((tool) => tool.name === call.name)) {
    return { ok: false, text: `Unknown tool "${call.name}".` };
  }
  try {
    await ensureTab();
    const { config } = await chrome.storage.local.get('config');
    ctx.cdpMode = config?.cdpMode || 'off';
    const { text, imageDataUrl } = await executeTool(call.name, call.input || {}, ctx);
    return { ok: true, text: String(text ?? ''), ...(imageDataUrl ? { imageDataUrl } : {}) };
  } catch (error) {
    return { ok: false, text: String(error?.message || error) };
  }
}

async function loop() {
  if (looping) return;
  looping = true;
  let announce = true;
  try {
    for (;;) {
      const { enabled, port } = await readSettings();
      if (!enabled) break;
      await chrome.runtime.getPlatformInfo(); // keeps the worker awake while connected

      let reply;
      try {
        reply = await post(port, '/poll', announce ? { tools } : {}, 30000);
      } catch {
        // The connector script is not running. The alarm tries again later.
        await setStatus(false);
        break;
      }
      await setStatus(true);
      announce = reply.needTools === true;
      if (reply.call) {
        const outcome = await run(reply.call);
        await post(port, '/result', { id: reply.call.id, ...outcome }, 30000).catch(() => {});
      }
    }
  } finally {
    looping = false;
  }
}

async function sync() {
  const { enabled } = await readSettings();
  if (enabled) {
    await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
    loop();
  } else {
    await chrome.alarms.clear(ALARM);
    await setStatus(false);
  }
}

/** A request to the connector on this computer, for the service routes. */
export async function connectorRequest(path, body, timeoutMs = 30000) {
  const { port } = await readSettings();
  return post(port, path, body, timeoutMs);
}

/** Starts asking for work right away and reports whether the browser is linked. */
export async function wakeConnector(waitMs = 4000) {
  const { enabled } = await readSettings();
  if (!enabled) return 'off';
  loop();
  const deadline = Date.now() + waitMs;
  while (connected !== true && Date.now() < deadline) await new Promise((r) => setTimeout(r, 150));
  return connected === true ? 'connected' : 'unreachable';
}

export function startConnector() {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) loop();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[SETTINGS_KEY]) sync();
  });
  sync();
}
