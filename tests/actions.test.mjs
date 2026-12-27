// Actions in apps without doing them first: a job written from looking at a
// page, how its elements are matched, the record of its dry run, and the lock
// that keeps an unchecked job from being pressed by an app.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fillStep, fillTarget, getJob, noteCheck, pickTarget, readyToAct, resolveTarget, saveJob, scoreTarget, writeJob,
} from '../dist/jobs/index.js';
import { createBroker, validateApp } from '../dist/apps/index.js';

const memory = () => { const data = new Map(); return { get: async (k) => data.get(k) ?? undefined, set: async (k, v) => { data.set(k, structuredClone(v)); } }; };
const POST = 'https://social.test/post/42';
const like = (over = {}) => ({
  id: 'like-post',
  name: 'Like a post',
  inputs: [{ name: 'post', example: POST, description: 'The post' }],
  steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', target: { tag: 'BUTTON', label: 'Like' } }],
  ...over,
});
const el = (ref, target) => ({ ref, target });

test('actions: steps written from a page become a job in the same form as a recorded one', () => {
  const built = writeJob(like(), 5000);
  assert.equal(built.ok, true);
  const { job } = built;
  assert.equal(job.id, 'like-post');
  assert.equal(job.site, 'social.test', 'the site is that of the example address');
  assert.equal(job.authored, true);
  assert.equal(job.check, undefined, 'a written job starts unchecked');
  assert.deepEqual(job.steps, [
    { tool: 'navigate', input: { url: '{{post}}' }, says: 'Open {{post}}' },
    { tool: 'click', input: {}, target: { tag: 'button', label: 'Like' }, says: 'Press button "Like"' },
  ]);
  assert.deepEqual(job.inputs, [{ name: 'post', description: 'The post', example: POST }]);
  // The existing runner fills it like any job, and holds the address to the job's own site.
  assert.deepEqual(fillStep(job.steps[0], { post: 'https://social.test/post/7' }, job.site), { ok: true, input: { url: 'https://social.test/post/7' } });
  assert.match(fillStep(job.steps[0], { post: 'https://evil.test/post/7' }, job.site).problem, /must be an address on social\.test/);
});

test('actions: a written job is refused with reasons the agent can act on', () => {
  const errors = (draft) => { const built = writeJob(draft); assert.equal(built.ok, false); return built.errors.join(' | '); };
  assert.match(errors(like({ steps: [{ tool: 'click', target: { label: 'Like' } }] })), /Step 1 must be navigate/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '/post/42' }] })), /full web address/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', target: { tag: 'button' } }] })), /names one element/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click' }] })), /names one element/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'submit_form' }] })), /is not a step/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '{{page}}' }, { tool: 'click', target: { label: 'Like' } }] })), /uses \{\{page\}\}, which is not one of the inputs.*"post" is not used/);
  assert.match(errors(like({ inputs: [{ name: 'post', example: '' }] })), /needs an example/);
  assert.match(errors(like({ steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'type_text', target: { label: 'Reply' } }] })), /needs "text"/);
  assert.match(errors(like({ name: '' })), /needs a name/);
  assert.match(errors(like({ steps: [] })), /needs steps/);
});

