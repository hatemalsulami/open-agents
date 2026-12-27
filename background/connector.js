// Extension side of the connector: lets an agent app on this computer (Claude
// Code, Gemini CLI) use this browser's tools. Off until the user turns it on.
//
// The extension asks the local connector script for work, runs each tool call
// with the same executor the built-in agent uses, and posts the result back.
// It only ever talks to 127.0.0.1.

import { TOOL_DEFINITIONS, executeTool } from './tools.js';
import { createScope } from './scope.js';
import { addPlace, dropPlace, isTaken, runEnded, runStarted, tabRules, usedTab } from './tab-owners.js';
import { hostStarting, lookAtHost, releaseHold, startThroughHost, stopThroughHost } from './native-host.js';

const SETTINGS_KEY = 'connector';
const STATUS_KEY = 'connectorStatus';
const BROWSER_KEY = 'connectorBrowserId';
const ALARM = 'openagent-connector';
export const DEFAULT_PORT = 8791;

// Tools that only make sense inside the built-in agent's own run.
const NOT_OFFERED = new Set(['spawn_agent', 'open_canvas', 'zen_mode', 'extract_artifact']);
const tools = TOOL_DEFINITIONS.filter((tool) => !NOT_OFFERED.has(tool.name));

/**
 * Where one agent works: the tab it is on, and who it belongs to. Every agent
 * gets its own, so two working at once never steer the same tab.
 * An agent keeps its tab between messages, and no other agent is started on it.
 * `owner` is whatever the caller wants back when a call asks for approval.
 * `session` gives the conversation whose tabs these are, if there is one.
 */
export function createRunContext({ owner = null, session = () => null, onTabOpened = async () => {}, client = null } = {}) {
  const context = {
    owner,
    session,
    client,
    tabId: null,
    startedOn: new Set(), // the person's own tabs this agent was started on
    setTabId: (id) => {
      context.tabId = id;
      usedTab(session(), id);
    },
    onTabOpened,
    scope: createScope(),
    limits: { pageChars: 16000 },
    cdpMode: 'off',
  };
  context.tabs = tabRules(context);
  addPlace(context);
  return context;
}

/** For an agent that is gone for good (its session was closed). */
export function dropRunContext(context) {
  dropPlace(context);
}

// An agent app the user types in directly (a terminal) has no run of its own.
// Each one that is connected gets a context, by the name its tool server gave
// itself, so two at once never share a tab.
const outside = new Map();
let outsideAgent = { find: async () => null, open: async () => null };
/** The service worker says which conversation an outside app's tabs belong to: `find` looks, `open` makes one. */
export function setOutsideAgent(agent) {
  outsideAgent = agent;
}

// Nothing tells the browser that a terminal was closed or its agent has
// finished, so one that has asked for nothing for this long counts as done.
const QUIET_MS = 90_000;

async function outsideContext(client) {
  const id = typeof client?.id === 'string' && client.id ? client.id : 'shared';
  const known = outside.get(id);
  if (known) return known;
  const app = { id, name: typeof client?.name === 'string' ? client.name : '' };
  let session = await outsideAgent.find(app);
  const context = createRunContext({
    owner: { id: `client:${id}` },
    client: app,
    session: () => session,
    onTabOpened: async (tabId, options) => {
      if (options?.own) session = await outsideAgent.open(app, tabId);
    },
  });
  context.tabId = session ? [...session.ownedTabs].at(-1) ?? null : null;
  outside.set(id, context);
  return context;
}

async function wakeOutside(ctx) {
  clearTimeout(ctx.quiet);
  if (!ctx.asleep) return;
  ctx.asleep = false;
  if (isTaken(ctx, ctx.tabId)) ctx.tabId = null; // another agent was started there meanwhile
  if (ctx.session()) await runStarted(ctx.session());
}

function restOutside(ctx) {
  clearTimeout(ctx.quiet);
  ctx.quiet = setTimeout(() => {
    ctx.asleep = true;
    if (ctx.session()) runEnded(ctx.session());
  }, QUIET_MS);
}

