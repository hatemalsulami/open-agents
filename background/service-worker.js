// Service worker: owns every agent session, runs them (in parallel), drives
// routines, and talks to the side panel over a long-lived port.

import { createProvider, DEFAULT_CONFIG, configProblem, PROVIDER_INFO } from '../providers/index.js';
import { localBridge, voiceRequest } from './local-host.js';
import { createScope, describeScopeForModel } from './scope.js';
import { AgentRun } from './agent.js';
import { clearPageActivity, executeTool, pictureOfTab, runJob } from './tools.js';
import * as jobs from '../dist/jobs/index.js';
import * as cdp from './cdp.js';
import { pinnedContext, hasKnowledge, listKnowledge, addDoc, updateDoc, deleteDoc } from './knowledge.js';
import { record, buildReport, clearDiagnostics, entryCount } from './diagnostics.js';
import { Session } from './session.js';
import { stringsFor } from '../ui/i18n.js';
import { createRunContext, dropRunContext, setApprovalGate, setOutsideAgent, settleRunContext, startConnector, tidyBlankTab } from './connector.js';
import { isTaken, lastTabOf, ownTab, renameGroup, restoreTabs, runEnded, runStarted, showTabs, watchTabs } from './tab-owners.js';
import { numberedName } from '../dist/tabs/index.js';
import { appName } from '../panel/connect.js';
import { createConnectorGate } from './connector-approval.js';
import { runWithClaudeCode, warmClaudeCode } from './harness.js';
import { connectorRequest } from './connector.js';
import { changeMemory, startingNotes } from './site-memory.js';
import { BOOST_KEYS, appIdFromAlarm, applyBoostScripts, isApproved as appIsApproved, listApps as listSavedApps, getApp as getSavedApp, nextRefresh, refreshAlarmName, refreshAppSources, REFRESH_ALARM, syncActiveBoosts } from '../dist/apps/index.js';
import { createChromeStore as createBoostStore } from '../dist/adapters/index.js';
import { addRun, annotateRun, clearRuns, eventsToKeep, exportLog, listRuns, summarizeRun } from '../dist/log/index.js';
import {
  getRoutines, saveRoutine, deleteRoutine, recordRun,
  scheduleRoutine, rescheduleAll, routineIdFromAlarm,
} from './routines.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
startConnector({ canReload: () => ![...sessions.values()].some((s) => s.status === 'running') });

/** @type {Map<string, Session>} */
const sessions = new Map();
let sessionsCreated = 0;
// Every place the panel is open: the side panel, a builder tab, the classic panel.
const panelPorts = new Set();
watchTabs({ sessions: () => [...sessions.values()], changed: () => broadcastSessions() });

async function loadConfig() {
  const { config } = await chrome.storage.local.get('config');
  const merged = { ...DEFAULT_CONFIG, ...(config || {}) };
  // The worker has no navigator.language worth trusting, so the panel records
  // the language it actually resolved and the agent replies in it.
  merged.resolvedLanguage = merged.resolvedLanguage || 'en';
  // Knowledge lives outside config but the agent reads it as part of its setup.
  merged.hasKnowledge = await hasKnowledge();
  merged.pinnedKnowledge = await pinnedContext();
  return merged;
}

function send(message) {
  try {
    for (const port of panelPorts) {
      try {
        port.postMessage(message);
      } catch {
        panelPorts.delete(port); // that panel closed; agents keep running
      }
    }
  } catch {
    // agents keep running
  }
}

function broadcastSessions() {
  const summaries = [...sessions.values()].map((s) => s.summary());
  send({ type: 'sessions', sessions: summaries });
  // The board renders from the same summaries, so keep it live for free.
  send({ type: 'board_live', sessions: summaries });
}

function emitTo(session, event) {
  const entry = session.addEvent(event);
  send({ type: 'event', sessionId: session.id, event: entry });
  widgetNotify(session, event);
  if (event.kind !== 'assistant_delta') saveSessionsSoon();
}

function setStatus(session, status) {
  session.status = status;
  broadcastSessions();
  saveSessionsSoon();
}

// ------------------------------------------------- conversations that last

// Conversations live in this worker's memory, which is wiped whenever the
// extension is reloaded or updated, or Chrome puts the worker to sleep. They
// are written to the extension's storage as they change and read back at
// start, so a restart costs nothing but whatever was running at the time.
const SESSIONS_KEY = 'sessions.saved';
const SESSIONS_MAX = 20;
const logStore = createBoostStore();
let saveTimer = null;

function saveSessionsSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    // An agent app outside has no conversation here: it is kept only while it has tabs, or something was approved.
    const worthKeeping = (session) => !session.client || session.ownedTabs.size > 0 || session.events.some((event) => event.kind === 'approval_request');
    const stored = [...sessions.values()].filter(worthKeeping).slice(-SESSIONS_MAX).map((session) => session.toStored(eventsToKeep));
    chrome.storage.local.set({ [SESSIONS_KEY]: stored }).catch((error) => record('save-sessions-error', { message: error?.message }));
  }, 800);
}

const sessionsRestored = (async () => {
  const { [SESSIONS_KEY]: stored, config } = await chrome.storage.local.get([SESSIONS_KEY, 'config']);
  if (!Array.isArray(stored)) return;
  const arabic = (config?.resolvedLanguage || config?.language) === 'ar';
  for (const entry of stored) {
    if (!entry?.id || sessions.has(entry.id)) continue;
    const session = Session.fromStored(entry, sessionsCreated++);
    if (session.wasInterrupted) {
      session.addEvent({
        kind: 'system',
        text: arabic
          ? 'الإضافة أعادت التشغيل وهذا الوكيل كان يشتغل، فتوقف. أرسل رسالة عشان يكمل.'
          : 'The extension restarted while this agent was working, so it stopped. Send a message to continue.',
      });
    }
    sessions.set(session.id, session);
  }
  await restoreTabs();
})().catch((error) => record('restore-sessions-error', { message: error?.message }));

// ------------------------------------------- approval for connector calls

// A call that arrives through the connector belongs to the session whose
// Claude Code task made it, or to an agent app the user is typing in directly
// (a terminal), which gets a session of its own the first time it opens a tab
// or needs an approval. One for each app that is connected.
const findOutside = (client) => [...sessions.values()].find((session) => session.client === client.id) ?? null;

function sessionForOutside(client) {
  const known = findOutside(client);
  if (known) return known;
  const others = [...sessions.values()].filter((session) => session.client).map((session) => session.title);
  const session = createSession(numberedName(appName(client.name) || 'Claude Code', others));
  session.autoTitled = true;
  session.client = client.id;
  return session;
}

