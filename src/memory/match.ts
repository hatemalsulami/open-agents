// Does a note speak about the selector or address a tool has just used? This
// is what lets a note be confirmed or contradicted with no model call.

/** Quotes and spacing differ between how a selector is written and how it is noted. */
const selectorForm = (text: string): string =>
  text
    .replace(/["'`“”]/g, '')
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

function holds(text: string, part: string, before: RegExp, after: RegExp): boolean {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    if (!before.test(text.slice(0, at)) && !after.test(text.slice(at + part.length))) return true;
  }
  return false;
}

export function mentionsSelector(note: string, selector: string): boolean {
  const used = selectorForm(selector);
  if (used.length < 2) return false;
  // A bare tag ("table") is also an ordinary word: it counts only when written as code.
  if (!/[.#[:>]/.test(used)) return note.includes(`\`${selector.trim()}\``);
  return holds(selectorForm(note), used, /[\w\-.#\])]$/, /^(?:[\w-]|[.#:]\w|\[)/);
}

export type AddressMatch = 'exact' | 'pattern' | '';

const generalPath = (path: string): string =>
  path
    .split('/')
    .map((part) => (/^\d+$/.test(part) || /^(?=.*\d)[\w-]{16,}$/.test(part) ? '{id}' : part))
    .join('/');

/** `base` is the page the address was used on, for an address with no host. */
export function mentionsAddress(note: string, address: string, base?: string): AddressMatch {
  let url: URL;
  try {
    url = new URL(address, base);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(url.protocol)) return '';
  const said = note.replace(/\{[^}/\s]*\}/g, '{id}').replace(/\/:[a-z_]+/gi, '/{id}');
  const path = url.pathname.replace(/(.)\/$/, '$1');
  const before = /[\w\-./{}]$/;
  const after = /^(?:[\w\-{]|\/[\w{]|\.\w)/;
  const has = (where: string): boolean =>
    where === '/'
      ? holds(said, url.origin, before, after)
      : holds(said, `${url.origin}${where}`, before, after) || holds(said, `${url.host}${where}`, /[\w\-.]$/, after) || holds(said, where, before, after);
  if (has(path)) return 'exact';
  const general = generalPath(path);
  return general !== path && has(general) ? 'pattern' : '';
}

/** Which page of a site something was used on, as a number that does not say the address. */
export function pageMark(address: string): string {
  let path: string;
  try {
    path = generalPath(new URL(address).pathname.replace(/(.)\/$/, '$1'));
  } catch {
    return '';
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) hash = Math.imul(hash ^ path.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(36);
}
