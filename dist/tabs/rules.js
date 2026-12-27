// Which tabs a running agent owns, what its tab group is called, and what one
// agent may do to a tab. No chrome.* here: background/tab-owners.js keeps the
// record and moves the tabs.
export const TITLE_MAX = 30;
/** Every colour Chrome has but grey, which reads as "nothing in particular". */
export const GROUP_COLORS = ['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'yellow', 'red'];
/** A task as a group's name: one line, no "https://www.", at most 30 characters. */
export function groupTitle(text) {
    const clean = String(text ?? '')
        .replace(/https?:\/\/(?:www\.)?/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    const letters = [...clean]; // by character, so an emoji is never cut in half
    if (letters.length <= TITLE_MAX)
        return clean || 'OpenAgent';
    return `${letters.slice(0, TITLE_MAX - 1).join('').trimEnd()}…`;
}
/** The colour the run already has if no open group uses it, else the first free one. */
export function pickColor(preferred, inUse) {
    const used = new Set(inUse);
    const own = GROUP_COLORS.find((color) => color === preferred);
    if (own && !used.has(own))
        return own;
    return GROUP_COLORS.find((color) => !used.has(color)) ?? own ?? GROUP_COLORS[0];
}
/** "Claude Code", then "Claude Code 2" for a second one connected at the same time. */
export function numberedName(name, taken) {
    const used = new Set(taken);
    if (!used.has(name))
        return name;
    let number = 2;
    while (used.has(`${name} ${number}`))
        number += 1;
    return `${name} ${number}`;
}
export const mayGroup = ({ openedByAgent, helper = false, pinned = false }) => openedByAgent && !helper && !pinned;
/**
 * A click on a page can open a tab of its own. Chrome puts it in the page's
 * group, and its "opener" cannot be trusted (it names the tab in front, not the
 * page that opened it), so the group is what tells: a tab that appears in a
 * working agent's group is the agent's, unless it is an empty new tab the
 * person added there.
 */
export const openedByItsPage = (tab, agent) => agent.working && agent.groupId !== null && tab.groupId === agent.groupId && !/^chrome:/i.test(tab.pendingUrl || tab.url || '');
/** Why an agent may not work in a tab, or null when it may. `holder` is the other agent that has it. */
export function whyNotUse(tabId, holder) {
    if (holder === null)
        return null;
    return `Tab ${tabId} belongs to another agent ("${holder}"), so it was left alone. If you need that page, open its address in a tab of your own with open_tab.`;
}
/** Why an agent may not close a tab, or null when it may. */
export function whyNotClose(tabId, { holder, openedByMe, active, startedOn }) {
    const used = whyNotUse(tabId, holder);
    if (used)
        return used;
    if (openedByMe || (!active && !startedOn))
        return null;
    return `Tab ${tabId} is the user's own tab, which they are using, so it was not closed. If they asked for that, tell them to close it themselves.`;
}
