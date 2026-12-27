// What happens after a pick. "Hide this" needs no model: the selector goes
// into one boost per site, "My changes to <site>", through the boosts module,
// so it is applied, listed, switched off and removed like any other boost.
// Anything else goes to the agent, with what was picked written out first so
// that it does not have to look for it.

import type { KeyValueStore } from '../adapters/types.js';
import { listBoosts, removeBoost, saveBoost } from '../apps/boosts.js';

/** The site a page belongs to, as a boost names it: its host without "www.". */
export const pickSite = (hostname: string): string => hostname.trim().toLowerCase().replace(/^www\./, '');

/** The id of the one boost that holds what the person hid on a site by pointing. */
export function changesBoostId(site: string): string {
  const slug = pickSite(site).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `my-changes-${slug}`.slice(0, 60).replace(/-+$/, '');
}

export type HideResult = { ok: true; boostId: string; hidden: number; created: boolean } | { ok: false; errors: string[] };
export type UnhideResult = { ok: true; boostId: string; hidden: number; removed: boolean } | { ok: false; errors: string[] };

const findChanges = async (store: KeyValueStore, id: string) =>
  (await listBoosts(store)).find((boost) => boost.id === id && boost.origin === 'user');

/** Adds a selector to the site's "My changes" boost, making the boost if it is not there, and switches it on. */
export async function hideOnSite(
  store: KeyValueStore,
  { site, selector, name, description = '' }: { site: string; selector: string; name: string; description?: string },
): Promise<HideResult> {
  const host = pickSite(site);
  const id = changesBoostId(host);
  const wanted = selector.trim();
  if (!wanted) return { ok: false, errors: ['Nothing was picked.'] };
  const existing = await findChanges(store, id);
  const hide = existing ? [...existing.hide] : [];
  if (!hide.includes(wanted)) hide.push(wanted);
  const saved = await saveBoost(store, {
    id,
    name: existing?.name ?? name.slice(0, 60),
    description: existing?.description ?? description,
    site: existing?.site ?? host,
    hide,
    // Hiding it again means wanting it hidden, even if it was switched off in the list.
    off: (existing?.off ?? []).filter((entry) => entry !== wanted),
    css: existing?.css ?? '',
    script: existing?.script ?? '',
  });
  if (!saved.ok) return saved;
  return { ok: true, boostId: id, hidden: saved.boost.hide.length, created: !existing };
}

/** Takes a selector back out. A boost left with nothing in it is removed. */
export async function unhideOnSite(store: KeyValueStore, { site, selector }: { site: string; selector: string }): Promise<UnhideResult> {
  const id = changesBoostId(site);
  const existing = await findChanges(store, id);
  if (!existing) return { ok: true, boostId: id, hidden: 0, removed: false };
  const hide = existing.hide.filter((entry) => entry !== selector.trim());
  if (!hide.length && !existing.css.trim() && !existing.script) {
    await removeBoost(store, id);
    return { ok: true, boostId: id, hidden: 0, removed: true };
  }
  const saved = await saveBoost(
    store,
    { id, name: existing.name, description: existing.description, site: existing.site, hide, off: existing.off ?? [], css: existing.css, script: existing.script },
    { keepSwitch: true },
  );
  if (!saved.ok) return saved;
  return { ok: true, boostId: id, hidden: hide.length, removed: false };
}

/** What the page sends about a pick. Every field is checked again here: it comes from a page. */
export interface PickDetails {
  site: string;
  /** Matches exactly the picked element. */
  selector: string;
  /** Matches exactly the set of elements like it, when there is one. */
  allSelector?: string;
  allCount?: number;
  /** Which of the two the person chose. */
  scope: 'one' | 'all';
  tag: string;
  /** Plain words: "Link “Orders”". */
  label: string;
  text: string;
  box: { x: number; y: number; width: number; height: number };
  /** From the top of the page down to the element. */
  path: string;
  html: string;
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0);

export function readPickDetails(input: unknown): PickDetails | null {
  if (typeof input !== 'object' || input === null) return null;
  const raw = input as Record<string, unknown>;
  const selector = text(raw.selector, 300);
  if (!selector) return null;
  const allSelector = text(raw.allSelector, 300);
  const allCount = whole(raw.allCount);
  const box = (typeof raw.box === 'object' && raw.box !== null ? raw.box : {}) as Record<string, unknown>;
  const set = allSelector !== '' && allCount > 1;
  return {
    site: pickSite(text(raw.site, 100)),
    selector,
    ...(set ? { allSelector, allCount } : {}),
    scope: set && raw.scope === 'all' ? 'all' : 'one',
    tag: text(raw.tag, 40),
    label: text(raw.label, 120),
    text: text(raw.text, 240),
    box: { x: whole(box.x), y: whole(box.y), width: whole(box.width), height: whole(box.height) },
    path: text(raw.path, 400),
    html: text(raw.html, 600),
  };
}

/** The message the agent gets: what was picked first, then what the person asked for. */
export function pickPrompt(pick: PickDetails, request: string): string {
  const all = pick.allSelector ? `\`${pick.allSelector}\` matches exactly the ${pick.allCount} elements like it (checked in the page).` : '';
  const target =
    pick.scope === 'all' && pick.allSelector
      ? `The request is about ALL ${pick.allCount} of them: use \`${pick.allSelector}\`. (\`${pick.selector}\` matches only the one that was pointed at.)`
      : `The request is about THIS ONE element: use \`${pick.selector}\`, which matches exactly it (checked in the page).${all ? ` ${all}` : ''}`;
  return [
    `[Picked on the page. The user pointed at a part of ${pick.site || 'this site'} in the open tab, so do NOT search for it: no read_page, find or query_dom to locate it.`,
    target,
    `What it is: ${pick.label || pick.tag} (<${pick.tag}>)`,
    pick.text ? `Its text: "${pick.text}"` : '',
    `Where: ${pick.box.width} × ${pick.box.height} px at ${pick.box.x}, ${pick.box.y} in the window`,
    `Path: ${pick.path}`,
    pick.html ? `HTML: ${pick.html}` : '',
    'This is a change to a site, so it is a boost. Go straight to try_boost in this tab with that selector, look at the screenshot, then save_boost with from_try: true. ' +
      'Call inspect_element on the selector first only if you need its colours, sizes or what is inside it.]',
    '',
    request.trim(),
  ]
    .filter((line, index, lines) => line !== '' || index === lines.length - 2)
    .join('\n');
}
