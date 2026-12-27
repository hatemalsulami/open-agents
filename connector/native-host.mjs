#!/usr/bin/env node
// The program Chrome starts (native messaging) so that nobody has to keep a
// terminal open. It makes sure the connector is running, answers a few fixed
// questions, and leaves when Chrome closes the line. The connector it started
// keeps running: an agent app may be using it. See createLifetime for when
// that one ends by itself.
//
// Nothing Chrome sends is ever run, used as a path or passed on: a message is
// one of the fixed words status, start, stop, version, log, or it is refused.
// Standard output belongs to the protocol; everything else goes to the log.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUnframer, frame, logTail, verbOf } from '../dist/connector/native-host.js';

const PORT = Number(process.env.OPENAGENT_PORT) || 8791;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = path.join(os.homedir(), '.openagent');
const STATE_FILE = path.join(STATE_DIR, 'connector.json');
export const LOG_FILE = path.join(STATE_DIR, 'connector.log');
const LOG_LIMIT = 1024 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function savedState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return state.port === PORT && typeof state.token === 'string' ? state : null;
  } catch {
    return null;
  }
}

/** One request to whatever holds the port. `code` is set when nothing usable answered. */
function ask(route, token) {
  return new Promise((resolve) => {
    const request = http.request(
      { host: '127.0.0.1', port: PORT, path: route, method: token ? 'POST' : 'GET', agent: false, timeout: 3000, headers: token ? { 'x-openagent-token': token } : {} },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { if (text.length < 4096) text += chunk; });
        response.on('error', () => resolve({ code: 'broken' }));
        response.on('end', () => {
          try {
            resolve({ status: response.statusCode, body: JSON.parse(text) });
          } catch {
            resolve({ status: response.statusCode, body: null });
          }
        });
      }
    );
    request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    request.on('error', (error) => resolve({ code: error.code || 'broken' }));
    request.end();
  });
}

/**
 * Who holds the port: 'none', a connector 'chrome' or 'terminal' started, an
 * 'app' (an agent app's own tool server, which cannot start Claude Code for the
 * panel), or 'other' (some other program).
 */
async function whoIsThere() {
  const state = savedState();
  if (state) {
    const reply = await ask('/service/status', state.token);
    if (reply.code === 'ECONNREFUSED') return 'none';
    if (reply.status === 200 && reply.body?.startedBy) return reply.body.startedBy === 'chrome' ? 'chrome' : 'terminal';
  }
  const reply = await ask('/');
  if (reply.code === 'ECONNREFUSED') return 'none';
  return reply.status === 405 && reply.body?.error === 'POST only' ? 'app' : 'other';
}

const running = (who) => who === 'chrome' || who === 'terminal' || who === 'app';
const told = (who, extra = {}) => ({ ok: true, running: running(who), startedBy: who, port: PORT, ...extra });

async function start() {
  let who = await whoIsThere();
  // A connector that is replacing itself after an update leaves its state file
  // behind and is back within seconds; a second one must not take its place.
  if (who === 'none' && savedState()) {
    for (let i = 0; i < 12 && who === 'none'; i++) {
      await sleep(350);
      who = await whoIsThere();
    }
  }
  if (running(who)) return told(who);
  if (who === 'other') return { ...told(who), ok: false, reason: 'port-taken' };

  fs.mkdirSync(STATE_DIR, { recursive: true });
  try {
    if (fs.statSync(LOG_FILE).size > LOG_LIMIT) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
  } catch {
    // no log yet
  }
  const out = fs.openSync(LOG_FILE, 'a', 0o600);
  const env = { ...process.env, OPENAGENT_STARTED_BY: 'chrome' };
  delete env.OPENAGENT_KEPT;
  delete env.OPENAGENT_RUN;
  let ended = null;
  const child = spawn(process.execPath, [path.join(HERE, 'server.mjs'), '--serve'], { cwd: os.homedir(), detached: true, stdio: ['ignore', out, out], env });
  child.on('error', (error) => { ended = error.message; });
  child.on('exit', (code) => { ended ??= `exit code ${code}`; });
  child.unref();
  fs.closeSync(out);

  for (let i = 0; i < 40; i++) {
    await sleep(250);
    who = await whoIsThere();
    if (running(who)) return told(who);
    if (ended !== null) break;
  }
  return { ...told('none'), ok: false, reason: ended === null ? 'no-answer' : 'ended', detail: ended ?? '' };
}

export async function stop() {
  const who = await whoIsThere();
  // Only what Chrome started: a terminal's or an app's belongs to the person there.
  if (who !== 'chrome') return { ...told(who), ok: who === 'none', ...(who === 'none' ? {} : { reason: 'not-ours' }) };
  await ask('/service/stop', savedState()?.token);
  for (let i = 0; i < 20; i++) {
    await sleep(150);
    if ((await whoIsThere()) === 'none') return told('none');
  }
  return { ...told('chrome'), ok: false, reason: 'still-running' };
}

function version() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(HERE, '..', 'manifest.json'), 'utf8')).version);
  } catch {
    return '';
  }
}

function log() {
  try {
    const size = fs.statSync(LOG_FILE).size;
    const file = fs.openSync(LOG_FILE, 'r');
    const buffer = Buffer.alloc(Math.min(size, 16384));
    fs.readSync(file, buffer, 0, buffer.length, size - buffer.length);
    fs.closeSync(file);
    return logTail(buffer.toString('utf8'));
  } catch {
    return [];
  }
}

const VERBS = {
  status: async () => told(await whoIsThere()),
  start,
  stop,
  version: async () => ({ ok: true, version: version(), node: process.version }),
  log: async () => ({ ok: true, lines: log() }),
};

function serveChrome() {
  const unframe = createUnframer();
  let last = Promise.resolve();
  const answer = (message) => new Promise((resolve) => process.stdout.write(frame(message), resolve));
  process.stdout.on('error', () => process.exit(0)); // Chrome went away while we were answering
  process.stdin.on('data', (chunk) => {
    let messages;
    try {
      messages = unframe(chunk);
    } catch {
      process.exit(1); // not Chrome's protocol: there is no way to find the next message
    }
    for (const message of messages) {
      const verb = verbOf(message);
      last = last.then(async () => {
        if (!verb) return answer({ ok: false, reason: 'unknown-verb' });
        try {
          return await answer({ verb, ...(await VERBS[verb]()) });
        } catch (error) {
          return answer({ verb, ok: false, reason: 'failed', detail: String(error?.message || error).slice(0, 300) });
        }
      });
    }
  });
  // Finish what was asked, then leave. The connector is a process of its own.
  process.stdin.on('end', () => last.finally(() => process.exit(0)));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) serveChrome();
