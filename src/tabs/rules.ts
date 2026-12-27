// Which tabs a running agent owns, what its tab group is called, and what one
// agent may do to a tab. No chrome.* here: background/tab-owners.js keeps the
// record and moves the tabs.

export const TITLE_MAX = 30;

/** Every colour Chrome has but grey, which reads as "nothing in particular". */
export const GROUP_COLORS = ['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'yellow', 'red'] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];

/** A task as a group's name: one line, no "https://www.", at most 30 characters. */
export function groupTitle(text: string): string {
  const clean = String(text ?? '')
    .replace(/https?:\/\/(?:www\.)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const letters = [...clean]; // by character, so an emoji is never cut in half
  if (letters.length <= TITLE_MAX) return clean || 'OpenAgent';
  return `${letters.slice(0, TITLE_MAX - 1).join('').trimEnd()}…`;
}

/** The colour the run already has if no open group uses it, else the first free one. */
export function pickColor(preferred: string, inUse: Iterable<string>): GroupColor {
  const used = new Set(inUse);
  const own = GROUP_COLORS.find((color) => color === preferred);
  if (own && !used.has(own)) return own;
  return GROUP_COLORS.find((color) => !used.has(color)) ?? own ?? GROUP_COLORS[0];
}

/** "Claude Code", then "Claude Code 2" for a second one connected at the same time. */
export function numberedName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  let number = 2;
  while (used.has(`${name} ${number}`)) number += 1;
  return `${name} ${number}`;
}

export interface GroupFacts {
  /** The agent opened it to work in, as opposed to a tab the person already had. */
  openedByAgent: boolean;
  /** Opened only to read a site and closed again at once (a source, a job's own tab). */
  helper?: boolean;
  /** Pinned by the person since: grouping would unpin it. */
  pinned?: boolean;
}

export const mayGroup = ({ openedByAgent, helper = false, pinned = false }: GroupFacts): boolean => openedByAgent && !helper && !pinned;

/**
 * A click on a page can open a tab of its own. Chrome puts it in the page's
 * group, and its "opener" cannot be trusted (it names the tab in front, not the
 * page that opened it), so the group is what tells: a tab that appears in a
 * working agent's group is the agent's, unless it is an empty new tab the
 * person added there.
 */
export const openedByItsPage = (tab: { groupId?: number; url?: string; pendingUrl?: string }, agent: { groupId: number | null; working: boolean }): boolean =>
  agent.working && agent.groupId !== null && tab.groupId === agent.groupId && !/^chrome:/i.test(tab.pendingUrl || tab.url || '');

/** Why an agent may not work in a tab, or null when it may. `holder` is the other agent that has it. */
export function whyNotUse(tabId: number, holder: string | null): string | null {
  if (holder === null) return null;
  return `Tab ${tabId} belongs to another agent ("${holder}"), so it was left alone. If you need that page, open its address in a tab of your own with open_tab.`;
}

export interface CloseFacts {
  holder: string | null;
  openedByMe: boolean;
  /** In front in its window: what the person is looking at. */
  active: boolean;
  /** The person's tab this agent was started on. */
  startedOn: boolean;
}

/** Why an agent may not close a tab, or null when it may. */
export function whyNotClose(tabId: number, { holder, openedByMe, active, startedOn }: CloseFacts): string | null {
  const used = whyNotUse(tabId, holder);
  if (used) return used;
  if (openedByMe || (!active && !startedOn)) return null;
  return `Tab ${tabId} is the user's own tab, which they are using, so it was not closed. If they asked for that, tell them to close it themselves.`;
}
