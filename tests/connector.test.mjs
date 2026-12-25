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

  assert.deepEqual(
    map({ type: 'result', subtype: 'success', is_error: false, session_id: 'abc', result: 'done', num_turns: 3, total_cost_usd: 0.0123,
      usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 900, output_tokens: 40 } }),
    [
      { kind: 'usage', usage: { input: 15, output: 40, cached: 900, costUsd: 0.0123, turns: 3 } },
      { kind: 'conversation', id: 'abc' },
    ],
  );
  const failed = map({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' });
  assert.equal(failed.find((event) => event.kind === 'error')?.needsSetup, true);
  assert.deepEqual(map('garbage'), []);
});

test('queue: one browser is driven; a second is refused until the first leaves or goes quiet', async () => {
  let clock = 1000;
  const queue = createQueue({ presenceMs: 500, pollHoldMs: 50, now: () => clock });
  assert.equal(queue.admit('first'), true);
  queue.hello([tool]);
  assert.equal(queue.admit('second'), false);
  assert.equal(queue.admit('first'), true);
  assert.equal(queue.tools().length, 1);

  // The first browser goes quiet: the second takes over and must introduce itself.
  clock += 1000;
  assert.equal(queue.admit('second'), true);
  assert.equal(queue.needsHello(), true);
  queue.hello([tool]);
  assert.equal(queue.admit('first'), false);

  // Leaving hands the place over without waiting.
  queue.release('first'); // not the driven browser: nothing happens
  assert.equal(queue.admit('first'), false);
  queue.release('second');
  assert.equal(queue.connected(), false);
  assert.equal(queue.admit('first'), true);
});

test('service: two browsers with the switch on — one is connected, the other is told why not', async (t) => {
  const { spawn } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const home = mkdtempSync(path.join(tmpdir(), 'openagent-test-'));
  const child = spawn(process.execPath, ['connector/server.mjs', '--serve'], {
    env: { ...process.env, HOME: home, USERPROFILE: home, OPENAGENT_PORT: String(port), OPENAGENT_CLAUDE: 'no-such-program' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stderr.on('data', (chunk) => String(chunk).includes('is running') && resolve());
    child.on('exit', () => reject(new Error('the connector did not start')));
  });

  const ask = async (browser, route, body = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'chrome-extension://test', 'x-openagent': '1', ...(browser ? { 'x-openagent-browser': browser } : {}) },
      body: JSON.stringify(body),
    });
    return response.json();
  };

  const firstHello = await ask('a', '/poll', { tools: [tool] });
  assert.deepEqual(Object.keys(firstHello), ['build', 'clients', 'paths']); // which build of the extension is on disk
  assert.match(firstHello.build, /^\d+-[0-9a-f]+$/);
  const refused = await ask('b', '/poll', { tools: [tool] });
  assert.equal(refused.otherBrowser, true);
  assert.match(refused.error, /Another browser/);
  assert.equal((await ask('b', '/agent/start', { prompt: 'hi' })).otherBrowser, true);
  // Asking whether the service is up is open to both and takes nobody's place.
  assert.equal((await ask('b', '/agent/health')).service, true);
  assert.equal((await ask('', '/agent/health')).service, true);
  assert.deepEqual(Object.keys(await ask('a', '/poll', { tools: [tool] })), ['build', 'clients', 'paths']);
  // The first browser turns its switch off: the second is let in at once.
  await ask('a', '/bye');
  assert.deepEqual(Object.keys(await ask('b', '/poll', { tools: [tool] })), ['build', 'clients', 'paths']);
  assert.equal((await ask('a', '/poll', { tools: [tool] })).otherBrowser, true);
});

