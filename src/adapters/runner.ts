// Runs one adapter: open → extract → check the contract → compare with the
// shape learned → record health. A stale data source is read from the drawn
// page when it says how.
// No model is involved anywhere in this path; that is the whole point.

import { checkContract } from './contract.js';
import { drawnContract, drawnFor } from './drawn-match.js';
import type { LearnedDrawn } from './drawn-match.js';
import { findDrift, nextHealth, staleProblem } from './health.js';
import { inTurn } from './in-turn.js';
import { keepDrawn } from './registry.js';
import type { AdapterHealth, AdapterSpec, Drift, DrawnList, ExtractSpec, FailureStage, Item, KeyValueStore, PageDriver, RawExtraction, RunResult } from './types.js';

const HEALTH_KEY = 'adapters.health';
const SAMPLE_SIZE = 3;

type HealthMap = Record<string, AdapterHealth>;

export async function readHealth(store: KeyValueStore): Promise<HealthMap> {
  return (await store.get<HealthMap>(HEALTH_KEY)) ?? {};
}

type RawItems = RawExtraction['items'];

/** Judges a run against what is known of the source, and keeps the outcome. */
function recordHealth(store: KeyValueStore, spec: AdapterSpec, result: RunResult, raw: RawItems): Promise<{ health: AdapterHealth; drift: Drift }> {
  return inTurn(HEALTH_KEY, async () => {
    const all = await readHealth(store);
    const drift = findDrift(spec, all[spec.id], result, raw);
    const health = nextHealth(spec, all[spec.id], result, drift);
    all[spec.id] = health;
    await store.set(HEALTH_KEY, all);
    return { health, drift };
  });
}

function noteReadsPage(store: KeyValueStore, id: string, pageItems: number | undefined): Promise<AdapterHealth | undefined> {
  return inTurn(HEALTH_KEY, async () => {
    const all = await readHealth(store);
    const health = all[id];
    if (!health || health.pageItems === pageItems && Boolean(health.readsPage) === (pageItems !== undefined)) return health;
    if (pageItems !== undefined) {
      health.readsPage = true;
      health.pageItems = pageItems;
    } else {
      delete health.readsPage;
      delete health.pageItems;
    }
    await store.set(HEALTH_KEY, all);
    return health;
  });
}

/** Keeps what the one look at the drawn page found, for a source that had no second way. */
async function keepLook(store: KeyValueStore, spec: AdapterSpec, found: LearnedDrawn): Promise<void> {
  if ('drawn' in found) await keepDrawn(store, spec.id, spec.version, found.drawn);
  await inTurn(HEALTH_KEY, async () => {
    const all = await readHealth(store);
    const health = all[spec.id];
    if (!health) return;
    health.looked = { version: spec.version, ...('missing' in found ? { missing: found.missing } : {}) };
    await store.set(HEALTH_KEY, all);
  });
}

/**
 * Fills in fields the page left empty from another field of the same item,
 * where the adapter says how (see FieldSpec.fallback). Pure: no page needed.
 */
export function applyFallbacks(
  items: Array<Record<string, string | null>>,
  fields: ExtractSpec['fields'],
): Array<Record<string, string | null>> {
  const rules = Object.entries(fields).flatMap(([name, field]) => {
    if (!field.fallback) return [];
    try {
      return [{ name, from: field.fallback.from, match: new RegExp(field.fallback.match), to: field.fallback.to }];
    } catch {
      return [];
    }
  });
  if (rules.length === 0) return items;
  return items.map((item) => {
    const filled = { ...item };
    for (const rule of rules) {
      if (filled[rule.name]) continue;
      const found = rule.match.exec(filled[rule.from] ?? '');
      if (found) filled[rule.name] = rule.to.replace(/\$(\d)/g, (_, digit: string) => found[Number(digit)] ?? '');
    }
    return filled;
  });
}

export interface RunOptions {
  store?: KeyValueStore;
  now?: () => Date;
}

