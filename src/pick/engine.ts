// Pick by clicking: how a part of a page the person pointed at is named in
// plain words, and which CSS selectors could stand for it.
//
// Everything here works on plain descriptions of elements, not on the page,
// so it can be unit-tested. The page script (content/picker.js) describes
// the picked element and its ancestors, asks for candidates, and keeps the
// first one that matches exactly what was picked.
//
// pickEngine is handed to the page with chrome.scripting.executeScript, which
// sends a function as its own text. So it must stay SELF-CONTAINED: nothing
// from outside the function body may be used inside it (types are fine).

/** One element, as the page describes it. */
export interface PickNode {
  /** Tag name, lower case. */
  tag: string;
  id: string;
  classes: string[];
  /** Its attributes, without class, id and style. */
  attrs: Record<string, string>;
  /** Position among the siblings that share its tag, from 1. */
  nth: number;
  /** How many siblings share its tag, itself included. */
  ofType: number;
  /** For the repeating level of an "all like it" set: what every member of the set shares. */
  common?: { classes: string[]; attrs: Record<string, string> };
}

export type PickKind =
  | 'link' | 'button' | 'image' | 'video' | 'heading' | 'field' | 'list' | 'item'
  | 'nav' | 'table' | 'row' | 'form' | 'header' | 'footer' | 'text' | 'part';

export interface PickEngine {
  /** Whether a class name or id looks made by a build tool or a framework, and so will change. */
  isGenerated(name: string): boolean;
  /**
   * Selectors that could stand for the picked element, best first. `chain`
   * goes from the picked element up to the child of <body>. With `repeatAt`
   * (an index into the chain, whose node carries `common`), the selectors
   * are for the whole set of elements like the picked one.
   * The caller must check each against the page: these are proposals.
   */
  candidates(chain: PickNode[], repeatAt?: number): string[];
  /** What kind of thing an element is, for a plain-words label. */
  kindOf(node: Pick<PickNode, 'tag' | 'attrs'>): PickKind;
}

