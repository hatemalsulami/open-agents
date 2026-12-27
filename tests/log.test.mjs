// Unit tests for the build log: what is kept of a run, the summary of many
// runs, the person's verdict, and what is kept of a saved conversation.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LOG_MAX, addRun, annotateRun, clearRuns, eventsToKeep, exportLog, listRuns, summarizeLog, summarizeRun } from '../dist/log/index.js';

const memoryStore = () => {
  const data = new Map();
  return { get: async (key) => data.get(key), set: async (key, value) => { data.set(key, structuredClone(value)); } };
};
const at = (seconds) => new Date(Date.parse('2026-12-20T10:00:00Z') + seconds * 1000).toISOString();
const meta = { id: 'r1', sessionId: 's1', provider: 'claudecode', voice: false, startedAt: Date.parse(at(0)), endedAt: Date.parse(at(90)) };
const REPORT = 'Created app "Board" (board) v1.\n\nTHE APP HAS 2 FAULT(S). Fix them with edit_app:\n- Script error: x is not defined (line 3)\n- "youtube.subscriptions" has no saved reading yet and the app never read it\n\nWhat it asked of the browser:\n- app.info() → ok';
const events = [
  { kind: 'user', text: 'Create an app from https://a.b/?token=abc123&x=1', at: at(0) },
  { kind: 'tool', id: 't1', name: 'list_adapters', input: {}, state: 'running', at: at(2) },
  { kind: 'tool', id: 't1', name: 'list_adapters', input: {}, state: 'ok', summary: 'Adapters', at: at(3) },
  { kind: 'tool', id: 't2', name: 'save_app', input: { app: { id: 'board', html: '<body>…' } }, state: 'running', at: at(40) },
  { kind: 'tool', id: 't2', name: 'save_app', input: { app: { id: 'board', html: '<body>…' } }, state: 'ok', summary: 'Created app', detail: REPORT, at: at(52) },
  { kind: 'tool', id: 't3', name: 'edit_app', input: { id: 'board', edits: [] }, state: 'running', at: at(60) },
  { kind: 'tool', id: 't3', name: 'edit_app', input: { id: 'board', edits: [] }, state: 'ok', summary: 'Applied', detail: 'Applied 1 edit(s).\n\nThe app ran with no faults found.', at: at(70) },
  { kind: 'assistant', text: 'Your board is ready.', at: at(88) },
  { kind: 'usage', usage: { input: 1200, output: 900, cached: 30000, costUsd: 0.04, turns: 4 }, at: at(89) },
  { kind: 'done', at: at(90) },
];

test('log: a run becomes one small record with steps, timings, faults and cost, and no tool inputs', () => {
  const run = summarizeRun(events, meta);
  assert.equal(run.request, 'Create an app from https://a.b/?token=REDACTED&x=1');
  assert.equal(run.outcome, 'done');
  assert.equal(run.target, 'board');
  assert.equal(run.saves, 2);
  assert.deepEqual(run.steps.map((step) => [step.tool, step.ms, step.state]), [['list_adapters', 1000, 'ok'], ['save_app', 12000, 'ok'], ['edit_app', 10000, 'ok']]);
  assert.equal(run.steps[1].faults.length, 2);
  assert.deepEqual(run.steps[2].faults, []);
  assert.equal(run.durationMs, 90000);
  assert.equal(run.toolMs, 23000);
  assert.deepEqual(run.usage, { input: 1200, output: 900, cached: 30000, costUsd: 0.04, turns: 4 });
  assert.ok(!JSON.stringify(run).includes('<body>'));
});

test('log: a run that failed or was stopped says so, and a tool that never answered is marked', () => {
  const failed = summarizeRun([...events.slice(0, 4), { kind: 'error', text: 'Lost the connector', at: at(50) }], meta);
  assert.equal(failed.outcome, 'error');
  assert.equal(failed.error, 'Lost the connector');
  assert.equal(failed.steps.at(-1).state, 'unfinished');
  assert.equal(summarizeRun([events[0], { kind: 'done', stopped: true }], meta).outcome, 'stopped');
});

test('log: runs are kept newest last up to a limit, take a verdict and a note, and can be emptied', async () => {
  const store = memoryStore();
  for (let n = 0; n < LOG_MAX + 5; n++) await addRun(store, { ...summarizeRun(events, meta), id: `r${n}` });
  const runs = await listRuns(store);
  assert.equal(runs.length, LOG_MAX);
  assert.equal(runs.at(-1).id, `r${LOG_MAX + 4}`);
  assert.equal(await annotateRun(store, runs.at(-1).id, { rating: 'bad', note: '  the cards were tiny ' }), true);
  assert.equal(await annotateRun(store, 'nope', { rating: 'good' }), false);
  const last = (await listRuns(store)).at(-1);
  assert.deepEqual([last.rating, last.note], ['bad', 'the cards were tiny']);
  await clearRuns(store);
  assert.equal((await listRuns(store)).length, 0);
});

test('log: the export leads with a summary: slowest tools, commonest faults, cost and verdicts', async () => {
  const store = memoryStore();
  await addRun(store, summarizeRun(events, meta));
  await addRun(store, { ...summarizeRun(events, meta), id: 'r2', rating: 'bad' });
  const file = await exportLog(store, { extensionVersion: '1.0.0' });
  assert.equal(file.extensionVersion, '1.0.0');
  assert.equal(file.runs.length, 2);
  const summary = summarizeLog(file.runs);
  assert.deepEqual(file.summary, summary);
  assert.equal(summary.tools[0].tool, 'save_app');
  assert.deepEqual([summary.tools[0].calls, summary.tools[0].totalMs], [2, 24000]);
  assert.equal(summary.faults[0].times, 2);
  assert.equal(summary.rated.bad, 1);
  assert.equal(summary.medianSaves, 2);
  assert.equal(summary.tokens.output, 1800);
});

test('log: a saved conversation keeps its turns but not streaming fragments, pictures or huge texts', () => {
  const kept = eventsToKeep([
    { kind: 'user', text: 'hi' },
    { kind: 'assistant_delta', text: 'h' },
    { kind: 'status', status: 'thinking' },
    { kind: 'tool', name: 'screenshot', state: 'ok', imageDataUrl: 'data:image/png;base64,AAAA', detail: 'x'.repeat(9000), input: { app: { html: 'y'.repeat(9000) } } },
    { kind: 'assistant', text: 'done' },
  ]);
  assert.deepEqual(kept.map((event) => event.kind), ['user', 'tool', 'assistant']);
  assert.equal('imageDataUrl' in kept[1], false);
  assert.ok(kept[1].detail.length < 6100);
  assert.ok(JSON.stringify(kept[1].input).length < 200);
  assert.equal(eventsToKeep(Array.from({ length: 500 }, () => ({ kind: 'user', text: 'x' }))).length, 400);
});

test('log: each step says how long the agent took before it and how much it wrote to call it', () => {
  const run = summarizeRun(events, meta);
  assert.deepEqual(run.steps.map((step) => step.before), [2000, 37000, 8000]);
  assert.equal(run.steps[0].wrote, 2);
  assert.ok(run.steps[1].wrote > 20);
  assert.ok(!JSON.stringify(run).includes('<body>'));
});
