import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMcpHandler, createQueue, NOT_CONNECTED } from '../dist/connector/index.js';

const tool = { name: 'navigate', description: 'Go to a page', input_schema: { type: 'object', properties: {} } };

test('protocol: initialize, list, call, unknown method, notification', async () => {
  const calls = [];
  const handle = createMcpHandler({
    listTools: async () => [tool],
    callTool: async (name, input) => {
      calls.push([name, input]);
      return { ok: true, text: 'done', imageDataUrl: 'data:image/png;base64,QUJD' };
    },
  });

  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'openagent');

  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools, [{ name: 'navigate', description: 'Go to a page', inputSchema: tool.input_schema }]);

  const call = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'navigate', arguments: { url: 'https://a.b' } } });
  assert.deepEqual(calls, [['navigate', { url: 'https://a.b' }]]);
  assert.equal(call.result.isError, false);
  assert.deepEqual(call.result.content[1], { type: 'image', mimeType: 'image/png', data: 'QUJD' });

  assert.equal((await handle({ jsonrpc: '2.0', id: 4, method: 'nope' })).error.code, -32601);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('protocol: a failing tool is reported to the model, not as a protocol error', async () => {
  const handle = createMcpHandler({ listTools: async () => [], callTool: async () => { throw new Error('tab closed'); } });
  const reply = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } });
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.content[0].text, 'tab closed');
});

test('queue: a call reaches the extension and its answer comes back', async () => {
  const queue = createQueue({ pollHoldMs: 200 });
  assert.equal((await queue.call('navigate', {})).text, NOT_CONNECTED);

  let changed = 0;
  queue.onToolsChanged(() => changed++);
  queue.hello([tool]);
  queue.hello([tool]);
  assert.equal(changed, 1);
  assert.equal(queue.tools().length, 1);

  const polled = queue.poll();
  const result = queue.call('navigate', { url: 'https://a.b' });
  const call = await polled;
  assert.equal(call.name, 'navigate');
  assert.equal(queue.answer(call.id, { ok: true, text: 'ok' }), true);
  assert.deepEqual(await result, { ok: true, text: 'ok' });
  assert.equal(queue.answer(call.id, { ok: true, text: 'again' }), false);

  // A call made between polls waits for the next one; an idle poll returns null.
  const waiting = queue.call('read_page', {});
  assert.equal((await queue.poll()).name, 'read_page');
  assert.equal(await queue.poll(), null);
  queue.answer(2, { ok: false, text: 'no' });
  assert.equal((await waiting).ok, false);
});

test('queue: a call times out when the browser never answers, and presence expires', async () => {
  let clock = 1000;
  const queue = createQueue({ callTimeoutMs: 30, presenceMs: 500, now: () => clock });
  queue.hello([tool]);
  const outcome = await queue.call('navigate', {});
  assert.equal(outcome.ok, false);
  assert.match(outcome.text, /did not answer/);
  clock += 1000;
  assert.equal(queue.connected(), false);
  assert.deepEqual(queue.tools(), []);
});

test('claude events: text, tool call and result, conversation id, error', async () => {
  const { createClaudeMapper } = await import('../dist/connector/index.js');
  const map = createClaudeMapper();
  assert.deepEqual(map({ type: 'system', subtype: 'init', session_id: 'abc' }), [{ kind: 'conversation', id: 'abc' }]);

  const started = map({ type: 'assistant', message: { content: [
    { type: 'text', text: 'Opening it.' },
    { type: 'tool_use', id: 't1', name: 'mcp__openagent__open_tab', input: { url: 'https://a.b' } },
  ] } });
  assert.deepEqual(started, [
    { kind: 'assistant', text: 'Opening it.' },
    { kind: 'tool', id: 't1', name: 'open_tab', input: { url: 'https://a.b' }, state: 'running' },
  ]);

  const finished = map({ type: 'user', message: { content: [
    { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'Opened tab.\nNow on: A' }] },
  ] } });
  assert.equal(finished[0].state, 'ok');
  assert.equal(finished[0].name, 'open_tab');
  assert.equal(finished[0].summary, 'Opened tab.');

  assert.deepEqual(map({ type: 'result', subtype: 'success', is_error: false, session_id: 'abc', result: 'done' }), [
    { kind: 'conversation', id: 'abc' },
  ]);
  const failed = map({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' });
  assert.equal(failed[0].kind, 'error');
  assert.equal(failed[0].needsSetup, true);
  assert.deepEqual(map('garbage'), []);
});
