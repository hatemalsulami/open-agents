#!/usr/bin/env node
// Stands in for Claude Code in tests/browser/pick.mjs, with no model. Given a request about a picked
// element it does what the prompt tells an agent to do: take the selector as written (no searching),
// try_boost with it, then save_boost from that try. Every prompt it gets is written to PICK_AGENT_LOG
// with whether it was started on the quick model, so the check can tell which path a request took.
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
  return (r.isError ? 'ERROR ' : '') + (r.content.find((part) => part.type === 'text')?.text || '');
};
const session = `fake-${process.pid}`;
await rpc('initialize', {});
const tools = (await rpc('tools/list')).result.tools.map((t) => `mcp__openagent__${t.name}`);
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const prompt = JSON.parse(line).message.content;
  say({ type: 'system', subtype: 'init', session_id: session, tools });
  const selector = prompt.startsWith('[Picked on the page.') ? prompt.match(/use `([^`]+)`/)?.[1] : null;
  const calls = [];
  let answer = 'No pick in this request.';
  if (selector) {
    calls.push(`try_boost: ${await call('try_boost', { css: `${selector} { outline: 4px solid rgb(255, 0, 0) !important; }`, wait_ms: 300 })}`);
    calls.push(`save_boost: ${await call('save_boost', { boost: { id: 'pick-check', name: 'Pick check', description: 'Saved by the stand-in agent.' }, from_try: true })}`);
    answer = `Changed ${selector} and saved it.`;
  }
  if (process.env.PICK_AGENT_LOG) fs.appendFileSync(process.env.PICK_AGENT_LOG, `${JSON.stringify({ quickModel: process.argv.includes('--model'), prompt, selector, calls })}\n`);
  say({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
  say({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: 'done', num_turns: 2, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 30, cache_read_input_tokens: 0 } });
}
server.kill();
process.exit(0);