test('actions: typing, choosing and a selector with an input in it', () => {
  const built = writeJob({
    name: 'Reply',
    inputs: [{ name: 'id', example: 'p"1' }, { name: 'words', example: 'Thanks' }],
    steps: [
      { tool: 'navigate', url: 'https://social.test/feed' },
      { tool: 'type_text', target: { selector: '[data-id="{{id}}"] textarea' }, text: '{{words}}', press_enter: true },
      { tool: 'select_option', target: { name: 'audience' }, value: 'Everyone' },
      { tool: 'press_key', key: 'Escape' },
    ],
  });
  assert.equal(built.ok, true);
  const [, type, choose, key] = built.job.steps;
  assert.deepEqual(type.input, { text: '{{words}}', press_enter: true });
  assert.deepEqual(choose.input, { value: 'Everyone' });
  assert.deepEqual(key, { tool: 'press_key', input: { key: 'Escape' }, says: 'Press the Escape key' });
  // A value cannot break out of the selector it is put in.
  const filled = fillTarget(type.target, { id: 'x"], body *, [y="' });
  assert.equal(filled.ok, true);
  assert.doesNotMatch(filled.target.selector.replace(/\\[0-9a-f]+ /g, ''), /["\],*]\s*body/);
  assert.equal(fillTarget(type.target, { id: 'ab-1' }).target.selector, '[data-id="ab-1"] textarea');
  assert.deepEqual(fillTarget(type.target, {}), { ok: false, missing: ['id'] });
  assert.equal(fillTarget(choose.target, {}).target, choose.target, 'a target without marks is left as it is');
});

test('actions: a written target is taken only when exactly one element fits', () => {
  const target = writeJob(like()).job.steps[1].target;
  const likeButton = { tag: 'button', label: 'Like', text: '♥' };
  const one = [el('r1', { tag: 'button', text: 'Save' }), el('r2', likeButton)];
  assert.deepEqual(resolveTarget(target, one, true), { count: 1, fits: [one[1]], pick: one[1] });
  // What the control shows counts as its label: whoever wrote the job saw the words, not the markup.
  assert.equal(resolveTarget(target, [el('r1', { tag: 'button', text: 'Like' })], true).pick.ref, 'r1');
  // A wrong name is not found, and nothing is picked.
  assert.deepEqual(resolveTarget({ tag: 'button', label: 'Likee' }, one, true), { count: 0, fits: [] });
  assert.equal(resolveTarget({ tag: 'a', label: 'Like' }, one, true).count, 0, 'the kind of element must match when given');
  // Three that fit: counted, and none is picked, so none can be pressed.
  const three = [el('r1', likeButton), el('r2', likeButton), el('r3', likeButton)];
  const unclear = resolveTarget(target, three, true);
  assert.equal(unclear.count, 3);
  assert.equal(unclear.pick, undefined);
  // Unless the job says which one.
  assert.equal(resolveTarget({ ...target, nth: 1 }, three, true).pick.ref, 'r2');
  assert.equal(resolveTarget({ ...target, nth: 5 }, three, true).pick, undefined);
  // Everything a written target says must hold.
  assert.equal(scoreTarget({ tag: 'button', label: 'Like', testid: 'like' }, { tag: 'button', label: 'Like', testid: 'unlike' }, true), 0);
  // A selector is matched in the page; the elements handed in are those it matched.
  assert.equal(resolveTarget({ tag: '', selector: '.like' }, [el('r9', { tag: 'div', role: 'button' })], true).pick.ref, 'r9');
});

test('actions: a recorded job still takes the first of several alike, as before', () => {
  const target = { tag: 'button', text: 'Post reply' };
  const three = [el('r1', target), el('r2', target), el('r3', target)];
  assert.equal(pickTarget(target, three).ref, 'r1');
  assert.equal(resolveTarget(target, three).count, 3);
  assert.equal(pickTarget({ ...target, nth: 2 }, three).ref, 'r3');
});

test('actions: the dry run is kept on the job, and decides whether an app may use it', async () => {
  const store = memory();
  const { job } = writeJob(like());
  await saveJob(store, job);
  assert.equal(readyToAct(await getJob(store, 'like-post')), false, 'written and never checked');
  await noteCheck(store, 'like-post', 'failed', 'Step(s) 2 not found exactly once.', 1000);
  assert.deepEqual((await getJob(store, 'like-post')).check, { at: new Date(1000).toISOString(), state: 'failed', result: 'Step(s) 2 not found exactly once.' });
  assert.equal(readyToAct(await getJob(store, 'like-post')), false);
  await noteCheck(store, 'like-post', 'partial', 'Step(s) 3 could not be checked without pressing.');
  assert.equal(readyToAct(await getJob(store, 'like-post')), true);
  await noteCheck(store, 'like-post', 'ok', 'Every step was found.');
  assert.equal(readyToAct(await getJob(store, 'like-post')), true);
  // Writing the job again starts over: the new steps were never checked.
  await saveJob(store, writeJob(like({ steps: [{ tool: 'navigate', url: '{{post}}' }, { tool: 'click', target: { label: 'Heart' } }] })).job);
  assert.equal(readyToAct(await getJob(store, 'like-post')), false);
  // A job that was really done once needs no dry run.
  assert.equal(readyToAct({}), true);
});

test('actions: an app cannot press an unchecked job, and a checked one still needs the yes every time', async () => {
  const manifest = validateApp({ id: 'feed', name: 'Feed', description: 'd', permissions: { adapters: ['social.feed'], jobs: ['like-post'] }, html: '<body></body>' }).app;
  const log = [];
  const brokerWith = (card, answer = true) => createBroker(manifest, {
    store: memory(),
    jobCard: async () => card,
    confirmJob: async (job, values) => (log.push(['confirm', values]), answer),
    runJob: async (id, values) => (log.push(['run', id, values]), { ok: true, text: 'done' }),
  });
  const card = { id: 'like-post', name: 'Like a post', description: '', site: 'social.test', inputs: [{ name: 'post', description: 'The post' }] };

  const refused = await brokerWith({ ...card, unchecked: true }).handle('jobs.run', { id: 'like-post', values: { post: POST } });
  assert.equal(refused.ok, false);
  assert.match(refused.text, /has not been checked/);
  assert.deepEqual(log, [], 'the person is not even asked, and nothing runs');

  assert.deepEqual(await brokerWith(card, false).handle('jobs.run', { id: 'like-post', values: { post: POST } }), { ok: false, text: 'The person said no.' });
  assert.deepEqual(log, [['confirm', { post: POST }]]);
  assert.deepEqual(await brokerWith(card).handle('jobs.run', { id: 'like-post', values: { post: POST } }), { ok: true, text: 'done' });
  assert.deepEqual(log.at(-1), ['run', 'like-post', { post: POST }]);
});
