// Where adapters live. Built-in ones ship with the extension; user ones (written
// or repaired by an agent, or imported) are stored locally and take precedence,
// so a repair can replace a broken built-in without a new release.
import { BUILTIN_ADAPTERS } from './builtin/index.js';
import { inTurn } from './in-turn.js';
import { validateSpec } from './spec.js';
const USER_KEY = 'adapters.user';
const MAX_USER_ADAPTERS = 200;
async function readUser(store) {
    return (await store.get(USER_KEY)) ?? {};
}
export async function getAdapter(store, id) {
    const user = await readUser(store);
    return user[id] ?? BUILTIN_ADAPTERS.find((spec) => spec.id === id);
}
export async function listAdapters(store) {
    const user = await readUser(store);
    const summaries = new Map();
    const add = (spec, origin) => summaries.set(spec.id, {
        id: spec.id,
        title: spec.title,
        site: spec.site,
        version: spec.version,
        origin,
        fields: Object.keys(spec.extract.fields),
        reads: spec.data ? 'data' : 'page',
        ...(spec.drawn ? { fallback: Object.keys(spec.drawn.fields) } : {}),
    });
    for (const spec of BUILTIN_ADAPTERS)
        add(spec, 'builtin');
    for (const spec of Object.values(user))
        add(spec, 'user');
    return [...summaries.values()].sort((a, b) => a.id.localeCompare(b.id));
}
/** Validates and stores an adapter. The version is always bumped past whatever it replaces. */
export function saveAdapter(store, input) {
    return inTurn(USER_KEY, () => writeAdapter(store, input));
}
async function writeAdapter(store, input) {
    const checked = validateSpec(input);
    if (!checked.ok)
        return checked;
    const user = await readUser(store);
    const previous = await getAdapter(store, checked.spec.id);
    if (!user[checked.spec.id] && Object.keys(user).length >= MAX_USER_ADAPTERS) {
        return { ok: false, errors: [`At most ${MAX_USER_ADAPTERS} saved adapters are allowed. Remove one first.`] };
    }
    const spec = {
        ...checked.spec,
        version: previous ? Math.max(checked.spec.version, previous.version + 1) : checked.spec.version,
    };
    user[spec.id] = spec;
    await store.set(USER_KEY, user);
    return { ok: true, spec, replaced: previous !== undefined };
}
/**
 * Adds a drawn reading to a saved data source that has none. The version stays:
 * the source reads what it always did. Only the version it was learned from is
 * touched, and only when the whole still passes the check every save passes.
 */
export function keepDrawn(store, id, version, drawn) {
    return inTurn(USER_KEY, async () => {
        const user = await readUser(store);
        const spec = user[id];
        if (!spec?.data || spec.drawn || spec.version !== version)
            return false;
        const checked = validateSpec({ ...spec, drawn });
        if (!checked.ok)
            return false;
        user[id] = checked.spec;
        await store.set(USER_KEY, user);
        return true;
    });
}
/** Removes a user adapter. A built-in with the same id becomes active again. */
export async function removeAdapter(store, id) {
    const user = await readUser(store);
    if (!user[id])
        return false;
    delete user[id];
    await store.set(USER_KEY, user);
    return true;
}
