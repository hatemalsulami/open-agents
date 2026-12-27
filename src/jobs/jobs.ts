// A saved job: something the agent did once on a site, kept as steps that can
// be run again without a model. While the agent works, each thing it does to a
// page is traced with a lasting description of the element it touched (a ref
// from one reading of a page means nothing on the next). Saving a job turns
// that trace into steps, and the values the person will change next time into
// named inputs.
//
// Pure: storage is handed in, and running a step is the caller's.

import { inTurn } from '../adapters/in-turn.js';
import type { KeyValueStore } from '../adapters/types.js';
import { nextJobHealth } from './health.js';
import type { JobEnd, JobHealth } from './health.js';

/** What an element is, in terms that survive a reload of its page. */
export interface Target {
  tag: string;
  type?: string;
  role?: string;
  id?: string;
  name?: string;
  testid?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  href?: string;
  /** Which one it was, counted from 0, when several on the page read the same. */
  nth?: number;
  /** Written jobs only: a CSS selector for the element. May hold {{input}} marks. */
  selector?: string;
}

export type JobTool = 'navigate' | 'click' | 'type_text' | 'select_option' | 'press_key';
const JOB_TOOLS: readonly string[] = ['navigate', 'click', 'type_text', 'select_option', 'press_key'];

export interface JobStep {
  tool: JobTool;
  /** The tool's arguments, without a ref. Text may hold {{input}} marks. */
  input: Record<string, string | boolean>;
  /** The element the step acts on, for click, type_text and select_option. */
  target?: Target;
  /** The step in plain words, for the person. */
  says: string;
}

export interface TracedStep extends JobStep {
  /** The page the step was done on. */
  on: string;
  at: number;
  /** The job this step was saved into, once it was. */
  job?: string;
}

export interface JobInput {
  name: string;
  description: string;
  /** The value used when the job was saved. */
  example: string;
}

export interface Job {
  id: string;
  name: string;
  description: string;
  /** The site it works on, e.g. "youtube.com". */
  site: string;
  inputs: JobInput[];
  steps: JobStep[];
  createdAt: string;
  runs: number;
  lastRunAt: string | null;
  /** How the last run ended, in one line. */
  lastResult: string;
  /** True when the steps were written from looking at the page, and never done. */
  authored?: boolean;
  /** The last dry run: whether each step's element was found, with nothing pressed. */
  check?: JobCheck;
  /** Whether its steps still find their elements. Starts anew when the job is saved again. */
  health?: JobHealth;
}

export interface JobCheck {
  at: string;
  /** ok: every element found once. partial: the rest need a press first. failed: one was missing or unclear. */
  state: 'ok' | 'partial' | 'failed';
  result: string;
}

/** Whether a job may be run from an app: a written job only after a dry run that did not fail. */
export const readyToAct = (job: Pick<Job, 'authored' | 'check'>): boolean =>
  !job.authored || job.check?.state === 'ok' || job.check?.state === 'partial';

const JOBS = 'jobs.saved';
const TRACES = 'jobs.traces';
const MAX_JOBS = 60;
const MAX_STEPS = 40;
const MAX_TRACES = 8;

const clip = (value: unknown, max: number): string =>
  (typeof value === 'string' ? value : value == null ? '' : String(value)).replace(/\s+/g, ' ').trim().slice(0, max);

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
};

type Traces = Record<string, { at: number; steps: TracedStep[] }>;

/** Keeps one thing the agent did, under the conversation that did it. */
export function traceStep(store: KeyValueStore, owner: string, step: Omit<TracedStep, 'at'>, now: number = Date.now()): Promise<void> {
  return inTurn(TRACES, async () => {
    if (!JOB_TOOLS.includes(step.tool)) return;
    const traces = (await store.get<Traces>(TRACES)) ?? {};
    const mine = traces[owner] ?? { at: now, steps: [] };
    mine.at = now;
    mine.steps = [...mine.steps, { ...step, at: now }].slice(-MAX_STEPS);
    traces[owner] = mine;
    // Only the conversations that worked most recently are kept.
    const kept = Object.entries(traces).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_TRACES);
    await store.set(TRACES, Object.fromEntries(kept));
  });
}

