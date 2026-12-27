import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_COLORS, TITLE_MAX, groupTitle, mayGroup, numberedName, openedByItsPage, pickColor, whyNotClose, whyNotUse } from '../dist/tabs/index.js';
import { SESSION_COLORS } from '../background/session.js';
import { appName } from '../panel/connect.js';
import { createQueue } from '../dist/connector/index.js';

test('tab groups: named after the task, one line, at most 30 characters', () => {
  assert.equal(groupTitle('  Check my\nSlack   mentions '), 'Check my Slack mentions');
  assert.equal(groupTitle('https://www.example.com/orders'), 'example.com/orders');
  const long = groupTitle('Find this week\'s unanswered posts in the community');
  assert.equal([...long].length <= TITLE_MAX, true);
  assert.match(long, /^Find this week's unanswered.*…$/);
  assert.equal(groupTitle('طلّع منشورات المجتمع'), 'طلّع منشورات المجتمع');
  assert.equal(groupTitle('🛒'.repeat(40)), `${'🛒'.repeat(29)}…`); // never half an emoji
  assert.equal(groupTitle(''), 'OpenAgent');
  assert.equal(groupTitle('x'.repeat(30)), 'x'.repeat(30));
});

test('tab groups: a colour per run, its own if free, else one nobody uses', () => {
  assert.deepEqual([...GROUP_COLORS].sort(), [...SESSION_COLORS].sort());
  assert.equal(pickColor('green', []), 'green');
  assert.equal(pickColor('green', ['green']), 'blue');
  assert.equal(pickColor('green', ['green', 'blue', 'grey']), 'purple');
  assert.equal(pickColor('green', GROUP_COLORS), 'green'); // all taken: repeats rather than fails
  assert.equal(pickColor('nonsense', []), 'blue');
});

test('tab groups: only tabs the agent opened to work in', () => {
  assert.equal(mayGroup({ openedByAgent: true }), true);
  assert.equal(mayGroup({ openedByAgent: false }), false);
  assert.equal(mayGroup({ openedByAgent: true, helper: true }), false);
  assert.equal(mayGroup({ openedByAgent: true, pinned: true }), false);
});

test('tab groups: a tab a page opens belongs to the agent working in that group', () => {
  const agent = { groupId: 7, working: true };
  assert.equal(openedByItsPage({ groupId: 7, url: '' }, agent), true);
  assert.equal(openedByItsPage({ groupId: 7, pendingUrl: 'chrome://newtab/' }, agent), false);
  assert.equal(openedByItsPage({ groupId: 8, url: '' }, agent), false);
  assert.equal(openedByItsPage({ groupId: 7, url: '' }, { ...agent, working: false }), false);
  assert.equal(openedByItsPage({ groupId: -1, url: '' }, { groupId: null, working: true }), false);
});

test('tab rules: another agent\'s tab is not used or closed, and neither is the one the person is on', () => {
  assert.equal(whyNotUse(4, null), null);
  assert.match(whyNotUse(4, 'Export orders'), /another agent \("Export orders"\)/);
  const facts = { holder: null, openedByMe: false, active: false, startedOn: false };
  assert.equal(whyNotClose(4, facts), null); // "close my old tabs" still works
  assert.match(whyNotClose(4, { ...facts, active: true }), /user's own tab/);
  assert.match(whyNotClose(4, { ...facts, startedOn: true }), /user's own tab/);
  assert.equal(whyNotClose(4, { ...facts, active: true, openedByMe: true }), null);
  assert.match(whyNotClose(4, { ...facts, holder: 'B' }), /another agent/);
});

test('outside apps: named as the person knows them, and told apart', async () => {
  assert.equal(appName('claude-code'), 'Claude Code');
  assert.equal(appName('gemini-cli-mcp-client'), 'Gemini CLI');
  assert.equal(appName('my-agent'), 'my-agent');
  assert.equal(appName(''), '');
  assert.equal(numberedName('Claude Code', []), 'Claude Code');
  assert.equal(numberedName('Claude Code', ['Claude Code', 'Claude Code 2']), 'Claude Code 3');

  const queue = createQueue({ pollHoldMs: 50 });
  queue.hello([{ name: 'navigate', description: '', input_schema: {} }]);
  const calls = [];
  for (const args of [[undefined, { id: 'a', name: 'x' }], ['run-1', { id: 'a', name: 'x' }], []]) {
    const answer = queue.call('navigate', {}, ...args);
    const call = await queue.poll();
    calls.push({ run: call.run, client: call.client?.id });
    queue.answer(call.id, { ok: true, text: '' });
    await answer;
  }
  assert.deepEqual(calls, [{ run: undefined, client: 'a' }, { run: 'run-1', client: undefined }, { run: undefined, client: undefined }]);
});