test('service file: macOS and Linux get one that starts the connector at sign-in; other systems get none', async () => {
  const { servicePlan } = await import('../dist/connector/index.js');
  const input = {
    home: '/Users/a b',
    node: '/opt/node & co/bin/node',
    script: '/Users/a b/open-agents/connector/server.mjs',
    port: 8791,
    pathEnv: '/usr/local/bin:/usr/bin',
    logFile: '/Users/a b/.openagent/connector.log',
  };
  const mac = servicePlan({ ...input, platform: 'darwin' });
  assert.equal(mac.file, '/Users/a b/Library/LaunchAgents/com.openagent.connector.plist');
  assert.match(mac.content, /<string>\/opt\/node &amp; co\/bin\/node<\/string>\n    <string>\/Users\/a b\/open-agents\/connector\/server\.mjs<\/string>\n    <string>--serve<\/string>/);
  assert.match(mac.content, /<key>RunAtLoad<\/key>\n  <true\/>/);
  assert.deepEqual(mac.start, [['launchctl', 'load', '-w', mac.file]]);

  const linux = servicePlan({ ...input, platform: 'linux' });
  assert.match(linux.file, /\.config\/systemd\/user\/openagent-connector\.service$/);
  assert.match(linux.content, /ExecStart="\/opt\/node & co\/bin\/node" "\/Users\/a b\/open-agents\/connector\/server\.mjs" --serve/);
  assert.equal(servicePlan({ ...input, platform: 'win32' }), null);
});

test('queue: a call carries the run it belongs to, so the browser can keep runs apart', async () => {
  const queue = createQueue({ pollHoldMs: 50 });
  queue.hello([tool]);
  const results = [queue.call('navigate', {}, 'abc-1'), queue.call('navigate', {})];
  const first = await queue.poll();
  const second = await queue.poll();
  assert.equal(first.run, 'abc-1');
  assert.equal('run' in second, false);
  queue.answer(first.id, { ok: true, text: '' });
  queue.answer(second.id, { ok: true, text: '' });
  await Promise.all(results);
});

test('build stamps: each part follows only its own files, and settles before it is believed', async () => {
  const { createSettler, partsOf, stampOf } = await import('../dist/connector/index.js');
  assert.deepEqual(partsOf('connector/server.mjs'), ['connector']);
  assert.deepEqual(partsOf('dist/connector/queue.js'), ['connector']);
  assert.deepEqual(partsOf('dist/apps/sdk.js'), ['extension']);
  assert.deepEqual(partsOf('background/tools.js'), ['extension']);
  assert.deepEqual(partsOf('manifest.json'), ['extension']);
  for (const other of ['src/apps/sdk.ts', 'README.md', 'package.json', 'tests/apps.test.mjs', 'node_modules/typescript/lib/tsc.js', '.git/index']) assert.deepEqual(partsOf(other), [], other);

  const files = [
    { file: 'connector/server.mjs', size: 10, changed: 1 },
    { file: 'panel/main.js', size: 20, changed: 1 },
    { file: 'ROADMAP.md', size: 30, changed: 1 },
  ];
  const touched = (name) => files.map((f) => (f.file === name ? { ...f, changed: 2 } : f));
  assert.equal(stampOf(touched('ROADMAP.md'), 'extension'), stampOf(files, 'extension'));
  assert.equal(stampOf(touched('connector/server.mjs'), 'extension'), stampOf(files, 'extension'));
  assert.notEqual(stampOf(touched('connector/server.mjs'), 'connector'), stampOf(files, 'connector'));
  assert.notEqual(stampOf(touched('panel/main.js'), 'extension'), stampOf(files, 'extension'));
  assert.equal(stampOf([...files].reverse(), 'extension'), stampOf(files, 'extension'));

  const settler = createSettler('a', 2000);
  assert.equal(settler.read('b', 1000), 'a'); // just changed
  assert.equal(settler.read('c', 2000), 'a'); // still changing
  assert.equal(settler.read('c', 3500), 'a'); // quiet, but not for long enough
  assert.equal(settler.read('c', 4100), 'c');
  assert.equal(settler.read('c', 9000), 'c');
});
