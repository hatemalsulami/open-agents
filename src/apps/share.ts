// An app as one file: to keep a copy, move it to another browser, or give it
// to someone. The file carries the app and the sources it reads that the
// person taught (built-in ones are already everywhere). It carries no data,
// no approval and no saved job: the app runs on the other person's own
// accounts, after their own yes. Pictures the person put in an app
// (oa.pickImage) are their data too: they stay in this browser and are never
// written to the file.

import { BUILTIN_ADAPTERS, getAdapter, saveAdapter } from '../adapters/index.js';
import type { AdapterSpec, KeyValueStore } from '../adapters/types.js';
import { exportBoost, importBoost, listBoosts } from './boosts.js';
import { validateApp } from './manifest.js';
import { getApp, listApps, saveApp } from './registry.js';
import type { AppManifest } from './types.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const builtInSource = (id: string): boolean => BUILTIN_ADAPTERS.some((spec) => spec.id === id);

interface AppFile {
  openagent: 'app';
  version: 1;
  app: Omit<AppManifest, 'version'>;
  sources: AdapterSpec[];
}

async function appFile(store: KeyValueStore, app: AppManifest): Promise<AppFile> {
  const sources: AdapterSpec[] = [];
  for (const id of app.permissions.adapters) {
    if (builtInSource(id)) continue;
    const spec = await getAdapter(store, id);
    if (spec) sources.push(spec);
  }
  const { id, name, description, permissions, html, refresh } = app;
  return { openagent: 'app', version: 1, app: { id, name, description, permissions, html, ...(refresh ? { refresh } : {}) }, sources };
}

/** One app as a file's text; undefined when there is no such app. */
export async function exportApp(store: KeyValueStore, id: string): Promise<string | undefined> {
  const app = await getApp(store, id);
  return app ? JSON.stringify(await appFile(store, app), null, 2) : undefined;
}

/** Everything the person made (apps with their sources, and boosts) as one file's text. */
export async function exportAll(store: KeyValueStore): Promise<string> {
  const apps: AppFile[] = [];
  for (const summary of await listApps(store)) {
    if (summary.origin !== 'user') continue;
    const app = await getApp(store, summary.id);
    if (app) apps.push(await appFile(store, app));
  }
  const boosts = (await listBoosts(store)).filter((b) => b.origin === 'user').map((b) => JSON.parse(exportBoost(b)) as unknown);
  return JSON.stringify({ openagent: 'backup', version: 1, apps, boosts }, null, 2);
}

export interface ImportedApp {
  id: string;
  name: string;
  /** Sources that came with the file and were added. */
  sourcesAdded: string[];
  /** Sources the person already had under that name; theirs were kept. */
  sourcesKept: string[];
  /** Sources the app reads that are neither here nor in the file. */
  sourcesMissing: string[];
  /** Saved jobs the app asks for that this browser does not have. */
  jobsMissing: string[];
  /** True when an app with that id was here already and this one was added beside it. */
  copy: boolean;
  /** True when the very same app was here already, so nothing was added. */
  same: boolean;
}

export type ImportResult =
  | { ok: true; kind: 'app'; app: ImportedApp }
  | { ok: true; kind: 'boost'; name: string; needsAllow: boolean }
  | { ok: true; kind: 'backup'; apps: ImportedApp[]; boosts: string[]; failed: string[] }
  | { ok: false; errors: string[] };

async function importApp(store: KeyValueStore, file: Record<string, unknown>, jobIds: readonly string[]): Promise<ImportResult> {
  // Check the app before touching anything, so a bad file adds nothing.
  const checked = validateApp(file.app);
  if (!checked.ok) return checked;
  const app = checked.app;

  const existing = await getApp(store, app.id);
  const sameApp = existing !== undefined && existing.html === app.html && JSON.stringify(existing.permissions) === JSON.stringify(app.permissions);

  const sourcesAdded: string[] = [];
  const sourcesKept: string[] = [];
  const offered = Array.isArray(file.sources) ? file.sources.filter(isRecord) : [];
  for (const source of offered) {
    const id = typeof source.id === 'string' ? source.id : '';
    // Only what this app reads is taken, and never over a source already here.
    if (!app.permissions.adapters.includes(id)) continue;
    if (builtInSource(id) || (await getAdapter(store, id))) {
      sourcesKept.push(id);
      continue;
    }
    const saved = await saveAdapter(store, source);
    if (!saved.ok) return { ok: false, errors: [`Its source "${id}" could not be added: ${saved.errors[0]}`] };
    sourcesAdded.push(id);
  }
  const sourcesMissing: string[] = [];
  for (const id of app.permissions.adapters) if (!(await getAdapter(store, id))) sourcesMissing.push(id);
  const jobsMissing = (app.permissions.jobs ?? []).filter((id) => !jobIds.includes(id));

  if (sameApp) return { ok: true, kind: 'app', app: { id: app.id, name: app.name, sourcesAdded, sourcesKept, sourcesMissing, jobsMissing, copy: false, same: true } };

  // An app already here is never written over: the new one goes beside it.
  let id = app.id;
  for (let n = 2; (await getApp(store, id)) !== undefined; n++) id = `${app.id}-${n}`.slice(0, 64);
  const saved = await saveApp(store, { ...app, id, version: 1 });
  if (!saved.ok) return saved;
  return { ok: true, kind: 'app', app: { id: saved.app.id, name: saved.app.name, sourcesAdded, sourcesKept, sourcesMissing, jobsMissing, copy: id !== app.id, same: false } };
}

/**
 * Takes an app, a boost or a backup from a file's text. Nothing arrives
 * agreed to: an app still asks for Allow, a boost arrives switched off.
 */
export async function importFile(store: KeyValueStore, text: string, jobIds: readonly string[] = []): Promise<ImportResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['This is not an OpenAgent file: it is not JSON.'] };
  }
  if (!isRecord(parsed)) return { ok: false, errors: ['This is not an OpenAgent file.'] };

  if (parsed.openagent === 'boost') {
    const result = await importBoost(store, text);
    return result.ok ? { ok: true, kind: 'boost', name: result.boost.name, needsAllow: result.needsAllow === true } : result;
  }
  if (parsed.openagent === 'app') return importApp(store, parsed, jobIds);
  if (parsed.openagent === 'backup') {
    const apps: ImportedApp[] = [];
    const boosts: string[] = [];
    const failed: string[] = [];
    for (const entry of Array.isArray(parsed.apps) ? parsed.apps.filter(isRecord) : []) {
      const result = await importApp(store, entry, jobIds);
      if (result.ok && result.kind === 'app') apps.push(result.app);
      else if (!result.ok) failed.push(result.errors[0] ?? 'an app could not be added');
    }
    const mine = new Set((await listBoosts(store)).filter((b) => b.origin === 'user').map((b) => b.id));
    for (const entry of Array.isArray(parsed.boosts) ? parsed.boosts.filter(isRecord) : []) {
      // A boost already here is left as it is, switch included.
      if (isRecord(entry.boost) && typeof entry.boost.id === 'string' && mine.has(entry.boost.id)) continue;
      const result = await importBoost(store, JSON.stringify(entry));
      if (result.ok) boosts.push(result.boost.name);
      else failed.push(result.errors[0] ?? 'a boost could not be added');
    }
    if (!apps.length && !boosts.length) return { ok: false, errors: [failed[0] ?? 'This backup is empty.'] };
    return { ok: true, kind: 'backup', apps, boosts, failed };
  }
  return { ok: false, errors: ['This is not an OpenAgent app, boost or backup.'] };
}
