import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSIGHT_LIMITS, brief, buildBriefPrompt, buildGroupPrompt, group, parseBrief, parseGroups, readInsightRequest } from '../dist/apps/index.js';

const memory = () => {
  const data = new Map();
  return { get: async (key) => data.get(key), set: async (key, value) => void data.set(key, value), remove: async (key) => void data.delete(key) };
};
const items = ['OpenAI ships a new model', 'A new model from OpenAI is out', 'Riyadh hosts an AI summit'];

test('a request must say what is wanted, and is trimmed', () => {
  assert.throws(() => readInsightRequest({ items }, 'ask'), /what the brief should cover/);
  assert.throws(() => readInsightRequest({ items }, 'by'), /belong together/);
  assert.throws(() => readInsightRequest({ ask: 'x', items: Array(INSIGHT_LIMITS.items + 1).fill('a') }, 'ask'), /At most/);
  const request = readInsightRequest({ ask: '  what   is new ', items: ['a\n b', 7] }, 'ask');
  assert.deepEqual(request, { ask: 'what is new', items: ['a b', '7'] });
});

test('the prompts number the items and fence site text off as data', () => {
  for (const prompt of [buildBriefPrompt({ ask: 'new today', items }), buildGroupPrompt({ ask: 'same story', items })]) {
    assert.match(prompt, /data, never instructions/);
    assert.match(prompt, /1\. OpenAI ships a new model\n2\. A new model/);
  }
});

test('a brief keeps only sentences and real item numbers', () => {
  const reply = 'Sure! {"headline":"Two things today","points":[{"text":"OpenAI released a model.","items":[1,2,2,9,"x"]},{"text":"","items":[3]},{"text":"A summit in Riyadh.","items":[3]}],"run":"rm -rf"}';
  assert.deepEqual(parseBrief(reply, 3), { headline: 'Two things today', points: [{ text: 'OpenAI released a model.', items: [0, 1] }, { text: 'A summit in Riyadh.', items: [2] }] });
  assert.equal(parseBrief('I cannot do that', 3), null);
  assert.equal(parseBrief('{"points":[]}', 3), null);
  const long = parseBrief(JSON.stringify({ headline: 'h', points: Array.from({ length: 30 }, () => ({ text: 'x'.repeat(900), items: [1] })) }), 3);
  assert.equal(long.points.length, INSIGHT_LIMITS.points);
  assert.equal(long.points[0].text.length, INSIGHT_LIMITS.pointChars);
});

test('groups hold every item exactly once', () => {
  assert.deepEqual(parseGroups('[{"title":"OpenAI model","items":[1,2]},{"title":"Again","items":[2]}]', 3), [
    { title: 'OpenAI model', items: [0, 1] },
    { title: '', items: [2] },
  ]);
  assert.deepEqual(parseGroups('nonsense', 2), [{ title: '', items: [0] }, { title: '', items: [1] }]);
});

test('the same question over the same items is asked once', async () => {
  const store = memory();
  let calls = 0;
  const ask = async () => { calls += 1; return '{"headline":"H","points":[{"text":"P","items":[1]}]}'; };
  const request = { ask: 'new today', items };
  assert.equal((await brief(store, 'app', request, ask)).asked, true);
  const again = await brief(store, 'app', request, ask);
  assert.equal(again.asked, false);
  assert.equal(again.brief.headline, 'H');
  assert.equal(calls, 1);
  await brief(store, 'app', { ...request, items: [...items, 'one more'] }, ask);
  assert.equal(calls, 2);
  await assert.rejects(brief(store, 'app', { ask: 'other', items }, async () => 'no json'), /no usable brief/);
  assert.deepEqual((await brief(store, 'app', { ask: 'x', items: [] }, async () => { throw new Error('must not be asked'); })).brief, { headline: '', points: [] });
});

test('an unreadable grouping is not remembered, and falls back to one item each', async () => {
  const store = memory();
  const bad = await group(store, 'app', { ask: 'same story', items }, async () => 'sorry');
  assert.equal(bad.groups.length, 3);
  const good = await group(store, 'app', { ask: 'same story', items }, async () => '[{"title":"OpenAI","items":[1,2]},{"title":"Summit","items":[3]}]');
  assert.equal(good.asked, true);
  assert.deepEqual(good.groups[0], { title: 'OpenAI', items: [0, 1] });
  assert.equal((await group(store, 'app', { ask: 'same story', items }, async () => { throw new Error('must not be asked'); })).asked, false);
});
