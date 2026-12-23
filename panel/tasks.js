// The task list's rules, with no DOM and no chrome.*: how typed lines become
// tasks, and what a task's row says. tasks-view.js draws; the worker runs.

export const MAX_TASKS = 20;

/** One task per line. Bullets and numbering are dropped; empty lines and repeats are skipped. */
export function parseTasks(text) {
  const seen = new Set();
  const tasks = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const task = line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, '').trim();
    if (!task || seen.has(task)) continue;
    seen.add(task);
    tasks.push(task);
    if (tasks.length === MAX_TASKS) break;
  }
  return tasks;
}

/**
 * What a task is doing, from the conversation's summary.
 * @returns {'queued'|'working'|'needsYou'|'done'|'failed'|'stopped'|null} null when it is not a task
 */
export function taskState(summary) {
  const state = summary?.task?.state;
  if (!state) return null;
  if (state === 'queued') return 'queued';
  if (state === 'stopped') return 'stopped';
  if (state === 'started') return summary.status === 'waiting' ? 'needsYou' : 'working';
  return summary.status === 'error' ? 'failed' : 'done';
}

const ORDER = ['needsYou', 'working', 'queued', 'failed', 'stopped', 'done'];

/** The board: tasks only, the ones that need the person first, then in the order they were given. */
export function board(summaries) {
  const rows = (summaries || [])
    .map((summary, index) => ({ summary, state: taskState(summary), index }))
    .filter((row) => row.state);
  rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.index - b.index);
  const count = Object.fromEntries(ORDER.map((state) => [state, 0]));
  for (const row of rows) count[row.state] += 1;
  return { rows, count, active: count.working + count.queued + count.needsYou, finished: count.done + count.failed + count.stopped };
}
