import test from 'node:test';
import assert from 'node:assert/strict';
import { connectRows } from '../panel/connect.js';

test('connect rows: placeholders until the connector has said where it lives', () => {
  const { exact, rows } = connectRows(undefined);
  assert.equal(exact, false);
  assert.deepEqual(rows.map((r) => r.id), ['claude-code', 'claude-desktop', 'gemini', 'cursor']);
  assert.match(rows[0].text, /^claude mcp add --scope user openagent -- "node" "\/path\/to\/open-agents\/connector\/server\.mjs"$/);
  assert.ok(rows.every((r) => r.seen === 0));
});

test('connect rows: exact paths, quoted for a shell and valid as config', () => {
  const paths = { node: '/opt/my node/bin/node', server: 'C:\\Users\\me\\open-agents\\connector\\server.mjs' };
  const { exact, rows } = connectRows({ paths });
  assert.equal(exact, true);
  assert.ok(rows[0].text.includes('"/opt/my node/bin/node"'));
  const parsed = JSON.parse(rows[1].text);
  assert.deepEqual(parsed.mcpServers.openagent, { command: paths.node, args: [paths.server] });
  assert.equal(rows[3].text, rows[1].text);
});

test('connect rows: an app that called in is marked, by the name it gave', () => {
  const { rows } = connectRows({
    clients: {
      'claude-code': { name: 'claude-code', version: '2.1.191', at: 5 },
      'claude-ai': { name: 'claude-ai', version: '1.0', at: 7 },
      'gemini-cli-mcp-client': { name: 'gemini-cli-mcp-client', at: 9 },
      'some-ide': { name: 'some-ide', at: 3 },
    },
  });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by['claude-code'].seen, 5);
  assert.equal(by['claude-code'].version, '2.1.191');
  assert.equal(by['claude-desktop'].seen, 7);
  assert.equal(by.gemini.seen, 9);
  assert.equal(by.cursor.seen, 0);
  assert.equal(by['other:some-ide'].kind, 'other');
});
