// The components of the kit: oa.ui.* functions that return elements.
//
// installUi is ordinary typed code, but it runs in an app's sandbox: its text
// is put into the page by kit.ts. So it may use only what is inside it, the
// page's own globals, and the functions of KIT_MATH, which are put in beside it.

import { contrastOf, labelStep, layColour, niceScale, readableColour, readColour, readNumber, sortRows } from './kit-math.js';
import type { Rgb, SortDir } from './kit-math.js';

export type Child = Node | string | number | null | undefined | false | readonly Child[];
type Props = Record<string, unknown>;
type Item = Record<string, unknown>;

interface SourceState { ok?: boolean; problem?: string; fetchedAt?: string; loading?: boolean; count?: number }
interface FeedState { items: Item[]; loading: boolean; sources: Record<string, SourceState> }
interface Choice { id: string; label: string; count?: number; source?: string }
type ButtonSpec = { label: string; icon?: string; kind?: string; onclick?: (event: Event) => unknown; pressed?: boolean; busy?: boolean; disabled?: boolean; iconOnly?: boolean; class?: string };
type Action = ButtonSpec | Node | null | undefined | false;

export interface KitHost {
  h(tag: string, props?: Props | null, ...children: Child[]): HTMLElement;
  strings(table: Record<string, Record<string, string>>): (key: string, vars?: Record<string, unknown>) => string;
  ago(value: unknown): string;
  thumb(url: unknown, alt?: string): HTMLImageElement;
  view(url: string): Promise<unknown>;
  player(box: Element, url: string): Promise<{ site: string; ended: Promise<unknown> }>;
  ui?: unknown;
}

