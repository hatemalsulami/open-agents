// Validates an untrusted adapter spec (written by an agent, or imported from a
// file) before it is stored or run. Everything an adapter may do is decided
// here: read-only, https, and confined to its own site.
const ID_PATTERN = /^[a-z0-9]+(\.[a-z0-9_]+)+$/;
const SITE_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const MAX_FIELDS = 20;
export const LIMITS = {
    timeoutMs: { default: 10_000, max: 30_000 },
    scrolls: { default: 0, max: 20 },
    items: { default: 50, max: 200 },
};
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
/** True when `host` is `site` or one of its subdomains. */
export function hostOnSite(host, site) {
    return host === site || host.endsWith(`.${site}`);
}
function readSelector(value, path, errors) {
    if (isStr(value))
        return value;
    if (Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every(isStr))
        return value;
    errors.push(`${path} must be a CSS selector or a list of up to 8 selectors.`);
    return undefined;
}
function readInt(value, path, max, errors) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max)
        return value;
    errors.push(`${path} must be a whole number between 0 and ${max}.`);
    return undefined;
}
function readPattern(value, path, errors) {
    if (!isStr(value) || value.length > 300) {
        errors.push(`${path} must be a regular expression of at most 300 characters.`);
        return undefined;
    }
    try {
        new RegExp(value);
        return value;
    }
    catch {
        errors.push(`${path} is not a valid regular expression.`);
        return undefined;
    }
}
function readView(value, errors) {
    if (!isObj(value)) {
        errors.push('view must be {"match": "regular expression", "to": "https://… with $1"}.');
        return undefined;
    }
    const match = readPattern(value.match, 'view.match', errors);
    const to = isStr(value.to) && /^https:\/\/[^\s]+$/.test(value.to) && value.to.length <= 300 ? value.to : '';
    if (!to)
        errors.push('view.to must be an https address of at most 300 characters.');
    const shape = value.shape === undefined ? undefined : value.shape;
    if (shape !== undefined && shape !== 'wide' && shape !== 'tall' && shape !== 'card') {
        errors.push('view.shape must be "wide", "tall" or "card".');
    }
    const referer = value.referer === undefined ? undefined : value.referer;
    if (referer !== undefined && !(isStr(referer) && /^https:\/\/[^\s]+$/.test(referer) && referer.length <= 200)) {
        errors.push('view.referer must be an https address.');
    }
    if (!match || !to)
        return undefined;
    return {
        match,
        to,
        ...(shape === 'wide' || shape === 'tall' || shape === 'card' ? { shape } : {}),
        ...(isStr(referer) ? { referer } : {}),
    };
}
function readSignedOut(value, errors) {
    if (!isObj(value) || (value.url === undefined && value.sel === undefined)) {
        errors.push('source.signedOut must give "url" (a regular expression), "sel" (a CSS selector), or both.');
        return undefined;
    }
    const signs = {};
    if (value.url !== undefined) {
        const url = readPattern(value.url, 'source.signedOut.url', errors);
        if (url)
            signs.url = url;
    }
    if (value.sel !== undefined) {
        const sel = readSelector(value.sel, 'source.signedOut.sel', errors);
        if (sel)
            signs.sel = sel;
    }
    return signs;
}
function readFallback(value, path, errors) {
    if (!isObj(value) || !isStr(value.from) || !isStr(value.to) || value.to.length > 300) {
        errors.push(`${path} must be {"from": field name, "match": regular expression, "to": text of at most 300 characters}.`);
        return undefined;
    }
    const match = readPattern(value.match, `${path}.match`, errors);
    return match ? { from: value.from, match, to: value.to } : undefined;
}
function readSource(value, site, errors) {
    if (!isObj(value)) {
        errors.push('source must be an object.');
        return undefined;
    }
    const source = { url: '' };
    if (!isStr(value.url)) {
        errors.push('source.url is required.');
    }
    else {
        let parsed;
        try {
            parsed = new URL(value.url);
        }
        catch {
            errors.push('source.url is not a valid URL.');
        }
        if (parsed) {
            if (parsed.protocol !== 'https:')
                errors.push('source.url must use https.');
            if (site && !hostOnSite(parsed.hostname, site))
                errors.push(`source.url must be on ${site}.`);
            source.url = parsed.href;
        }
    }
    if (value.waitFor !== undefined) {
        const waitFor = readSelector(value.waitFor, 'source.waitFor', errors);
        if (waitFor)
            source.waitFor = waitFor;
    }
    const timeoutMs = readInt(value.timeoutMs, 'source.timeoutMs', LIMITS.timeoutMs.max, errors);
    if (timeoutMs !== undefined)
        source.timeoutMs = timeoutMs;
    const scrolls = readInt(value.scrolls, 'source.scrolls', LIMITS.scrolls.max, errors);
    if (scrolls !== undefined)
        source.scrolls = scrolls;
    if (value.signedOut !== undefined) {
        const signedOut = readSignedOut(value.signedOut, errors);
        if (signedOut)
            source.signedOut = signedOut;
    }
    if (value.clickFirst !== undefined) {
        if (!Array.isArray(value.clickFirst) || value.clickFirst.length > 4) {
            errors.push('source.clickFirst must be a list of up to 4 selectors.');
        }
        else {
            const clicks = [];
            value.clickFirst.forEach((entry, i) => {
                const sel = readSelector(entry, `source.clickFirst[${i}]`, errors);
                if (sel)
                    clicks.push(sel);
            });
            source.clickFirst = clicks;
        }
    }
    return source;
}
function readExtract(value, errors) {
    if (!isObj(value)) {
        errors.push('extract must be an object.');
        return undefined;
    }
    const items = readSelector(value.items, 'extract.items', errors);
    const fields = {};
    if (!isObj(value.fields) || Object.keys(value.fields).length === 0) {
        errors.push('extract.fields must name at least one field.');
    }
    else if (Object.keys(value.fields).length > MAX_FIELDS) {
        errors.push(`extract.fields may hold at most ${MAX_FIELDS} fields.`);
    }
    else {
        for (const [name, raw] of Object.entries(value.fields)) {
            if (!FIELD_NAME.test(name)) {
                errors.push(`extract.fields: "${name}" is not a valid field name.`);
                continue;
            }
            if (!isObj(raw)) {
                errors.push(`extract.fields.${name} must be an object.`);
                continue;
            }
            const field = {};
            if (raw.sel !== undefined) {
                const sel = readSelector(raw.sel, `extract.fields.${name}.sel`, errors);
                if (sel)
                    field.sel = sel;
            }
            if (raw.attr !== undefined) {
                if (isStr(raw.attr) && /^[a-zA-Z][a-zA-Z0-9_:-]*$/.test(raw.attr))
                    field.attr = raw.attr;
                else
                    errors.push(`extract.fields.${name}.attr must be "text", "href", "src" or an attribute name.`);
            }
            if (raw.fallback !== undefined) {
                const fallback = readFallback(raw.fallback, `extract.fields.${name}.fallback`, errors);
                if (fallback)
                    field.fallback = fallback;
            }
            fields[name] = field;
        }
        for (const [name, field] of Object.entries(fields)) {
            if (field.fallback && (!(field.fallback.from in fields) || field.fallback.from === name)) {
                errors.push(`extract.fields.${name}.fallback.from must name another field of this adapter.`);
            }
        }
    }
    const extract = { items: items ?? '', fields };
    if (value.key !== undefined) {
        if (isStr(value.key) && value.key in fields)
            extract.key = value.key;
        else
            errors.push('extract.key must name one of the fields in extract.fields.');
    }
    if (value.clickEach !== undefined) {
        const clickEach = readSelector(value.clickEach, 'extract.clickEach', errors);
        if (clickEach)
            extract.clickEach = clickEach;
    }
    const limit = readInt(value.limit, 'extract.limit', LIMITS.items.max, errors);
    if (limit !== undefined)
        extract.limit = limit;
    return extract;
}
function readContract(value, fieldNames, errors) {
    if (!isObj(value)) {
        errors.push('contract must be an object — an adapter without a contract cannot be trusted or repaired.');
        return undefined;
    }
    const contract = { minItems: 1, fields: {} };
    if (typeof value.minItems === 'number' && Number.isInteger(value.minItems) && value.minItems >= 1) {
        contract.minItems = value.minItems;
    }
    else {
        errors.push('contract.minItems must be a whole number of at least 1.');
    }
    if (value.minValidRatio !== undefined) {
        if (typeof value.minValidRatio === 'number' && value.minValidRatio > 0 && value.minValidRatio <= 1) {
            contract.minValidRatio = value.minValidRatio;
        }
        else {
            errors.push('contract.minValidRatio must be a number above 0 and at most 1.');
        }
    }
    if (!isObj(value.fields) || Object.keys(value.fields).length === 0) {
        errors.push('contract.fields must describe at least one field.');
        return contract;
    }
    for (const [name, raw] of Object.entries(value.fields)) {
        if (!fieldNames.includes(name)) {
            errors.push(`contract.fields.${name} has no matching field in extract.fields.`);
            continue;
        }
        if (!isObj(raw) || (raw.type !== 'string' && raw.type !== 'url')) {
            errors.push(`contract.fields.${name}.type must be "string" or "url".`);
            continue;
        }
        const rule = { type: raw.type };
        if (raw.required !== undefined) {
            if (typeof raw.required === 'boolean')
                rule.required = raw.required;
            else
                errors.push(`contract.fields.${name}.required must be true or false.`);
        }
        if (raw.minLength !== undefined) {
            if (typeof raw.minLength === 'number' && Number.isInteger(raw.minLength) && raw.minLength >= 0) {
                rule.minLength = raw.minLength;
            }
            else {
                errors.push(`contract.fields.${name}.minLength must be a whole number.`);
            }
        }
        if (raw.pattern !== undefined) {
            if (!isStr(raw.pattern) || raw.pattern.length > 300) {
                errors.push(`contract.fields.${name}.pattern must be a regular expression of at most 300 characters.`);
            }
            else {
                try {
                    new RegExp(raw.pattern);
                    rule.pattern = raw.pattern;
                }
                catch {
                    errors.push(`contract.fields.${name}.pattern is not a valid regular expression.`);
                }
            }
        }
        contract.fields[name] = rule;
    }
    if (!Object.values(contract.fields).some((rule) => rule.required !== false)) {
        errors.push('contract.fields needs at least one required field.');
    }
    return contract;
}
const PATH_PATTERN = /^[A-Za-z0-9_\-]+(\.[A-Za-z0-9_\-]+)*$/;
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
/** A source that reads the site's own data instead of the drawn page. */
function readData(value, errors) {
    if (!isObj(value)) {
        errors.push('data must be an object: {match, items, fields}.');
        return undefined;
    }
    const match = readPattern(value.match, 'data.match', errors) ?? '';
    const items = value.items === '' || value.items === undefined ? '' : isStr(value.items) && value.items.length <= 100 && PATH_PATTERN.test(value.items) ? value.items : null;
    if (items === null)
        errors.push('data.items must be a dot path to the list inside the answer, such as "data" or "data.orders" ("" when the answer is the list).');
    const fields = {};
    if (!isObj(value.fields) || Object.keys(value.fields).length === 0 || Object.keys(value.fields).length > 30) {
        errors.push('data.fields must map 1 to 30 field names to dot paths inside one item, such as {"customer": "customer.name"}.');
    }
    else {
        for (const [name, path] of Object.entries(value.fields)) {
            if (!NAME_PATTERN.test(name))
                errors.push(`data.fields.${name}: a field name is letters, digits and underscores.`);
            else if (!isStr(path) || path.length > 100 || !PATH_PATTERN.test(path))
                errors.push(`data.fields.${name} must be a dot path such as "customer.name".`);
            else
                fields[name] = path;
        }
    }
    const data = { match, items: items ?? '', fields };
    if (value.more !== undefined) {
        const more = value.more;
        if (isObj(more) && isStr(more.param) && /^[A-Za-z0-9_\[\]]{1,30}$/.test(more.param) && typeof more.pages === 'number' && Number.isInteger(more.pages) && more.pages >= 2 && more.pages <= 10) {
            data.more = { param: more.param, pages: more.pages };
        }
        else {
            errors.push('data.more must be {param, pages}: the page-number parameter in the request address, and 2 to 10 pages.');
        }
    }
    return data;
}
/**
 * The second way to read a data source: the drawn page. Given as "drawn", or
 * as an "extract" written beside "data" (a stored source's own "extract" is
 * only a mirror of its data fields, and is left alone).
 */