export async function readTrace(store: KeyValueStore, owner: string): Promise<TracedStep[]> {
  return ((await store.get<Traces>(TRACES)) ?? {})[owner]?.steps ?? [];
}

export async function clearTrace(store: KeyValueStore, owner: string): Promise<void> {
  await inTurn(TRACES, async () => {
    const traces = (await store.get<Traces>(TRACES)) ?? {};
    delete traces[owner];
    await store.set(TRACES, traces);
  });
}

export interface JobDraft {
  id?: string;
  name: string;
  description?: string;
  /** What changes from one run to the next, with the value used this time. */
  inputs?: { name: string; value: string; description?: string }[];
  /** Step numbers to keep, counted from 1 over the trace. All when left out. */
  keep?: number[];
}

export type BuildResult = { ok: true; job: Job } | { ok: false; errors: string[] };

const mark = (name: string): string => `{{${name}}}`;

/** Puts {{name}} wherever the value was used: as typed, and as it appears inside an address. */
function withMarks(text: string, inputs: { name: string; value: string }[], used: Set<string>): string {
  let out = text;
  // Longer values first, so one value inside another is not cut in two.
  for (const { name, value } of [...inputs].sort((a, b) => b.value.length - a.value.length)) {
    const forms = [...new Set([value, encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, '+')])];
    for (const form of forms) {
      if (!form || !out.includes(form)) continue;
      out = out.split(form).join(mark(name));
      used.add(name);
    }
  }
  return out;
}