export function pickEngine(install?: boolean): PickEngine | undefined {
  const IDENT = /^[A-Za-z_][\w-]*$/;
  // What a boost's CSS refuses (see src/apps/boosts.ts), so no selector is offered that could not be saved.
  const REFUSED = /url\s*\(|@import|image-set\s*\(|expression\s*\(|["\\{}\n\r]/i;
  const quotable = (value: string): boolean => value.length <= 80 && !REFUSED.test(value);

  const FRAMEWORK = /^(css|sc|jsx|jss|svelte|emotion|chakra|mui|makeStyles|styled|astro|ng|ember|radix|headlessui|react-aria|data-v)(-|_|$)/i;
  const hashLike = (part: string): boolean => {
    if (part.length < 4) return false;
    const digit = /\d/.test(part);
    const letter = /[A-Za-z]/.test(part);
    // "col2", "h1", "mt4" and "2xl", "10px" are sizes and steps, not hashes.
    if (digit && letter) return !/^[A-Za-z]+\d{1,2}$/.test(part) && !/^\d+[A-Za-z]{1,3}$/.test(part);
    if (digit) return part.length >= 5; // a long number is a counter or a record id
    if (part.length >= 5 && !/[aeiouy]/i.test(part)) return true; // "kdRtBq"
    const upper = (part.match(/[A-Z]/g) || []).length;
    return part.length >= 5 && upper >= 2 && part.length / upper < 4 && part !== part.toUpperCase(); // "aBcDe", not "productCardTitle"
  };
  const isGenerated = (name: string): boolean => {
    if (!name) return false;
    if (/[:.[\]()@/#!%]/.test(name)) return true; // ":r1a:", "w-[20px]", "md:flex"
    if (FRAMEWORK.test(name)) return true;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(name)) return true; // a uuid
    return name.split(/[-_]+/).some(hashLike);
  };

  /** "item_x7f3a" and "Nav_item__3xK2a" keep a readable front part from one build to the next. */
  const stableFront = (name: string): string => {
    const cut = name.match(/^([A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z][A-Za-z0-9]*)*?[-_]{1,2})[A-Za-z0-9]+$/);
    const front = cut?.[1] ?? '';
    const rest = name.slice(front.length);
    if (!front || front.replace(/[-_]/g, '').length < 3 || !hashLike(rest)) return '';
    if (FRAMEWORK.test(front) || isGenerated(front.replace(/[-_]+$/, ''))) return '';
    return front;
  };

  // Spacing, colour and layout helpers say how something looks, not what it is.
  const UTILITY = /^-?(p|m|px|py|pt|pb|pl|pr|ps|pe|mx|my|mt|mb|ml|mr|ms|me|w|h|min|max|gap|text|bg|flex|grid|col|cols|row|rows|items|justify|content|self|font|leading|tracking|rounded|border|shadow|opacity|z|top|left|right|bottom|inset|overflow|d|order|space|divide|ring|fill|stroke|object|align|float|clear|block|inline|hidden|visible|relative|absolute|fixed|sticky|static|container|clearfix|truncate|uppercase|lowercase|capitalize|italic|underline|transition|duration|ease|animate|cursor|select|pointer|sr|sm|md|lg|xl)(-|$)/;
  // What an element is doing right now, which changes while the page is used.
  const STATE = /(^|[-_])(active|selected|current|open|opened|closed|show|shown|hover|hovered|focus|focused|disabled|checked|expanded|collapsed|loading|loaded|visible|hidden|dragging|pressed|highlighted|is|has|js|no)([-_]|$)/i;
  const usefulClass = (name: string): boolean => IDENT.test(name) && !isGenerated(name) && !UTILITY.test(name) && !STATE.test(name);

  const TEST_ATTR = /^data-(testid|test-id|test|qa|cy|e2e|automation-id)$/;
  const STATE_ATTR = /^(data-(state|active|selected|current|open|closed|focus|focused|hover|hovered|pressed|checked|disabled|loading|loaded|expanded|collapsed|visible|hidden|highlighted|dragging|orientation|side|align|index|headlessui-state|reactid|reactroot|react-.*|radix-.*|v-.*|oa-.*|focus-.*)|aria-(expanded|selected|current|checked|pressed|hidden|disabled|busy|activedescendant|controls|describedby|labelledby|owns|live|haspopup|invalid|atomic|relevant))$/;
  const LANDMARK = new Set(['nav', 'header', 'footer', 'main', 'aside', 'form', 'table', 'dialog', 'menu', 'search']);
  const ROLE_TAGS: Record<string, string> = { a: 'link', button: 'button', nav: 'navigation', ul: 'list', ol: 'list', li: 'listitem', img: 'img', table: 'table', form: 'form', header: 'banner', footer: 'contentinfo', main: 'main' };

  interface Token { sel: string; strength: number }

  const attrStrength = (tag: string, name: string, value: string): number => {
    if (STATE_ATTR.test(name) || !/^[a-z][a-z0-9-]*$/.test(name) || isGenerated(name.replace(/^data-/, ''))) return 0;
    if (TEST_ATTR.test(name)) return 95;
    if (name === 'name') return 85;
    if (name.startsWith('data-')) return isGenerated(value) ? 60 : 80;
    if (name === 'aria-label') return 75;
    if (name === 'href') return (tag === 'a' || tag === 'area') && value !== '#' && !/^javascript:/i.test(value) && value.length <= 60 ? 70 : 0;
    if (name === 'itemprop') return 60;
    if (name === 'title' || name === 'alt' || name === 'placeholder' || name === 'for') return 55;
    if (name === 'role') return ROLE_TAGS[tag] === value ? 0 : 45; // the role a tag has anyway adds nothing
    if (name === 'type') return tag === 'input' || tag === 'button' ? 15 : 0;
    return 0;
  };

  /** The ways one element can be written, strongest first. The bare tag is always last. */
  const tokens = (node: PickNode, shared: boolean): Token[] => {
    const out: Token[] = [];
    const tag = IDENT.test(node.tag) ? node.tag : '*';
    const classes = shared ? node.common?.classes ?? [] : node.classes;
    const attrs = shared ? node.common?.attrs ?? {} : node.attrs;
    if (!shared && node.id && !isGenerated(node.id)) {
      if (IDENT.test(node.id)) out.push({ sel: `#${node.id}`, strength: 100 });
      else if (quotable(node.id)) out.push({ sel: `${tag}[id="${node.id}"]`, strength: 95 });
    }
    for (const [name, value] of Object.entries(attrs)) {
      const strength = attrStrength(node.tag, name, value);
      if (!strength || !quotable(value)) continue;
      out.push({ sel: value === '' ? `${tag}[${name}]` : `${tag}[${name}="${value}"]`, strength });
    }
    if (node.tag.includes('-') && tag !== '*') out.push({ sel: tag, strength: 65 });
    const named = classes.filter(usefulClass);
    for (const name of named.slice(0, 3)) out.push({ sel: `${tag}.${name}`, strength: 40 });
    if (named.length >= 2) out.push({ sel: `${tag}.${named[0]}.${named[1]}`, strength: 42 });
    if (LANDMARK.has(node.tag)) out.push({ sel: tag, strength: 30 });
    for (const name of classes) {
      const front = stableFront(name);
      if (front) out.push({ sel: `${tag}[class*="${front}"]`, strength: 20 });
    }
    out.sort((a, b) => b.strength - a.strength);
    if (!out.some((token) => token.sel === tag)) out.push({ sel: tag, strength: 5 });
    return out;
  };

  const candidates = (chain: PickNode[], repeatAt?: number): string[] => {
    const first = chain[0];
    if (!first) return [];
    const set = repeatAt !== undefined && repeatAt >= 0 && repeatAt < chain.length;
    const all: { sel: string; score: number }[] = [];
    const tokensAt = (index: number): Token[] => tokens(chain[index] as PickNode, set && index === repeatAt);

    /**
     * One step of a path by structure. `exact` writes the position even where
     * the tag is alone; `named` lets the repeating level use what its members
     * share (a class, an attribute) instead of the bare tag.
     */
    const step = (index: number, exact: boolean, named: boolean): { sel: string; counted: boolean } => {
      const node = chain[index] as PickNode;
      const tag = IDENT.test(node.tag) ? node.tag : '*';
      // The repeating level stands for every member, so it carries no position.
      if (set && index === repeatAt) return { sel: named ? (tokensAt(index)[0] as Token).sel : tag, counted: false };
      const counted = node.ofType > 1 || exact;
      return { sel: counted ? `${tag}:nth-of-type(${node.nth})` : tag, counted };
    };
    const path = (from: number, exact: boolean, named: boolean): { sel: string; counted: number; length: number } => {
      const steps = [];
      // Below the repeating level every member must be reached the same way, so positions are kept exact there.
      for (let index = from; index >= 0; index--) steps.push(step(index, exact && set && index < (repeatAt as number), named));
      return { sel: steps.map((s) => s.sel).join(' > '), counted: steps.filter((s) => s.counted).length, length: steps.length };
    };
    // The plain shape first; for a set, also with exact positions and with the shared name.
    const shapes = set ? [[false, false], [true, false], [false, true], [true, true]] as const : [[false, false]] as const;
    const cost = (exact: boolean, named: boolean): number => (exact ? 5 : 0) + (named ? 8 : 0);

    const own = tokensAt(0);
    // 1. The element by what it is, with nothing around it.
    for (const token of own) all.push({ sel: token.sel, score: token.strength });
    // 2. Under a nearby part of the page that is easy to name.
    for (let index = 1; index < chain.length; index++) {
      for (const anchor of tokensAt(index).filter((token) => token.strength >= 20).slice(0, 2)) {
        for (const token of own) all.push({ sel: `${anchor.sel} ${token.sel}`, score: token.strength + (anchor.strength - 100) * 0.1 - 3 - index * 0.5 });
        for (const [exact, named] of shapes) {
          const below = path(index - 1, exact, named);
          all.push({ sel: `${anchor.sel} > ${below.sel}`, score: anchor.strength * 0.4 + 15 - below.counted * 15 - below.length * 2 - cost(exact, named) });
        }
      }
    }
    // 3. By structure alone, from the top of the page: always there, and the most fragile.
    for (const [exact, named] of shapes) {
      const whole = path(chain.length - 1, exact, named);
      all.push({ sel: `body > ${whole.sel}`, score: 10 - whole.counted * 15 - whole.length * 2 - cost(exact, named) });
    }

    all.sort((a, b) => b.score - a.score || a.sel.length - b.sel.length);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const { sel } of all) {
      if (seen.has(sel) || sel.length > 280) continue;
      seen.add(sel);
      out.push(sel);
    }
    return out.slice(0, 80);
  };

  const ROLES: Record<string, PickKind> = {
    link: 'link', button: 'button', menuitem: 'button', tab: 'button', switch: 'button', checkbox: 'field', radio: 'field',
    img: 'image', heading: 'heading', textbox: 'field', searchbox: 'field', combobox: 'field', listbox: 'field', slider: 'field',
    list: 'list', menu: 'list', tablist: 'list', listitem: 'item', option: 'item', navigation: 'nav', menubar: 'nav',
    table: 'table', grid: 'table', row: 'row', form: 'form', search: 'form', banner: 'header', contentinfo: 'footer',
  };
  const TAGS: Record<string, PickKind> = {
    a: 'link', button: 'button', summary: 'button', img: 'image', svg: 'image', picture: 'image', canvas: 'image', figure: 'image',
    video: 'video', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
    input: 'field', textarea: 'field', select: 'field', ul: 'list', ol: 'list', dl: 'list', menu: 'list',
    li: 'item', dt: 'item', dd: 'item', nav: 'nav', table: 'table', tr: 'row', form: 'form', header: 'header', footer: 'footer',
    p: 'text', span: 'text', label: 'text', strong: 'text', em: 'text', b: 'text', i: 'text', small: 'text', blockquote: 'text', time: 'text',
  };
  const kindOf = (node: Pick<PickNode, 'tag' | 'attrs'>): PickKind => {
    const role = ROLES[node.attrs.role ?? ''];
    if (role) return role;
    if (node.tag === 'input' && /^(button|submit|reset|image)$/.test(node.attrs.type ?? '')) return 'button';
    return TAGS[node.tag] ?? 'part';
  };

  const engine: PickEngine = { isGenerated, candidates, kindOf };
  if (install) {
    (globalThis as unknown as { __openagentPickEngine?: PickEngine }).__openagentPickEngine = engine;
    return undefined;
  }
  return engine;
}
