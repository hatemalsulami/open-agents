// Runs one adapter: open → extract → check the contract → record health.
// No model is involved anywhere in this path; that is the whole point.

import { checkContract } from './contract.js';
import { inTurn } from './in-turn.js';
import type { AdapterHealth, AdapterSpec, ExtractSpec, FailureStage, KeyValueStore, PageDriver, RawExtraction, RunResult } from './types.js';

const HEALTH_KEY = 'adapters.health';
const SAMPLE_SIZE = 3;

type HealthMap = Record<string, AdapterHealth>;

export async function readHealth(store: KeyValueStore): Promise<HealthMap> {
  return (await store.get<HealthMap>(HEALTH_KEY)) ?? {};
}

function recordHealth(store: KeyValueStore, result: RunResult): Promise<void> {
  return inTurn(HEALTH_KEY, () => writeHealth(store, result));
}

async function writeHealth(store: KeyValueStore, result: RunResult): Promise<void> {
  const all = await readHealth(store);
  const health: AdapterHealth = all[result.adapterId] ?? { okCount: 0, failCount: 0 };
  if (result.ok) {
    health.okCount += 1;
    health.lastOkAt = result.fetchedAt;
    health.firstOkAt ??= result.fetchedAt;
  } else {
    health.failCount += 1;
    health.lastFailAt = result.fetchedAt;
    health.lastFailure = `${result.stage}: ${result.violations[0] ?? 'unknown'}`;
  }
  all[result.adapterId] = health;
  await store.set(HEALTH_KEY, all);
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

  let result: RunResult;
  let raw: RawExtraction | undefined;

  try {
    const data = spec.data ? { data: spec.data } : {};
    raw = await driver.extract(spec.source, spec.extract, data);
    // Some sites draw nothing while their tab is hidden. The quiet background
    // tab is tried first; if it comes back empty, the page is opened once more
    // where it can be seen, which separates "not drawn" from a real breakage.
    // A signed-out page is not retried: showing it again would not sign anyone in.
    if (!raw.ready && !raw.signedOut) raw = await driver.extract(spec.source, spec.extract, { visible: true, ...data });
  } catch (err) {
    result = fail('open', [err instanceof Error ? err.message : String(err)]);
    if (options.store) await recordHealth(options.store, result);
    return result;
  }

  if (raw.signedOut) {
    result = fail('signed-out', [`Signed out of ${spec.site}. Sign in to ${spec.site} in this browser, then run it again.`], raw);
  } else if (!raw.ready) {
    result = fail(
      'extract',
      [
        (spec.data ? `The page (${raw.url}) never loaded data whose address matches ${spec.data.match}. ` : `The page (${raw.url}) never showed the expected content. `) +
          (spec.source.signedOut
            ? 'It did not look signed out, so the layout has probably changed and the selectors need repair.'
            : 'Either the user is not signed in to this site, or its layout changed and the selectors need repair.'),
      ],
      raw
    );
  } else {
    const report = checkContract(applyFallbacks(raw.items, spec.extract.fields), spec.contract);
    result = report.ok
      ? { ok: true, ...base, items: report.items, dropped: report.dropped }
      : fail('contract', report.violations, raw);
  }

  if (options.store) await recordHealth(options.store, result);
  return result;
}
