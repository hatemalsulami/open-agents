// A boost is the second kind of app: instead of being a page of its own, it
// changes a site whenever the person visits it.
//
// A boost that only restyles and hides is CSS, and CSS that could send
// anything anywhere is refused, so it is safe to pass on.
//
// A boost may also carry a script, to add a feature to the site. That script
// runs on the real site, signed in as the person, and cannot be boxed in the
// way an app's page is. So it never runs until the person has allowed that
// exact script, and is asked again whenever the script changes.

import type { KeyValueStore } from '../adapters/types.js';

export interface Boost {
  id: string;
  name: string;
  description: string;
  /** Bare host it applies to, with its subdomains: "youtube.com". */
  site: string;
  /** CSS selectors of things to remove from the page. */
  hide: string[];
  /** Selectors from `hide` that the person switched off: kept, not applied. */
  off?: string[];
  /** Extra CSS, applied after the hiding. */
  css: string;
  /** JavaScript that adds a feature to the site. Empty for a boost that only restyles. */
  script: string;
}

export interface BoostSummary extends Boost {
  origin: 'builtin' | 'user';
  on: boolean;
  /** It carries a script the person has not allowed yet, so nothing of it is applied. */
  needsAllow: boolean;
}

/** One script to run on a site, ready for the browser. */
export interface BoostScript {
  id: string;
  site: string;
  code: string;
  /** It uses the `site` object, so its site needs the shim and the bridge. */
  usesSite: boolean;
}

/** What the page script reads: one ready stylesheet per active boost. */
export interface ActiveBoost {
  id: string;
  site: string;
  css: string;
}

export const BOOST_LIMITS = { cssBytes: 20_000, scriptBytes: 30_000, hide: 80, selector: 300, name: 60, description: 240 };

const USER_KEY = 'boosts.user';
const ON_KEY = 'boosts.on';
const ALLOWED_KEY = 'boosts.allowed';
export const BOOST_KEYS = [USER_KEY, ON_KEY, ALLOWED_KEY] as const;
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
    script: '',
  },
];

type UserBoosts = Record<string, Boost>;
type OnMap = Record<string, boolean>;
/** The script the person allowed for each boost, word for word. */
type AllowedMap = Record<string, string>;