setOutsideAgent({
  find: async (client) => {
    await sessionsRestored;
    return findOutside(client);
  },
  open: async (client, tabId) => {
    await sessionsRestored;
    const session = sessionForOutside(client);
    if (!session.events.length) {
      const { strings } = stringsFor((await loadConfig()).resolvedLanguage, ['tabs.outside']);
      emitTo(session, { kind: 'system', text: strings['tabs.outside'].replaceAll('$1', () => session.title) });
    }
    await ownTab(session, tabId);
    return session;
  },
});

function sessionForConnectorCall(owner, client) {
  if (owner && sessions.has(owner.id)) return owner;
  const session = sessionForOutside(client ?? { id: 'shared', name: '' });
  send({ type: 'session_snapshot', session: session.snapshot(), focus: true });
  return session;
}

setApprovalGate(
  createConnectorGate({
    approvalMode: async () => (await chrome.storage.local.get('config')).config?.approvalMode ?? DEFAULT_CONFIG.approvalMode,
    panelOpen: () => panelPorts.size > 0,
    ask: ({ owner, client, ...call }) => {
      const session = sessionForConnectorCall(owner, client);
      emitTo(session, { kind: 'approval_request', call });
      setStatus(session, 'waiting');
      return {
        answer: new Promise((resolve) => {
          session.approvalResolver = resolve;
        }),
        close: () => {
          session.approvalResolver = null;
          emitTo(session, { kind: 'approval_closed' });
          if (session.status === 'waiting') setStatus(session, session.run ? 'running' : 'idle');
        },
      };
    },
  })
);

/** The page as the agent would read it, cut short so a spoken command is answered quickly. */
async function pageForVoice(context) {
  try {
    const { text } = await executeTool('read_page', {}, { ...context, limits: { pageChars: 7000 } });
    return `[The page now]\n${text}`;
  } catch (error) {
    return `[The page could not be read: ${error?.message || error}. Navigate somewhere, or read it yourself.]`;
  }
}

// Said to the built-in agent with each request; Claude Code has the same two
// sentences in its own brief (connector/server.mjs).
const MEMORY_READ_BRIEF = 'When you are given "What you learned here before" about a site, read those notes first and skip probing the page for whatever they cover.';
const MEMORY_SAVE_BRIEF =
  'After a job that needed probing (finding a page, a selector or a data address by trial), call remember_site once with what held.';

/** Hands the task to Claude Code on this computer and relays its steps. */
// What a spoken command adds to the task. The person is watching and wants it
// done now, so the agent is handed the page it would otherwise have to read,
// and told to act in a single step.
const WIDGET_BRIEF =
  'This was typed into the OpenAgent box on the page by the user, who is watching the page and wants it done at once. ' +
  'The page they are looking at is given below with a [ref] for everything that can be clicked or typed in: do NOT call read_page first. ' +
  'Do it in as few tool calls as you can: use batch for several steps on this page, navigate when they name another site, and carry on across pages until the whole job is done. ' +
  'What you type into the page is the user\'s own words in their language: never translate a search or a message. ' +
  'The small OpenAgent box in the corner of the page is where they typed; it is not part of the site. ' +
  'Then answer in one or two short sentences, in the language they wrote in, saying what you did or what you found. No markdown. ' +
  'Still ask before anything that posts, buys, sends or deletes.';

const VOICE_BRIEF =
  'This was SPOKEN by the user, who is watching the page and wants it done at once. ' +
  'The page they are looking at is given below with a [ref] for everything that can be clicked or typed in: do NOT call read_page first. ' +
  'Do what they asked in ONE tool call: use batch for several steps, e.g. {"actions":[{"tool":"type_text","input":{"ref":"ref7","text":"…","press_enter":true}}]}, or navigate when they name a site. ' +
  'Speech recognition makes mistakes: read the words for what was most likely meant. ' +
  'What you type into the page is the user\'s own words in the language they spoke: never translate a search or a message. ' +
  'Then answer in ONE short sentence, in the language they spoke, saying what you did. No lists, no markdown, no questions unless you truly cannot tell what they want. ' +
  'Still ask before anything that posts, buys, sends or deletes.';

/** Hands the task to Claude Code on this computer and relays its steps. */
async function runHarnessTask(session, text, userTabId, { voice = false, quick = false, widget = false, ownTab: alone = false } = {}) {
  // Spoken, or typed into the box on the page: about the page in front of the person, and wanted at once.
  const instant = voice || widget;
  setStatus(session, 'running');
  // The agent keeps its tab from one message to the next, and never shares it.
  session.connectorContext ??= placeFor(session);
  // A spoken command is about the page in front of the person, whichever tab the agent used last.
  if (instant && userTabId != null) session.connectorContext.tabId = null;
  // One task of a list works in a tab of its own, never the one the person is using.
  if (alone) session.connectorContext.ownTab = true;
  // Telling the agent where it is saves it a wasted step, and tells it what
  // "this page" means when it was given a tab of its own.
  const { tabId, keptOutOf } = await settleRunContext(session.connectorContext, userTabId);
  const learned = await startingNotes(session.connectorContext, tabId);
  const situated =
    `${text}\n\n[Browser context: ${await describeStartingTab(tabId)}` +
    keptOutNote(keptOutOf) +
    ']' +
    (learned ? `\n\n${learned}` : '') +
    (instant ? `\n\n[${widget ? WIDGET_BRIEF : VOICE_BRIEF}]\n\n${await pageForVoice(session.connectorContext)}` : '');
  const run = runWithClaudeCode({
    fast: instant,
    quick: quick && !instant,
    prompt: situated,
    resume: session.harnessConversation,
    context: session.connectorContext,
    onEvent: (event) => {
      if (event.kind === 'usage') {
        session.usage = {
          input: session.usage.input + event.usage.input + event.usage.cached,
          output: session.usage.output + event.usage.output,
          calls: session.usage.calls + (event.usage.turns || 1),
        };
      }
      trackActivity(session, event);
      emitTo(session, event);
    },
  });
  beginRun(session, { stop: () => run.stop() });
  try {
    const { conversation, stopped } = await run.done;
    if (conversation) session.harnessConversation = conversation;
    const failed = session.events.at(-1)?.kind === 'error';
    setStatus(session, failed ? 'error' : 'idle');
    if (!failed) emitTo(session, { kind: 'done', stopped });
  } finally {
    session.run = null;
  }
}

function createSession(title) {
  const session = new Session({ title, colorIndex: sessionsCreated++ });
  sessions.set(session.id, session);
  broadcastSessions();
  saveSessionsSoon();
  return session;
}

// ---------------------------------------------------------------- tab groups
// Which tabs are an agent's, and their group, is kept in tab-owners.js.

