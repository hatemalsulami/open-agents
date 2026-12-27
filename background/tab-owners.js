// Which agent has which tab. One record for every way a run starts (the panel,
// the Tasks tab, the button on a page, a routine, an agent app outside), so
// that each run's tabs sit in one tab group and no agent works in another's.
//
// A run owns the tabs it opened to work in. A tab the person already had is
// never owned: an agent may work there, but it is not grouped and not closed.
// Tabs opened only to read a site (a source, a job's own tab) are not owned
// either: they are closed within seconds, and a group flashing in and out of
// the tab strip would say nothing useful.

import { groupTitle, mayGroup, openedByItsPage, pickColor, whyNotClose, whyNotUse } from '../dist/tabs/index.js';

const SAVED_KEY = 'tabs.owned';

let allSessions = () => [];
let onChange = () => {};

/** Every agent's place, whether or not it is working: see createRunContext in connector.js. */
const places = new Set();
export const addPlace = (place) => places.add(place);
export const dropPlace = (place) => places.delete(place);

const sessionOf = (place) => place.session?.() ?? null;
const samePlace = (a, b) => a === b || (sessionOf(a) !== null && sessionOf(a) === sessionOf(b));
const nameOf = (place) => sessionOf(place)?.title || 'Another agent';

/** Is this place at work now? An agent app outside is until it has been quiet for a while. */
function isLive(place) {
  if (place.client) return !place.asleep;
  const status = place.owner?.status;
  return status === undefined || status === 'running' || status === 'waiting';
}
const sessionLive = (session) => session.status === 'running' || session.status === 'waiting' || [...places].some((place) => place.client && !place.asleep && sessionOf(place) === session);

/** The name of the other agent that has this tab, or null. A tab an agent opened stays its own after it has finished. */
function holderOf(place, tabId) {
  const owner = allSessions().find((session) => session.ownedTabs.has(tabId));
  if (owner && owner !== sessionOf(place)) return owner.title;
  const other = [...places].find((candidate) => !samePlace(candidate, place) && candidate.tabId === tabId && isLive(candidate));
  return other ? nameOf(other) : null;
}

/**
 * May an agent not start on this tab? `pointed` is true when the person sent
 * the task from that very tab: then a finished agent's tab is free to use.
 */
export function isTaken(place, tabId, { pointed = false } = {}) {
  if (tabId == null) return false;
  if ([...places].some((other) => other !== place && other.tabId === tabId && !other.asleep)) return true;
  const owner = allSessions().find((session) => session.ownedTabs.has(tabId));
  return !!owner && owner !== sessionOf(place) && (!pointed || sessionLive(owner));
}

/** What the tab tools ask before they act. */
export function tabRules(place) {
  const mine = (tabId) => sessionOf(place)?.ownedTabs.has(tabId) === true;
  return {
    mine,
    isOthers: (tabId) => holderOf(place, tabId) !== null,
    checkUse(tabId) {
      const why = whyNotUse(tabId, holderOf(place, tabId));
      if (why) throw new Error(why);
    },
    checkClose(tab) {
      const why = whyNotClose(tab.id, { holder: holderOf(place, tab.id), openedByMe: mine(tab.id), active: tab.active, startedOn: place.startedOn.has(tab.id) });
      if (why) throw new Error(why);
    },
  };
}

// ---------------------------------------------------------------- groups

// One change at a time: tasks started together would otherwise read the same
// free colour, and two tabs of one run would make two groups.
let turn = Promise.resolve();
const inTurn = (work) => {
  const mine = turn.then(work).catch(() => {}); // grouping is a help: a failure must never stop an agent
  turn = mine;
  return mine;
};

async function openGroupOf(session) {
  if (session.groupId == null) return null;
  const group = await chrome.tabGroups.get(session.groupId).catch(() => null);
  if (!group) session.groupId = null; // the person ungrouped it, or its last tab was closed
  return group;
}

async function putInGroup(session, tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!mayGroup({ openedByAgent: session.ownedTabs.has(tabId), pinned: tab.pinned })) return;
  if (await openGroupOf(session)) {
    await chrome.tabs.group({ tabIds: [tabId], groupId: session.groupId });
    return;
  }
  const inUse = (await chrome.tabGroups.query({})).map((group) => group.color);
  session.groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
  session.color = pickColor(session.color, inUse);
  await chrome.tabGroups.update(session.groupId, { title: groupTitle(session.task?.text || session.title), color: session.color, collapsed: false });
}