export function installUi(oa: KitHost): void {
  const h = oa.h;
  const t = oa.strings({
    en: {
      search: 'Search', retry: 'Try again', close: 'Close', loading: 'Loading…', empty: 'Nothing here yet.', emptyText: 'New items show up here after the next refresh.',
      noMatch: 'Nothing matches.', noMatchText: 'Try fewer words or another filter.', problem: '{name} could not be read', updated: 'updated {ago}', reading: 'reading…', never: 'not read yet', failed: 'not updated',
      play: 'Play: {title}', open: 'Open: {title}', untitled: '(no text)', table: 'Show as a table', sort: 'Sort by', none: 'As listed', up: '{name}, lowest first', down: '{name}, highest first',
      required: 'Fill this in.', wrong: 'Check this value.', save: 'Save', cancel: 'Cancel', chart: '{title}. From {low} to {high}.', chartPlain: 'Chart', rise: 'up', fall: 'down', points: 'Use the arrow keys to read each point.', all: 'All', scroll: 'Table', brief: 'Brief', more: '+{n} more',
    },
    ar: {
      search: 'بحث', retry: 'حاول مرة ثانية', close: 'إغلاق', loading: 'جاري التحميل…', empty: 'ما فيه شي للحين.', emptyText: 'الجديد يظهر هنا بعد التحديث الجاي.',
      noMatch: 'ما فيه نتائج.', noMatchText: 'جرّب كلمات أقل أو فلتر ثاني.', problem: 'ما قدرنا نقرأ {name}', updated: 'تحدّث {ago}', reading: 'جاري القراءة…', never: 'ما انقرأ للحين', failed: 'ما تحدّث',
      play: 'شغّل: {title}', open: 'افتح: {title}', untitled: '(بدون نص)', table: 'اعرضها كجدول', sort: 'رتّب حسب', none: 'الترتيب الأصلي', up: '{name}، من الأقل', down: '{name}، من الأعلى',
      required: 'عبّ هذا الحقل.', wrong: 'تأكد من القيمة.', save: 'حفظ', cancel: 'إلغاء', chart: '{title}. من {low} إلى {high}.', chartPlain: 'رسم بياني', rise: 'ارتفاع', fall: 'انخفاض', points: 'استخدم الأسهم عشان تقرأ كل نقطة.', all: 'الكل', scroll: 'جدول', brief: 'الخلاصة', more: '+{n} غيرها',
    },
  });
  const lang = () => (document.documentElement.lang === 'ar' ? 'ar' : 'en');
  const rtl = () => document.documentElement.dir === 'rtl';
  let serial = 0;
  const newId = (name: string) => `oa-${name}-${++serial}`;
  const words = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  const cls = (...names: unknown[]) => names.filter((name) => typeof name === 'string' && name).join(' ');

  // A misspelt option would otherwise just do nothing. The library keeps
  // console.error for whoever built the app, so they are told.
  const USAGE: Record<string, string> = {
    page: 'const page = oa.ui.page({ title: "Orders", actions: [{ label: "Refresh", icon: "refresh", onclick }] }); document.body.append(page); page.show(a, b, c) replaces what is in it; page.append(d) adds to it.',
    stat: 'oa.ui.stats(oa.ui.stat({ label: "Orders today", value: 12, delta: "+3", note: "vs yesterday" }), …)',
    table: 'oa.ui.table({ search: true, columns: [{ key: "customer", label: "Customer" }, { key: "total", label: "Total", type: "number" }], rows: items, sort: { key: "total", dir: "desc" }, onOpen: (row) => oa.view(row.url) }); rows are the objects themselves, read by each column\'s key (or value: (row) => …).',
    'table column': 'columns: [{ key: "customer", label: "Customer" }, { key: "total", label: "Total", type: "number", show: (value, row) => value + " SAR" }]',
    chart: 'oa.ui.chart({ type: "bar", title: "Orders by day", data: [{ label: "12-20", value: 6 }, …] }) or, for several lines, { type: "line", labels: ["Mon", "Tue"], series: [{ name: "Orders", values: [3, 5] }] }',
    card: 'oa.ui.card({ title, text, image, source: item.source, meta: [author, oa.ago(date)], url: item.url, actions: [{ label, icon, onclick }] })',
    row: 'oa.ui.list(oa.ui.row({ title, text, badge: "New", value: "120 SAR", url: item.url }), …)',
    search: 'oa.ui.search({ label: "Search orders", onChange: (text) => { query = text; render(); } })',
    content: 'page.show(oa.ui.content(state, items, (list) => oa.ui.grid(list.map(card)), { empty: { title, text } })) where state comes from oa.feed([ids], (state) => …)',
  };
  const check = (name: string, options: object, known: string) => {
    const allowed = known.split(' ');
    for (const key of Object.keys(options)) {
      if (!allowed.includes(key)) console.error(`oa.ui.${name} has no option "${key}". It takes: ${allowed.join(', ')}.${USAGE[name] ? ` Write it like this: ${USAGE[name]}` : ''}`);
    }
  };

  const PICTURES: Record<string, string> = {
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4', refresh: 'M20 5v5h-5M20 10a8 8 0 1 0 0 5', close: 'M6 6l12 12M18 6 6 18', play: 'M8 5.5v13l10.5-6.5z',
    open: 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5', check: 'M5 12.5 10 17 19 7', star: 'M12 4l2.5 5.1 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8z', heart: 'M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.500a4.2 4.2 0 0 1 7.500 2.500c0 5.400-7.500 10-7.500 10z',
    save: 'M7 4h10v16l-5-4-5 4z', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', alert: 'M12 4 2.500 20h19zM12 10v4.500M12 17.200v.1', inbox: 'M4 13 6.500 5h11L20 13v6H4zM4 13h5l1 2.500h4l1-2.500h5',
    plus: 'M12 5v14M5 12h14', trash: 'M5 7h14M9 7V4.500h6V7M7 7l1 13h8l1-13', edit: 'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19z', more: 'M5 12h.1M12 12h.1M19 12h.1', filter: 'M4 6h16M7 12h10M10 18h4', next: 'M9 5l7 7-7 7', back: 'M15 5l-7 7 7 7',
    reply: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2', hide: 'M4 4l16 16M10 6.200A9 9 0 0 1 21 12a14 14 0 0 1-2.500 3.200M6.500 7.500A14 14 0 0 0 3 12a9.500 9.500 0 0 0 12.500 5.300',
  };
  /** Words inside a drawing, each read in its own direction. */
  const apart = (text: string) => `\u2068${text}\u2069`;
  const svg = (tag: string, props: Props, ...children: Node[]) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(props)) if (value !== undefined) node.setAttribute(key, String(value));
    node.append(...children);
    return node;
  };
  const icon = (name: string): SVGElement => {
    const d = PICTURES[name];
    if (!d) console.error(`oa.ui.icon has no "${name}". It has: ${Object.keys(PICTURES).join(', ')}.`);
    return svg('svg', { class: cls('oa-icon', /^(open|next|back|reply)$/.test(name) && 'turns'), viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: d ?? '' })) as SVGElement;
  };

  // ---- controls
  const button = (options: ButtonSpec): HTMLElement => {
    check('button', options, 'label icon kind onclick pressed busy disabled iconOnly class');
    const only = options.iconOnly === true && Boolean(options.icon);
    if (!options.label) console.error('oa.ui.button needs a "label", also when only its icon is shown.');
    return h('button', {
      type: 'button', class: cls('oa-btn', options.kind, only && 'only', options.class), onclick: options.onclick, disabled: options.disabled === true || options.busy === true,
      'aria-pressed': options.pressed === undefined ? null : String(options.pressed), 'aria-busy': options.busy ? 'true' : null,
      'aria-label': only ? options.label : null, title: only ? options.label : null,
    }, options.icon ? icon(options.icon) : null, only ? null : h('span', { text: options.label }));
  };
  const asAction = (action: Action): Child => (!action ? null : action instanceof Node ? action : button(action));
  const actionsOf = (actions: Action | Action[] | undefined): HTMLElement | null => {
    const list = (Array.isArray(actions) ? actions : [actions]).filter(Boolean);
    return list.length ? h('div', { class: 'oa-actions' }, list.map(asAction)) : null;
  };
  const choicesOf = (items: readonly unknown[] | undefined): Choice[] => (items ?? []).map((item) => (typeof item === 'object' && item ? { ...(item as Choice), id: words((item as Choice).id) } : { id: words(item), label: words(item) }));

  /** The arrow, Home and End keys inside a set of buttons, in reading order. */
  const arrows = (event: KeyboardEvent, count: number, at: number): number => {
    const ahead = rtl() ? 'ArrowLeft' : 'ArrowRight';
    const behind = rtl() ? 'ArrowRight' : 'ArrowLeft';
    const to = event.key === ahead ? at + 1 : event.key === behind ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -9;
    if (to === -9) return -1;
    event.preventDefault();
    return (to + count) % count;
  };

  const tabs = (options: { items: unknown[]; value?: string; label?: string; onChange?: (id: string) => void }): HTMLElement => {
    check('tabs', options, 'items value label onChange');
    const items = choicesOf(options.items);
    let value = options.value ?? items[0]?.id ?? '';
    const nodes = items.map((item) => h('button', { type: 'button', class: 'oa-tab', role: 'tab', onclick: () => pick(item.id) }, item.label, item.count === undefined ? null : h('span', { class: 'oa-count', text: number(item.count) })));
    const show = () => nodes.forEach((node, index) => {
      const on = items[index]?.id === value;
      node.setAttribute('aria-selected', String(on));
      node.tabIndex = on ? 0 : -1;
    });
    const pick = (id: string) => { if (id === value) return; value = id; show(); options.onChange?.(id); };
    show();
    return h('div', { class: 'oa-tabs', role: 'tablist', 'aria-label': options.label, onkeydown: (event: KeyboardEvent) => {
      const to = arrows(event, nodes.length, nodes.indexOf(event.target as HTMLElement));
      const item = items[to];
      if (item) { pick(item.id); nodes[to]?.focus(); }
    } }, nodes);
  };

  const chips = (options: { items: unknown[]; value?: string | string[]; multiple?: boolean; label?: string; onChange?: (value: string | string[]) => void; class?: string }): HTMLElement => {
    check('chips', options, 'items value multiple label onChange class');
    const items = choicesOf(options.items);
    const many = options.multiple === true || Array.isArray(options.value);
    let on = new Set(Array.isArray(options.value) ? options.value : [options.value ?? (many ? '' : items[0]?.id ?? '')].filter(Boolean));
    const nodes = items.map((item) => h('button', { type: 'button', class: cls('oa-chip', options.class), onclick: () => {
      if (!many) on = new Set([item.id]); else if (on.has(item.id)) on.delete(item.id); else on.add(item.id);
      show();
      options.onChange?.(many ? items.map((entry) => entry.id).filter((id) => on.has(id)) : item.id);
    } }, item.source ? tile(item.source) : null, item.label, item.count === undefined ? null : h('span', { class: 'oa-count', text: number(item.count) })));
    const show = () => nodes.forEach((node, index) => node.setAttribute('aria-pressed', String(on.has(items[index]?.id ?? ''))));
    show();
    return h('div', { class: 'oa-chips', role: 'group', 'aria-label': options.label }, nodes);
  };

  const search = (options: { label?: string; value?: string; onChange?: (value: string) => void } = {}): HTMLElement => {
    const hint = (options as { placeholder?: string }).placeholder;
    if (hint !== undefined) { const { placeholder: _dropped, ...rest } = options as { placeholder?: string }; options = { label: hint, ...rest }; }
    check('search', options, 'label value onChange');
    const label = options.label ?? t('search');
    const input = h('input', { class: 'oa-input', type: 'search', placeholder: label, 'aria-label': label, value: options.value, oninput: () => options.onChange?.((input as HTMLInputElement).value) });
    return h('div', { class: 'oa-search' }, icon('search'), input);
  };

  const select = (options: { label: string; items: unknown[]; value?: string; onChange?: (value: string) => void }): HTMLElement => {
    check('select', options, 'label items value onChange');
    const node = h('select', { class: 'oa-input', onchange: () => options.onChange?.((node as HTMLSelectElement).value) }, choicesOf(options.items).map((item) => h('option', { value: item.id, text: item.label }))) as HTMLSelectElement;
    if (options.value !== undefined) node.value = options.value;
    return h('label', { class: 'oa-select' }, h('span', { text: options.label }), node);
  };

  const toolbar = (...children: Child[]): HTMLElement => h('div', { class: 'oa-toolbar' }, ...children);

  // ---- where a thing comes from
  const NAMES: Record<string, string> = { youtube: 'YouTube', x: 'X', instagram: 'Instagram', tiktok: 'TikTok', slack: 'Slack', github: 'GitHub', linkedin: 'LinkedIn', gmail: 'Gmail', reddit: 'Reddit', whatsapp: 'WhatsApp' };
  const INKS: Record<string, string> = { youtube: '#c4302b', x: '#55516b', instagram: '#b3307a', tiktok: '#0f7078', slack: '#7a3b80', github: '#4b5563', linkedin: '#0a66c2', gmail: '#b03a2e', reddit: '#b5400f', whatsapp: '#1a7a45' };
  const SPARE = ['#5b47d6', '#0f7078', '#a34c12', '#7a5a00', '#a3356b', '#2f6b2f', '#1f5fae', '#8a3fa0'];
  const siteOf = (source: string) => source.toLowerCase().split('.')[0] ?? '';
  const nameOf = (source: string) => NAMES[siteOf(source)] ?? (/^[a-z0-9-]+\.[a-z0-9.-]+$/.test(source) ? siteOf(source).split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') : source);
  const tile = (source: string): HTMLElement => {
    const site = siteOf(source);
    let sum = 0;
    for (const letter of site) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
    return h('span', { class: 'oa-tile', 'aria-hidden': 'true', style: `--tile:${INKS[site] ?? SPARE[sum % SPARE.length]}`, text: [...nameOf(source)][0]?.toUpperCase() ?? '' });
  };
  const source = (id: string, label?: string): HTMLElement => h('span', { class: 'oa-source' }, tile(id), h('span', { text: label ?? nameOf(id) }));

  const sources = (state: FeedState, options: { labels?: Record<string, string> } = {}): HTMLElement => {
    check('sources', options, 'labels');
    return h('div', { class: 'oa-sources' }, Object.entries(state.sources).map(([id, entry]) => h('span', null, source(id, options.labels?.[id]),
      h('span', { text: entry.loading ? t('reading') : entry.problem && !entry.ok ? t('failed') : entry.fetchedAt ? t('updated', { ago: oa.ago(entry.fetchedAt) }) : t('never') }))));
  };

  // ---- page
  interface Page extends HTMLElement { main: HTMLElement; show(...children: Child[]): void }
  const page = (options: { title: string; subtitle?: string; actions?: Action | Action[]; tabs?: Node; toolbar?: Child }, ...children: Child[]): Page => {
    // The shapes a writer reaches for first are taken as meant: page('Title', …).
    if (typeof options === 'string') options = { title: options };
    check('page', options, 'title subtitle actions tabs toolbar');
    document.title = options.title;
    const body = h('div', { class: 'oa-body' }, ...children);
    const node = h('div', { class: 'oa-page' },
      h('header', { class: 'oa-bar' }, h('div', { class: 'oa-bar-row' }, h('div', { class: 'oa-bar-words' }, h('h1', { text: options.title }), options.subtitle ? h('p', { text: options.subtitle }) : null), actionsOf(options.actions)), options.tabs),
      h('main', { class: 'oa-main' }, options.toolbar, body)) as Page;
    node.main = body;
    // A page is often filled with page.append(…): that belongs under the header, inside the padded column.
    node.append = (...next: (Node | string)[]) => body.append(...next);
    node.prepend = (...next: (Node | string)[]) => body.prepend(...next);
    (node as Page & { add: unknown }).add = node.append;
    node.appendChild = <T extends Node>(next: T): T => body.appendChild(next);
    node.show = (...next) => body.replaceChildren(...(h('div', null, ...next).childNodes as unknown as Node[]));
    return node;
  };
  const section = (options: { title: string; count?: number; actions?: Action | Action[] }, ...children: Child[]): HTMLElement => {
    check('section', options, 'title count actions');
    return h('section', { class: 'oa-section' }, h('div', { class: 'oa-section-head' }, h('h2', { text: options.title }), h('span', { class: 'oa-count', text: options.count === undefined ? '' : number(options.count) }), actionsOf(options.actions)), ...children);
  };
  const surface = (...children: Child[]): HTMLElement => h('div', { class: 'oa-surface' }, ...children);
  const split = (...children: Child[]): HTMLElement => h('div', { class: 'oa-split' }, ...children);
  const grid = (...children: Child[]): HTMLElement => h('div', { class: 'oa-grid' }, ...children);
  const badge = (label: string, kind?: string): HTMLElement => h('span', { class: cls('oa-badge', kind), text: label });

  // ---- a thing from a site
  interface CardOptions { title?: unknown; text?: unknown; image?: unknown; shape?: string; video?: boolean; length?: unknown; source?: string; meta?: Child[]; badge?: Node | string; actions?: Action | Action[]; url?: unknown; play?: boolean; done?: boolean; onOpen?: (event: Event) => unknown; class?: string }
  const opener = (options: CardOptions) => (event: Event) => {
    if (options.onOpen?.(event) === false || !options.url) return;
    void oa.view(words(options.url));
  };
  const heading = (options: CardOptions, title: string) => h('h3', null, options.url || options.onOpen ? h('button', { type: 'button', class: 'oa-open', dir: 'auto', onclick: opener(options), text: title }) : h('span', { class: 'oa-title', dir: 'auto', text: title }));
  const mark = (value: Node | string | undefined) => (value === undefined || value === '' ? null : value instanceof Node ? value : badge(value));
  const metaOf = (options: CardOptions, extra?: Child) => {
    const parts = (options.meta ?? []).filter((part) => part !== '' && part !== null && part !== undefined && part !== false);
    return options.source || parts.length || extra ? h('div', { class: 'oa-meta' }, options.source ? source(options.source) : null, extra, parts.map((part) => (part instanceof Node ? part : h('span', { dir: 'auto' }, part)))) : null;
  };

  const card = (options: CardOptions): HTMLElement => {
    check('card', options, 'title text image shape video length source meta badge actions url play done onOpen class');
    const title = words(options.title) || words(options.text) || t('untitled');
    const picture = options.image ? oa.thumb(options.image, '') : null;
    if (picture && options.shape) picture.classList.add(options.shape);
    const moving = options.video === true || options.play === true;
    const press = (event: Event) => {
      if (!options.play || !options.url || !picture) { opener(options)(event); return; }
      if (options.onOpen?.(event) === false) return;
      // The site's own player takes the picture's place; an item without one opens over the page.
      const url = words(options.url);
      oa.player(picture, url).then((player) => {
        const tall = !options.shape && (player.site === 'tiktok' || player.site === 'instagram');
        if (tall) picture.classList.add('tall');
        void player.ended.then(() => { if (tall) picture.classList.remove('tall'); });
      }, () => oa.view(url));
    };
    return h('article', { class: cls('oa-media', !picture && 'words', options.done && 'done', options.class) },
      picture ? h(options.url || options.onOpen ? 'button' : 'div', options.url || options.onOpen ? { type: 'button', class: 'oa-media-picture', onclick: press, 'aria-label': t(moving ? 'play' : 'open', { title }), tabindex: options.play ? null : '-1' } : { class: 'oa-media-picture' },
        picture, moving ? h('span', { class: 'oa-play' }, icon('play')) : null, options.length ? h('span', { class: 'oa-length', text: words(options.length) }) : null) : null,
      h('div', { class: 'oa-media-body' }, heading(options, title), options.text && options.title ? h('p', { class: 'oa-text', dir: 'auto', text: words(options.text) }) : null, metaOf(options, mark(options.badge)), actionsOf(options.actions)));
  };

  const row = (options: CardOptions & { value?: unknown; icon?: string }): HTMLElement => {
    check('row', options, 'title text image shape icon source meta badge value actions url done onOpen class');
    const title = words(options.title) || words(options.text) || t('untitled');
    const picture = options.image ? oa.thumb(options.image, '') : null;
    if (picture && options.shape) picture.classList.add(options.shape);
    return h('article', { class: cls('oa-item', options.done && 'done', options.class) }, picture ?? (options.icon ? icon(options.icon) : null),
      h('div', { class: 'oa-item-body' }, heading(options, title), options.text && options.title ? h('p', { class: 'oa-text', dir: 'auto', text: words(options.text) }) : null, metaOf(options, mark(options.badge))),
      options.value === undefined || options.value === '' ? null : h('span', { class: 'oa-item-value', text: typeof options.value === 'number' ? number(options.value) : words(options.value) }), actionsOf(options.actions));
  };
  const list = (...children: Child[]): HTMLElement => h('div', { class: 'oa-items' }, ...children);

  // ---- what the person's AI said about the items
  interface BriefPoint { text?: unknown; items?: readonly unknown[] }
  /** oa.ui.brief(await oa.brief(items, ask)): the headline and its points, set apart from the items. */
  const brief = (options: { headline?: unknown; points?: readonly (BriefPoint | string)[]; label?: string; onOpen?: (point: BriefPoint) => unknown }): HTMLElement => {
    check('brief', options, 'headline points label onOpen');
    const points = (options.points ?? []).map((point) => (typeof point === 'string' ? { text: point } : point)).filter((point) => words(point.text));
    return h('section', { class: 'oa-brief' },
      h('p', { class: 'oa-brief-label', text: options.label ?? t('brief') }),
      words(options.headline) ? h('h2', { dir: 'auto', text: words(options.headline) }) : null,
      points.length ? h('ul', null, points.map((point) => h('li', { dir: 'auto' },
        options.onOpen && point.items?.length ? h('button', { type: 'button', class: 'oa-open', onclick: () => options.onOpen?.(point), text: words(point.text) }) : words(point.text)))) : null);
  };
  /** oa.ui.groups(await oa.group(items, by), item => oa.ui.row({…})): one titled, counted list for each group. */
  const groups = (found: readonly { title?: unknown; items?: readonly unknown[] }[], draw: (item: never, group: unknown) => Child): HTMLElement =>
    h('div', { class: 'oa-groups' }, (found ?? []).filter((group) => group.items?.length).map((group) =>
      section({ title: words(group.title), count: group.items?.length ?? 0 }, list((group.items ?? []).map((item) => draw(item as never, group))))));

  // ---- numbers
  const number = (value: unknown, options?: Intl.NumberFormatOptions): string => {
    const read = readNumber(value);
    return read === null ? words(value) : new Intl.NumberFormat(lang(), options).format(read);
  };
  const stat = (options: { label: string; value: unknown; delta?: unknown; good?: 'up' | 'down'; note?: string; trend?: unknown[]; source?: string }): HTMLElement => {
    check('stat', options, 'label value delta good note trend source');
    const change = readNumber(options.delta);
    const way = change === null || change === 0 ? '' : change > 0 ? 'up' : 'down';
    const shown = typeof options.delta === 'number' ? number(Math.abs(options.delta)) : words(options.delta).replace(/^[+\-\u2212]\s*/, '');
    const points = (options.trend ?? []).map(readNumber).filter((point): point is number => point !== null);
    let trend: SVGElement | null = null;
    if (points.length > 1) {
      const low = Math.min(...points); const high = Math.max(...points);
      const at = (point: number, index: number) => [3 + (66 * (rtl() ? points.length - 1 - index : index)) / (points.length - 1), high === low ? 14 : 25 - (22 * (point - low)) / (high - low)] as const;
      const last = at(points[points.length - 1] ?? 0, points.length - 1);
      trend = svg('svg', { class: 'oa-stat-trend', viewBox: '0 0 72 28', 'aria-hidden': 'true' },
        svg('polyline', { points: points.map((point, index) => at(point, index).join(',')).join(' '), fill: 'none', stroke: 'var(--oa-control)', 'stroke-width': 1.75, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
        svg('circle', { cx: last[0], cy: last[1], r: 3, fill: 'var(--oa-accent)' })) as SVGElement;
    }
    const delta = options.delta === undefined || options.delta === '' || options.delta === null ? null
      : h('span', { class: cls('oa-delta', way && (way === (options.good ?? 'up') ? 'good' : 'bad')) }, way ? icon(way) : null, way ? h('span', { class: 'oa-hidden', text: t(way === 'up' ? 'rise' : 'fall') }) : null, h('span', { dir: 'auto', text: shown }));
    return h('div', { class: 'oa-stat' }, h('div', { class: 'oa-stat-label' }, options.source ? tile(options.source) : null, h('span', { text: options.label })),
      h('div', { class: 'oa-stat-value', text: typeof options.value === 'number' ? number(options.value) : words(options.value) }), trend, delta || options.note ? h('div', { class: 'oa-stat-note' }, delta, options.note ? h('span', { text: options.note }) : null) : null);
  };
  const stats = (...children: unknown[]): HTMLElement => {
    const flat = (list: unknown[]): unknown[] => list.flatMap((entry) => (Array.isArray(entry) ? flat(entry) : [entry]));
    // A plain {label, value} is taken as a tile.
    return h('div', { class: 'oa-stats' }, flat(children).map((child) => (child && typeof child === 'object' && !(child instanceof Node) ? stat(child as Parameters<typeof stat>[0]) : (child as Child))));
  };

  // ---- table
  interface Column { key: string; label: string; type?: 'text' | 'number' | 'date'; value?: (row: Item) => unknown; show?: (value: unknown, row: Item) => Child; sortable?: boolean }
  const table = (options: { columns: Column[]; rows: Item[]; sort?: { key: string; dir?: SortDir }; label?: string; search?: boolean; onOpen?: (row: Item) => unknown; onSort?: (sort: { key: string; dir: SortDir }) => void }): HTMLElement => {
    {
      const loose = options as unknown as Record<string, unknown>;
      const { cols, headers, data, items, ...rest } = loose;
      options = { ...rest, columns: rest['columns'] ?? cols ?? headers ?? [], rows: rest['rows'] ?? data ?? items ?? [] } as typeof options;
    }
    check('table', options, 'columns rows sort label onOpen onSort search');
    // Column names alone, and rows as plain lists, are read as a writer means them.
    const columns: Column[] = (options.columns as unknown[]).map((column, index) => {
      if (typeof column === 'string') return { key: String(index), label: column };
      const given = column as Column & { title?: string; header?: string; name?: string; field?: string };
      const { title, header, name, field, ...rest } = given;
      return { ...rest, key: rest.key ?? field ?? String(index), label: rest.label ?? title ?? header ?? name ?? words(rest.key ?? field) };
    });
    options = { ...options, rows: (options.rows as unknown[]).map((entry) => (Array.isArray(entry) ? (Object.fromEntries(entry.map((value, index) => [String(index), value])) as Item) : (entry as Item))) };
    let query = '';
    columns.forEach((column) => check('table column', column, 'key label type value show sortable'));
    let sort: { key: string; dir: SortDir } | null = options.sort ? { key: options.sort.key, dir: options.sort.dir ?? 'asc' } : null;
    const valueOf = (column: Column, entry: Item) => (column.value ? column.value(entry) : entry[column.key]);
    const kindOf = (column: Column) => {
      if (column.type) return column.type;
      const full = options.rows.map((entry) => valueOf(column, entry)).filter((value) => words(value).trim());
      return full.length && full.every((value) => readNumber(value) !== null) ? 'number' : 'text';
    };
    const kinds = columns.map(kindOf);
    const body = h('tbody', { role: 'rowgroup' });
    const cellOf = (column: Column, index: number, entry: Item) => {
      const value = valueOf(column, entry);
      const shown: Child = column.show ? column.show(value, entry) : kinds[index] === 'date' ? oa.ago(value) : typeof value === 'number' ? number(value) : words(value) || '—';
      return h('td', { role: 'cell', class: kinds[index], 'data-label': column.label }, index === 0 && options.onOpen ? h('button', { type: 'button', class: 'oa-link', onclick: () => options.onOpen?.(entry) }, shown) : kinds[index] === 'number' && !(shown instanceof Node) ? h('span', { dir: 'auto' }, shown) : shown);
    };
    const heads = columns.map((column, index) => h('th', { role: 'columnheader', scope: 'col', class: kinds[index] }, column.sortable === false ? column.label : h('button', { type: 'button', class: 'oa-sort', onclick: () => {
      const first: SortDir = kinds[index] === 'text' ? 'asc' : 'desc';
      change({ key: column.key, dir: sort?.key === column.key ? (sort.dir === 'asc' ? 'desc' : 'asc') : first });
    } }, h('span', { text: column.label }), icon('down'))));
    const picker = select({ label: t('sort'), items: [{ id: '', label: t('none') }, ...columns.filter((column) => column.sortable !== false).flatMap((column) => [{ id: `${column.key} asc`, label: t('up', { name: column.label }) }, { id: `${column.key} desc`, label: t('down', { name: column.label }) }])], onChange: (value) => {
      const cut = value.lastIndexOf(' ');
      change(value ? { key: value.slice(0, cut), dir: value.slice(cut + 1) as SortDir } : null);
    } });
    const draw = () => {
      const column = sort ? columns.find((entry) => entry.key === sort?.key) : undefined;
      const found = query ? options.rows.filter((entry) => columns.some((each) => words(valueOf(each, entry)).toLowerCase().includes(query))) : options.rows;
      const rows = column && sort ? sortRows(found, (entry) => valueOf(column, entry), sort.dir, lang()) : found;
      body.replaceChildren(...rows.map((entry) => h('tr', { role: 'row' }, columns.map((col, index) => cellOf(col, index, entry)))));
      heads.forEach((head, index) => {
        const on = columns[index]?.key === sort?.key;
        if (columns[index]?.sortable !== false) head.setAttribute('aria-sort', !on ? 'none' : sort?.dir === 'asc' ? 'ascending' : 'descending');
        head.querySelector('.oa-icon')?.replaceWith(icon(on && sort?.dir === 'asc' ? 'up' : 'down'));
      });
      const node = picker.querySelector('select');
      if (node) node.value = sort ? `${sort.key} ${sort.dir}` : '';
    };
    const change = (next: { key: string; dir: SortDir } | null) => { sort = next; draw(); if (next) options.onSort?.(next); };
    draw();
    // Reachable by keyboard, so that a wide or long table can be scrolled without a pointer.
    return h('div', { class: 'oa-table-wrap' }, options.search ? search({ onChange: (text) => { query = text.trim().toLowerCase(); draw(); } }) : null, columns.some((column) => column.sortable !== false) ? picker : null, h('div', { class: 'oa-table-box', tabindex: '0', role: 'region', 'aria-label': options.label ?? t('scroll') }, h('table', { class: 'oa-table', role: 'table' }, h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, heads)), body)));
  };

  // ---- chart
  interface ChartOptions { type?: 'bar' | 'line'; title?: string; note?: string; data?: unknown[]; labels?: unknown[]; series?: Array<{ name: string; values: unknown[] }>; format?: (value: number) => string; height?: number }
  const chart = (options: ChartOptions): HTMLElement => {
    {
      const loose = options as unknown as Record<string, unknown>;
      const { datasets, values, ...rest } = loose;
      const many = (rest['series'] ?? datasets) as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(many)) rest['series'] = many.map((entry) => ({ name: words(entry['name'] ?? entry['label']), values: (entry['values'] ?? entry['data'] ?? []) as unknown[] }));
      if (Array.isArray(values) && !rest['data']) rest['data'] = values;
      options = rest as ChartOptions;
    }
    check('chart', options, 'type title note data labels series format height');
    const line = options.type === 'line';
    const data = options.data ?? [];
    const labels = (options.labels ?? data.map((point, index) => (typeof point === 'object' && point ? (point as Item)['label'] : index + 1))).map(words);
    const given = options.series ?? [{ name: options.title ?? '', values: data.map((point) => (typeof point === 'object' && point ? (point as Item)['value'] : point)) }];
    if (given.length > 4) console.error('oa.ui.chart draws at most 4 series that can be told apart. Join the rest into one, or draw several charts.');
    const series = given.slice(0, 4).map((entry, index) => ({ name: entry.name, ink: `var(--oa-series-${index + 1})`, values: labels.map((_, at) => readNumber(entry.values[at])) }));
    const every = series.flatMap((entry) => entry.values).filter((value): value is number => value !== null);
    if (!every.length) return empty({ title: options.title ?? t('empty') });
    const say = options.format ?? ((value: number) => number(value));
    const brief = options.format ?? ((value: number) => new Intl.NumberFormat(lang(), Math.abs(value) >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 }).format(value));
    const low = Math.min(...every); const high = Math.max(...every);
    // Bars are read by their length, so they start at zero; a line may start nearer its lowest point.
    const scale = niceScale(low, high, 4, !line || low < 0 || low < high * 0.6);
    const height = Math.max(140, options.height ?? 220);
    const tip = h('div', { class: 'oa-tip', hidden: true });
    const live = h('span', { class: 'oa-hidden', 'aria-live': 'polite' });
    const holder = h('div', { style: 'block-size:100%' });
    const plot = h('div', { class: 'oa-plot', style: `block-size:${height}px`, tabindex: '0', role: 'group', 'aria-label': `${t('chart', { title: options.title ?? t('chartPlain'), low: say(low), high: say(high) })} ${t('points')}` }, holder, tip, live);
    let at = -1;
    let centres: number[] = [];
    let marks: Element[][] = [];
    const point = (index: number, spoken: boolean) => {
      at = index;
      marks.forEach((set, column) => set.forEach((entry) => { if (line) entry.toggleAttribute('hidden', column !== index); else entry.classList.toggle('off', index >= 0 && column !== index); }));
      tip.hidden = index < 0;
      if (index < 0) return;
      const rows = series.map((entry) => ({ name: entry.name, ink: entry.ink, text: entry.values[index] === null || entry.values[index] === undefined ? '—' : say(entry.values[index] ?? 0) }));
      tip.replaceChildren(h('strong', { text: labels[index] ?? '' }), ...rows.map((entry) => h('span', { style: `--ink:${entry.ink}` }, h('i'), series.length > 1 ? entry.name : null, h('b', { dir: 'auto', text: entry.text }))));
      const centre = centres[index] ?? 0;
      const wide = tip.offsetWidth;
      tip.style.left = `${Math.round(Math.max(0, Math.min(plot.clientWidth - wide, centre + 14 + wide > plot.clientWidth ? centre - wide - 14 : centre + 14)))}px`;
      if (spoken) live.textContent = `${labels[index]}: ${rows.map((entry) => `${series.length > 1 ? `${entry.name} ` : ''}${entry.text}`).join(', ')}`;
    };
    const draw = (width: number) => {
      const flip = rtl();
      const probe = svg('text', {}) as SVGTextElement;
      const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' }, probe);
      holder.replaceChildren(root);
      const measure = (text: string) => { probe.textContent = text; return probe.getComputedTextLength(); };
      const side = Math.ceil(Math.max(...scale.ticks.map((tick) => measure(brief(tick))))) + 10;
      const [left, right, top, bottom] = [flip ? 6 : side, flip ? width - side : width - 6, 10, height - 26];
      const shown = labels.map((label) => { if (measure(label) <= 96) return label; let cut = label; while (cut.length > 2 && measure(`${cut}…`) > 96) cut = cut.slice(0, -1); return `${cut.trimEnd()}…`; });
      const widest = Math.max(...shown.map(measure));
      probe.remove();
      const y = (value: number) => bottom - ((bottom - top) * (value - scale.min)) / (scale.max - scale.min || 1);
      const band = (right - left) / labels.length;
      const inset = line ? Math.min(band / 2, 12) : band / 2;
      centres = labels.map((_, index) => { const from = line ? (labels.length > 1 ? inset + ((right - left - 2 * inset) * index) / (labels.length - 1) : (right - left) / 2) : band * index + band / 2; return flip ? right - from : left + from; });
      for (const tick of scale.ticks) {
        root.append(svg('line', { class: tick === 0 ? 'base' : 'grid', x1: left, x2: right, y1: y(tick), y2: y(tick) }));
        const label = svg('text', { x: flip ? right + 8 : left - 8, y: y(tick) + 4, 'text-anchor': flip ? 'start' : 'end' }); label.textContent = apart(brief(tick)); root.append(label);
      }
      const every = labelStep(labels.length, widest, right - left);
      shown.forEach((text, index) => {
        if (index % every) return;
        const half = measureHalf(text, widest);
        const label = svg('text', { x: Math.max(half, Math.min(width - half, centres[index] ?? 0)), y: height - 6, 'text-anchor': 'middle' }); label.textContent = apart(text); root.append(label);
      });
      marks = labels.map(() => []);
      if (line) {
        for (const entry of series) {
          let path = ''; let pen = false;
          entry.values.forEach((value, index) => { if (value === null) { pen = false; return; } path += `${pen ? 'L' : 'M'}${(centres[index] ?? 0).toFixed(1)} ${y(value).toFixed(1)}`; pen = true; });
          root.append(svg('path', { class: 'line', d: path, style: `stroke:${entry.ink}` }));
        }
        series.forEach((entry) => entry.values.forEach((value, index) => { if (value === null) return; const dot = svg('circle', { class: 'dot', cx: centres[index], cy: y(value), r: 5, style: `fill:${entry.ink}` }); dot.toggleAttribute('hidden', true); marks[index]?.push(dot); root.append(dot); }));
      } else {
        const thick = Math.max(2, Math.min(24, (band * 0.72 - 2 * (series.length - 1)) / series.length));
        const all = thick * series.length + 2 * (series.length - 1);
        series.forEach((entry, place) => entry.values.forEach((value, index) => {
          if (value === null) return;
          const x = (centres[index] ?? 0) - all / 2 + (flip ? series.length - 1 - place : place) * (thick + 2);
          const [base, end] = [y(0), y(value)];
          const r = Math.min(4, thick / 2, Math.abs(end - base));
          const turn = end < base ? r : -r;
          const bar = svg('path', { d: `M${x} ${base}V${end + turn}Q${x} ${end} ${x + r} ${end}H${x + thick - r}Q${x + thick} ${end} ${x + thick} ${end + turn}V${base}Z`, style: `fill:${entry.ink}` });
          marks[index]?.push(bar); root.append(bar);
        }));
      }
      point(-1, false);
    };
    const measureHalf = (text: string, widest: number) => (text ? widest / 2 : 0);
    plot.addEventListener('pointermove', (event) => {
      const x = event.clientX - plot.getBoundingClientRect().left;
      let near = 0;
      centres.forEach((centre, index) => { if (Math.abs(centre - x) < Math.abs((centres[near] ?? 0) - x)) near = index; });
      if (near !== at) point(near, false);
    });
    plot.addEventListener('pointerleave', () => point(-1, false));
    plot.addEventListener('blur', () => point(-1, false));
    plot.addEventListener('keydown', (event) => { const to = event.key === 'Escape' ? -2 : arrows(event, labels.length, at < 0 ? (event.key === 'ArrowLeft') !== rtl() ? 0 : -1 : at); if (to === -2) point(-1, false); else if (to >= 0) point(to, true); });
    let drawn = 0;
    new ResizeObserver(() => { const width = Math.round(plot.clientWidth); if (width > 0 && width !== drawn) { drawn = width; draw(width); } }).observe(plot);
    const keys = series.length > 1 ? h('div', { class: cls('oa-legend', !line && 'bar') }, series.map((entry) => h('span', { style: `--ink:${entry.ink}` }, h('i'), entry.name))) : null;
    const fold = h('details', { class: 'oa-fold', ontoggle: () => {
      if (fold.childElementCount > 1) return;
      fold.append(table({ label: options.title ?? t('chartPlain'), columns: [{ key: 'label', label: '\u00a0', sortable: false }, ...series.map((entry, index): Column => ({ key: `v${index}`, label: entry.name || t('chartPlain'), type: 'number', sortable: false, show: (value) => (value === null ? '—' : say(Number(value))) }))], rows: labels.map((label, index) => ({ label, ...Object.fromEntries(series.map((entry, place) => [`v${place}`, entry.values[index]])) })) }));
    } }, h('summary', { text: t('table') }));
    return h('figure', { class: 'oa-chart oa-surface' }, options.title || options.note ? h('figcaption', null, options.title ? h('strong', { text: options.title }) : null, options.note ? h('span', { text: options.note }) : null) : null, keys, plot, fold);
  };

  // ---- form. The sandbox never lets a <form> submit, so the button and Enter are listened to directly.
  interface Field { name: string; label: string; type?: string; value?: unknown; items?: unknown[]; placeholder?: string; help?: string; required?: boolean; check?: (value: unknown) => string | null | undefined }
  const form = (options: { fields: Field[]; submit?: string; onSubmit: (values: Record<string, unknown>) => unknown; onCancel?: () => unknown }): HTMLElement => {
    check('form', options, 'fields submit onSubmit onCancel');
    const parts = options.fields.map((field) => {
      check('form field', field, 'name label type value items placeholder help required check');
      const id = newId('field');
      const type = field.type ?? 'text';
      const shared = { id, name: field.name, placeholder: field.placeholder, 'aria-describedby': `${id}-help`, 'aria-required': field.required ? 'true' : null };
      const control = (type === 'textarea' ? h('textarea', { ...shared, class: 'oa-input', rows: '4' })
        : type === 'select' ? h('select', { ...shared, class: 'oa-input' }, choicesOf(field.items).map((item) => h('option', { value: item.id, text: item.label })))
          : h('input', { ...shared, type, step: type === 'number' ? 'any' : null, class: type === 'checkbox' ? null : 'oa-input' })) as HTMLInputElement;
      if (type === 'checkbox') control.checked = field.value === true; else if (field.value !== undefined && field.value !== null) control.value = words(field.value);
      const wrong = h('p', { class: 'oa-wrong', role: 'alert', hidden: true });
      const read = (): unknown => (type === 'checkbox' ? control.checked : type === 'number' ? (control.value === '' ? null : Number(control.value)) : control.value.trim());
      const test = () => {
        const value = read();
        const fault = field.required && (value === '' || value === null || value === false) ? t('required') : (control.validity && !control.validity.valid ? t('wrong') : field.check?.(value)) || '';
        wrong.textContent = fault;
        wrong.hidden = !fault;
        if (fault) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
        return !fault;
      };
      control.addEventListener('input', () => { if (!wrong.hidden) test(); });
      const help = h('div', { id: `${id}-help` }, field.help ? h('p', { class: 'oa-help', text: field.help }) : null, wrong);
      return { name: field.name, control, read, test, node: h('div', { class: 'oa-field' }, type === 'checkbox' ? h('label', { class: 'oa-check' }, control, field.label) : [h('label', { for: id, text: field.label }), control], help) };
    });
    let busy = false;
    const send = async () => {
      if (busy) return;
      const bad = parts.filter((part) => !part.test());
      if (bad[0]) { bad[0].control.focus(); return; }
      busy = true; go.setAttribute('aria-busy', 'true'); (go as HTMLButtonElement).disabled = true;
      try { await options.onSubmit(Object.fromEntries(parts.map((part) => [part.name, part.read()]))); } finally { busy = false; go.removeAttribute('aria-busy'); (go as HTMLButtonElement).disabled = false; }
    };
    const go = button({ label: options.submit ?? t('save'), kind: 'primary', onclick: send });
    return h('div', { class: 'oa-form', role: 'form', onkeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.isComposing && (event.target as Element).matches('input:not([type="checkbox"])')) { event.preventDefault(); void send(); } } },
      parts.map((part) => part.node), h('div', { class: 'oa-actions' }, go, options.onCancel ? button({ label: t('cancel'), kind: 'quiet', onclick: options.onCancel }) : null));
  };

  // ---- states
  const empty = (options: { title?: string; text?: string; icon?: string; action?: Action } = {}): HTMLElement => {
    check('empty', options, 'title text icon action');
    return h('div', { class: 'oa-empty' }, icon(options.icon ?? 'inbox'), h('h3', { text: options.title ?? t('empty') }), options.title && !options.text ? null : h('p', { text: options.text ?? t('emptyText') }), asAction(options.action));
  };
  const problem = (options: { source?: string; title?: string; text?: string; onRetry?: () => unknown }): HTMLElement => {
    check('problem', options, 'source title text onRetry');
    return h('div', { class: 'oa-problem', role: 'alert' }, icon('alert'), h('div', null, h('strong', { text: options.title ?? t('problem', { name: options.source ? nameOf(options.source) : '' }) }), options.text ? h('p', { dir: 'auto', text: options.text }) : null), options.onRetry ? button({ label: t('retry'), icon: 'refresh', onclick: options.onRetry }) : null);
  };
  const skeleton = (kind: 'cards' | 'rows' | 'stats' | 'chart' = 'cards', count = 6): HTMLElement => {
    const bar = (style: string) => h('span', { class: 'oa-skeleton', style });
    const many = (make: () => HTMLElement) => Array.from({ length: count }, make);
    const inside = kind === 'rows' ? list(many(() => h('div', { class: 'oa-item' }, h('div', { class: 'oa-item-body' }, bar('block-size:14px;inline-size:62%'), bar('block-size:12px;inline-size:34%')))))
      : kind === 'stats' ? stats(many(() => h('div', { class: 'oa-stat' }, bar('block-size:12px;inline-size:70%'), bar('block-size:28px;inline-size:100%;grid-column:1/-1'))))
        : kind === 'chart' ? surface(bar('block-size:220px'))
          : grid(many(() => h('div', { class: 'oa-media' }, bar('aspect-ratio:16/9'), bar('block-size:14px;inline-size:88%'), bar('block-size:12px;inline-size:46%'))));
    return h('div', { role: 'status', 'aria-label': t('loading') }, inside);
  };
  /** The states around a list, in the order a person needs them: what failed, then loading, nothing, or the things themselves. */
  const content = (state: FeedState, items: Item[], draw: (items: Item[]) => Child, options: { empty?: Parameters<typeof empty>[0]; skeleton?: 'cards' | 'rows' | 'stats' | 'chart'; onRetry?: () => unknown } = {}): Node[] => {
    // Given something else (a message, a list), it still draws something and says how it is meant to be used.
    if (!state || typeof state !== 'object' || !('sources' in state)) {
      console.error(`oa.ui.content takes the state from oa.feed first. Write it like this: ${USAGE['content']}`);
      return [typeof state === 'string' && state ? problem({ text: state }) : empty()];
    }
    check('content', options, 'empty skeleton onRetry');
    const faults = Object.entries(state.sources).filter(([, entry]) => entry.problem);
    const troubles = faults.map(([id, entry]) => problem({ source: id, ...(entry.ok ? { title: nameOf(id) } : {}), text: words(entry.problem), ...(options.onRetry ? { onRetry: options.onRetry } : {}) }));
    const nothing = !state.items.length;
    const rest: Child = items.length ? draw(items) : nothing && state.loading ? skeleton(options.skeleton) : nothing && faults.length === Object.keys(state.sources).length && faults.length ? null : nothing ? empty(options.empty) : empty({ icon: 'search', title: t('noMatch'), text: t('noMatchText') });
    return [...h('div', null, troubles.length ? h('div', { class: 'oa-list' }, troubles) : null, rest).childNodes];
  };

  let shelf: HTMLElement | null = null;
  const toast = (text: string, options: { action?: ButtonSpec; ms?: number } = {}): HTMLElement => {
    check('toast', options, 'action ms');
    shelf ??= h('div', { class: 'oa-toasts', role: 'status', popover: 'manual' });
    if (!shelf.isConnected) document.body.append(shelf);
    // Shown again each time, so that it lies over a window opened since.
    if (shelf.matches(':popover-open')) shelf.hidePopover();
    shelf.showPopover();
    const act = options.action;
    const node = h('div', { class: 'oa-toast' }, h('span', { text }), act ? button({ ...act, onclick: (event) => { act.onclick?.(event); node.remove(); } }) : button({ label: t('close'), icon: 'close', iconOnly: true, onclick: () => node.remove() }));
    let left: ReturnType<typeof setTimeout>;
    const wait = () => { clearTimeout(left); left = setTimeout(() => node.remove(), options.ms ?? 6000); };
    node.addEventListener('pointerenter', () => clearTimeout(left));
    node.addEventListener('pointerleave', wait);
    node.addEventListener('focusin', () => clearTimeout(left));
    node.addEventListener('focusout', wait);
    while (shelf.childElementCount > 2) shelf.firstElementChild?.remove();
    shelf.append(node);
    wait();
    return node;
  };

  const modal = (options: { title: string; side?: boolean; actions?: Action[]; onClose?: () => unknown }, ...children: Child[]): HTMLDialogElement => {
    check('modal', options, 'title side actions onClose');
    const id = newId('window');
    const foot = actionsOf(options.actions);
    if (foot) foot.className = 'oa-modal-foot';
    const node = h('dialog', { class: cls('oa-modal', options.side && 'side'), 'aria-labelledby': id, onclick: (event: MouseEvent) => {
      if (event.target !== node) return;
      const box = node.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) node.close();
    }, onclose: () => { node.remove(); options.onClose?.(); } }, h('div', { class: 'oa-modal-head' }, h('h2', { id, text: options.title }), button({ label: t('close'), icon: 'close', iconOnly: true, kind: 'quiet', onclick: () => node.close() })), h('div', { class: 'oa-modal-body' }, ...children), foot) as HTMLDialogElement;
    document.body.append(node);
    node.showModal();
    return node;
  };

  // ---- another accent, kept readable in both themes
  const theme = (options: { accent: string }): void => {
    check('theme', options, 'accent');
    const wanted = readColour(options.accent);
    if (!wanted) { console.error(`oa.ui.theme needs an accent such as "#0a7d5a", not "${options.accent}".`); return; }
    const css = (colour: Rgb) => `rgb(${colour.slice(0, 3).map(Math.round).join(' ')})`;
    const white: Rgb = [255, 255, 255, 1]; const night: Rgb = [16, 15, 23, 1];
    const tokens = (ground: Rgb) => {
      const surface: Rgb = ground === white ? white : [33, 30, 47, 1];
      const soft = layColour([wanted[0], wanted[1], wanted[2], 0.14], surface);
      const accent = readableColour(wanted, [ground === white ? [246, 245, 250, 1] : night, surface, soft], 4.5);
      return `--oa-accent:${css(accent)};--oa-soft:${css(soft)};--oa-series-1:${css(accent)};--oa-accent-text:${css(contrastOf(accent, white) >= contrastOf(accent, night) ? white : night)}`;
    };
    document.getElementById('oa-theme')?.remove();
    document.head.append(h('style', { id: 'oa-theme', text: `:root:root{${tokens(white)}}@media (prefers-color-scheme:dark){:root:root:not([data-theme="light"]){${tokens(night)}}}:root:root[data-theme="dark"]{${tokens(night)}}` }));
  };

  oa.ui = { page, section, surface, split, grid, list, brief, groups, toolbar, tabs, search, chips, select, button, icon, source, sources, badge, card, row, stats, stat, number, table, chart, form, empty, problem, skeleton, content, toast, modal, theme };
}