/** Where a conversation's agent works. `own` marks a tab opened to work in, not one opened to read a source and closed again. */
function placeFor(session) {
  const place = createRunContext({
    owner: session,
    session: () => session,
    onTabOpened: async (tabId, options) => {
      if (options?.own) await ownTab(session, tabId);
    },
  });
  place.tabId = lastTabOf(session); // set again after Chrome put this worker to sleep
  return place;
}

/** What the agent is told when it was kept out of the tab the person is looking at. */
const keptOutNote = (tab) =>
  tab?.url && tab.url !== 'about:blank'
    ? `. The user is looking at "${(tab.title || '').slice(0, 80)}" at ${tab.url}, where another agent is already working, ` +
      'so you have a tab of your own. If the task is about the page the user is looking at, open that address in your tab.'
    : '';

// -------------------------------------------------------------------- runner

/**
 * Stops what a conversation is doing. While its tab is still being made ready
 * there is no run to stop yet: the wish is kept, and beginRun carries it out.
 */
function stopRun(session) {
  session.stopAsked = true;
  session.run?.stop();
  session.approvalResolver?.(false);
}

function beginRun(session, run) {
  session.run = run;
  if (session.stopAsked) run.stop();
}

/**
 * Runs one request and writes its record in the build log: what was asked,
 * what the agent did, how long each step took and how it ended.
 */
