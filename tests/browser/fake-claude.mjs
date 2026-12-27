#!/usr/bin/env node
// Stands in for "claude -p --input-format stream-json": starts the tool server it was given once,
// then answers each message on standard input. A message that starts with a web address is opened and
// read back; one that starts with "TOOL name {json}" calls that tool and reports the result; one that
// starts with "HOLD" is worked on until it is stopped, for a check that needs a task still working.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv.includes('--version')) { console.log('fake 1.0'); process.exit(0); }
const config = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.openagent;
const say = (line) => console.log(JSON.stringify(line));
const server = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, stdio: ['pipe', 'pipe', 'ignore'] });
const waiting = new Map();
readline.createInterface({ input: server.stdout }).on('line', (line) => { const m = JSON.parse(line); if (m.id != null) waiting.get(m.id)?.(m); });
let next = 1;
const rpc = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
let uses = 0;
const call = async (name, args) => {
  const id = `toolu_${process.pid}_${++uses}`;
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__openagent__${name}`, input: args }] } });
  const r = (await rpc('tools/call', { name, arguments: args })).result;
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !!r.isError, content: r.content }] } });
  return (r.isError ? 'ERROR ' : '') + r.content[0].text;
};
const session = `fake-${process.pid}`;
await rpc('initialize', {});
const tools = (await rpc('tools/list')).result.tools.map((t) => `mcp__openagent__${t.name}`);
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const prompt = JSON.parse(line).message.content;
  say({ type: 'system', subtype: 'init', session_id: session, tools });
  let answer;
  const first = prompt.split('\n')[0].trim();
  if (first.startsWith('HOLD')) {
    process.stdin.once('end', () => process.exit(0)); // the connector is gone
    await new Promise(() => {});
  } else if (first.startsWith('TOOL ')) {
    const [, name, json] = first.match(/^TOOL (\S+) ?(.*)$/);
    answer = `PID ${process.pid} ${name}: ${await call(name, json ? JSON.parse(json) : {})}`;
  } else {
    const note = prompt.slice(prompt.indexOf('[Browser context'));
    await call('navigate', { url: first });
    await new Promise((r) => setTimeout(r, 2500));
    const text = await call('get_page_text', {});
    answer = `NOTE: ${note} READ: ${text.replace(/\s+/g, ' ').slice(0, 200)}`;
  }
  say({ type: 'assistant', message: { content: [{ type: 'text', text: answer.slice(0, 700) }] } });
  say({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: 'done', num_turns: 2, total_cost_usd: 0.0123, usage: { input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 9000 } });
}
server.kill();
process.exit(0);