const slug = (name: string, fallback: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || fallback;

/** The id a draft will be saved under. A name with no Latin letters needs an id of its own to be replaced later. */
export function jobIdOf(draft: { id?: unknown; name: string }, now: number = Date.now()): string {
  return slug(clip(draft.id, 40) || clip(draft.name, 80), `job-${now.toString(36)}`);
}

/** Marks traced steps as saved into a job, so the next job starts after them. */
export function markSaved(store: KeyValueStore, owner: string, numbers: number[], job: string): Promise<void> {
  return inTurn(TRACES, async () => {
    const traces = (await store.get<Traces>(TRACES)) ?? {};
    const mine = traces[owner];
    if (!mine) return;
    for (const n of numbers) { const step = mine.steps[n - 1]; if (step) step.job = job; }
    await store.set(TRACES, traces);
  });
}

/** Turns what was traced into a job. Nothing is stored. */
export function buildJob(draft: JobDraft, trace: TracedStep[], now: number = Date.now()): BuildResult {
  const errors: string[] = [];
  const name = clip(draft.name, 80);
  if (!name) errors.push('A job needs a name.');

  const inputs = (draft.inputs ?? []).map((input) => ({
    name: clip(input.name, 30),
    value: typeof input.value === 'string' ? input.value : String(input.value ?? ''),
    description: clip(input.description, 160),
  }));
  for (const input of inputs) {
    if (!/^[a-z][a-z0-9_]*$/.test(input.name)) errors.push(`Input name "${input.name}" must be lower-case letters, digits and _ (for example "query").`);
    if (!input.value.trim()) errors.push(`Input "${input.name}" needs the value that was used this time.`);
  }
  if (new Set(inputs.map((input) => input.name)).size !== inputs.length) errors.push('Two inputs have the same name.');

  let picked = trace;
  if (draft.keep) {
    const wanted = [...new Set(draft.keep)].sort((a, b) => a - b);
    const missing = wanted.filter((n) => !Number.isInteger(n) || n < 1 || n > trace.length);
    if (missing.length) errors.push(`keep names step(s) ${missing.join(', ')}, but there are ${trace.length} steps.`);
    picked = wanted.filter((n) => !missing.includes(n)).map((n) => trace[n - 1]!);
  }
  if (!picked.length) errors.push('Nothing was done on a page in this conversation yet, so there is nothing to save. Do the task first, then save it.');
  if (errors.length) return { ok: false, errors };

  const first = picked[0]!;
  const startsAt = first.tool === 'navigate' ? String(first.input.url ?? '') : first.on;
  // A job has to start somewhere of its own: the page its first step was done on.
  const steps: JobStep[] = first.tool === 'navigate' || !/^https?:/i.test(first.on)
    ? []
    : [{ tool: 'navigate', input: { url: first.on }, says: `Opened ${first.on}` }];

  const used = new Set<string>();
  for (const step of picked) {
    const input: Record<string, string | boolean> = {};
    for (const [key, value] of Object.entries(step.input)) {
      if (key === 'ref') continue;
      input[key] = typeof value === 'string' ? withMarks(value, inputs, used) : value;
    }
    steps.push({ tool: step.tool, input, ...(step.target ? { target: step.target } : {}), says: withMarks(clip(step.says, 200), inputs, new Set()) });
  }
  const unused = inputs.filter((input) => !used.has(input.name));
  if (unused.length) {
    return { ok: false, errors: unused.map((input) => `Input "${input.name}": the value "${clip(input.value, 60)}" was not typed, chosen or opened in any kept step, so it cannot be changed next time. Give the value exactly as it was used.`) };
  }

  return {
    ok: true,
    job: {
      id: jobIdOf({ id: draft.id, name }, now),
      name,
      description: clip(draft.description, 240),
      site: hostOf(startsAt),
      inputs: inputs.map((input) => ({ name: input.name, description: input.description, example: clip(input.value, 120) })),
      steps: steps.slice(0, MAX_STEPS + 1),
      createdAt: new Date(now).toISOString(),
      runs: 0,
      lastRunAt: null,
      lastResult: '',
    },
  };
}

/** A step as the agent writes it: the tool, its values, and the element by a lasting description. */
export interface WrittenStep {
  tool: string;
  url?: string;
  text?: string;
  value?: string;
  key?: string;
  press_enter?: boolean;
  target?: Partial<Target>;
  says?: string;
}

export interface WrittenDraft {
  id?: string;
  name: string;
  description?: string;
  /** What changes from one run to the next, with a real value to try the job with. */
  inputs?: { name: string; example: string; description?: string }[];
  steps: WrittenStep[];
}

const TARGET_KEYS = ['tag', 'type', 'role', 'id', 'name', 'testid', 'label', 'placeholder', 'text', 'href', 'selector'] as const;
/** The fields that say which element is meant; tag, type and role alone do not. */
const NAMING_KEYS = ['id', 'name', 'testid', 'label', 'placeholder', 'text', 'href', 'selector'] as const;
const MARKS = /\{\{([a-z][a-z0-9_]*)\}\}/g;

/** A target in words, for the person and for the agent. */
export function sayTarget(target: Partial<Target>): string {
  const kind = `${target.tag || 'control'}${target.type ? `(${target.type})` : ''}`;
  const named = target.label || target.text || target.placeholder || target.name || target.testid || target.id || target.selector || '';
  return `${kind} "${named}"${target.nth !== undefined ? ` (number ${target.nth + 1} of those)` : ''}`;
}

/**
 * Turns steps written from looking at a page into a job, in the same form as
 * one built from a trace. Nothing was done on the site, so the job is marked
 * as written: it has to pass a dry run before an app may use it.
 */
export function writeJob(draft: WrittenDraft, now: number = Date.now()): BuildResult {
  const errors: string[] = [];
  const name = clip(draft.name, 80);
  if (!name) errors.push('A job needs a name.');

  const inputs = (Array.isArray(draft.inputs) ? draft.inputs : []).map((input) => ({
    name: clip(input?.name, 30),
    example: typeof input?.example === 'string' ? input.example.trim() : '',
    description: clip(input?.description, 160),
  }));
  for (const input of inputs) {
    if (!/^[a-z][a-z0-9_]*$/.test(input.name)) errors.push(`Input name "${input.name}" must be lower-case letters, digits and _ (for example "post").`);
    if (!input.example) errors.push(`Input "${input.name}" needs an example: a real value from the page you looked at, so the job can be dry-run with it.`);
  }
  if (new Set(inputs.map((input) => input.name)).size !== inputs.length) errors.push('Two inputs have the same name.');
  const known = new Map(inputs.map((input) => [input.name, input.example]));
  const used = new Set<string>();
  const noteMarks = (text: string, where: string): void => {
    for (const [, mark] of text.matchAll(MARKS)) {
      if (known.has(mark!)) used.add(mark!); else errors.push(`${where} uses {{${mark}}}, which is not one of the inputs.`);
    }
  };

  const written = Array.isArray(draft.steps) ? draft.steps : [];
  if (!written.length) errors.push('A job needs steps: first navigate to the address, then the control to press.');
  if (written.length > MAX_STEPS) errors.push(`A job may have at most ${MAX_STEPS} steps.`);

  const steps: JobStep[] = [];
  for (const [index, step] of written.slice(0, MAX_STEPS).entries()) {
    const where = `Step ${index + 1}`;
    const tool = clip(step?.tool, 20);
    if (!JOB_TOOLS.includes(tool)) { errors.push(`${where}: "${tool}" is not a step. Use one of ${JOB_TOOLS.join(', ')}.`); continue; }
    const input: Record<string, string | boolean> = {};
    const need = (key: 'url' | 'text' | 'value' | 'key'): string => {
      const value = typeof step[key] === 'string' ? (step[key] as string) : '';
      if (!value.trim()) errors.push(`${where} (${tool}) needs "${key}".`);
      else { input[key] = value; noteMarks(value, where); }
      return value;
    };
    let target: Target | undefined;
    if (tool === 'click' || tool === 'type_text' || tool === 'select_option') {
      const given: Partial<Target> = step.target && typeof step.target === 'object' ? step.target : {};
      const kept: Record<string, string | number> = {};
      for (const key of TARGET_KEYS) {
        const value = key === 'selector' ? String(given[key] ?? '').trim().slice(0, 300) : clip(given[key], key === 'href' ? 200 : 80);
        if (value) kept[key] = key === 'tag' ? value.toLowerCase() : value;
      }
      if (Number.isInteger(given.nth) && (given.nth as number) >= 0) kept.nth = given.nth as number;
      if (!NAMING_KEYS.some((key) => kept[key])) {
        errors.push(`${where} (${tool}) needs a target that names one element: a ref from read_page or find, or target with label, text, testid, id, name, placeholder, href or selector.`);
      } else {
        target = { tag: '', ...kept } as Target;
        if (target.selector) noteMarks(target.selector, `${where}'s selector`);
      }
    }
    let says = clip(step.says, 200);
    if (tool === 'navigate') {
      const url = need('url');
      says ||= `Open ${url}`;
    } else if (tool === 'click') {
      says ||= `Press ${target ? sayTarget(target) : ''}`;
    } else if (tool === 'type_text') {
      const text = need('text');
      if (step.press_enter === true) input.press_enter = true;
      says ||= `Type "${text}" into ${target ? sayTarget(target) : ''}${step.press_enter === true ? ' and press Enter' : ''}`;
    } else if (tool === 'select_option') {
      const value = need('value');
      says ||= `Choose "${value}" in ${target ? sayTarget(target) : ''}`;
    } else {
      const key = need('key');
      says ||= `Press the ${key} key`;
    }
    steps.push({ tool: tool as JobTool, input, ...(target ? { target } : {}), says: clip(says, 200) });
  }

  // A job run from an app starts in a tab of its own, so it has to open its page itself.
  let site = '';
  const first = written[0];
  if (first && clip(first.tool, 20) !== 'navigate') {
    errors.push('Step 1 must be navigate: the address the job starts at (an input such as {{post}} when it is a different item each time).');
  } else if (first && typeof first.url === 'string') {
    const startsAt = first.url.replace(MARKS, (whole, mark: string) => known.get(mark) ?? whole);
    site = /^https?:\/\//i.test(startsAt) ? hostOf(startsAt) : '';
    if (!site) errors.push(`Step 1 must open a full web address (https://…); with the examples it reads "${clip(startsAt, 120)}".`);
  }
  for (const input of inputs) {
    if (!used.has(input.name)) errors.push(`Input "${input.name}" is not used in any step. Put {{${input.name}}} where its value goes, or drop it.`);
  }
  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    job: {
      id: jobIdOf({ id: draft.id, name }, now),
      name,
      description: clip(draft.description, 240),
      site,
      inputs: inputs.map((input) => ({ name: input.name, description: input.description, example: clip(input.example, 400) })),
      steps,
      createdAt: new Date(now).toISOString(),
      runs: 0,
      lastRunAt: null,
      lastResult: '',
      authored: true,
    },
  };
}

