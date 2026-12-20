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
}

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

/** Records that a job was run, and how it ended. */
export function noteRun(store: KeyValueStore, id: string, result: string, now: number = Date.now()): Promise<void> {
  return inTurn(JOBS, async () => {
    const jobs = await listJobs(store);
    const job = jobs.find((other) => other.id === id);
    if (!job) return;
    job.runs += 1;
    job.lastRunAt = new Date(now).toISOString();
    job.lastResult = clip(result, 200);
    await store.set(JOBS, jobs);
  });
}

/**
 * How well an element fits a target. 0 means it is not the one. The caller
 * takes the best, and only when it is clearly meant (see ENOUGH).
 */
export function scoreTarget(target: Target, found: Target): number {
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
  let best = 0;
  let fits: T[] = [];
  for (const candidate of found) {
    const score = scoreTarget(target, candidate.target);
    if (score > best) { best = score; fits = [candidate]; } else if (score === best && score > 0) fits.push(candidate);
  }
  if (best < ENOUGH) return undefined;
  return fits[target.nth ?? 0] ?? (target.nth === undefined ? fits[0] : undefined);
}
