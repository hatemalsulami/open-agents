import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnectorGate, DECLINED, NO_PANEL, TIMED_OUT } from '../background/connector-approval.js';

const call = { name: 'click', input: { ref: 3 } };

function panel({ mode = 'ask', open = true } = {}) {
  const asked = [];
  let closed = 0;
  const gate = createConnectorGate({
    approvalMode: async () => mode,
    panelOpen: () => open,
    waitMs: 60,
    ask: (question) => {
      let answer;
      const promise = new Promise((resolve) => { answer = resolve; });
      asked.push({ question, answer });
      return { answer: promise, close: () => { closed += 1; } };
    },
  });
  return { gate, asked, closed: () => closed };
}

test('approval: nothing is asked when the user chose to act without asking', async () => {
  const { gate, asked } = panel({ mode: 'auto' });
  assert.equal(await gate(call), true);
  assert.equal(asked.length, 0);
});

test('approval: a connector call waits for the user, and runs or not by their answer', async () => {
  const { gate, asked, closed } = panel();
  const first = gate(call);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(asked[0].question, call);
  asked[0].answer(true);
  assert.equal(await first, true);

  const second = gate(call);
  await new Promise((resolve) => setTimeout(resolve, 5));
  asked[1].answer(false);
  assert.equal(await second, DECLINED);
  assert.equal(closed(), 2);
});

test('approval: calls sent together are asked one at a time', async () => {
  const { gate, asked } = panel();
  const both = [gate(call), gate({ name: 'type_text', input: {} })];
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(asked.length, 1);
  asked[0].answer(true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(asked.length, 2);
  asked[1].answer(true);
  assert.deepEqual(await Promise.all(both), [true, true]);
});

test('approval: with the panel closed, or no answer in time, the call does not run', async () => {
  assert.equal(await panel({ open: false }).gate(call), NO_PANEL);
  const { gate, closed } = panel();
  assert.equal(await gate(call), TIMED_OUT);
  assert.equal(closed(), 1);
});
