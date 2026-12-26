// Site memory at work: puts what was learned about a site in front of the
// agent, saves what it learned, and counts whether a note still holds from
// the tool calls the agent makes anyway. The rules are in dist/memory.

import { createChromeStore } from '../dist/adapters/index.js';
import * as memory from '../dist/memory/index.js';

const store = createChromeStore();

// Tools after which the agent is looking at a page: where a site's notes are due.
const ON_A_PAGE = new Set([
  'batch', 'navigate', 'open_tab', 'switch_tab', 'click', 'type_text', 'read_page', 'get_page_text', 'find', 'read_section',
  'extract_links', 'query_dom', 'inspect_element', 'suggest_adapter', 'screenshot', 'run_job',
]);
// An agent in a terminal has one long life here and no runs: it is told again after a while.
const TOLD_FOR_MS = 30 * 60_000;

/** Per agent: the sites it was told about, and the selectors that worked for it with the page they worked on. */
const agents = new WeakMap();
const agentOf = (ctx) => agents.get(ctx) ?? agents.set(ctx, { told: new Map(), held: new Map() }).get(ctx);

async function pageOf(tabId) {
  if (tabId == null) return '';
  return (await chrome.tabs.get(tabId).catch(() => null))?.url || '';
}

const wasTold = (ctx, site) => Date.now() - (agentOf(ctx).told.get(site) ?? 0) < TOLD_FOR_MS;

/** For the start of a run: the notes about the site its tab is on, or ''. */
export async function startingNotes(ctx, tabId) {
  try {
    const { told } = agentOf(ctx);
    told.clear();
    const site = memory.siteOf(await pageOf(tabId));
    if (!site) return '';
    told.set(site, Date.now());
    return memory.notesBlock(site, await memory.notesFor(store, site));
  } catch {
    return ''; // notes are a help, never a reason for a run to fail
  }
}

/** After a tool call: the notes about the site the agent is on now, if it has not been told them. */
export async function arrivalNotes(name, ctx) {
  if (!ON_A_PAGE.has(name) || ctx.replaying) return '';
  try {
    const site = memory.siteOf(await pageOf(ctx.tabId));
    if (!site || wasTold(ctx, site)) return '';
    agentOf(ctx).told.set(site, Date.now());
    return memory.notesBlock(site, await memory.notesFor(store, site));
  } catch {
    return '';
  }
}

/** What the page itself answered, or 0 when that cannot be told. */
async function pageStatus(tabId) {
  const [found] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => performance.getEntriesByType('navigation')[0]?.responseStatus ?? 0,
  });
  return Number(found?.result) || 0;
}

const isGone = (status) => status === 404 || status === 410;

/** What a finished call proves: { selector | address, ok }, or null when it proves nothing. */
async function evidenceOf(name, input, ctx, text, error, page) {
  if (name === 'query_dom' || name === 'inspect_element') {
    const selector = String(input?.selector || '').trim();
    if (!selector || (name === 'inspect_element' && input.ref)) return null;
    const on = memory.pageMark(page);
    if (error) return /^Invalid CSS selector/.test(error) ? { selector, on, ok: false } : null;
    if (/^No elements? (?:found )?match/.test(text)) return { selector, on, ok: false };
    // Found but hidden: neither proved nor wrong.
    if (/^Elements matching .* invisible or empty/.test(text)) return null;
    return { selector, on, ok: true };
  }
  if (error) return null;
  if (name === 'fetch_api') {
    const address = String(input?.url || '');
    const failed = /^HTTP Error: (\d+)/.exec(text);
    // Refused or down says nothing about the address; not there does.
    if (failed) return isGone(Number(failed[1])) ? { address, base: page, ok: false } : null;
    return /^Fetch failed/.test(text) ? null : { address, base: page, ok: true };
  }
  if (name === 'navigate' || name === 'open_tab') {
    const address = String(input?.url || '');
    if (!/^https?:/i.test(address)) return null;
    const path = (value) => new URL(value).pathname.replace(/\/$/, '');
    // Sent somewhere else (a sign-in page, usually): nothing is known about the address.
    if (path(address) !== path(page)) return null;
    const status = await pageStatus(ctx.tabId);
    return isGone(status) ? { address, ok: false } : status >= 200 && status < 400 ? { address, ok: true } : null;
  }
  return null;
}

const WATCHED = new Set(['query_dom', 'inspect_element', 'fetch_api', 'navigate', 'open_tab']);

/** Confirms or contradicts the notes a call relied on. No model is asked, and it never fails the call. */
export async function learnFrom(name, input, ctx, { text = '', error = '' }) {
  if (!WATCHED.has(name)) return;
  try {
    const page = await pageOf(ctx.tabId);
    const site = memory.siteOf(page);
    if (!site) return;
    const seen = await evidenceOf(name, input, ctx, String(text), error, page);
    if (!seen) return;
    if (seen.ok && seen.selector) {
      const { held } = agentOf(ctx);
      held.set(`${site} ${seen.selector}`, { selector: seen.selector, on: seen.on });
      if (held.size > 80) held.delete(held.keys().next().value);
    }
    await memory.noteEvidence(store, site, seen);
  } catch {
    // a note not counted is no loss
  }
}

async function currentSite(ctx) {
  const site = memory.siteOf(await pageOf(ctx.tabId));
  if (!site) throw new Error('Notes are kept about websites, and the current tab is not on one. Go to the site first.');
  return site;
}

export async function rememberSite(input, ctx) {
  const given = Array.isArray(input?.notes) ? input.notes : [];
  if (!given.length) throw new Error('remember_site needs "notes": 1 to 5 of {kind, text}.');
  const site = await currentSite(ctx);
  const worked = [...agentOf(ctx).held].filter(([key]) => key.startsWith(`${site} `)).map(([, value]) => value).reverse();
  const heldOn = (text) => worked.find((entry) => memory.mentionsSelector(text, entry.selector))?.on;
  const { saved, refused } = await memory.saveNotes(store, site, given, { heldOn });
  // The agent wrote them; it does not need them read back in this run.
  if (saved.length) agentOf(ctx).told.set(site, Date.now());
  const why = refused.map((entry) => `- note ${entry.index}: ${entry.why}`).join('\n');
  if (!saved.length) throw new Error(`Nothing was remembered about ${site}:\n${why}`);
  return `Remembered ${saved.length} note(s) about ${site}: ${saved.map((note) => note.id).join(', ')}.${why ? `\nNot kept:\n${why}` : ''}`;
}

export async function forgetSiteNote(input, ctx) {
  const site = await currentSite(ctx);
  const id = String(input?.id || '').trim();
  if (await memory.forgetNote(store, site, id)) return `Forgot note ${id} about ${site}.`;
  const ids = (await memory.notesFor(store, site)).map((note) => note.id);
  throw new Error(`There is no note "${id}" about ${site}.${ids.length ? ` Its notes: ${ids.join(', ')}.` : ''}`);
}

/** What the person does with the notes in Settings. Every change is made here, so two never cross. */
export async function changeMemory(msg) {
  const site = String(msg.site || '');
  const id = String(msg.id || '');
  if (msg.act === 'edit') {
    const why = await memory.editNote(store, site, id, String(msg.text || ''));
    return why ? { ok: false, why } : { ok: true };
  }
  if (msg.act === 'remove') return { ok: await memory.forgetNote(store, site, id) };
  if (msg.act === 'forget-site') return { ok: await memory.forgetSite(store, site) };
  if (msg.act === 'forget-all') {
    await memory.forgetEverything(store);
    return { ok: true };
  }
  return { ok: false };
}