// Runs started from the panel, by the name the connector service gave them.
const runContexts = new Map();

export function registerRun(runId, context) {
  runContexts.set(String(runId), context);
}
export function forgetRun(runId) {
  const context = runContexts.get(String(runId));
  runContexts.delete(String(runId));
  if (context) tidyBlankTab(context).catch(() => {});
}

/** A tab opened for an agent that then never used it is closed, not left behind. */
export async function tidyBlankTab(ctx) {
  const id = ctx.blankTabId;
  ctx.blankTabId = null;
  if (id == null) return;
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || (tab.url || tab.pendingUrl || 'about:blank') !== 'about:blank') return;
  await chrome.tabs.remove(id).catch(() => {});
  if (ctx.tabId === id) ctx.tabId = null;
}

/** Decides whether a call may run: resolves to true, or to the reason it may not. */
let approvalGate = null;
export function setApprovalGate(gate) {
  approvalGate = gate;
}

let looping = false;
let connected = null;
let reason = null;
let browserId = null;
let asked = false; // the person wants something now that needs the connector

/** A random name for this browser profile, so the connector can tell two browsers apart. */
async function readBrowserId() {
  if (browserId) return browserId;
  const stored = (await chrome.storage.local.get(BROWSER_KEY))[BROWSER_KEY];
  browserId = typeof stored === 'string' && stored ? stored : crypto.randomUUID();
  if (browserId !== stored) await chrome.storage.local.set({ [BROWSER_KEY]: browserId });
  return browserId;
}

async function readSettings() {
  const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] || {};
  const port = Number(stored.port);
  return { enabled: stored.enabled === true, port: port >= 1024 && port <= 65535 ? port : DEFAULT_PORT };
}

/** `why` says what is in the way when not connected: 'other-browser', or null for "not running". */
async function setStatus(next, why = null) {
  if (connected === next && reason === why) return;
  connected = next;
  reason = why;
  await chrome.storage.local.set({ [STATUS_KEY]: { connected: next, reason: why, at: new Date().toISOString() } });
}

class OtherBrowserError extends Error {}


async function post(port, path, body, timeoutMs) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-openagent': '1', 'x-openagent-browser': await readBrowserId() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Connector answered ${response.status}`);
  const reply = await response.json();
  if (reply.otherBrowser === true) throw new OtherBrowserError(reply.error || 'Another browser is connected.');
  return reply;
}

/**
 * Calls act on the tab the agent last used. An agent with none yet starts on
 * the tab the user is looking at, unless another agent is already working
 * there: then it opens a tab of its own.
 */
