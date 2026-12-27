// What the app check says about a page's look: from its source (does it style
// itself instead of using the components?) and from what the look check found.

import type { LookReport } from './kit-look.js';

/** Own CSS up to this size is a layout tweak; more is a second design. */
const OWN_CSS_LIMIT = 700;

const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(|\b(?:color|background(?:-color)?|border(?:-[a-z-]+)?|fill|stroke|outline)\s*:[^;"'}]*\b(?:white|black|red|green|blue|gr[ae]y|orange|purple|pink|yellow|navy|teal|gold|crimson|tomato|coral|indigo|violet|silver|beige)\b/i;

/** Every piece of CSS a page carries: style blocks, style attributes, and styles set from its script. */
function ownCss(html: string): string {
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1] ?? '').join('\n');
  const blocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? '');
  const inline = [...html.matchAll(/\bstyle\s*[=:]\s*(["'`])([\s\S]*?)\1/gi)].map((match) => match[2] ?? '');
  const set = [...script.matchAll(/\.style\.([a-z]+)\s*=\s*(["'`])([^"'`]*)\2/gi)].map((match) => `${(match[1] ?? '').replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}:${match[3]}`);
  const text = [...script.matchAll(/(?:cssText|(?:style|css)\w*\.(?:textContent|innerHTML))\s*=\s*(["'`])([\s\S]*?)\1/gi)].map((match) => match[2] ?? '');
  return [...blocks, ...inline, ...set, ...text].join(';\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
}

/** Where a page draws its own look instead of the kit's, said to whoever wrote it. */
export function designFaults(html: string): string[] {
  const faults: string[] = [];
  const css = ownCss(html);
  const components = new Set([...html.matchAll(/\bui\.([a-z]+)\s*\(/g)].map((match) => match[1]));
  const classes = /\boa-(?:page|bar|main|card|media|grid|list|items|item|btn|chip|table|stat|section)\b/.test(html);
  if (!components.size && !classes) faults.push('The page uses none of the components, so it looks like a bare web page. Build it from oa.ui: oa.ui.page for the shell, oa.ui.card or oa.ui.row for items, oa.ui.stat, oa.ui.table and oa.ui.chart for numbers.');
  if (/\bbrief\s*\(/.test(html) && /oa\.brief\s*\(/.test(html) && !components.has('brief')) faults.push('The page draws the brief by hand. Use oa.ui.brief(result): it sets the headline apart and puts each point on its own line.');
  if (/oa\.group\s*\(/.test(html) && !components.has('groups') && !components.has('section')) faults.push('The page writes its own group headings. Use oa.ui.groups(result, item => oa.ui.row({…})): one titled, counted list per group.');
  if (/document\.createElement\(\s*["'`]h[1-6]["'`]/.test(html)) faults.push('The page makes its own headings. Use oa.ui.section({title, count}, …) or oa.ui.groups, which set the heading for you.');
  if ((html.match(/document\.body\.(?:append|prepend|appendChild)\s*\(/g) ?? []).length > 1) faults.push('Parts of the page are added straight to document.body, outside the page, so they have no margins and no gaps. Add the page once (document.body.append(page)) and put everything else in it with page.append(…) or page.show(…).');
  if (components.has('stat') && !components.has('stats')) faults.push('The number tiles are not in oa.ui.stats(…tiles), so they do not sit in one row. Wrap them: oa.ui.stats(oa.ui.stat({…}), oa.ui.stat({…})).');
  if (css.length > OWN_CSS_LIMIT) faults.push(`The page carries ${css.length} characters of its own CSS (up to ${OWN_CSS_LIMIT} is fine for layout). Delete the styles that draw buttons, cards, headers, inputs or tables and use the oa.ui component for each.`);
  // A token may be named with a fallback colour, and a picture's address may hold anything.
  const plain = css.replace(/var\([^()]*\)/g, 'var').replace(/url\([^)]*\)/g, 'url');
  if (COLOUR.test(plain)) faults.push(`The page sets its own colours ("${(COLOUR.exec(plain)?.[0] ?? '').slice(0, 40)}"), which break in the other theme. Use the tokens (var(--oa-text), var(--oa-surface), var(--oa-accent)…), or oa.ui.theme({accent}) when the user asked for a colour.`);
  if (/\bfont-family\s*:(?!\s*(?:var|inherit))|\bfont\s*:(?!\s*inherit)(?![^;]*\bvar\b)/i.test(plain) || /@font-face/i.test(css)) faults.push('The page sets its own font. Remove it: the kit\'s font covers Arabic and English.');
  return faults;
}

const say = (items: readonly string[]) => items.slice(0, 5).join('; ');

/** What the look check found, at full width and at a phone's, one line for each kind of fault. */
export function lookFaults(wide: LookReport | null | undefined, narrow: LookReport | null | undefined): string[] {
  const faults: string[] = [];
  const join = (pick: (look: LookReport) => string[]) => [...new Set([...(wide ? pick(wide) : []), ...(narrow ? pick(narrow).map((text) => (wide && pick(wide).includes(text) ? text : `${text} (at phone width)`)) : [])])];
  const over = join((look) => look.overflow);
  if (over.length) faults.push(`Look: these stick out of the page sideways: ${say(over)}.`);
  const clipped = join((look) => look.clipped);
  if (clipped.length) faults.push(`Look: this text is cut off: ${say(clipped)}. Remove the fixed height or width, or let it wrap.`);
  // Fingers are used at a phone's width, so that is where size is judged.
  const small = (narrow ?? wide)?.small ?? [];
  if (small.length) faults.push(`Look: too small to press on a phone (40×40 at least): ${say(small)}. Use oa.ui.button or oa.ui.chips, which are large enough.`);
  const faint = [...new Set([...(wide?.contrast ?? []), ...(narrow?.contrast ?? [])])];
  if (faint.length) faults.push(`Look: this text is too faint to read: ${say(faint)}. Use var(--oa-text) or var(--oa-muted) on var(--oa-bg) or var(--oa-surface).`);
  const unsized = [...new Set([...(wide?.unsized ?? []), ...(narrow?.unsized ?? [])])];
  if (unsized.length) faults.push(`Look: these pictures keep no room before they load, so the page jumps: ${say(unsized)}. Use oa.thumb(url) or the image option of oa.ui.card.`);
  return faults;
}
