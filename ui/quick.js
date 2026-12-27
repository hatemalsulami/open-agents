// The Fast switch: one remembered choice, shown wherever a request can be
// started (the Agent composer, the builder, the home page). On, the next
// request starts Claude Code at low effort. This file is the choice itself:
// where it is kept, when it is offered, and how a button follows it.

import { configProblem } from '../providers/index.js';
import { loadConfig } from './setup.js';

export const QUICK_KEY = 'agent.quick';

/** Whether Fast is on right now. Read when a request is sent, so every page agrees. */
export const readQuick = async () => (await chrome.storage.local.get(QUICK_KEY))[QUICK_KEY] === true;

/** Fast is a way of starting Claude Code, so it is offered only when that is the agent and it is set up. */
export const quickOffered = (config) => config.provider === 'claudecode' && !configProblem(config);

/**
 * Makes a button the Fast switch: pressed when on, changed by a click, and
 * kept in step with the same switch on any other page.
 * @param {HTMLElement | null} button
 * @param {{ visibility?: boolean }} [options] `visibility` also shows and hides the button as the agent changes.
 */
export function bindQuickSwitch(button, { visibility = false } = {}) {
  if (!button) return;
  const show = (on) => button.setAttribute('aria-pressed', String(on === true));
  const offer = async () => { button.hidden = !quickOffered(await loadConfig()); };
  readQuick().then(show);
  if (visibility) offer();
  button.addEventListener('click', async () => {
    const on = !(await readQuick());
    show(on);
    await chrome.storage.local.set({ [QUICK_KEY]: on });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[QUICK_KEY]) show(changes[QUICK_KEY].newValue);
    if (visibility && changes.config) offer();
  });
}
