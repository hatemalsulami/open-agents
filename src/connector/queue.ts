// Hands tool calls from the protocol side to the extension and brings the
// results back. The extension asks for work (a long poll); a call waits here
// until it is collected, answered, or times out.

import type { ToolDefinition, ToolOutcome } from './mcp.js';

export interface PendingCall {
  id: number;
  name: string;
  input: Record<string, unknown>;
}

export interface QueueOptions {
  /** How long a call may wait for the extension to answer. */
  callTimeoutMs?: number;
  /** How long one poll is held open when there is no work. */
  pollHoldMs?: number;
  /** After this long without a poll the extension counts as disconnected. */
  presenceMs?: number;
  now?: () => number;
}

export const NOT_CONNECTED =
  'OpenAgent is not connected to this bridge. In Chrome, open the OpenAgent side panel → Settings and turn on ' +
  '"Let Claude Code and Gemini CLI use this browser". Chrome must be running. Then try again.';

export function createQueue(options: QueueOptions = {}) {
  const callTimeoutMs = options.callTimeoutMs ?? 120_000;
  const pollHoldMs = options.pollHoldMs ?? 20_000;
  const presenceMs = options.presenceMs ?? 45_000;
  const now = options.now ?? Date.now;

  let nextId = 1;
  let lastPollAt = 0;
  let tools: ToolDefinition[] = [];
  let onToolsChanged: (() => void) | undefined;
  const waiting: PendingCall[] = [];
  const answers = new Map<number, (outcome: ToolOutcome) => void>();
  let poller: ((call: PendingCall | null) => void) | undefined;

  const connected = () => lastPollAt > 0 && now() - lastPollAt < presenceMs;

  return {
    connected,
    tools: () => (connected() ? tools : []),
    onToolsChanged(listener: () => void) {
      onToolsChanged = listener;
    },

    /** The extension announces what it can do. */
    hello(definitions: ToolDefinition[]) {
      const changed = JSON.stringify(definitions.map((tool) => tool.name)) !== JSON.stringify(tools.map((t) => t.name));
      tools = definitions;
      lastPollAt = now();
      if (changed) onToolsChanged?.();
    },
    needsHello: () => tools.length === 0,

    /** The extension asks for the next call; resolves with null when there is none. */
    poll(): Promise<PendingCall | null> {
      lastPollAt = now();
      const ready = waiting.shift();
      if (ready) return Promise.resolve(ready);
      poller?.(null); // only one poll is held at a time
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (poller === done) poller = undefined;
          resolve(null);
        }, pollHoldMs);
        const done = (call: PendingCall | null) => {
          clearTimeout(timer);
          resolve(call);
        };
        poller = done;
      });
    },

    /** The extension reports the result of a call. */
    answer(id: number, outcome: ToolOutcome): boolean {
      const resolve = answers.get(id);
      if (!resolve) return false;
      answers.delete(id);
      resolve(outcome);
      return true;
    },

    /** The protocol side asks for a tool to be run in the browser. */
    call(name: string, input: Record<string, unknown>): Promise<ToolOutcome> {
      if (!connected()) return Promise.resolve({ ok: false, text: NOT_CONNECTED });
      const call: PendingCall = { id: nextId++, name, input };
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          answers.delete(call.id);
          const index = waiting.indexOf(call);
          if (index >= 0) waiting.splice(index, 1);
          resolve({ ok: false, text: `The browser did not answer "${name}" in time. ${connected() ? '' : NOT_CONNECTED}`.trim() });
        }, callTimeoutMs);
        answers.set(call.id, (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        });
        if (poller) {
          const deliver = poller;
          poller = undefined;
          deliver(call);
        } else {
          waiting.push(call);
        }
      });
    },
  };
}