/** Records a tab as opened by this agent and puts it in the agent's group. */
export async function ownTab(session, tabId) {
  session.ownedTabs.delete(tabId);
  session.ownedTabs.add(tabId);
  changed();
  await inTurn(() => putInGroup(session, tabId));
  changed();
}

/** The agent went back to a tab it owns: that is the one "Show tabs" brings up. */
export function usedTab(session, tabId) {
  if (!session?.ownedTabs.delete(tabId)) return;
  session.ownedTabs.add(tabId);
  save();
}

/** The agent's most recent tab that it owns, or null. */
export const lastTabOf = (session) => [...session.ownedTabs].at(-1) ?? null;

export function runStarted(session) {
  session.foldLater = false;
  return inTurn(async () => {
    if (await openGroupOf(session)) await chrome.tabGroups.update(session.groupId, { collapsed: false });
  });
}

/** The group stays, folded. If the person is looking at one of its tabs, it folds once they have left it. */
export function runEnded(session) {
  session.foldLater = true;
  return inTurn(() => foldIfUnseen(session));
}

async function foldIfUnseen(session) {
  if (!session.foldLater || !(await openGroupOf(session))) return;
  if ((await chrome.tabs.query({ groupId: session.groupId, active: true })).length) return;
  await chrome.tabGroups.update(session.groupId, { collapsed: true });
  session.foldLater = false;
}

export function renameGroup(session) {
  return inTurn(async () => {
    if (await openGroupOf(session)) await chrome.tabGroups.update(session.groupId, { title: groupTitle(session.title) });
  });
}

/** Opens the agent's group and brings its last tab to the front. False when none of its tabs is open. */
export async function showTabs(session) {
  for (const tabId of [...session.ownedTabs].reverse()) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) continue;
    session.foldLater = false; // the person opened it: it stays open
    await inTurn(async () => {
      if (await openGroupOf(session)) await chrome.tabGroups.update(session.groupId, { collapsed: false });
    });
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- the record

// Kept for as long as the browser is open: Chrome puts the worker to sleep, and
// tab and group numbers mean nothing after the browser restarts.
function save() {
  const record = {};
  for (const session of allSessions()) if (session.ownedTabs.size) record[session.id] = { tabs: [...session.ownedTabs], groupId: session.groupId };
  chrome.storage.session.set({ [SAVED_KEY]: record }).catch(() => {});
}

function changed() {
  save();
  onChange();
}

/** Called once the saved conversations are back, so each gets its open tabs again. */
export async function restoreTabs() {
  const record = (await chrome.storage.session.get(SAVED_KEY))[SAVED_KEY] || {};
  const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
  for (const session of allSessions()) {
    const saved = record[session.id];
    if (!saved || session.ownedTabs.size) continue;
    session.ownedTabs = new Set(saved.tabs.filter((tabId) => open.has(tabId)));
    session.groupId = saved.groupId ?? null;
  }
}

/** @param {{ sessions: () => object[], changed: () => void }} deps */
export function watchTabs(deps) {
  allSessions = deps.sessions;
  onChange = deps.changed;

  chrome.tabs.onRemoved.addListener((tabId) => {
    for (const session of allSessions()) if (session.ownedTabs.delete(tabId)) changed();
  });
  chrome.tabs.onCreated.addListener((tab) => {
    const session = allSessions().find((entry) => openedByItsPage(tab, { groupId: entry.groupId, working: sessionLive(entry) }));
    if (!session || session.ownedTabs.has(tab.id)) return;
    session.ownedTabs = new Set([tab.id, ...session.ownedTabs]); // first, so "Show tabs" still brings up the one the agent is on
    changed();
  });
  // Chrome gives a tab a new number when it swaps its page out.
  chrome.tabs.onReplaced.addListener((added, removed) => {
    for (const session of allSessions()) {
      if (!session.ownedTabs.has(removed)) continue;
      session.ownedTabs = new Set([...session.ownedTabs].map((tabId) => (tabId === removed ? added : tabId)));
      changed();
    }
    for (const place of places) if (place.tabId === removed) place.tabId = added;
  });
  chrome.tabs.onActivated.addListener(() => {
    // A moment first: a screenshot borrows the front for less than a second and gives it back.
    if (allSessions().some((session) => session.foldLater)) {
      setTimeout(() => { for (const session of allSessions()) if (session.foldLater) inTurn(() => foldIfUnseen(session)); }, 900);
    }
  });
}
