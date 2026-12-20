// Reading a site's own data: pure helpers. The browser part (seeing what the
// page loads) is in chrome-driver; this file only walks the answers.
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Follows a dot path ("data.orders", "customer.name", "items.0.name"). "" is the value itself. */
export function pathGet(value, path) {
    if (path === '')
        return value;
    let at = value;
    for (const part of path.split('.')) {
        if (Array.isArray(at))
            at = at[Number(part)];
        else if (isObj(at))
            at = at[part];
        else
            return undefined;
    }
    return at;
}
/** A value as the text an item carries: plain values as they are, a money or name object by its obvious part. */
export function asText(value) {
    if (value === null || value === undefined || value === '')
        return null;
    if (typeof value === 'string')
        return value;
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value);
    if (isObj(value)) {
        for (const key of ['name', 'title', 'label', 'text', 'value', 'amount', 'formatted']) {
            const inner = value[key];
            if (typeof inner === 'string' || typeof inner === 'number')
                return String(inner);
        }
    }
    return null;
}
/** The items of one answer, each as field → text. Not a list at that path: no items. */
export function mapItems(answer, spec) {
    const list = pathGet(answer, spec.items);
    if (!Array.isArray(list))
        return [];
    return list.filter(isObj).map((item) => Object.fromEntries(Object.entries(spec.fields).map(([name, path]) => [name, asText(pathGet(item, path))])));
}
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PAGE_PARAMS = ['page', 'p', 'pageNumber', 'page_number', 'pageIndex'];
function listsIn(value, path, depth, found) {
    if (Array.isArray(value)) {
        const objects = value.filter(isObj);
        if (objects.length >= 3 && objects.length === value.length)
            found.push({ path, list: objects });
        return;
    }
    if (!isObj(value) || depth <= 0)
        return;
    for (const [key, inner] of Object.entries(value))
        listsIn(inner, path ? `${path}.${key}` : key, depth - 1, found);
}
function fieldsOf(item) {
    const fields = {};
    const add = (name, path) => {
        const clean = name.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40);
        if (clean && !(clean in fields) && Object.keys(fields).length < 20)
            fields[clean] = path;
    };
    for (const [key, value] of Object.entries(item)) {
        if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
            add(key, key);
        else if (isObj(value)) {
            if (asText(value) !== null)
                add(key, key);
            // One level in: "customer.name", "total.amount".
            for (const [inner, innerValue] of Object.entries(value)) {
                if (typeof innerValue === 'string' || typeof innerValue === 'number')
                    add(`${key}_${inner}`, `${key}.${inner}`);
            }
        }
    }
    return fields;
}
/**
 * The lists found in what a page loaded, richest first: each is something a
 * source can read. An answer that is not JSON, or holds no list, gives nothing.
 */
export function suggestData(seen) {
    const candidates = [];
    for (const answer of seen) {
        let json;
        try {
            json = JSON.parse(answer.body);
        }
        catch {
            continue;
        }
        const found = [];
        listsIn(json, '', 3, found);
        for (const { path, list } of found) {
            const first = list[0];
            const fields = fieldsOf(first);
            if (Object.keys(fields).length < 2)
                continue;
            let pathname = answer.url;
            let pageParam;
            try {
                const parsed = new URL(answer.url);
                pathname = parsed.pathname;
                pageParam = PAGE_PARAMS.find((name) => parsed.searchParams.has(name));
            }
            catch {
                // keep the address as it is
            }
            candidates.push({
                url: answer.url,
                // Numbers in the path (an id, a version) may change; the words do not.
                match: escapeRe(pathname).replace(/\d{4,}/g, '\\d+') + '(\\?|$)',
                items: path,
                count: list.length,
                fields,
                sample: mapItems(json, { items: path, fields })[0] ?? {},
                ...(pageParam ? { pageParam } : {}),
            });
        }
    }
    return candidates.sort((a, b) => Object.keys(b.fields).length * Math.min(b.count, 20) - Object.keys(a.fields).length * Math.min(a.count, 20)).slice(0, 5);
}
