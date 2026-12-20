// Where apps live. Built-in ones ship with the extension; user ones (written
// by an agent or imported from a file) are stored locally and take precedence.
// An app runs only after the user has agreed to its current permissions; if a
// new version asks for more, it has to be agreed to again.
import { BUILTIN_APPS } from './builtin/index.js';
import { validateApp } from './manifest.js';
const USER_KEY = 'apps.user';
const APPROVED_KEY = 'apps.approved';
const MAX_USER_APPS = 50;
const readUser = async (store) => (await store.get(USER_KEY)) ?? {};
const readApprovals = async (store) => (await store.get(APPROVED_KEY)) ?? {};
/** What the user agrees to: the exact set of adapters the app may read. */
const fingerprint = (app) => [...app.permissions.adapters].sort().join(',');
export async function getApp(store, id) {
    const user = await readUser(store);
    return user[id] ?? BUILTIN_APPS.find((app) => app.id === id);
}
export async function isApproved(store, app) {
    const user = await readUser(store);
    if (!user[app.id] && BUILTIN_APPS.some((builtin) => builtin.id === app.id))
        return true;
    return (await readApprovals(store))[app.id] === fingerprint(app);
}
export async function approveApp(store, app) {
    const approvals = await readApprovals(store);
    approvals[app.id] = fingerprint(app);
    await store.set(APPROVED_KEY, approvals);
}
export async function listApps(store) {
    const user = await readUser(store);
    const approvals = await readApprovals(store);
    const summaries = new Map();
    const add = (app, origin) => summaries.set(app.id, {
        id: app.id,
        name: app.name,
        version: app.version,
        description: app.description,
        adapters: app.permissions.adapters,
        origin,
        approved: origin === 'builtin' || approvals[app.id] === fingerprint(app),
    });
    for (const app of BUILTIN_APPS)
        add(app, 'builtin');
    for (const app of Object.values(user))
        add(app, 'user');
    return [...summaries.values()].sort((a, b) => a.name.localeCompare(b.name));
}
/** Validates and stores an app. Saving never approves it. */
export async function saveApp(store, input) {
    const checked = validateApp(input);
    if (!checked.ok)
        return checked;
    const user = await readUser(store);
    const previous = await getApp(store, checked.app.id);
    if (!user[checked.app.id] && Object.keys(user).length >= MAX_USER_APPS) {
        return { ok: false, errors: [`At most ${MAX_USER_APPS} saved apps are allowed. Remove one first.`] };
    }
    const app = { ...checked.app, version: Math.max(checked.app.version, (previous?.version ?? 0) + 1) };
    user[app.id] = app;
    await store.set(USER_KEY, user);
    return { ok: true, app, replaced: Boolean(previous) };
}
export async function removeApp(store, id) {
    const user = await readUser(store);
    if (!user[id])
        return false;
    delete user[id];
    await store.set(USER_KEY, user);
    const approvals = await readApprovals(store);
    delete approvals[id];
    await store.set(APPROVED_KEY, approvals);
    await store.set(`apps.data.${id}`, {});
    return true;
}