export async function runAdapter(spec: AdapterSpec, driver: PageDriver, options: RunOptions = {}): Promise<RunResult> {
  const fetchedAt = (options.now?.() ?? new Date()).toISOString();
  const base = { adapterId: spec.id, version: spec.version, fetchedAt };

  const fail = (stage: FailureStage, violations: string[], raw?: RawExtraction): RunResult => ({
    ok: false,
    ...base,
    stage,
    violations,
    sample: raw?.items.slice(0, SAMPLE_SIZE) ?? [],
  });

  const { store } = options;
  const known = store ? (await readHealth(store))[spec.id] : undefined;
  // While a source is known to be stale and has the drawn page to fall back
  // on, its data gets one quiet try, not a second one in a window of its own.
  const once = Boolean(spec.drawn && known?.staleSince && known.version === spec.version);

  // A data source with no second way gets one look at what its page draws, in
  // the tab this run opened anyway: once per version, and never in a tab or a
  // window opened for it. A site that draws nothing while hidden teaches nothing.
  let learned: LearnedDrawn | undefined;
  const onDrawn = store && spec.data && !spec.drawn && !(known?.staleSince && known.version === spec.version) && known?.looked?.version !== spec.version
    ? { onDrawn: (lists: DrawnList[], items: RawItems): boolean => 'drawn' in (learned = drawnFor(spec, lists, items)) }
    : {};

  /** Adds what the run says about the source, and reads a stale one from the drawn page. */
  const finish = async (result: RunResult, items: RawItems = []): Promise<RunResult> => {
    if (!store) return result;
    const { health, drift } = await recordHealth(store, spec, result, items);
    const about = drift.level === 'fine' ? {} : { drift };
    const isDown = !result.ok && (result.stage === 'open' || result.stage === 'signed-out');
    if (learned && result.ok && drift.level !== 'breaking') await keepLook(store, spec, learned);
    if (!health.staleSince || isDown) return { ...result, ...about };
    const page = spec.drawn ? await readDrawn(spec, spec.drawn, driver) : undefined;
    const useful = page && (!result.ok || helps(drift, page.items, result.items.length)) ? page : undefined;
    const told = spec.drawn ? await noteReadsPage(store, spec.id, useful?.items.length) : health;
    const problem = staleProblem(spec.site, told ?? health);
    const absent = Object.keys(spec.data?.fields ?? {}).filter((name) => !(name in (spec.drawn?.fields ?? {})));
    return { ...(useful ? { ok: true as const, ...base, ...useful, fromPage: true as const, ...(absent.length ? { absent } : {}) } : result), ...about, ...(problem ? { problem } : {}) };
  };

  let raw: RawExtraction;
  try {
    const data = spec.data ? { data: spec.data, ...onDrawn } : {};
    raw = await driver.extract(spec.source, spec.extract, data);
    // Some sites draw nothing while their tab is hidden. The quiet background
    // tab is tried first; if it comes back empty, the page is opened once more
    // where it can be seen, which separates "not drawn" from a real breakage.
    // A signed-out page is not retried: showing it again would not sign anyone in.
    if (!raw.ready && !raw.signedOut && !once) raw = await driver.extract(spec.source, spec.extract, { visible: true, ...data });
  } catch (err) {
    return finish(fail('open', [err instanceof Error ? err.message : String(err)]));
  }

  if (raw.signedOut) {
    return finish(fail('signed-out', [`Signed out of ${spec.site}. Sign in to ${spec.site} in this browser, then run it again.`], raw));
  }
  if (!raw.ready) {
    return finish(fail(
      'extract',
      [
        (spec.data ? `The page (${raw.url}) never loaded data whose address matches ${spec.data.match}. ` : `The page (${raw.url}) never showed the expected content. `) +
          (spec.source.signedOut
            ? 'It did not look signed out, so the layout has probably changed and the selectors need repair.'
            : 'Either the user is not signed in to this site, or its layout changed and the selectors need repair.'),
      ],
      raw,
    ));
  }
  const items = applyFallbacks(raw.items, spec.extract.fields);
  const report = checkContract(items, spec.contract);
  return finish(report.ok ? { ok: true, ...base, items: report.items, dropped: report.dropped } : fail('contract', report.violations, raw), items);
}

/** The drawn page's own reading of a data source: its items, when they meet the contract. */
async function readDrawn(spec: AdapterSpec, drawn: ExtractSpec, driver: PageDriver): Promise<{ items: Item[]; dropped: number } | undefined> {
  try {
    let raw = await driver.extract(spec.source, drawn, {});
    if (!raw.ready && !raw.signedOut) raw = await driver.extract(spec.source, drawn, { visible: true });
    if (!raw.ready || raw.signedOut) return undefined;
    const report = checkContract(applyFallbacks(raw.items, drawn.fields), drawnContract(spec.contract));
    return report.ok ? { items: report.items, dropped: report.dropped } : undefined;
  } catch {
    return undefined; // the reading that failed first is the one to report
  }
}

/** Whether the drawn page brings back what the data lost, when the data still brought something. */
function helps(drift: Drift, items: Item[], had: number): boolean {
  const lost = [...drift.gone, ...drift.changed.map((entry) => entry.field)];
  if (lost.length) return lost.some((name) => items.filter((item) => item[name]).length >= items.length / 2);
  return items.length > had;
}