/** A value made safe to stand anywhere in a selector: inside quotes or as part of a name. */
const cssEscape = (value: string): string =>
  [...value].map((char) => (/[a-zA-Z0-9_-]/.test(char) ? char : `\\${char.codePointAt(0)!.toString(16)} `)).join('');

/** A step's target with this run's values in its selector. */
export function fillTarget(target: Target, values: Record<string, unknown>): { ok: true; target: Target } | { ok: false; missing: string[] } {
  if (!target.selector || !target.selector.includes('{{')) return { ok: true, target };
  const missing = new Set<string>();
  const selector = target.selector.replace(MARKS, (_, name: string) => {
    const given = values[name];
    if (given == null || String(given).trim() === '') { missing.add(name); return ''; }
    return cssEscape(String(given));
  });
  return missing.size ? { ok: false, missing: [...missing] } : { ok: true, target: { ...target, selector } };
}

export type FillResult =
  | { ok: true; input: Record<string, string | boolean> }
  | { ok: false; missing: string[]; problem?: string };

/** A step's arguments with this run's values in place of the marks. */
export function fillStep(step: JobStep, values: Record<string, unknown>, site?: string): FillResult {
  const missing = new Set<string>();
  const input: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(step.input)) {
    if (typeof value !== 'string') { input[key] = value; continue; }
    const isAddress = step.tool === 'navigate' && key === 'url';
    // When the whole address is one input ("reply to THIS post"), the value is
    // an address itself. It is taken as given, but only on the job's own site,
    // so a job cannot be pointed at another site with the same words.
    const whole = isAddress ? /^\{\{([a-z][a-z0-9_]*)\}\}$/.exec(value) : null;
    if (whole) {
      const given = values[whole[1]!];
      if (given == null || String(given).trim() === '') { missing.add(whole[1]!); continue; }
      const address = String(given).trim();
      const host = hostOf(address);
      if (!/^https?:\/\//i.test(address) || !host) return { ok: false, missing: [], problem: `"${whole[1]}" must be a web address.` };
      if (site && host !== site && !host.endsWith(`.${site}`)) {
        return { ok: false, missing: [], problem: `"${whole[1]}" must be an address on ${site}, where this job was saved; it was on ${host}.` };
      }
      input[key] = address;
      continue;
    }
    // Inside an address a value has to be encoded; anywhere else it goes in as it is.
    const encode = isAddress;
    input[key] = value.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_, name: string) => {
      const given = values[name];
      if (given == null || String(given).trim() === '') { missing.add(name); return ''; }
      return encode ? encodeURIComponent(String(given)) : String(given);
    });
  }
  return missing.size ? { ok: false, missing: [...missing] } : { ok: true, input };
}

