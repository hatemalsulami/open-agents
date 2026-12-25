// Translates Claude Code's stream of JSON lines (`claude -p --output-format
// stream-json`) into the events the panel already knows how to draw. Pure: one
// parsed line in, zero or more panel events out.

export type PanelEvent =
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; state: 'running' | 'ok' | 'error'; summary?: string; detail?: string }
  | { kind: 'error'; text: string; needsSetup?: boolean }
  /** Not drawn: the id that lets the next message continue this conversation. */
  | { kind: 'usage'; usage: { input: number; output: number; cached: number; costUsd: number; turns: number } }
  | { kind: 'conversation'; id: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const TOOL_PREFIX = /^mcp__openagent__/;

/** A tool result's content is a string or a list of blocks; only its text is shown. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (isRecord(block) && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n');
}

export function createClaudeMapper() {
  const calls = new Map<string, { name: string; input: unknown }>();

  return function map(line: unknown): PanelEvent[] {
    if (!isRecord(line)) return [];
    const events: PanelEvent[] = [];
    const message = isRecord(line.message) ? line.message : undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];

    if (line.type === 'system' && line.subtype === 'init' && typeof line.session_id === 'string') {
      events.push({ kind: 'conversation', id: line.session_id });
    }

    if (line.type === 'assistant') {
      for (const block of blocks) {
        if (!isRecord(block)) continue;
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          events.push({ kind: 'assistant', text: block.text });
        }
        if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          const call = { name: block.name.replace(TOOL_PREFIX, ''), input: block.input ?? {} };
          calls.set(block.id, call);
          events.push({ kind: 'tool', id: block.id, ...call, state: 'running' });
        }
      }
    }

    if (line.type === 'user') {
      for (const block of blocks) {
        if (!isRecord(block) || block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
        const call = calls.get(block.tool_use_id);
        if (!call) continue;
        const text = resultText(block.content);
        events.push({
          kind: 'tool',
          id: block.tool_use_id,
          ...call,
          state: block.is_error === true ? 'error' : 'ok',
          summary: (text.split('\n')[0] ?? '').slice(0, 200),
          detail: text.slice(0, 4000),
        });
      }
    }

    if (line.type === 'result') {
      // What the message cost, as Claude Code itself reports it.
      const used = isRecord(line.usage) ? line.usage : {};
      const amount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
      events.push({
        kind: 'usage',
        usage: {
          input: amount(used.input_tokens) + amount(used.cache_creation_input_tokens),
          output: amount(used.output_tokens),
          cached: amount(used.cache_read_input_tokens),
          costUsd: amount(line.total_cost_usd),
          turns: amount(line.num_turns),
        },
      });
      if (typeof line.session_id === 'string') events.push({ kind: 'conversation', id: line.session_id });
      if (line.is_error === true) {
        const text = typeof line.result === 'string' && line.result ? line.result : 'Claude Code stopped with an error.';
        events.push({ kind: 'error', text, needsSetup: /log ?in|logged in|api key|authenticat/i.test(text) });
      }
    }
    return events;
  };
}