export type BoostValidation = { ok: true; boost: Boost } | { ok: false; errors: string[] };
export type SaveBoostResult = { ok: true; boost: Boost; replaced: boolean; needsAllow: boolean } | { ok: false; errors: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// CSS can fetch an address, and with attribute selectors that is enough to
// carry what is on the page to someone else. None of that is needed to
// restyle or hide, so none of it is allowed.
const REACHES_OUT = /url\s*\(|@import|image-set\s*\(|expression\s*\(|\\[0-9a-f]/i;

// A boost's script works on the page in front of the person. It has no reason
// to talk to a server, read cookies or build code from text. This refuses the
// plain ways of doing so; it is a bar, not a wall, which is why the person is
// asked before any script runs.
const SCRIPT_REACHES_OUT =
  /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimport\s*\(|importScripts|\beval\s*\(|new\s+Function|document\s*\.\s*cookie|RTCPeerConnection/;

// A script tag or an inline handler would run in the site's own world, outside
// the few things `site` offers. Refused for the same reason, and just as much a bar.
const SCRIPT_LEAVES_ITS_WORLD = /createElement(?:NS)?\s*\([^)]*['"`]script['"`]|setAttribute\s*\(\s*['"`]on/i;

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
    errors.push('A boost\'s CSS may not load anything: no url(), @import or escapes. Use colours, sizes, spacing and display only.');
  }

  const script = input.script === undefined ? '' : typeof input.script === 'string' ? input.script.trim() : null;
  if (script === null) errors.push('"script" must be text (JavaScript).');
  else if (new TextEncoder().encode(script).length > BOOST_LIMITS.scriptBytes) errors.push(`"script" may be at most ${BOOST_LIMITS.scriptBytes} bytes.`);
  else if (SCRIPT_REACHES_OUT.test(script)) {
    errors.push('A boost\'s script works on the page only: no fetch, XMLHttpRequest, WebSocket, sendBeacon, import(), eval, new Function or document.cookie.');
  }
  else if (SCRIPT_LEAVES_ITS_WORLD.test(script)) {
    errors.push('A boost\'s script may not add script tags or inline handlers (setAttribute("on…")) to the page. Use addEventListener, and the site object (site.onPage, site.go, site.data, site.when, site.keep) to work with the site.');
  }
  if (!hide.length && !(css ?? '').trim() && !(script ?? '')) errors.push('A boost must hide something, carry some CSS, or carry a script.');

  if (errors.length > 0) return { ok: false, errors };
  const kept = hide.map((selector) => selector.trim());
  // Only what is in "hide" can be switched off; anything else is dropped.
  const off = Array.isArray(input.off) ? kept.filter((selector) => (input.off as unknown[]).includes(selector)) : [];
  return { ok: true, boost: { id, name, description, site, hide: kept, ...(off.length ? { off } : {}), css: css ?? '', script: script ?? '' } };
}

/** The stylesheet a boost comes down to. */
export function boostCss(boost: Boost): string {
  const hiding = boost.hide.filter((selector) => !boost.off?.includes(selector));
  const hidden = hiding.length ? `${hiding.join(',\n')} { display: none !important; }\n` : '';
  return hidden + boost.css;
}

export const boostAppliesTo = (site: string, hostname: string): boolean =>
  hostname === site || hostname.endsWith(`.${site}`);

const readUser = async (store: KeyValueStore): Promise<UserBoosts> => (await store.get<UserBoosts>(USER_KEY)) ?? {};
const readOn = async (store: KeyValueStore): Promise<OnMap> => (await store.get<OnMap>(ON_KEY)) ?? {};
const readAllowed = async (store: KeyValueStore): Promise<AllowedMap> => (await store.get<AllowedMap>(ALLOWED_KEY)) ?? {};

export async function listBoosts(store: KeyValueStore): Promise<BoostSummary[]> {
  const user = await readUser(store);
  const on = await readOn(store);
  const allowed = await readAllowed(store);
  const all = new Map<string, BoostSummary>();
  // A built-in boost stays off until switched on; one the person made is on until switched off.
  for (const boost of BUILTIN_BOOSTS) all.set(boost.id, { ...boost, origin: 'builtin', on: on[boost.id] ?? false, needsAllow: false });
  for (const stored of Object.values(user)) {
    const boost = { ...stored, script: stored.script ?? '' }; // saved before boosts could carry a script
    all.set(boost.id, { ...boost, origin: 'user', on: on[boost.id] ?? true, needsAllow: boost.script !== '' && allowed[boost.id] !== boost.script });
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A boost is applied when it is switched on and, if it carries a script, that script was allowed. */
const applied = (boost: BoostSummary): boolean => boost.on && !boost.needsAllow;

/** Writes the stylesheets the page script applies. Called after every change. */
export async function syncActiveBoosts(store: KeyValueStore): Promise<ActiveBoost[]> {
  const active = (await listBoosts(store))
    .filter(applied)
    .map((boost) => ({ id: boost.id, site: boost.site, css: boostCss(boost) }))
    .filter((boost) => boost.css !== '');
  await store.set(ACTIVE_BOOSTS_KEY, active);
  return active;
}

/**
 * A boost's script as it is run: once per page, with a fault in it kept its
 * own and left where the agent can read it (an attribute on the page), and
 * with two helpers every script on an app-like site ends up needing:
 * openagent.onRoute(fn), called when the site moves to another page without
 * reloading, and openagent.whenReady(selector, fn), called once that element
 * exists. One light timer serves both; no watching of the whole page.
 * `site` comes from site-bridge.ts, which is on the page before this runs.
 */
export function wrapBoostScript(id: string, script: string): string {
  const mark = `__openagentBoost_${id.replace(/[^A-Za-z0-9]/g, '_')}`;
  return (
    `(() => { if (globalThis.${mark}) return; globalThis.${mark} = true;\n` +
    `try { document.documentElement.setAttribute('data-oa-boost-ran', ${JSON.stringify(id)}); } catch (_) {}\n` +
    `const __report = (error) => { try { document.documentElement.setAttribute('data-oa-boost-error', ${JSON.stringify(id)} + ': ' + String(error && error.stack || error).slice(0, 600)); } catch (_) {} console.warn('[OpenAgent boost ${id}]', error); };\n` +
    `const openagent = (() => { const routes = []; const waits = []; let last = location.href;\n` +
    `  setInterval(() => { if (location.href !== last) { last = location.href; for (const fn of routes) { try { fn(last); } catch (error) { __report(error); } } }\n` +
    `    for (let i = waits.length - 1; i >= 0; i--) { const found = document.querySelector(waits[i].selector); if (found) { const fn = waits[i].fn; waits.splice(i, 1); try { fn(found); } catch (error) { __report(error); } } } }, 300);\n` +
    `  return { press(selector, text) { const want = String(text == null ? '' : text).replace(/\\s+/g, ' ').trim(); for (const el of document.querySelectorAll(selector)) { if (el.closest('[id^="oa-"]')) continue; const has = (el.textContent || '').replace(/\\s+/g, ' ').trim(); if (!want || has === want) { el.click(); return true; } } for (const el of document.querySelectorAll(selector)) { if (!el.closest('[id^="oa-"]') && (el.textContent || '').includes(want)) { el.click(); return true; } } return false; }, onRoute(fn) { routes.push(fn); }, whenReady(selector, fn) { const found = document.querySelector(selector); if (found) { try { fn(found); } catch (error) { __report(error); } } else waits.push({ selector, fn }); } }; })();\n` +
    // Handed over as a parameter, so a script with a "site" variable of its own still runs.
    `((site) => { try {\n${script}\n} catch (error) { __report(error); } })(globalThis.__openAgentSite ? globalThis.__openAgentSite(__report) : undefined); })();`
  );
}

/** Whether a script uses the `site` object. Only then is anything put in the site's own world. */
export const usesSite = (script: string): boolean => /\bsite\b/.test(script) && /\b(?:onPage|go|data|when|keep)\b/.test(script);

/**
 * What a script does by itself that `site` does better: watching the whole
 * page, which makes the site lag, or asking again and again on a timer. A
 * watcher always has a replacement, so it is to be fixed; a timer may be a
 * clock, so it is only pointed out.
 */
export function heavyHabits(script: string): string[] {
  const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const whole = String.raw`(?:window\s*\.\s*)?document(?:\s*\.\s*(?:body|documentElement|querySelector\s*\(\s*['"\x60](?:body|html)['"\x60]\s*\)))?`;
  const names = [...code.matchAll(new RegExp(String.raw`([\w$]+)\s*=\s*${whole}\s*(?:[;,\n)]|$)`, 'g'))].map((match) => match[1]!.replace(/\$/g, '\\$&'));
  const target = [whole, ...names].join('|');
  const notes: string[] = [];
  if (/\bMutationObserver\b/.test(code) && new RegExp(String.raw`\.\s*observe\s*\(\s*(?:${target})\s*,`).test(code)) {
    notes.push('NOT DONE — your script watches the whole page with a MutationObserver, which makes the site lag. Use site.when(selector, fn) for elements that appear later, site.onPage(fn) for page changes and site.keep(element) to stay on the page, and take the observer out.');
  }
  if (/\bsetInterval\s*\(/.test(code)) {
    notes.push('Your script uses setInterval. If it is there to wait for an element or notice a page change, use site.when(selector, fn) or site.onPage(fn) instead; keep it only for something that really runs on the clock.');
  }
  return notes;
}

/**
 * The scripts that should be running: one per applied boost that carries one.
 * Each is wrapped so that it runs once per page, and a fault in it stays its own.
 */
export async function activeBoostScripts(store: KeyValueStore): Promise<BoostScript[]> {
  return (await listBoosts(store))
    .filter((boost) => applied(boost) && boost.script !== '')
    .map((boost) => {
      return { id: boost.id, site: boost.site, code: wrapBoostScript(boost.id, boost.script), usesSite: usesSite(boost.script) };
    });
}

/** The person allows a boost's script as it stands now. Returns false if there is nothing to allow. */
export async function allowBoost(store: KeyValueStore, id: string): Promise<boolean> {
  const boost = (await listBoosts(store)).find((entry) => entry.id === id);
  if (!boost || boost.script === '') return false;
  await store.set(ALLOWED_KEY, { ...(await readAllowed(store)), [id]: boost.script });
  await syncActiveBoosts(store);
  return true;
}

export async function saveBoost(store: KeyValueStore, input: unknown, { keepSwitch = false }: { keepSwitch?: boolean } = {}): Promise<SaveBoostResult> {
  const checked = validateBoost(input);
  if (!checked.ok) return checked;
  const user = await readUser(store);
  const replaced = Boolean(user[checked.boost.id]) || BUILTIN_BOOSTS.some((boost) => boost.id === checked.boost.id);
  if (!user[checked.boost.id] && Object.keys(user).length >= MAX_USER_BOOSTS) {
    return { ok: false, errors: [`At most ${MAX_USER_BOOSTS} saved boosts are allowed. Remove one first.`] };
  }
  user[checked.boost.id] = checked.boost;
  await store.set(USER_KEY, user);
  // Asking for a boost means wanting it applied; editing one by hand leaves its switch alone.
  if (!keepSwitch) await store.set(ON_KEY, { ...(await readOn(store)), [checked.boost.id]: true });
  await syncActiveBoosts(store);
  const needsAllow = checked.boost.script !== '' && (await readAllowed(store))[checked.boost.id] !== checked.boost.script;
  return { ok: true, boost: checked.boost, replaced, needsAllow };
}

export async function setBoostOn(store: KeyValueStore, id: string, on: boolean): Promise<void> {
  await store.set(ON_KEY, { ...(await readOn(store)), [id]: on });
  await syncActiveBoosts(store);
}

/** A boost as one file's text, to keep or to give to someone. */
export function exportBoost(boost: Boost): string {
  const { id, name, description, site, hide, off, css, script } = boost;
  return JSON.stringify({ openagent: 'boost', version: 1, boost: { id, name, description, site, hide, ...(off?.length ? { off } : {}), css, script } }, null, 2);
}

/**
 * Takes a boost from a file's text. It arrives switched off, and its script,
 * if it has one, still has to be allowed: someone else wrote it.
 */
export async function importBoost(store: KeyValueStore, text: string): Promise<SaveBoostResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['This file is not a boost: it is not JSON.'] };
  }
  if (!isRecord(parsed) || parsed.openagent !== 'boost' || !isRecord(parsed.boost)) {
    return { ok: false, errors: ['This file is not an OpenAgent boost.'] };
  }
  const allowed = await readAllowed(store);
  const id = typeof parsed.boost.id === 'string' ? parsed.boost.id : '';
  const saved = await saveBoost(store, parsed.boost, { keepSwitch: true });
  if (!saved.ok) return saved;
  delete allowed[id];
  await store.set(ALLOWED_KEY, allowed);
  await store.set(ON_KEY, { ...(await readOn(store)), [saved.boost.id]: false });
  await syncActiveBoosts(store);
  return { ...saved, needsAllow: saved.boost.script !== '' };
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
  const allowed = await readAllowed(store);
  delete allowed[id];
  await store.set(ALLOWED_KEY, allowed);
  await syncActiveBoosts(store);
  return true;
}

export function formatBoostList(boosts: BoostSummary[]): string {
  if (!boosts.length) return 'No boosts yet.';
  return boosts
    .map((boost) => {
      const state = boost.needsAllow ? 'NOT RUNNING: waiting for the user to allow its script in the Apps tab' : boost.on ? 'on' : 'off';
      return `${JSON.stringify({ id: boost.id, name: boost.name, description: boost.description, site: boost.site, hide: boost.hide, css: boost.css, script: boost.script })} — ${boost.origin}, ${state}`;
    })
    .join('\n');
}

/** What an agent needs to know to write a boost. */
export const BOOST_GUIDE =
  'A boost is {"id":"youtube-no-shorts","name":"…","description":"one line","site":"youtube.com","hide":["css selector", …],"css":"extra CSS","script":"JavaScript"}. ' +
  'It is applied on every page of that site and its subdomains, each time the user visits, until they switch it off. "hide" removes elements; "css" restyles (colours, sizes, spacing, layout, fonts already on the device); CSS may not load anything (no url(), @import, escapes). ' +
  'Use "script" ONLY when the user wants the site to DO something new that hiding and CSS cannot: a button, a keyboard shortcut, a counter, a limit, reordering, remembering something. Leave it out otherwise. ' +
  'The script is plain JavaScript run once on each page of the site after it loads, It sees the page\'s DOM and may use localStorage to remember things, but it cannot call the site\'s own functions and has no extension APIs. It works on the page only: no fetch, XMLHttpRequest, WebSocket, import(), eval or cookies (refused). ' +
  'The script is also given "site", to work with a site that draws itself and changes pages without reloading: ' +
  'site.onPage(fn) calls fn(address) on every page change (not for the page it starts on, so call your function once yourself; the new page may not be drawn yet). ' +
  'site.go("/orders") moves the site there through its own router, without a reload; only addresses of the same site. ' +
  'site.data("/api/orders", fn) calls fn(json, {url}) with a copy of each JSON answer the site itself fetches whose address contains that text (or matches a regular expression), including answers that came before the script started; read only, passwords and tokens are covered, answers over 1 MB are left out. ' +
  'site.when("css", fn) calls fn(element) once for each element that matches, now or later. ' +
  'site.keep(element, "css of its parent") puts your element on the page and puts it back if the site\'s redraw removes it; without a parent it stays where you added it, or goes to the body. Each returns a function that stops it, except site.go. ' +
  'Never write a MutationObserver on the whole page or a setInterval that waits for something: site.when and site.onPage do that once for everyone. ' +
  'RECIPE, to move or rebuild a site\'s navigation: read the items with inspect_element, build your own list of links that call site.go, mark the current one in site.onPage, hide the original. ' +
  'For example: const mark = () => { for (const a of bar.querySelectorAll("a")) a.toggleAttribute("aria-current", a.pathname === location.pathname); }; a.onclick = (e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); site.go(a.href); }; site.keep(bar, "body"); mark(); site.onPage(mark). ' +
  'If the site\'s items are buttons with no address, press each once while you work and note the address it leads to; if it has none, use openagent.press. ' +
  'Three older helpers are still there: openagent.onRoute(fn) runs fn each time the address changes, openagent.whenReady("css", fn) runs fn(element) once that element exists, and openagent.press("css", "label") presses the site\'s own element with that label and returns whether it found one. Make every step safe to repeat (check whether your element is already there before adding it). Give what you add an id or class starting with "oa-". ' +
  'WORK IN THE TAB FIRST: try_boost applies css and script to the open tab only, reports a script error if there is one, and returns a screenshot. Use it as often as needed, with no Allow, until the screenshot is right: the first time with css and script in full, after that with small "edits" to what was tried last. Then save_boost once, with from_try: true so nothing is written out again. Before writing any CSS or script, call inspect_element on the parts involved: it gives classes, attributes, computed colours and sizes, and the HTML, so nothing is guessed. ' +
  'TO MOVE OR REBUILD A PART OF A SITE (a nav turned into a side bar, a panel moved): do not restyle the site\'s own bar into a new shape and do not move its elements; the site redraws them, and its menus are placed for where the bar was. Build your own element instead, added to document.documentElement or document.body with an id starting with "oa-", and hide the old part with CSS (hide, do not remove: you will need it). ' +
  'Fill yours from the real one, read at run time inside site.when or openagent.whenReady: the same sections in the same order, each icon cloned from the site (cloneNode(true)), the real logo, and the exact colours inspect_element reported; never emoji, never colours of your own. Keep everything the old part held: logo, every section, search, notifications, settings, profile. ' +
  'How each item works: where the site has a link, make yours a link to the same address. Where the site has a BUTTON with no address, do not guess one and never write href="#": use site.go with the address you saw it lead to, or on a press call openagent.press("css of the site\'s buttons", "the item\'s label"), which finds the site\'s own item as it is now (hidden is fine) and presses it, so the site itself goes there. Where a button opens a menu, show that menu\'s links inside your element, under the item, instead of the site\'s floating panel. ' +
  'Mark the current section, and mark it again in site.onPage, by reading which one the site marks or by the address. Use logical CSS properties (inset-inline-end, padding-inline) so right-to-left pages come out right, and move the page content over by the width of what you added so nothing is covered. ' +
  'A try is not finished at the screenshot: USE what you built before saving. Press one of your items with click, take a screenshot, and check three things: the page went where the item says, your element is still there, and the right item is now the marked one. Then open one menu. Fix and try again until all of it holds. ' +
  'A boost with a script does NOT run until the user presses Allow on it in the Apps tab, and must be allowed again each time its script changes; say so to the user and wait. After a script changes, a page that already ran the old one shows the new one only when reloaded. ' +
  'Find the real selectors first: open the site in a tab and use find / query_dom; prefer stable tag names, attributes and :has() over generated class names. ' +
  'After saving (and, for a script, after the user allowed it), look at the page again to confirm the change took effect, and fix it if it did not.';