/** A step in words, with this run's values (or the saved examples) filled in. */
export function sayStep(step: JobStep, values: Record<string, unknown>): string {
  return step.says.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (whole, name: string) => (values[name] == null ? whole : String(values[name])));
}

export async function listJobs(store: KeyValueStore): Promise<Job[]> {
  return (await store.get<Job[]>(JOBS)) ?? [];
}

export async function getJob(store: KeyValueStore, id: string): Promise<Job | undefined> {
  return (await listJobs(store)).find((job) => job.id === id);
}

/** Stores a job; one with the same id is replaced and keeps its place. */
export function saveJob(store: KeyValueStore, job: Job): Promise<Job> {
  return inTurn(JOBS, async () => {
    const jobs = await listJobs(store);
    const at = jobs.findIndex((other) => other.id === job.id);
    if (at >= 0) jobs[at] = job; else jobs.push(job);
    await store.set(JOBS, jobs.slice(-MAX_JOBS));
    return job;
  });
}

export function removeJob(store: KeyValueStore, id: string): Promise<void> {
  return inTurn(JOBS, async () => {
    await store.set(JOBS, (await listJobs(store)).filter((job) => job.id !== id));
  });
}

/** Records that a job was run, and how it ended. `end` is left out when the ending says nothing about the site. */
export function noteRun(store: KeyValueStore, id: string, result: string, now: number = Date.now(), end?: JobEnd): Promise<void> {
  return inTurn(JOBS, async () => {
    const jobs = await listJobs(store);
    const job = jobs.find((other) => other.id === id);
    if (!job) return;
    job.runs += 1;
    job.lastRunAt = new Date(now).toISOString();
    job.lastResult = clip(result, 200);
    if (end) job.health = nextJobHealth(job, end, job.lastRunAt);
    await store.set(JOBS, jobs);
  });
}

