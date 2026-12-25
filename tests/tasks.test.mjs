import test from 'node:test';
import assert from 'node:assert/strict';
import { board, MAX_TASKS, parseTasks, taskState } from '../panel/tasks.js';

test('tasks: one per line, without bullets, numbers, blanks or repeats', () => {
  assert.deepEqual(parseTasks('- check Slack\n\n2. reply to the community\n* check Slack\n  ٣ رد على العملاء  \n3) export orders'), [
    'check Slack', 'reply to the community', '٣ رد على العملاء', 'export orders',
  ]);
  assert.deepEqual(parseTasks(''), []);
  assert.equal(parseTasks(Array.from({ length: 40 }, (_, i) => `task ${i}`).join('\n')).length, MAX_TASKS);
});

test('tasks: what a row says', () => {
  assert.equal(taskState({ status: 'idle' }), null);
  assert.equal(taskState({ status: 'idle', task: { state: 'queued' } }), 'queued');
  assert.equal(taskState({ status: 'running', task: { state: 'started' } }), 'working');
  assert.equal(taskState({ status: 'waiting', task: { state: 'started' } }), 'needsYou');
  assert.equal(taskState({ status: 'idle', task: { state: 'finished' } }), 'done');
  assert.equal(taskState({ status: 'error', task: { state: 'finished' } }), 'failed');
  assert.equal(taskState({ status: 'idle', task: { state: 'stopped' } }), 'stopped');
});

test('tasks: the board leaves ordinary conversations out and puts what needs you first', () => {
  const { rows, count, active, finished } = board([
    { id: 'a', status: 'idle' },
    { id: 'b', status: 'idle', task: { state: 'finished' } },
    { id: 'c', status: 'running', task: { state: 'started' } },
    { id: 'd', status: 'idle', task: { state: 'queued' } },
    { id: 'e', status: 'waiting', task: { state: 'started' } },
    { id: 'f', status: 'idle', task: { state: 'queued' } },
  ]);
  assert.deepEqual(rows.map((r) => r.summary.id), ['e', 'c', 'd', 'f', 'b']);
  assert.deepEqual([count.needsYou, count.working, count.queued, count.done], [1, 1, 2, 1]);
  assert.equal(active, 4);
  assert.equal(finished, 1);
});
