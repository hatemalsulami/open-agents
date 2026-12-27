// The agent apps a person can link to this browser, and the exact line or
// config each one needs. No DOM and no chrome.* here: main.js draws the rows.

const PLACEHOLDER = { node: 'node', server: '/path/to/open-agents/connector/server.mjs' };

const quote = (value) => `"${String(value).replace(/(["\\$`])/g, '\\$1')}"`;
const config = (paths) => JSON.stringify({ mcpServers: { openagent: { command: paths.node, args: [paths.server] } } }, null, 2);

/** `match` reads the name an app gives when it calls in. The first that fits wins. */
export const APPS = [
  { id: 'claude-code', name: 'Claude Code', kind: 'command', match: /claude[-_ ]?code/i, text: (p) => `claude mcp add --scope user openagent -- ${quote(p.node)} ${quote(p.server)}` },
  { id: 'claude-desktop', name: 'Claude Desktop', kind: 'config', match: /claude/i, text: config },
  { id: 'gemini', name: 'Gemini CLI', kind: 'command', match: /gemini/i, text: (p) => `gemini mcp add openagent ${quote(p.node)} ${quote(p.server)}` },
  { id: 'cursor', name: 'Cursor', kind: 'config', match: /cursor/i, text: config },
];

/** How a person knows an app that called in, from the name it gave itself. */
export const appName = (given) => APPS.find((app) => app.match.test(given || ''))?.name ?? String(given || '').trim().slice(0, 30);

/**
 * @param {{paths?: {node: string, server: string}, clients?: Record<string, {name: string, version?: string, at: number}>}} [links]
 * @returns {{exact: boolean, rows: {id: string, name: string, kind: 'command'|'config'|'other', text: string, seen: number, version: string}[]}}
 */
export function connectRows(links) {
  const exact = typeof links?.paths?.server === 'string' && links.paths.server.length > 0;
  const paths = exact ? { node: links.paths.node || 'node', server: links.paths.server } : PLACEHOLDER;
  const rows = APPS.map((app) => ({ id: app.id, name: app.name, kind: app.kind, text: app.text(paths), seen: 0, version: '' }));
  for (const client of Object.values(links?.clients || {})) {
    if (!client || typeof client.name !== 'string') continue;
    const app = APPS.find((candidate) => candidate.match.test(client.name));
    const at = Number(client.at) || 0;
    const row = app
      ? rows.find((candidate) => candidate.id === app.id)
      : rows[rows.push({ id: `other:${client.name}`, name: client.name, kind: 'other', text: '', seen: 0, version: '' }) - 1];
    if (at >= row.seen) Object.assign(row, { seen: at, version: String(client.version || '') });
  }
  return { exact, rows };
}
