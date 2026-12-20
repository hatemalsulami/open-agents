// A boost is the second kind of app: instead of being a page of its own, it
// changes a site whenever the person visits it. This first version restyles
// and hides; it cannot add behaviour. That keeps a boost safe to pass on:
// it is only CSS, and CSS that could send anything anywhere is refused.

import type { KeyValueStore } from '../adapters/types.js';

export interface Boost {
  id: string;
  name: string;
  description: string;
  /** Bare host it applies to, with its subdomains: "youtube.com". */
  site: string;
  /** CSS selectors of things to remove from the page. */
  hide: string[];
  /** Extra CSS, applied after the hiding. */
  css: string;
}

export interface BoostSummary extends Boost {
  origin: 'builtin' | 'user';
  on: boolean;
}

/** What the page script reads: one ready stylesheet per active boost. */
export interface ActiveBoost {
  id: string;
  site: string;
  css: string;
}

export const BOOST_LIMITS = { cssBytes: 20_000, hide: 80, selector: 300, name: 60, description: 240 };

const USER_KEY = 'boosts.user';
const ON_KEY = 'boosts.on';
export const ACTIVE_BOOSTS_KEY = 'boosts.active';
const MAX_USER_BOOSTS = 100;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SITE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/** Boosts that ship with the extension, as examples. They start switched off. */
export const BUILTIN_BOOSTS: readonly Boost[] = [
  {
    id: 'youtube-no-shorts',
    name: 'YouTube without Shorts',
    description: 'Takes the Shorts shelves, tab and videos off YouTube.',
    site: 'youtube.com',
    hide: [
      'ytd-rich-shelf-renderer[is-shorts]',
      'ytd-reel-shelf-renderer',
      'grid-shelf-view-model:has(a[href^="/shorts/"])',
      'ytd-rich-item-renderer:has(a[href^="/shorts/"])',
      'ytd-video-renderer:has(a[href^="/shorts/"])',
      'ytd-guide-entry-renderer:has(a[title="Shorts"])',
      'ytd-mini-guide-entry-renderer:has(a[title="Shorts"])',
    ],
    css: '',
  },
];

type UserBoosts = Record<string, Boost>;
type OnMap = Record<string, boolean>;