async function runTask(session, text, options = {}) {
  if (session.run) return runTaskUnlogged(session, text, options);
  session.stopAsked = false;
  const from = session.events.length;
  const startedAt = Date.now();
  runStarted(session);
  try {
    return await runTaskUnlogged(session, text, options);
  } finally {
    runEnded(session);
    try {
      const config = await loadConfig();
      const run = summarizeRun(session.events.slice(from), {
        id: `r${startedAt.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        sessionId: session.id,
        provider: config.provider || '',
        voice: options.voice === true,
        quick: options.quick === true,
        startedAt,
        endedAt: Date.now(),
      });
      await addRun(logStore, run);
      // The panel offers a verdict and a note on the run it has just seen.
      emitTo(session, { kind: 'run_logged', runId: run.id, durationMs: run.durationMs });
    } catch (error) {
      record('build-log-error', { message: error?.message });
    }
  }
}

async function runTaskUnlogged(session, text, { tabId, notifyOnDone = false, mentions = [], restrictOrigins = false, voice = false, quick = false, widget = false, ownTab: alone = false } = {}) {
  if (session.run) {
    emitTo(session, { kind: 'error', text: 'This agent is already working. Stop it first.' });
    return;
  }

  session.maybeAutoTitle(text);
  emitTo(session, { kind: 'user', text });

  let config, provider;
  try {
    config = await loadConfig();
    // An agent app on this computer runs the whole task itself.
    if (PROVIDER_INFO[config.provider]?.isHarness) return await runHarnessTask(session, text, tabId, { voice, quick, widget, ownTab: alone });
    provider = createProvider(config, { localBridge });
  } catch (err) {
    record('setup-error', { session: session.title, message: err.message });
    emitTo(session, { kind: 'error', text: err.message, needsSetup: true });
    setStatus(session, 'error');
    return;
  }

  // Mentioned tabs define both the starting point and the boundary.
  const scope = createScope({ tabs: mentions, restrictOrigins });
  session.scope = scope;

  // Every agent needs a tab it can safely drive: the one it had, the one the
  // person sent this from, or a fresh one when another agent is working there.
  const place = placeFor(session);
  place.tabId = mentions.length ? mentions[0].tabId : tabId ? null : session.tabId ?? place.tabId;
  if (mentions.length) place.startedOn.add(place.tabId);
  else if (isTaken(place, place.tabId)) place.tabId = null; // another agent was started there since the last message
  place.ownTab = alone || !tabId;
  const { tabId: settled, keptOutOf } = await settleRunContext(place, tabId);
  session.tabId = settled;

  // Telling the model where it is up front saves it a wasted orientation step.
  const situated =
    `${text}\n\n[Browser context: ${await describeStartingTab(session.tabId)}${keptOutNote(keptOutOf)}]` +
    describeScopeForModel(scope);
  setStatus(session, 'running');

  const run = new AgentRun({
    provider,
    config,
    session,
    emit: (event) => {
      if (event.kind === 'approval_request') setStatus(session, 'waiting');
      else if (session.status === 'waiting') setStatus(session, 'running');
      trackActivity(session, event);
      if (event.kind === 'tool' && event.state === 'error') {
        record('tool-error', {
          session: session.title,
          tool: event.name,
          input: event.input,
          message: event.summary,
        });
      }
      emitTo(session, event);
    },
    requestApproval: () =>
      new Promise((resolve) => {
        session.approvalResolver = resolve;
      }),
    onTabOpened: place.onTabOpened,
    place,
    scope,
    onTrusted: () =>
      emitTo(session, {
        kind: 'system',
        text: 'Precise input mode is active on this site — Chrome shows a debugging banner while the agent works. Click "Cancel" on it any time to stop.',
      }),
  });
  beginRun(session, run);

  try {
    const learned = await startingNotes(run.ctx, session.tabId);
    // A small model is given fewer tools, and saving notes is not one of them.
    const brief = provider.preferCompactTools ? MEMORY_READ_BRIEF : `${MEMORY_READ_BRIEF} ${MEMORY_SAVE_BRIEF}`;
    session.messages.push({ role: 'user', content: [{ type: 'text', text: `${situated}${learned ? `\n\n${learned}` : ''}\n\n[${brief}]` }] });
    await run.run();
    setStatus(session, 'idle');
    emitTo(session, { kind: 'done', stopped: run.stopped });
    if (notifyOnDone) {
      const last = [...session.events].reverse().find((e) => e.kind === 'assistant');
      notify(session.title, last?.text || 'Finished.');
    }
  } catch (err) {
    const message = err?.message || String(err);
    record('run-error', {
      session: session.title,
      provider: config.provider,
      model: config.providers?.[config.provider]?.model,
      message,
      stack: err?.stack,
    });
    emitTo(session, { kind: 'error', text: message, needsSetup: /API key|model|provider/i.test(message) });
    setStatus(session, 'error');
    // Keep history valid: drop a dangling assistant tool_use turn with no results.
    const last = session.messages[session.messages.length - 1];
    if (last?.role === 'assistant' && last.content.some((b) => b.type === 'tool_use')) session.messages.pop();
    if (notifyOnDone) notify(`${session.title} — failed`, message);
  } finally {
    session.run = null;
    session.approvalResolver = null;
    session.endedAt = new Date().toISOString();
    session.setActivity({ action: '', step: 0, maxSteps: 0 });
    if (session.tabId) clearPageActivity(session.tabId);
    // The tab stays the agent's for the next message, but others may be started on it now.
    dropRunContext(place);
    await tidyBlankTab(place);
    session.tabId = place.tabId;
    // Persist a compact record so the board's History survives a worker restart.
    archiveSession(session).then(() => broadcastSessions());
    // Once nothing is running, drop every debugging banner in one go.
    if (![...sessions.values()].some((s) => s.run)) cdp.detachAll();
  }
}

// Translates the agent's event stream into a one-line "what it's doing now"
// plus the page it's on, for the live board. Best-effort and cheap.
const TOOL_VERBS = {
  navigate: 'Opening a page', read_page: 'Reading the page', get_page_text: 'Reading the page',
  find: 'Looking for something', read_section: 'Reading a section', extract_links: 'Collecting links',
  click: 'Clicking', type_text: 'Typing', select_option: 'Choosing an option', scroll: 'Scrolling',
  press_key: 'Pressing a key', screenshot: 'Taking a screenshot', wait: 'Waiting',
  open_tab: 'Opening a tab', switch_tab: 'Switching tabs', list_tabs: 'Listing tabs',
  search_knowledge: 'Checking your notes', batch: 'Running a batch of actions',
};

function trackActivity(session, event) {
  if (event.kind === 'status') {
    session.setActivity({
      action: event.status === 'planning' ? 'Planning the steps' : 'Thinking',
      step: event.step,
      maxSteps: event.maxSteps,
    });
    refreshBoard(session);
  } else if (event.kind === 'tool' && event.state === 'running') {
    // A navigate/summary line carries the URL the agent moved to.
    const url = event.input?.url && /^https?:/i.test(event.input.url) ? event.input.url : session.activity.url;
    session.setActivity({ action: TOOL_VERBS[event.name] || event.name, url });
    refreshBoard(session);
  } else if (event.kind === 'tool' && event.summary?.startsWith('Now on:')) {
    // describeTab results look like: Now on: "Title" — https://…
    const match = /Now on: "([^"]*)" — (\S+)/.exec(event.summary);
    if (match) session.setActivity({ page: match[1], url: match[2] });
  }
}

// The board only needs summaries, and refreshing it must never block the run.
function refreshBoard(session) {
  syncSessionPage(session);
  broadcastSessions();
}

// Pulls the current tab's real title/url so the board shows the live page even
// when the last tool didn't report it.
async function syncSessionPage(session) {
  if (!session.tabId) return;
  try {
    const tab = await chrome.tabs.get(session.tabId);
    if (tab && /^https?:/i.test(tab.url || '')) {
      session.setActivity({ page: tab.title || session.activity.page, url: tab.url });
    }
  } catch {
    // tab gone; leave the last known page
  }
}

// ------------------------------------------------------------------- history

const HISTORY_KEY = 'sessionHistory';
const HISTORY_MAX = 100;

async function archiveSession(session) {
  const { [HISTORY_KEY]: existing } = await chrome.storage.local.get(HISTORY_KEY);
  const history = Array.isArray(existing) ? existing : [];
  const first = session.events.find((e) => e.kind === 'user');
  history.unshift({
    id: session.id,
    title: session.title,
    color: session.color,
    status: session.status,
    createdAt: session.createdAt,
    endedAt: session.endedAt,
    usage: session.usage,
    toolCount: session.events.filter((e) => e.kind === 'tool' && e.state !== 'running').length,
    firstTask: first?.text?.slice(0, 200) || '',
    lastMessage: [...session.events].reverse().find((e) => e.kind === 'assistant')?.text?.slice(0, 400) || '',
    lastUrl: session.activity.url || '',
  });
  await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, HISTORY_MAX) });
}

async function getHistory() {
  const { [HISTORY_KEY]: history } = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(history) ? history : [];
}

async function describeStartingTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url || tab.url === 'about:blank') {
      return 'you are on a new empty tab — navigate somewhere to begin';
    }
    return `your current tab is "${(tab.title || '').slice(0, 80)}" at ${tab.url}`;
  } catch {
    return 'no tab information available';
  }
}

function notify(title, message) {
  try {
    chrome.notifications?.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: `OpenAgent — ${title}`.slice(0, 60),
      message: (message || '').slice(0, 250),
    });
  } catch {
    // notifications are best-effort
  }
}

// ------------------------------------------------------------------ routines

chrome.tabs.onRemoved.addListener((tabId) => cdp.detach(tabId));

// ---------------------------------------------------------------- the task list
// Several tasks given at once: each is a conversation of its own in a tab of
// its own, a few at a time, the rest waiting their turn.
const TASK_LIMIT = 3;
const taskQueue = [];
const tasksRunning = new Set();

function pumpTasks() {
  while (tasksRunning.size < TASK_LIMIT && taskQueue.length) {
    const next = taskQueue.shift();
    const session = sessions.get(next.sessionId);
    if (!session || session.task?.state !== 'queued') continue;
    session.task.state = 'started';
    tasksRunning.add(session.id);
    runTask(session, next.text, { ownTab: true, quick: next.quick })
      .catch((error) => emitTo(session, { kind: 'error', text: String(error?.message || error) }))
      .finally(() => {
        tasksRunning.delete(session.id);
        const last = [...session.events].reverse().find((event) => event.kind === 'done' || event.kind === 'error');
        if (session.task) session.task.state = last?.kind === 'done' && last.stopped ? 'stopped' : 'finished';
        saveSessionsSoon();
        pumpTasks();
      });
  }
  broadcastSessions();
}

function startTasks(texts, quick) {
  const list = `l${Date.now().toString(36)}`;
  for (const text of texts.slice(0, 20)) {
    const clean = String(text || '').trim();
    if (!clean) continue;
    const session = createSession('New agent');
    session.maybeAutoTitle(clean);
    session.task = { list, text: clean.slice(0, 300), state: 'queued' };
    taskQueue.push({ sessionId: session.id, text: clean, quick });
  }
  pumpTasks();
}

/** Stops one task, or all of them: a waiting one is skipped, a working one is stopped. */
function stopTasks(sessionId) {
  for (const session of sessions.values()) {
    if (!session.task || (sessionId && session.id !== sessionId)) continue;
    if (session.task.state === 'queued') session.task.state = 'stopped';
    else if (session.task.state === 'started') stopRun(session);
  }
  saveSessionsSoon();
  broadcastSessions();
}

/** Takes finished tasks off the board. Their conversations stay. */
function clearTasks() {
  for (const session of sessions.values()) {
    if (session.task && session.task.state !== 'queued' && session.task.state !== 'started') session.task = null;
  }
  saveSessionsSoon();
  broadcastSessions();
}

// ---------------------------------------------------------------- the button on every site
// content/widget.js draws it; this runs what is typed there and sends back
// only that request's progress. A page never sees another conversation.
const WIDGET_KEYS = ['open', 'close', 'placeholder', 'send', 'stop', 'panel', 'hideHere', 'starting', 'working', 'step.open', 'step.click', 'step.type', 'step.read', 'step.act', 'stopped', 'needsPanel', 'fabTitle', 'act.ask', 'act.pick', 'act.summarize', 'act.micOff', 'act.micOn', 'act.summarizePrompt', 'voice.listening', 'voice.muted', 'voice.lang', 'voice.mic', 'voice.did.scroll', 'voice.did.back', 'voice.did.forward', 'voice.did.reload', 'voice.nothing', 'voice.needsMic', 'voice.failed', 'voice.offline'].map((key) => `widget.${key}`);
const WIDGET_STEPS = { navigate: 'open', open_tab: 'open', switch_tab: 'open', open_app: 'open', click: 'click', type_text: 'type', press_key: 'type', read_page: 'read', get_page_text: 'read', find: 'read', screenshot: 'read', query_dom: 'read', batch: 'act' };
const idleWidget = () => ({ running: false, step: '', say: '', error: '', asked: '' });
/** tabId → { sessionId, port, state, strings } */
const widgetTabs = new Map();
const widgetOf = (tabId) => widgetTabs.get(tabId) ?? widgetTabs.set(tabId, { sessionId: null, port: null, state: idleWidget(), strings: {} }).get(tabId);
const widgetPost = (entry) => {
  try {
    entry.port?.postMessage({ type: 'state', state: entry.state });
  } catch {
    entry.port = null;
  }
};

function widgetNotify(session, event) {
  for (const entry of widgetTabs.values()) {
    if (entry.sessionId !== session.id) continue;
    const state = entry.state;
    const say = (key) => entry.strings[`widget.${key}`] || '';
    if (event.kind === 'tool' && event.state === 'running') {
      const name = String(event.name || '').replace(/^mcp__openagent__/, '');
      state.step = say(WIDGET_STEPS[name] ? `step.${WIDGET_STEPS[name]}` : 'working');
    } else if (event.kind === 'assistant' && event.text) {
      state.say = event.text;
    } else if (event.kind === 'approval_request') {
      state.step = say('needsPanel');
    } else if (event.kind === 'error') {
      Object.assign(state, { running: false, error: event.text || '' });
    } else if (event.kind === 'done') {
      state.running = false;
      if (event.stopped && !state.say) state.say = say('stopped');
    } else {
      continue;
    }
    widgetPost(entry);
  }
}

chrome.tabs.onRemoved.addListener((tabId) => widgetTabs.delete(tabId));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (tabId == null || sender.frameId !== 0) return;
  if (msg?.type === 'oa-widget-init') {
    loadConfig().then((config) => {
      const entry = widgetOf(tabId);
      const { dir, strings } = stringsFor(config.resolvedLanguage, WIDGET_KEYS);
      entry.strings = strings;
      sendResponse({ dir, strings, state: entry.state, lang: config.resolvedLanguage === 'ar' ? 'ar' : 'en' });
    }).catch(() => sendResponse(null));
    return true;
  }
  // Listening for the button: the hidden page hears, this tab is told what it heard.
  if (msg?.type === 'oa-voice-start') {
    loadConfig().then((config) => {
      const lang = msg.lang === 'ar' || msg.lang === 'en' ? msg.lang : config.resolvedLanguage;
      voiceRequest({ type: 'start', tabId, lang: lang === 'ar' ? 'ar-SA' : 'en-US' });
      // Claude Code is started while the person is still speaking, so their sentence does not wait for it.
      if (PROVIDER_INFO[config.provider]?.isHarness) warmClaudeCode({ resume: sessions.get(widgetTabs.get(tabId)?.sessionId)?.harnessConversation, fast: true });
    }).catch(() => {});
  } else if (msg?.type === 'oa-voice-done' || msg?.type === 'oa-voice-stop') {
    voiceRequest({ type: msg.type === 'oa-voice-done' ? 'done' : 'stop', tabId }).catch(() => {});
  }
  if (msg?.type === 'oa-widget-panel') {
    // The click on the page is what allows the panel to open.
    chrome.sidePanel.open({ tabId }).catch(() => {});
    const session = sessions.get(widgetTabs.get(tabId)?.sessionId);
    if (session) setTimeout(() => send({ type: 'session_snapshot', session: session.snapshot(), focus: true }), 900);
  }
});

// What the hidden page heard goes to the tab that asked.
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.__oaVoice !== true || msg.target !== 'background') return false;
  const { tabId, kind, text, code, listening } = msg;
  chrome.tabs.sendMessage(tabId, { type: 'oa-voice', kind, text, code, listening }, { frameId: 0 }).catch(() => {});
  // The microphone can only be allowed on a page of the extension's own.
  if (kind === 'error' && (code === 'not-allowed' || code === 'service-not-allowed')) {
    const url = chrome.runtime.getURL('panel/mic.html');
    // Opened once: it does not take the person away from the page again on every try.
    chrome.tabs.query({ url }).then(([open]) => open || chrome.tabs.create({ url })).catch(() => {});
  }
  return false;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((found) => found.length && voiceRequest({ type: 'stop', tabId })).catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'widget') return;
  const tabId = port.sender?.tab?.id;
  if (tabId == null || port.sender.frameId !== 0) return port.disconnect();
  const entry = widgetOf(tabId);
  entry.port = port;
  port.onDisconnect.addListener(() => {
    if (entry.port === port) entry.port = null;
  });
  port.onMessage.addListener(async (msg) => {
    if (msg?.type === 'stop') {
      const asked = sessions.get(entry.sessionId);
      return asked && stopRun(asked);
    }
    // A page that just loaded while its request is still running asks where it has got to.
    if (msg?.type === 'sync') return widgetPost(entry);
    if (msg?.type !== 'ask' || typeof msg.text !== 'string' || !msg.text.trim()) return;
    await sessionsRestored;
    let session = sessions.get(entry.sessionId);
    if (!session || session.run) {
      // One conversation per tab; a new one if that one is busy elsewhere.
      session = createSession('New agent');
      entry.sessionId = session.id;
    }
    entry.state = { ...idleWidget(), running: true, step: entry.strings['widget.starting'] || '', asked: msg.text.trim().slice(0, 400) };
    widgetPost(entry);
    session.maybeAutoTitle(msg.text.trim()); // the person's words, without what is added below for the agent
    // A request about a picked part is a change to the site: it goes to the normal agent with the part's details, not the quick path.
    const pick = readPickDetails(msg.pick);
    if (pick) return runTask(session, pickPrompt(pick, msg.text), { tabId });
    runTask(session, msg.text.trim() + (msg.voice === true ? '\n\n[This was spoken, and your answer will be read out loud: answer in ONE short, natural sentence, no lists, no addresses.]' : ''), { tabId, widget: true });
  });
});

// Pick by clicking (content/picker.js): point at a part of the site. Hiding it
// needs no model: the selector goes into one boost per site, "My changes to
// <site>". Anything else is sent to the agent above, with the part's details.
import { hideOnSite, pickEngine, pickPrompt, pickSite, readPickDetails, unhideOnSite } from '../dist/pick/index.js';
const PICK_KINDS = ['link', 'button', 'image', 'video', 'heading', 'field', 'list', 'item', 'nav', 'table', 'row', 'form', 'header', 'footer', 'text', 'part'];
WIDGET_KEYS.push(...['start', 'hint', 'cancel', 'picked', 'one', 'all', 'hide', 'again', 'what', 'change', 'hidden', 'undo', 'restored', 'failed', 'noSelector', ...PICK_KINDS.map((kind) => `kind.${kind}`)].map((key) => `widget.pick.${key}`));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (tabId == null || sender.frameId !== 0 || typeof msg?.type !== 'string' || !msg.type.startsWith('oa-pick-')) return undefined;
  (async () => {
    // The page gets the selector engine as it is tested (src/pick/engine.ts), in the extension's own world.
    if (msg.type === 'oa-pick-start') {
      await chrome.scripting.executeScript({ target: { tabId }, func: pickEngine, args: [true] });
      return { ok: true };
    }
    const selector = typeof msg.selector === 'string' ? msg.selector.trim() : '';
    const site = pickSite(new URL(sender.url || sender.tab.url).hostname);
    if (!selector || !site) return { ok: false, error: 'Nothing was picked.' };
    const store = createBoostStore();
    if (msg.type === 'oa-pick-hide') {
      const { strings } = stringsFor((await loadConfig()).resolvedLanguage, ['widget.pick.boostName', 'widget.pick.boostAbout']);
      const result = await hideOnSite(store, { site, selector, name: strings['widget.pick.boostName'].replace('$1', site), description: strings['widget.pick.boostAbout'] });
      return result.ok ? result : { ok: false, error: result.errors.join(' ') };
    }
    if (msg.type === 'oa-pick-undo') {
      const result = await unhideOnSite(store, { site, selector });
      return result.ok ? result : { ok: false, error: result.errors.join(' ') };
    }
    return { ok: false, error: 'Unknown request.' };
  })().then(sendResponse, (error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => rescheduleAll());
chrome.runtime.onStartup.addListener(() => rescheduleAll());

chrome.alarms.onAlarm.addListener(async (alarm) => {
  const routineId = routineIdFromAlarm(alarm.name);
  if (!routineId) return;

  const routine = (await getRoutines()).find((r) => r.id === routineId);
  if (!routine || !routine.enabled) return;

  const problem = configProblem(await loadConfig());
  if (problem) {
    notify(routine.name, `Skipped — ${problem}`);
    return;
  }

  const session = createSession(`🕒 ${routine.name}`);
  emitTo(session, { kind: 'system', text: `Routine "${routine.name}" started on schedule.` });

  let tabId = null;
  if (routine.url) {
    const tab = await chrome.tabs.create({ url: routine.url, active: false });
    tabId = tab.id;
    await ownTab(session, tabId);
  }

  await runTask(session, routine.prompt, { tabId, notifyOnDone: true });

  const last = [...session.events].reverse().find((e) => e.kind === 'assistant');
  await recordRun(routine.id, last?.text || '');
  // Non-interval schedules fire once, so arm the next occurrence.
  if (routine.schedule?.type !== 'interval') {
    await scheduleRoutine((await getRoutines()).find((r) => r.id === routine.id) || routine);
  }
  send({ type: 'routines', routines: await getRoutines() });
});

// ------------------------------------------------- local model relay (pages)

// The side panel and options page cannot create offscreen documents, so they
// relay on-device requests (availability, model list, test chat) through here.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.__openAgentLocal !== true || msg.target !== 'background') return false;

  (async () => {
    try {
      const { target, __openAgentLocal, ...payload } = msg;
      sendResponse({ ok: true, result: await localBridge.request(payload) });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true; // async response
});

// --------------------------------------------------------------- panel port

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'panel') return;
  panelPorts.add(port);

  port.onMessage.addListener(async (msg) => {
    const session = msg.sessionId ? sessions.get(msg.sessionId) : null;

    switch (msg.type) {
      case 'hello': {
        await sessionsRestored;
        if (sessions.size === 0) createSession('New agent');
        broadcastSessions();
        send({ type: 'routines', routines: await getRoutines() });
        break;
      }

      case 'create_session': {
        const created = createSession(msg.title);
        send({ type: 'session_snapshot', session: created.snapshot(), focus: true });
        break;
      }

      case 'get_session': {
        if (session) send({ type: 'session_snapshot', session: session.snapshot() });
        break;
      }

      case 'close_session': {
        if (!session) break;
        stopRun(session);
        if (session.connectorContext) dropRunContext(session.connectorContext);
        // Only what the agent opened: the person may have put a tab of theirs in the group.
        if (msg.closeTabs) await chrome.tabs.remove([...session.ownedTabs]).catch(() => {});
        sessions.delete(session.id);
        if (sessions.size === 0) createSession('New agent');
        broadcastSessions();
        saveSessionsSoon();
        break;
      }

      case 'rename_session': {
        if (!session) break;
        session.title = (msg.title || '').trim() || session.title;
        session.autoTitled = true;
        renameGroup(session);
        broadcastSessions();
        saveSessionsSoon();
        break;
      }

      case 'start': {
        if (session) {
          runTask(session, msg.text, {
            tabId: msg.tabId,
            mentions: msg.mentions || [],
            restrictOrigins: !!msg.restrictOrigins,
            voice: msg.voice === true,
            quick: msg.quick === true,
          });
        } else {
          send({ type: 'session_lost', text: msg.text });
        }
        break;
      }

      // The person pressed the mic: have the agent ready by the time they have spoken.
      case 'warm': {
        if (!session || session.run) break;
        loadConfig().then((config) => {
          if (PROVIDER_INFO[config.provider]?.isHarness) warmClaudeCode({ resume: session.harnessConversation, fast: true });
        }).catch(() => {});
        break;
      }

      case 'tasks_start': {
        await sessionsRestored;
        if (Array.isArray(msg.texts)) startTasks(msg.texts, msg.quick === true);
        break;
      }
      case 'tasks_stop': {
        stopTasks(typeof msg.sessionId === 'string' ? msg.sessionId : null);
        break;
      }
      case 'tasks_clear': {
        clearTasks();
        break;
      }

      case 'stop': {
        if (session) stopRun(session);
        break;
      }

      case 'approval': {
        if (!session) break;
        session.approvalResolver?.(!!msg.approved);
        session.approvalResolver = null;
        break;
      }

      case 'log_get':
        send({ type: 'log_info', runs: (await listRuns(logStore)).length });
        break;

      case 'log_export':
        send({
          type: 'log_data',
          payload: await exportLog(logStore, { extensionVersion: chrome.runtime.getManifest().version, provider: (await loadConfig()).provider || '' }),
        });
        break;

      case 'log_clear':
        await clearRuns(logStore);
        send({ type: 'log_info', runs: 0 });
        break;

      case 'log_note':
        await annotateRun(logStore, String(msg.runId || ''), { rating: msg.rating, note: msg.note });
        break;

      case 'export': {
        if (session) send({ type: 'export_data', payload: session.exportPayload() });
        break;
      }

      case 'board_get': {
        // Live snapshot for the board: refresh each running agent's page first.
        await Promise.all([...sessions.values()].filter((s) => s.status === 'running').map(syncSessionPage));
        send({
          type: 'board',
          sessions: [...sessions.values()].map((s) => s.summary()),
          history: await getHistory(),
        });
        break;
      }

      case 'history_clear':
        await chrome.storage.local.set({ [HISTORY_KEY]: [] });
        send({ type: 'board', sessions: [...sessions.values()].map((s) => s.summary()), history: [] });
        break;

      // Opens the agent's tab group and brings its last tab to the front.
      case 'show_tabs': {
        if (session && !(await showTabs(session))) broadcastSessions();
        break;
      }

      case 'focus_tab': {
        const target = msg.sessionId ? sessions.get(msg.sessionId)?.tabId : msg.tabId;
        try {
          const tab = await chrome.tabs.get(target);
          await chrome.windows.update(tab.windowId, { focused: true });
          await chrome.tabs.update(target, { active: true });
        } catch {
          send({ type: 'toast', text: 'That tab is no longer open.', error: true });
        }
        break;
      }

      case 'knowledge_get':
        send({ type: 'knowledge', docs: await listKnowledge(), diagnostics: entryCount() });
        break;

      case 'knowledge_add':
        try {
          await addDoc(msg.doc);
        } catch (err) {
          send({ type: 'toast', text: err.message, error: true, target: 'knowledge' });
        }
        send({ type: 'knowledge', docs: await listKnowledge(), diagnostics: entryCount() });
        break;

      case 'knowledge_update':
        await updateDoc(msg.id, msg.patch || {});
        send({ type: 'knowledge', docs: await listKnowledge(), diagnostics: entryCount() });
        break;

      case 'knowledge_delete':
        await deleteDoc(msg.id);
        send({ type: 'knowledge', docs: await listKnowledge(), diagnostics: entryCount() });
        break;

      case 'bug_report':
        send({
          type: 'bug_report_data',
          markdown: buildReport({
            config: await loadConfig(),
            sessions: [...sessions.values()].map((s) => s.summary()),
            knowledge: await listKnowledge(),
          }),
        });
        break;

      case 'diagnostics_clear':
        clearDiagnostics();
        send({ type: 'knowledge', docs: await listKnowledge(), diagnostics: entryCount() });
        break;

      case 'panel_error':
        record('panel-error', { message: msg.message, stack: msg.stack, url: msg.url });
        break;

      case 'routines_get':
        send({ type: 'routines', routines: await getRoutines() });
        break;

      case 'routine_save':
        try {
          await saveRoutine(msg.routine);
        } catch (err) {
          send({ type: 'toast', text: err.message, error: true });
        }
        send({ type: 'routines', routines: await getRoutines() });
        break;

      case 'routine_delete':
        await deleteRoutine(msg.id);
        send({ type: 'routines', routines: await getRoutines() });
        break;

      case 'routine_run': {
        const routine = (await getRoutines()).find((r) => r.id === msg.id);
        if (!routine) break;
        const manual = createSession(`🕒 ${routine.name}`);
        if (routine.macroSteps) manual.macroSteps = routine.macroSteps;
        send({ type: 'session_snapshot', session: manual.snapshot(), focus: true });
        let tabId = null;
        if (routine.url) {
          tabId = (await chrome.tabs.create({ url: routine.url, active: false })).id;
          await ownTab(manual, tabId);
        }
        runTask(manual, routine.prompt || 'Executing Macro...', { tabId });
        break;
      }
    }
  });

  port.onDisconnect.addListener(() => {
    panelPorts.delete(port);
    if (panelPorts.size) return;
    // Pending approvals can never be answered once the last panel is gone.
    for (const session of sessions.values()) {
      if (session.approvalResolver) {
        session.approvalResolver(false);
        session.approvalResolver = null;
      }
    }
  });
});

// ---------------------------------------------------------------- context menus

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "openagent-summarize",
    title: "Summarize with OpenAgent",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "openagent-explain",
    title: "Explain this with OpenAgent",
    contexts: ["selection"]
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId.startsWith("openagent-")) {
    // Open the side panel if it's not already open
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});

    let prompt = "";
    if (info.menuItemId === "openagent-summarize") {
      prompt = `Please summarize the following text:\n\n"${info.selectionText}"`;
    } else if (info.menuItemId === "openagent-explain") {
      prompt = `Please explain the following text in detail:\n\n"${info.selectionText}"`;
    }
    
    // Create a new session and run the task
    const session = createSession(`Right Click Action`);
    send({ type: 'session_snapshot', session: session.snapshot(), focus: true });
    runTask(session, prompt, { tabId: tab.id });
  }
});

// ---------------------------------------------------------------- iframe bypass (Canvas)

const I_FRAME_BYPASS_RULE_ID = 1;

chrome.runtime.onInstalled.addListener(() => {
  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [I_FRAME_BYPASS_RULE_ID],
    addRules: [{
      id: I_FRAME_BYPASS_RULE_ID,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' }
        ]
      },
      condition: {
        resourceTypes: ['sub_frame'],
        initiatorDomains: [chrome.runtime.id]
      }
    }]
  }).catch(err => console.error("Failed to add DNR rule:", err));
});

// ---------------------------------------------------------------- canvas synthesize
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'SYNTHESIZE_BOARD' && msg.widgets) {
    chrome.sidePanel.open({ windowId: sender.tab?.windowId }).catch(() => {});
    
    // Create a plan for the agent
    let prompt = `I have a dashboard named "${msg.boardName}". Here are the widgets on it:\n`;
    msg.widgets.forEach((w, i) => {
      prompt += `${i + 1}. URL: ${w.url}, Selector: ${w.selector}, Title: ${w.title}\n`;
    });
    prompt += `\nPlease navigate to these pages, extract the text from the specified selectors, and write a comprehensive "Morning Briefing" summary for me based on the live data you find. Use the spawn_agent tool to do it quickly if possible.`;
    
    const session = createSession(`Briefing: ${msg.boardName}`);
    send({ type: 'session_snapshot', session: session.snapshot(), focus: true });
    
    // We run it on the current tab (which is the Canvas tab)
    runTask(session, prompt, { tabId: sender.tab?.id });
    sendResponse({ ok: true });
  }
});

// Boosts are applied by a page script that reads one prepared list; make sure it is there.
syncActiveBoosts(createBoostStore()).catch(() => undefined);
// A boost's script runs only while the boost is on and allowed. Whatever
// changes that (the panel, an agent's tool) is seen here, in one place.
applyBoostScripts().catch(() => undefined);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && BOOST_KEYS.some((key) => key in changes)) applyBoostScripts().catch(() => undefined);
});

// ------------------------------------------------------- apps: sorting by the model
// An app that may sort what it read sends one message here; it goes to the
// person's own Claude Code through the connector, which gives it no tools.
// Only an app's own page (an extension page) can ask.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'oa-app-ask' || typeof msg.prompt !== 'string') return undefined;
  if (!sender.url?.startsWith(chrome.runtime.getURL('apps/host.html'))) return undefined;
  (async () => {
    const reply = await connectorRequest('/agent/ask', { prompt: msg.prompt }, 100000);
    if (typeof reply?.text === 'string') return { ok: true, text: reply.text };
    return { ok: false, text: reply?.error === 'not-a-service' ? 'Sorting needs the connector running: npm run connector' : String(reply?.error || 'The AI could not be reached.') };
  })().then(sendResponse, () => sendResponse({ ok: false, text: 'Sorting needs the connector running: npm run connector' }));
  return true;
});

// ------------------------------------------------------- apps: fresh data on a schedule
// An approved app that names a schedule has its sources read again in the
// background, one alarm per app. It only happens while the browser is open.
async function syncAppRefresh() {
  const store = createBoostStore();
  const wanted = new Map();
  for (const summary of await listSavedApps(store)) {
    if (!summary.refresh || !summary.approved) continue;
    wanted.set(refreshAlarmName(summary.id), summary.refresh);
  }
  for (const alarm of await chrome.alarms.getAll()) {
    if (alarm.name.startsWith(REFRESH_ALARM) && !wanted.has(alarm.name)) await chrome.alarms.clear(alarm.name);
  }
  for (const [name, plan] of wanted) {
    const existing = await chrome.alarms.get(name);
    const period = plan.everyMinutes;
    // Left alone when it is already set the same way, so a restart does not push it back.
    if (existing && (existing.periodInMinutes ?? 0) === (period ?? 0) && (period || Math.abs(existing.scheduledTime - nextRefresh(plan, new Date())) < 60000)) continue;
    await chrome.alarms.create(name, period ? { delayInMinutes: period, periodInMinutes: period } : { when: nextRefresh(plan, new Date()) });
  }
}
syncAppRefresh().catch(() => undefined);
chrome.runtime.onStartup.addListener(() => syncAppRefresh().catch(() => undefined));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ('apps.user' in changes || 'apps.approved' in changes)) syncAppRefresh().catch(() => undefined);
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  const appId = appIdFromAlarm(alarm.name);
  if (!appId) return;
  const outcome = await refreshAppSources(appId).catch(() => null);
  await chrome.storage.local.set({ [`apps.refreshed.${appId}`]: { at: new Date().toISOString(), ...(outcome || { read: 0, failed: 0 }) } });
  // A once-a-day alarm is set again for tomorrow.
  const app = await getSavedApp(createBoostStore(), appId);
  if (app?.refresh?.at && (await appIsApproved(createBoostStore(), app))) {
    await chrome.alarms.create(alarm.name, { when: nextRefresh(app.refresh, new Date()) });
  }
});

// ---------------------------------------------------------------- app pictures
// An app that has settled in a tab the person is looking at sends word; a small
// picture of it is kept for the launcher. Nothing is taken from a hidden tab.
const THUMBS_KEY = 'apps.thumbs';
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'oa-app-shot' || typeof msg.app !== 'string' || !sender.tab?.active || !sender.tab.id) return undefined;
  (async () => {
    const picture = await pictureOfTab(sender.tab.id, 640);
    const { [THUMBS_KEY]: thumbs = {} } = await chrome.storage.local.get(THUMBS_KEY);
    await chrome.storage.local.set({ [THUMBS_KEY]: { ...thumbs, [msg.app]: picture } });
  })().catch(() => {});
  return undefined;
});

// ---------------------------------------------------------------- saved jobs
// Run from the Apps list: the steps are done in the tab the person is on (a
// new one when that tab is not a site), by this worker, with no model.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'oa-job-run' || typeof msg.id !== 'string') return undefined;
  (async () => {
    const job = await jobs.getJob(createBoostStore(), msg.id);
    if (!job) return { ok: false, text: 'This job is no longer saved.' };
    // An app asks with own: true, after the person said yes in the app's tab:
    // the job then gets a tab of its own behind the app, closed once it worked.
    const own = msg.own === true;
    if (own && !_sender.url?.startsWith(chrome.runtime.getURL('apps/host.html'))) return { ok: false, text: 'Only an app can ask for that.' };
    const [active] = own ? [] : await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
    const usable = active?.id != null && /^(https?:|chrome:\/\/newtab|about:blank)/i.test(active.url || '');
    const tab = usable ? active : await chrome.tabs.create({ url: 'about:blank', active: !own });
    const context = createRunContext({ owner: { id: `job:${job.id}` } });
    context.tabId = tab.id;
    const { config } = await chrome.storage.local.get('config');
    context.cdpMode = config?.cdpMode || 'off';
    let outcome;
    try {
      outcome = await runJob(job, msg.values && typeof msg.values === 'object' ? msg.values : {}, context);
      return outcome;
    } finally {
      dropRunContext(context);
      clearPageActivity(tab.id).catch(() => {});
      if (own) {
        // Left open and brought forward when it failed, so the person can see where.
        // A moment first: the last step is often a Send button whose request is still leaving.
        if (outcome?.ok) setTimeout(() => chrome.tabs.remove(tab.id).catch(() => {}), 2500);
        else chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      }
    }
  })().then(sendResponse, (error) => sendResponse({ ok: false, text: String(error?.message || error) }));
  return true;
});

// ---------------------------------------------------------------- site memory
// Settings asks for changes here. A page's own script can send messages too, so only the extension's pages are heard.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'oa-memory' || !sender.url?.startsWith(chrome.runtime.getURL(''))) return undefined;
  changeMemory(msg).then(sendResponse, () => sendResponse({ ok: false }));
  return true;
});

chrome.commands?.onCommand.addListener((command) => {
  if (command === 'open-home') chrome.tabs.create({ url: chrome.runtime.getURL('apps/home.html') });
});