async function ensureTab(ctx, preferredTabId) {
  if (ctx.tabId != null) {
    try {
      await chrome.tabs.get(ctx.tabId);
      return null;
    } catch {
      ctx.tabId = null;
    }
  }
  const tab =
    (preferredTabId != null && (await chrome.tabs.get(preferredTabId).catch(() => null))) ||
    (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const taken = isTaken(ctx, tab?.id, { pointed: preferredTabId != null });
  // One of the extension's own pages (the builder, the home page) is where the
  // person is asking from, not a page to work on: steering it would close it.
  const ours = /^chrome-extension:/i.test(tab?.url || '');
  if (tab?.id != null && !taken && !ours && !ctx.ownTab) {
    ctx.tabId = tab.id;
    ctx.startedOn.add(tab.id);
    return null;
  }
  const opened = await chrome.tabs.create({ url: 'about:blank', active: false });
  ctx.tabId = opened.id;
  ctx.blankTabId = opened.id;
  await ctx.onTabOpened(opened.id, { own: true });
  if (ours || ctx.ownTab) return null;
  return tab ?? null; // the tab the user is looking at, which this agent was kept out of
}

/**
 * Gives an agent its tab before its task starts, so the task can say where
 * the agent is. `userTabId` is the tab the user was looking at when they sent
 * the task. Returns the agent's tab id, and that user's tab when another
 * agent already had it and this one was given a tab of its own.
 */
export async function settleRunContext(ctx, userTabId) {
  const keptOutOf = await ensureTab(ctx, userTabId);
  return { tabId: ctx.tabId, keptOutOf };
}

async function run(call) {
  if (!tools.some((tool) => tool.name === call.name)) {
    return { ok: false, text: `Unknown tool "${call.name}".` };
  }
  const ctx = (call.run && runContexts.get(String(call.run))) || (await outsideContext(call.client));
  try {
    if (ctx.client) await wakeOutside(ctx);
    const verdict = approvalGate ? await approvalGate({ name: call.name, input: call.input || {}, owner: ctx.owner, client: ctx.client }) : true;
    if (verdict !== true) return { ok: false, text: String(verdict) };
    await ensureTab(ctx);
    const { config } = await chrome.storage.local.get('config');
    ctx.cdpMode = config?.cdpMode || 'off';
    const { text, imageDataUrl } = await executeTool(call.name, call.input || {}, ctx);
    return { ok: true, text: String(text ?? ''), ...(imageDataUrl ? { imageDataUrl } : {}) };
  } catch (error) {
    return { ok: false, text: String(error?.message || error) };
  } finally {
    if (ctx.client) restOutside(ctx);
  }
}

/**
 * Tells the connector this browser is leaving, so another can take over at
 * once. Sent whatever this worker remembers: it may have been restarted since
 * it connected. Nothing happens if this browser is not the one being driven.
 */
async function leave() {
  const { port } = await readSettings();
  await post(port, '/bye', {}, 3000).catch(() => {});
}

async function loop() {
  if (looping) return;
  looping = true;
  let announce = true;
  let hostTried = false;
  try {
    for (;;) {
      const { enabled, port } = await readSettings();
      if (!enabled) {
        await leave(); // a request that was already on its way may have signed this browser back in
        break;
      }
      await chrome.runtime.getPlatformInfo(); // keeps the worker awake while connected

      let reply;
      try {
        reply = await post(port, '/poll', announce ? { tools } : {}, 30000);
      } catch (error) {
        // Either the connector is not running, or it is driving another
        // browser. The alarm tries again later.
        // A connector that just restarted itself is back within seconds; do
        // not wait for the half-minute alarm.
        if (connected === true && !(error instanceof OtherBrowserError)) for (const wait of [1500, 4000, 9000]) setTimeout(loop, wait);
        await setStatus(false, error instanceof OtherBrowserError ? 'other-browser' : null);
        // Not running: have Chrome start it, if the person installed the
        // helper for that. Without it this is over at once and nothing changes.
        if (!(error instanceof OtherBrowserError) && !hostTried) {
          hostTried = true;
          const byPerson = asked;
          asked = false;
          if (await startThroughHost(port, { asked: byPerson })) {
            announce = true;
            continue;
          }
        }
        break;
      }
      await setStatus(true);
      announce = reply.needTools === true;
      if (reply.build) await noteBuild(reply.build);
      await noteLinks(reply);
      if (reply.call) {
        const outcome = await run(reply.call);
        await post(port, '/result', { id: reply.call.id, ...outcome }, 30000).catch(() => {});
      }
    }
  } finally {
    looping = false;
  }
}

// ---------------------------------------------- reloading after an update

// The connector says where it lives on this computer and which agent apps have
// called in. Kept so Settings can write each app's exact set-up line and show
// which are connected, also while the connector is off.
const LINKS_KEY = 'connectorLinks';
let linksSeen = '';
async function noteLinks(reply) {
  if (!reply.paths && !Array.isArray(reply.clients)) return;
  const seen = JSON.stringify([reply.paths, reply.clients]);
  if (seen === linksSeen) return;
  linksSeen = seen;
  const stored = (await chrome.storage.local.get(LINKS_KEY))[LINKS_KEY] || {};
  const clients = { ...(stored.clients || {}) };
  for (const client of reply.clients || []) {
    if (client && typeof client.name === 'string') clients[client.name] = { name: client.name, version: String(client.version || ''), at: Number(client.at) || Date.now() };
  }
  const paths = reply.paths && typeof reply.paths.server === 'string' ? { node: String(reply.paths.node || 'node'), server: reply.paths.server } : stored.paths;
  await chrome.storage.local.set({ [LINKS_KEY]: { ...(paths ? { paths } : {}), clients } });
}

// The connector says which build of the extension's files is on disk. The
// first answer after this copy loaded is taken as "what I am"; a different
// one later means the files changed, so the extension reloads itself, once no
// agent is working. Session storage is emptied by a reload, which is what
// makes the next answer the new baseline.
const BUILD_KEY = 'oa.build';
const REOPEN_KEY = 'reload.tabs';
let mayReload = () => true;
let reloading = false;

async function noteBuild(build) {
  if (reloading) return;
  const known = (await chrome.storage.session.get(BUILD_KEY))[BUILD_KEY];
  if (!known) return chrome.storage.session.set({ [BUILD_KEY]: build });
  if (known === build || !mayReload()) return;
  reloading = true;
  // A reload closes the extension's own tabs (apps, the builder, the home
  // page). Remember them, and open them again afterwards.
  const own = chrome.runtime.getURL('');
  const tabs = (await chrome.tabs.query({})).filter((t) => t.url?.startsWith(own) && !t.url.includes('/panel/mic.html'));
  await chrome.storage.local.set({ [REOPEN_KEY]: { at: Date.now(), tabs: tabs.map((t) => ({ url: t.url, active: t.active, windowId: t.windowId, index: t.index })) } });
  await leave().catch(() => {});
  chrome.runtime.reload();
}

/** Opens again the extension tabs a self-reload closed. */
export async function reopenAfterReload() {
  const saved = (await chrome.storage.local.get(REOPEN_KEY))[REOPEN_KEY];
  if (!saved) return;
  await chrome.storage.local.remove(REOPEN_KEY);
  if (Date.now() - saved.at > 60000) return; // too old to be from this reload
  for (const tab of saved.tabs ?? []) {
    await chrome.tabs.create({ url: tab.url, active: tab.active === true, windowId: tab.windowId, index: tab.index }).catch(() => chrome.tabs.create({ url: tab.url, active: false }).catch(() => {}));
  }
}

async function sync() {
  const { enabled } = await readSettings();
  if (enabled) {
    await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
    loop();
  } else {
    await chrome.alarms.clear(ALARM);
    await leave();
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
  if (connected !== true) {
    reason = null; // ask afresh rather than trust an old answer
    asked = true;
  }
  loop();
  let deadline = Date.now() + waitMs;
  while (connected !== true && reason !== 'other-browser' && Date.now() < deadline) {
    if (hostStarting()) deadline = Date.now() + waitMs; // Chrome is starting it: give it the time it needs
    await new Promise((r) => setTimeout(r, 150));
  }
  asked = false;
  if (connected === true) return 'connected';
  return reason === 'other-browser' ? 'other-browser' : 'unreachable';
}

export function startConnector({ canReload } = {}) {
  if (canReload) mayReload = canReload;
  reopenAfterReload().catch(() => {});
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) loop();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[SETTINGS_KEY]) return;
    const turnedOn = changes[SETTINGS_KEY].newValue?.enabled === true && changes[SETTINGS_KEY].oldValue?.enabled !== true;
    (turnedOn ? releaseHold() : Promise.resolve()).finally(sync);
  });
  // Settings asks how the connector was started, and has the Start and Stop
  // buttons. Only the panel's own page may; a site's page never gets here.
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== 'oa-host' || !sender.url?.startsWith(chrome.runtime.getURL('panel/'))) return undefined;
    (async () => {
      const { port } = await readSettings();
      if (msg.want === 'look') await lookAtHost(port);
      if (msg.want === 'stop') await stopThroughHost(port);
      if (msg.want === 'start' && (await startThroughHost(port, { asked: true }))) loop();
    })().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  });
  sync();
}