/** Records how a job's dry run ended. */
export function noteCheck(store: KeyValueStore, id: string, state: JobCheck['state'], result: string, now: number = Date.now()): Promise<void> {
  return inTurn(JOBS, async () => {
    const jobs = await listJobs(store);
    const job = jobs.find((other) => other.id === id);
    if (!job) return;
    job.check = { at: new Date(now).toISOString(), state, result: clip(result, 300) };
    // Every element was found again: whatever was missing is back.
    if (state === 'ok' && job.health?.misses) job.health = nextJobHealth(job, { ok: true }, job.check.at);
    await store.set(JOBS, jobs);
  });
}

/**
 * Whether an element is the one a written target means. Everything the target
 * says must hold; a label may be what the element shows, and the other way
 * round, since whoever wrote it saw the words and not the markup. A selector
 * is checked in the page: only elements it matched are handed in.
 */
function fitsWritten(target: Target, found: Target): boolean {
  if (target.tag && target.tag !== found.tag) return false;
  if (target.type !== undefined && target.type !== (found.type ?? '')) return false;
  if (target.role !== undefined && target.role !== found.role) return false;
  for (const key of ['id', 'name', 'testid', 'placeholder', 'href'] as const) {
    if (target[key] !== undefined && target[key] !== found[key]) return false;
  }
  for (const key of ['label', 'text'] as const) {
    if (target[key] !== undefined && target[key] !== found.label && target[key] !== found.text) return false;
  }
  return true;
}

/**
 * How well an element fits a target. 0 means it is not the one. The caller
 * takes the best, and only when it is clearly meant (see ENOUGH).
 */
export function scoreTarget(target: Target, found: Target, written = false): number {
  if (written) return fitsWritten(target, found) ? ENOUGH : 0;
  if (target.tag !== found.tag) return 0;
  if ((target.type ?? '') !== (found.type ?? '')) return 0;
  let score = 0;
  const same = (a?: string, b?: string): boolean => Boolean(a) && a === b;
  if (same(target.id, found.id)) score += 8;
  if (same(target.testid, found.testid)) score += 8;
  if (same(target.name, found.name)) score += 6;
  if (same(target.label, found.label)) score += 6;
  if (same(target.placeholder, found.placeholder)) score += 5;
  if (same(target.text, found.text)) score += 5;
  if (same(target.href, found.href)) score += 4;
  if (same(target.role, found.role)) score += 1;
  return score;
}

/** The least an element must score to be taken for a target. */
export const ENOUGH = 4;

/**
 * The element a target means, out of those on the page (in page order).
 * When several fit equally well (three "Post reply" buttons), the one in the
 * same place among them as when the step was saved.
 */
export function pickTarget<T extends { target: Target }>(target: Target, found: T[]): T | undefined {
  return resolveTarget(target, found).pick;
}

/**
 * The same, and how many elements fit equally well. For a written job the
 * element is taken only when it is the single one that fits (or "nth" names
 * one): a guess between two buttons is never pressed.
 */
export function resolveTarget<T extends { target: Target }>(target: Target, found: T[], written = false): { count: number; fits: T[]; pick?: T } {
  let best = 0;
  let fits: T[] = [];
  for (const candidate of found) {
    const score = scoreTarget(target, candidate.target, written);
    if (score > best) { best = score; fits = [candidate]; } else if (score === best && score > 0) fits.push(candidate);
  }
  if (best < ENOUGH) return { count: 0, fits: [] };
  const pick = target.nth !== undefined ? fits[target.nth] : written && fits.length > 1 ? undefined : fits[0];
  return { count: fits.length, fits, ...(pick ? { pick } : {}) };
}
