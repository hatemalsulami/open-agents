// Unit tests for the built-in agent's loop, against a stand-in model API on this
// computer: the real provider code, streamed and whole. The agent's module expects
// Chrome when it loads, so it is given an empty one; no browser is used.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

const nothing = () => {};
globalThis.chrome ??= new Proxy(nothing, { get: (_, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : globalThis.chrome), apply: () => Promise.resolve({}) });
const { AgentRun } = await import('../background/agent.js');
const { createProvider } = await import('../providers/index.js');

const WORDS = ['Hello', ' from', ' the stand-in.'];
const asked = [];
const api = http.createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  const wanted = JSON.parse(body);
  asked.push(wanted);
  if (!wanted.stream) {
    response.setHeader('content-type', 'application/json');
    return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: WORDS.join('') }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }));
  }
  response.setHeader('content-type', 'text/event-stream');
  for (const content of WORDS) response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  return response.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`);
});
before(() => new Promise((resolve) => api.listen(0, '127.0.0.1', resolve)));
after(() => { api.close(); api.closeAllConnections(); });

/** One message to the agent; gives back its answer and everything it told the panel. */
async function say(settings) {
  const config = { provider: 'custom', planMode: 'off', providers: { custom: { baseUrl: `http://127.0.0.1:${api.address().port}/v1`, model: 'stand-in', apiKey: 'x' } }, ...settings };
  const events = [];
  const session = { id: 's1', tabId: null, usage: { input: 0, output: 0, calls: 0, costUsd: 0 }, messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] };
  const run = new AgentRun({ provider: createProvider(config), config, session, emit: (event) => events.push(event), requestApproval: async () => false });
  const answer = await run.run();
  return { answer, events, session, sent: asked.at(-1) };
}

for (const streaming of [true, false]) {
  test(`built-in agent: an answer in words alone arrives, streaming ${streaming ? 'on' : 'off'}`, async () => {
    const { answer, events, session, sent } = await say({ streaming });
    assert.equal(sent.stream === true, streaming);
    assert.equal(answer, WORDS.join(''));
    const said = events.filter((event) => event.kind === 'assistant');
    assert.deepEqual(said.map((event) => event.text), [WORDS.join('')]);
    const live = events.filter((event) => event.kind === 'assistant_delta');
    if (streaming) {
      // The whole answer replaces the bubble that was filling up, so both carry the same name.
      assert.ok(live.length > 0);
      assert.ok(live.every((event) => event.id === said[0].streamId));
    } else {
      assert.equal(live.length, 0);
      assert.equal(said[0].streamId, undefined);
    }
    assert.equal(session.messages.at(-1).role, 'assistant');
  });
}
