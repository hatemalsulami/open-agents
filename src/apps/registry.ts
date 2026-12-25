// Where apps live. Built-in ones ship with the extension; user ones (written
// by an agent or imported from a file) are stored locally and take precedence.
// An app runs only after the user has agreed to its current permissions; if a
// new version asks for more, it has to be agreed to again.

import { forgetPictures } from './pictures.js';
import type { KeyValueStore } from '../adapters/types.js';
import { BUILTIN_APPS } from './builtin/index.js';
import { validateApp } from './manifest.js';
import type { AppManifest, AppSummary } from './types.js';

const USER_KEY = 'apps.user';
const APPROVED_KEY = 'apps.approved';
const MAX_USER_APPS = 50;

type UserApps = Record<string, AppManifest>;
type Approvals = Record<string, string>;

export type SaveAppResult = { ok: true; app: AppManifest; replaced: boolean } | { ok: false; errors: string[] };

const readUser = async (store: KeyValueStore): Promise<UserApps> => (await store.get<UserApps>(USER_KEY)) ?? {};
const readApprovals = async (store: KeyValueStore): Promise<Approvals> =>
  (await store.get<Approvals>(APPROVED_KEY)) ?? {};

/**
 * What the user agrees to: the sources the app may read, and, when it asks
 * for them, sorting by the model, the jobs it may run and its schedule. An
 * app that asks for none of those keeps the fingerprint it always had.
 */
export const fingerprint = (app: AppManifest): string => {
  const reads = [...app.permissions.adapters].sort().join(',');
  const extras = [
    app.permissions.model ? 'model' : '',
    app.permissions.jobs?.length ? `jobs:${[...app.permissions.jobs].sort().join(',')}` : '',
    app.refresh ? `refresh:${app.refresh.at ?? app.refresh.everyMinutes}` : '',
  ].filter(Boolean);
  return extras.length ? `${reads}|${extras.join('|')}` : reads;
};

/**
 * True when an app asks for more than reading: sorting by the model, running
 * saved jobs, or a schedule. Only reading, inside a page that has no network,
 * cannot send anything anywhere, so an app the person just asked their agent
 * for may run at once; anything more waits for their yes.
 */
export const asksBeyondReading = (app: AppManifest): boolean =>
  app.permissions.model === true || (app.permissions.jobs?.length ?? 0) > 0 || app.refresh !== undefined;

export async function getApp(store: KeyValueStore, id: string): Promise<AppManifest | undefined> {
  const user = await readUser(store);
  return user[id] ?? BUILTIN_APPS.find((app) => app.id === id);
}

export async function isApproved(store: KeyValueStore, app: AppManifest): Promise<boolean> {
  const user = await readUser(store);
  if (!user[app.id] && BUILTIN_APPS.some((builtin) => builtin.id === app.id)) return true;
  return (await readApprovals(store))[app.id] === fingerprint(app);
}

export async function approveApp(store: KeyValueStore, app: AppManifest): Promise<void> {
  const approvals = await readApprovals(store);
  approvals[app.id] = fingerprint(app);
  await store.set(APPROVED_KEY, approvals);
}

export async function listApps(store: KeyValueStore): Promise<AppSummary[]> {
  const user = await readUser(store);
  const approvals = await readApprovals(store);
  const summaries = new Map<string, AppSummary>();
  const add = (app: AppManifest, origin: AppSummary['origin']) =>
    summaries.set(app.id, {
      id: app.id,
      name: app.name,
      version: app.version,
      description: app.description,
      adapters: app.permissions.adapters,
      model: app.permissions.model === true,
      jobs: app.permissions.jobs ?? [],
      ...(app.refresh ? { refresh: app.refresh } : {}),
      origin,
      approved: origin === 'builtin' || approvals[app.id] === fingerprint(app),
    });
  for (const app of BUILTIN_APPS) add(app, 'builtin');
  for (const app of Object.values(user)) add(app, 'user');
  return [...summaries.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Validates and stores an app. Saving never approves it. */
export async function saveApp(store: KeyValueStore, input: unknown): Promise<SaveAppResult> {
  const checked = validateApp(input);
  if (!checked.ok) return checked;

  const user = await readUser(store);
  const previous = await getApp(store, checked.app.id);
  if (!user[checked.app.id] && Object.keys(user).length >= MAX_USER_APPS) {
    return { ok: false, errors: [`At most ${MAX_USER_APPS} saved apps are allowed. Remove one first.`] };
  }
  const app: AppManifest = { ...checked.app, version: Math.max(checked.app.version, (previous?.version ?? 0) + 1) };
  user[app.id] = app;
  await store.set(USER_KEY, user);
  return { ok: true, app, replaced: Boolean(previous) };
}

export async function removeApp(store: KeyValueStore, id: string): Promise<boolean> {
  const user = await readUser(store);
  if (!user[id]) return false;
  delete user[id];
  await store.set(USER_KEY, user);
  const approvals = await readApprovals(store);
  delete approvals[id];
  await store.set(APPROVED_KEY, approvals);
  await store.set(`apps.data.${id}`, {});
  await store.set(`apps.triage.${id}`, {});
  await forgetPictures(id);
  return true;
}
