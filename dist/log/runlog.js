// The build log: one small record for every request made of the agent, so
// that whoever improves the extension can see what was asked, what the agent
// did, how long each step took, what its checks found and how it ended.
// It keeps no page contents and no tool inputs, only what is needed to judge
// a run. Pure functions plus a store; nothing here touches chrome.*.
import { healthState } from '../adapters/health.js';
import { getAdapter } from '../adapters/registry.js';
import { readHealth } from '../adapters/runner.js';
import { jobLastWorked, listJobs } from '../jobs/index.js';
import { listSites } from '../memory/index.js';
const LOG_KEY = 'buildlog.runs';
export const LOG_MAX = 300;
const text = (value, max) => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max);
const time = (value) => (typeof value === 'string' ? Date.parse(value) : NaN);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const SAVING = new Set(['save_app', 'edit_app', 'save_boost', 'save_adapter']);
/** Query values that look like credentials are taken out of an address. */
export function redactUrls(value) {
    return value.replace(/([?&](?:[^=&\s]*(?:key|token|secret|password|signature|auth|session)[^=&\s]*)=)[^&\s]+/gi, '$1REDACTED');
}
function faultsIn(detail) {
    const head = /THE APP HAS (\d+) FAULT/.exec(detail);
    if (!head)
        return /no faults found/.test(detail) ? [] : undefined;
    const lines = detail.slice(head.index).split('\n').slice(1);
    const faults = [];
    for (const line of lines) {
        if (!line.startsWith('- '))
            break;
        faults.push(line.slice(2, 240));
    }
    return faults;
}
function targetOf(input) {
    if (!isRecord(input))
        return '';
    const inner = isRecord(input.app) ? input.app : isRecord(input.boost) ? input.boost : isRecord(input.adapter) ? input.adapter : input;
    return typeof inner.id === 'string' ? inner.id.slice(0, 80) : '';
}
/** Turns the events of one run into its record. */
export function summarizeRun(events, meta) {
    const started = new Map();
    const steps = [];
    let request = '';
    let target = '';
    let error = '';
    let stopped = false;
    let replyChars = 0;
    const usage = { input: 0, output: 0, cached: 0, costUsd: 0, turns: 0 };
    let idleSince = Number.isFinite(meta.startedAt) ? meta.startedAt : NaN;
    const waited = new Map();
    const wrote = new Map();
    for (const event of events) {
        if (event.kind === 'user' && !request)
            request = redactUrls(text(event.text, 600));
        if (event.kind === 'assistant')
            replyChars = text(event.text, 100_000).length;
        if (event.kind === 'error')
            error = redactUrls(text(event.text, 400));
        if (event.kind === 'done' && event.stopped === true)
            stopped = true;
        if (event.kind === 'usage' && isRecord(event.usage)) {
            for (const key of ['input', 'output', 'cached', 'costUsd', 'turns']) {
                const amount = event.usage[key];
                if (typeof amount === 'number' && Number.isFinite(amount))
                    usage[key] = Math.max(usage[key], amount);
            }
        }
        if (event.kind !== 'tool')
            continue;
        const id = typeof event.id === 'string' ? event.id : '';
        const name = text(event.name, 60);
        if (event.state === 'running') {
            started.set(id, time(event.at));
            if (Number.isFinite(idleSince) && Number.isFinite(time(event.at)))
                waited.set(id, Math.max(0, time(event.at) - idleSince));
            try {
                wrote.set(id, JSON.stringify(event.input ?? '').length);
            }
            catch {
                /* not countable */
            }
            continue;
        }
        const began = started.get(id);
        started.delete(id);
        const ended = time(event.at);
        if (Number.isFinite(ended))
            idleSince = ended;
        const detail = typeof event.detail === 'string' ? event.detail : typeof event.summary === 'string' ? event.summary : '';
        const faults = name === 'save_app' || name === 'edit_app' || name === 'check_app' ? faultsIn(detail) : undefined;
        if (SAVING.has(name))
            target = targetOf(event.input) || target;
        steps.push({
            tool: name,
            ms: began !== undefined && Number.isFinite(began) && Number.isFinite(ended) ? Math.max(0, ended - began) : 0,
            state: event.state === 'ok' ? 'ok' : event.state === 'denied' ? 'denied' : 'error',
            // What a step returned is not kept (it can be a page's content); what went wrong is.
            note: event.state === 'ok' ? '' : redactUrls(text(event.summary, 200)),
            ...(waited.has(id) ? { before: waited.get(id) ?? 0 } : {}),
            ...(wrote.has(id) ? { wrote: wrote.get(id) ?? 0 } : {}),
            ...(faults ? { faults } : {}),
        });
    }
    // A tool that never answered: the run was stopped or failed inside it.
    for (const [id] of started) {
        const call = events.find((event) => event.kind === 'tool' && event.id === id);
        steps.push({ tool: text(call?.name, 60), ms: 0, state: 'unfinished', note: '' });
    }
    return {
        id: meta.id,
        at: new Date(meta.startedAt).toISOString(),
        sessionId: meta.sessionId,
        provider: meta.provider,
        voice: meta.voice,
        ...(meta.quick ? { quick: true } : {}),
        request,
        target,
        steps,
        saves: steps.filter((step) => SAVING.has(step.tool)).length,
        outcome: error ? 'error' : stopped ? 'stopped' : 'done',
        error,
        durationMs: Math.max(0, meta.endedAt - meta.startedAt),
        toolMs: steps.reduce((sum, step) => sum + step.ms, 0),
        replyChars,
        usage,
        rating: '',
        note: '',
    };
}
const median = (values) => {
    if (!values.length)
        return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
/** The whole log at a glance: what to read first when looking for what to improve. */
export function summarizeLog(runs) {
    const outcomes = {};
    const tools = new Map();
    const faults = new Map();
    const tokens = { input: 0, output: 0, cached: 0, costUsd: 0 };
    for (const run of runs) {
        outcomes[run.outcome] = (outcomes[run.outcome] ?? 0) + 1;
        tokens.input += run.usage.input;
        tokens.output += run.usage.output;
        tokens.cached += run.usage.cached;
        tokens.costUsd += run.usage.costUsd;
        for (const step of run.steps) {
            const entry = tools.get(step.tool) ?? { tool: step.tool, calls: 0, totalMs: 0, failures: 0 };
            entry.calls += 1;
            entry.totalMs += step.ms;
            if (step.state !== 'ok')
                entry.failures += 1;
            tools.set(step.tool, entry);
            // The same fault is worded with different names in it; the start is what it has in common.
            for (const fault of step.faults ?? []) {
                const key = fault.replace(/"[^"]*"/g, '"…"').slice(0, 90);
                faults.set(key, (faults.get(key) ?? 0) + 1);
            }
        }
    }
    return {
        runs: runs.length,
        outcomes,
        rated: { good: runs.filter((run) => run.rating === 'good').length, bad: runs.filter((run) => run.rating === 'bad').length },
        medianDurationMs: median(runs.map((run) => run.durationMs)),
        medianSaves: median(runs.filter((run) => run.saves > 0).map((run) => run.saves)),
        tokens: { ...tokens, costUsd: Math.round(tokens.costUsd * 10000) / 10000 },
        tools: [...tools.values()].sort((a, b) => b.totalMs - a.totalMs),
        faults: [...faults].map(([fault, times]) => ({ fault, times })).sort((a, b) => b.times - a.times).slice(0, 20),
    };
}
export async function listRuns(store) {
    const runs = await store.get(LOG_KEY);
    return Array.isArray(runs) ? runs : [];
}
/** Adds a run, newest last, and lets the oldest go once the log is full. */
export async function addRun(store, run) {
    const runs = await listRuns(store);
    runs.push(run);
    await store.set(LOG_KEY, runs.slice(-LOG_MAX));
}
/** The person's own verdict on a run, and why. */
export async function annotateRun(store, id, change) {
    const runs = await listRuns(store);
    const run = runs.find((entry) => entry.id === id);
    if (!run)
        return false;
    if (change.rating === 'good' || change.rating === 'bad' || change.rating === '')
        run.rating = change.rating;
    if (typeof change.note === 'string')
        run.note = change.note.trim().slice(0, 1000);
    await store.set(LOG_KEY, runs);
    return true;
}
export async function clearRuns(store) {
    await store.set(LOG_KEY, []);
}
/** How each source and saved job is doing: kinds, counts and field names, never what a page held. */
export async function listHealth(store) {
    const sources = await Promise.all(Object.entries(await readHealth(store)).map(async ([id, health]) => ({
        id,
        site: (await getAdapter(store, id))?.site ?? '',
        state: healthState(health),
        runs: health.okCount + health.failCount,
        ...health,
        ...(health.lastFailure ? { lastFailure: redactUrls(health.lastFailure) } : {}),
    })));
    const jobs = (await listJobs(store)).map((job) => ({
        id: job.id,
        site: job.site,
        state: job.health?.staleSince ? 'stale' : job.health?.misses ? 'suspect' : job.runs ? 'ok' : 'new',
        runs: job.runs,
        lastWorked: jobLastWorked(job),
        ...(job.health ? { misses: job.health.misses, ...(job.health.staleSince ? { staleSince: job.health.staleSince } : {}), ...(job.health.missing ? { missing: job.health.missing } : {}) } : {}),
    }));
    return { sources, jobs };
}
/** The file handed to whoever improves the extension: the summary first, then every run. */
export async function exportLog(store, about) {
    const runs = await listRuns(store);
    return {
        what: 'OpenAgent build log. One record per request made of the agent. No page contents and no tool inputs are kept. Read "summary" first, then the runs rated "bad" and their notes. "siteMemory" is what the agent remembers about how each site works. "health" is how each source and saved job is doing, what shape a source learned and what changed.',
        exportedAt: new Date().toISOString(),
        ...about,
        summary: summarizeLog(runs),
        runs,
        siteMemory: await listSites(store),
        health: await listHealth(store),
    };
}
// ---- keeping a conversation across a restart
const DROPPED = new Set(['assistant_delta', 'status', 'approval_closed']);
/**
 * What is kept of a conversation's events when it is saved: the last `max`,
 * without streaming fragments or pictures, and with long texts cut.
 */
export function eventsToKeep(events, { max = 400, textMax = 6000 } = {}) {
    const kept = [];
    for (const event of events) {
        if (DROPPED.has(event.kind))
            continue;
        const copy = { ...event };
        for (const [key, value] of Object.entries(copy)) {
            if (typeof value === 'string' && value.startsWith('data:'))
                delete copy[key];
            else if (typeof value === 'string' && value.length > textMax)
                copy[key] = `${value.slice(0, textMax)}…`;
        }
        if (copy.kind === 'tool' && isRecord(copy.input)) {
            const json = JSON.stringify(copy.input);
            if (json.length > textMax)
                copy.input = { note: `(input of ${json.length} characters not kept)` };
        }
        kept.push(copy);
    }
    return kept.slice(-max);
}
