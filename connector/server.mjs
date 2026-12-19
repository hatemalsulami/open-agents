#!/usr/bin/env node
// OpenAgent connector: lets an agent app on this computer (Claude Code, Gemini
// CLI, anything that speaks the Model Context Protocol) drive your Chrome
// through the OpenAgent extension.
//
//   agent app  ⇄  this script (stdio)  ⇄  OpenAgent extension (127.0.0.1 only)
//
// It holds no credentials and reaches no network: the agent app keeps its own
// sign-in, and the extension keeps the browser. Setup: see README, "Connector".

import http from 'node:http';
import readline from 'node:readline';
import { createMcpHandler, createQueue, NOT_CONNECTED } from '../dist/connector/index.js';

const PORT = Number(process.env.OPENAGENT_PORT) || 8791;
const MAX_BODY = 12 * 1024 * 1024; // screenshots travel as base64

const queue = createQueue();
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const log = (text) => process.stderr.write(`[openagent] ${text}\n`);

// ------------------------------------------------------------ agent app side

// Until the browser connects there is one tool, so the agent app can find out
// why nothing else is on offer instead of seeing an empty list.
const STATUS_TOOL = {
  name: 'browser_status',
  description: 'Check whether the OpenAgent browser tools are connected, and what to do if they are not.',
  input_schema: { type: 'object', properties: {} },
};

const handle = createMcpHandler({
  listTools: async () => [STATUS_TOOL, ...queue.tools()],
  callTool: async (name, input) => {
    if (name !== STATUS_TOOL.name) return queue.call(name, input);
    return queue.connected()
      ? { ok: true, text: `Connected to the browser. ${queue.tools().length} tools are available.` }
      : { ok: false, text: NOT_CONNECTED };
  },
});
queue.onToolsChanged(() => send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', async (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const reply = await handle(message);
  if (reply) send(reply);
});
lines.on('close', () => process.exit(0));

// ------------------------------------------------------------ extension side

// Only the extension may talk to this port. A web page that tries is refused:
// every request must come from a chrome-extension:// origin and carry a header
// a page cannot send without a preflight, which is never granted.
function allowed(request) {
  const origin = request.headers.origin || '';
  return request.method === 'POST' && origin.startsWith('chrome-extension://') && request.headers['x-openagent'] === '1';
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Body too large'));
        request.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    request.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

const server = http.createServer(async (request, response) => {
  const json = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (!allowed(request)) return json(403, { error: 'forbidden' });

  try {
    const body = await readJson(request);
    if (request.url === '/poll') {
      if (Array.isArray(body.tools)) {
        // Answer the introduction at once, so the extension can show "connected".
        queue.hello(body.tools);
        return json(200, {});
      }
      if (queue.needsHello()) return json(200, { needTools: true });
      return json(200, { call: await queue.poll() });
    }
    if (request.url === '/result') {
      queue.answer(Number(body.id), {
        ok: body.ok === true,
        text: String(body.text ?? ''),
        ...(typeof body.imageDataUrl === 'string' ? { imageDataUrl: body.imageDataUrl } : {}),
      });
      return json(200, {});
    }
    return json(404, { error: 'not found' });
  } catch (error) {
    return json(400, { error: String(error?.message || error) });
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    log(`Port ${PORT} is in use: another OpenAgent connector is already running. Close it, or set OPENAGENT_PORT in both places.`);
  } else {
    log(`Connector failed: ${error.message}`);
  }
});
server.listen(PORT, '127.0.0.1', () => log(`Waiting for the OpenAgent extension on 127.0.0.1:${PORT}`));