export type BoostValidation = { ok: true; boost: Boost } | { ok: false; errors: string[] };
export type SaveBoostResult = { ok: true; boost: Boost; replaced: boolean } | { ok: false; errors: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// CSS can fetch an address, and with attribute selectors that is enough to
// carry what is on the page to someone else. None of that is needed to
// restyle or hide, so none of it is allowed.
const REACHES_OUT = /url\s*\(|@import|image-set\s*\(|expression\s*\(|\\[0-9a-f]/i;

export function validateBoost(input: unknown): BoostValidation {
  if (!isRecord(input)) return { ok: false, errors: ['A boost must be a JSON object.'] };
  const errors: string[] = [];

  const id = typeof input.id === 'string' ? input.id : '';
  if (!ID.test(id) || id.length > 60) errors.push('"id" must be lowercase words joined by dashes, e.g. "youtube-no-shorts".');

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > BOOST_LIMITS.name) errors.push(`"name" is required (at most ${BOOST_LIMITS.name} characters).`);

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > BOOST_LIMITS.description) errors.push(`"description" may be at most ${BOOST_LIMITS.description} characters.`);

  const site = typeof input.site === 'string' ? input.site.trim().toLowerCase().replace(/^www\./, '') : '';
  if (!SITE.test(site) || site.length > 100) errors.push('"site" must be a bare host such as "youtube.com".');

  const rawHide = input.hide === undefined ? [] : input.hide;
  const hide = Array.isArray(rawHide) ? rawHide.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
  if (!Array.isArray(rawHide) || hide.length !== rawHide.length) errors.push('"hide" must be a list of CSS selectors.');
  if (hide.length > BOOST_LIMITS.hide) errors.push(`"hide" may list at most ${BOOST_LIMITS.hide} selectors.`);
  if (hide.some((selector) => selector.length > BOOST_LIMITS.selector || /[{}]/.test(selector))) {
    errors.push(`Each "hide" selector must be a plain selector of at most ${BOOST_LIMITS.selector} characters.`);
  }

  const css = input.css === undefined ? '' : typeof input.css === 'string' ? input.css : null;
  if (css === null) errors.push('"css" must be text.');
  else if (new TextEncoder().encode(css).length > BOOST_LIMITS.cssBytes) errors.push(`"css" may be at most ${BOOST_LIMITS.cssBytes} bytes.`);

  if ([css ?? '', ...hide].some((text) => REACHES_OUT.test(text))) {
    errors.push('A boost may not load anything: no url(), @import or escapes. Use colours, sizes, spacing and display only.');
  }
  if (!hide.length && !(css ?? '').trim()) errors.push('A boost must hide something or carry some CSS.');

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, boost: { id, name, description, site, hide: hide.map((selector) => selector.trim()), css: css ?? '' } };
}

/** The stylesheet a boost comes down to. */
export function boostCss(boost: Boost): string {
  const hidden = boost.hide.length ? `${boost.hide.join(',\n')} { display: none !important; }\n` : '';
  return hidden + boost.css;
}

export const boostAppliesTo = (site: string, hostname: string): boolean =>
  hostname === site || hostname.endsWith(`.${site}`);

const readUser = async (store: KeyValueStore): Promise<UserBoosts> => (await store.get<UserBoosts>(USER_KEY)) ?? {};
const readOn = async (store: KeyValueStore): Promise<OnMap> => (await store.get<OnMap>(ON_KEY)) ?? {};

export async function listBoosts(store: KeyValueStore): Promise<BoostSummary[]> {
  const user = await readUser(store);
  const on = await readOn(store);
  const all = new Map<string, BoostSummary>();
  // A built-in boost stays off until switched on; one the person made is on until switched off.
  for (const boost of BUILTIN_BOOSTS) all.set(boost.id, { ...boost, origin: 'builtin', on: on[boost.id] ?? false });
  for (const boost of Object.values(user)) all.set(boost.id, { ...boost, origin: 'user', on: on[boost.id] ?? true });
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Writes the stylesheets the page script applies. Called after every change. */
export async function syncActiveBoosts(store: KeyValueStore): Promise<ActiveBoost[]> {
  const active = (await listBoosts(store))
    .filter((boost) => boost.on)
    .map((boost) => ({ id: boost.id, site: boost.site, css: boostCss(boost) }));
  await store.set(ACTIVE_BOOSTS_KEY, active);
  return active;
}

export async function saveBoost(store: KeyValueStore, input: unknown): Promise<SaveBoostResult> {
  const checked = validateBoost(input);
  if (!checked.ok) return checked;
  const user = await readUser(store);
  const replaced = Boolean(user[checked.boost.id]) || BUILTIN_BOOSTS.some((boost) => boost.id === checked.boost.id);
  if (!user[checked.boost.id] && Object.keys(user).length >= MAX_USER_BOOSTS) {
    return { ok: false, errors: [`At most ${MAX_USER_BOOSTS} saved boosts are allowed. Remove one first.`] };
  }
  user[checked.boost.id] = checked.boost;
  await store.set(USER_KEY, user);
  // Asking for a boost means wanting it applied.
  await store.set(ON_KEY, { ...(await readOn(store)), [checked.boost.id]: true });
  await syncActiveBoosts(store);
  return { ok: true, boost: checked.boost, replaced };
}

export async function setBoostOn(store: KeyValueStore, id: string, on: boolean): Promise<void> {
  await store.set(ON_KEY, { ...(await readOn(store)), [id]: on });
  await syncActiveBoosts(store);
}

/** Removes a boost the person made. A changed built-in one goes back to the original, switched off. */
export async function removeBoost(store: KeyValueStore, id: string): Promise<boolean> {
  const user = await readUser(store);
  if (!user[id]) return false;
  delete user[id];
  await store.set(USER_KEY, user);
  const on = await readOn(store);
  delete on[id];
  await store.set(ON_KEY, on);
  await syncActiveBoosts(store);
  return true;
}

export function formatBoostList(boosts: BoostSummary[]): string {
  if (!boosts.length) return 'No boosts yet.';
  return boosts
    .map((boost) => `${JSON.stringify({ id: boost.id, name: boost.name, description: boost.description, site: boost.site, hide: boost.hide, css: boost.css })} — ${boost.origin}, ${boost.on ? 'on' : 'off'}`)
    .join('\n');
}

/** What an agent needs to know to write a boost. */
export const BOOST_GUIDE =
  'A boost is {"id":"youtube-no-shorts","name":"…","description":"one line","site":"youtube.com","hide":["css selector", …],"css":"extra CSS"}. ' +
  'It is applied on every page of that site and its subdomains, each time the user visits, until they switch it off. "hide" removes elements; "css" restyles (colours, sizes, spacing, layout, fonts already on the device). ' +
  'It cannot add behaviour and cannot load anything: url(), @import and escapes are refused. ' +
  'Find the real selectors first: open the site in a tab and use find / query_dom; prefer stable tag names, attributes and :has() over generated class names. ' +
  'After saving, look at the page again to confirm the change took effect, and fix the selectors if it did not.';