function readDrawn(input, data, contract, errors) {
    const mirror = !isObj(input.extract) || input.extract.items === 'html' || input.extract.items === undefined;
    const given = input.drawn ?? (mirror ? undefined : input.extract);
    if (given === undefined)
        return undefined;
    const found = [];
    const drawn = readExtract(given, found);
    errors.push(...found.map((error) => error.replace(/^extract/, 'drawn')));
    if (!drawn)
        return undefined;
    for (const name of Object.keys(drawn.fields)) {
        if (!(name in data.fields))
            errors.push(`drawn.fields.${name} must be one of the fields in data.fields: an app reads the same names either way. Rename or drop it here too.`);
    }
    for (const [name, rule] of Object.entries(contract?.fields ?? {})) {
        if (rule.required !== false && !(name in drawn.fields))
            errors.push(`drawn.fields must hold "${name}", which the contract requires. If the page does not show it, mark it "required": false in contract.fields.`);
    }
    return drawn;
}
/** Checks an untrusted value and returns a clean, normalized spec — or every reason it was refused. */
export function validateSpec(input) {
    const errors = [];
    if (!isObj(input))
        return { ok: false, errors: ['An adapter must be a JSON object.'] };
    const id = isStr(input.id) && ID_PATTERN.test(input.id) ? input.id : '';
    if (!id)
        errors.push('id must look like "site.capability" in lowercase, e.g. "youtube.subscriptions".');
    const site = isStr(input.site) && SITE_PATTERN.test(input.site) ? input.site : '';
    if (!site)
        errors.push('site must be a bare host such as "youtube.com".');
    const title = isStr(input.title) ? input.title.trim().slice(0, 120) : '';
    if (!title)
        errors.push('title is required.');
    if (input.kind !== 'read')
        errors.push('kind must be "read" — adapters that act on a site are not supported yet.');
    const version = typeof input.version === 'number' && Number.isInteger(input.version) && input.version >= 1 ? input.version : 0;
    if (!version)
        errors.push('version must be a whole number of at least 1.');
    const source = readSource(input.source, site, errors);
    // A data source has no selectors of its own: its fields are mirrored so
    // that everything that lists an adapter's fields keeps working.
    const data = input.data === undefined ? undefined : readData(input.data, errors);
    const extract = data ? { items: 'html', fields: Object.fromEntries(Object.keys(data.fields).map((name) => [name, {}])) } : readExtract(input.extract, errors);
    const contract = readContract(input.contract, extract ? Object.keys(extract.fields) : [], errors);
    const drawn = data ? readDrawn(input, data, contract, errors) : undefined;
    const view = input.view === undefined ? undefined : readView(input.view, errors);
    if (errors.length > 0 || !source || !extract || !contract)
        return { ok: false, errors };
    return { ok: true, spec: { id, version, title, site, kind: 'read', source, extract, ...(data ? { data } : {}), ...(drawn ? { drawn } : {}), contract, ...(view ? { view } : {}) } };
}
