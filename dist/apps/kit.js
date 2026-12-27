// The kit every app starts with: a look (KIT_CSS), a few helpers on window.oa
// and the components on oa.ui (KIT_SOURCE), so an app is assembled from parts
// that already work in Arabic and English, light and dark, phone and full tab,
// instead of being invented from nothing each time. It is injected ahead of
// the app's own page, after the library in sdk.ts. The helpers are a plain
// string; the components are typed functions whose text is put in beside them.
// All of it runs in the sandbox, not here.
import { lookAtPage } from './kit-look.js';
import { KIT_MATH } from './kit-math.js';
import { installUi } from './kit-ui.js';
export { KIT_CSS } from './kit-css.js';
export const KIT_SOURCE = `(() => {
  const oa = window.oa;
  let info = { lang: 'en', dir: 'ltr', adapters: [] };

  // oa.h('div', { class: 'oa-card', onclick: fn, hidden: false }, 'text', child, [more])
  oa.h = (tag, props, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (key.startsWith('aria-') && typeof value === 'boolean') { node.setAttribute(key, String(value)); continue; }
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };

  // await oa.ready() → {lang, dir, adapters}; sets the page's language and direction.
  // oa.ready(fn) also works: fn runs once that is done.
  let readying;
  oa.ready = (then) => {
    readying ??= oa.info().then((value) => {
      info = value;
      document.documentElement.lang = value.lang;
      document.documentElement.dir = value.dir;
      return value;
    });
    return typeof then === 'function' ? readying.then(then) : readying;
  };

  // const t = oa.strings({ en: { title: 'My videos', count: '{n} videos' }, ar: { … } }); t('count', { n: 3 })
  oa.strings = (table) => (key, vars) => {
    const lang = info.lang === 'ar' ? 'ar' : 'en';
    const text = (table[lang] && table[lang][key]) ?? (table.en && table.en[key]) ?? key;
    return String(text).replace(/\\{(\\w+)\\}/g, (all, name) => (vars && name in vars ? String(vars[name]) : all));
  };

  // oa.ago('2026-12-20T09:00:00Z') → "3 hours ago" / "قبل ٣ ساعات". Text that is not a date comes back as it is.
  oa.ago = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const time = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value));
    if (!Number.isFinite(time)) return String(value);
    const seconds = Math.round((time - Date.now()) / 1000);
    const steps = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    const format = new Intl.RelativeTimeFormat(info.lang === 'ar' ? 'ar' : 'en', { numeric: 'auto' });
    for (const [unit, size] of steps) if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
    return format.format(0, 'minute');
  };

  // oa.thumb(url) → an <img class="oa-thumb"> that fills itself in when it comes into view.
  const pictures = new Map();
  const watcher = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) { watcher.unobserve(entry.target); fill(entry.target); }
  }, { rootMargin: '400px' }) : null;
  const fill = (img) => {
    const url = img.dataset.oaSrc;
    if (!pictures.has(url)) pictures.set(url, oa.image(url).catch(() => ''));
    pictures.get(url).then((data) => { if (data) img.src = data; });
  };
  oa.thumb = (url, alt) => {
    const img = oa.h('img', { class: 'oa-thumb', alt: alt || '', loading: 'lazy' });
    if (url) { img.dataset.oaSrc = url; if (watcher) watcher.observe(img); else fill(img); }
    return img;
  };

  // const saved = await oa.saved('watched', {}); saved.value[id] = true; saved.save();
  oa.saved = async (key, initial) => {
    const box = { value: (await oa.storage.get(key)) ?? initial, save: () => oa.storage.set(key, box.value) };
    return box;
  };

  // const feed = oa.feed(['youtube.subscriptions'], (state) => render(state)); feed.refresh();
  // state = { items: [every item, with item.source = the adapter id], loading: bool,
  //           sources: { id: { ok, problem, fetchedAt, loading, count } } }
  // A source with ok true and a problem was read, but its site changed: show both.
  // The saved reading is shown at once; a source that has never been read is read straight away.
  oa.feed = (ids, onChange) => {
    const state = { items: [], loading: false, sources: {} };
    const readings = {};
    const publish = () => {
      state.items = ids.flatMap((id) => ((readings[id] && readings[id].items) || []).map((item) => ({ ...item, source: id })));
      state.loading = ids.some((id) => state.sources[id] && state.sources[id].loading);
      try { onChange(state); } catch (error) { setTimeout(() => { throw error; }); }
    };
    const take = (id, reading, loading) => {
      if (reading && (reading.ok || !readings[id] || !readings[id].items.length)) readings[id] = reading;
      const shown = readings[id] || { items: [] };
      state.sources[id] = { ok: reading ? reading.ok : true, problem: !reading ? '' : reading.problem || (reading.ok ? '' : 'Could not be read.'), fetchedAt: shown.fetchedAt || '', loading, count: shown.items.length };
      publish();
    };
    const run = (id) => {
      take(id, null, true);
      return oa.adapters.run(id).then((reading) => take(id, reading, false), (error) => take(id, { ok: false, items: [], problem: error.message }, false));
    };
    const refresh = () => Promise.all(ids.map(run));
    for (const id of ids) state.sources[id] = { ok: true, problem: '', fetchedAt: '', loading: true, count: 0 };
    Promise.all(ids.map((id) => oa.adapters.last(id).then((reading) => {
      take(id, reading, false);
      if (!reading.items.length) return run(id);
    }, (error) => take(id, { ok: false, items: [], problem: error.message }, false))));
    return { state, refresh };
  };

  // oa.ui: the components, and the check of how the page looks.
  oa.ui = null;
  ${[...KIT_MATH, lookAtPage, installUi].map((part) => part.toString()).join('\n  ')}
  installUi(oa);
  oa.ui.look = lookAtPage;
})();`;
/** What an agent needs to know about the kit. Kept next to the kit it describes. */
export const KIT_GUIDE = 'COMPOSE THE PAGE FROM oa.ui. DO NOT WRITE YOUR OWN CSS except small layout tweaks (a grid column, a gap): no colours, no fonts, no own buttons, cards, tables or charts. The components are designed, and already work in Arabic and English, light and dark, on a phone, by keyboard. save_app reports a page that styles itself. ' +
    'Every oa.ui function returns an element (put it anywhere) and takes ONE options object unless shown otherwise; an option it does not know is reported to you as an error. ' +
    'FIRST HELPERS: await oa.ready() (sets lang and dir; call it first) · oa.strings({en:{…},ar:{…}}) → t(key,{n}) · ' +
    'oa.feed(ids, state => render(state)) loads the saved reading at once, reads a never-read source by itself, and gives {refresh()}; state = {items:[…each with .source = adapter id], loading, sources:{id:{ok,problem,fetchedAt,loading,count}}} · ' +
    'oa.ago(dateOrText) → localized "3 hours ago" · const box = await oa.saved(key, initial); box.value…; box.save() keeps state between visits · oa.h(tag,{class,text,onclick,…},…children) for the rare element no component covers · oa.thumb(url, alt) → a lazy picture. ' +
    'PAGE: const page = oa.ui.page({title, subtitle, actions:[button options], tabs, toolbar}); document.body.append(page) ONCE; then page.show(…) or page.append(…) puts things under the header (never document.body.append for content); page.show(…elements) replaces what is under the toolbar on every render, so the search box keeps its focus. ' +
    'oa.ui.section({title, count, actions}, …children) · oa.ui.split(a, b) (two or more side by side, stacked on a phone) · oa.ui.surface(…children). ' +
    'CONTROLS: oa.ui.toolbar(…controls) · oa.ui.search({onChange(text)}) · oa.ui.chips({items:["All", {id,label,count,source}], value, multiple, onChange(id)}) for filters · oa.ui.select({label, items, value, onChange(id)}) for sorting · oa.ui.tabs({items:[{id,label,count}], value, label, onChange(id)}) for views (give it to page as tabs) · oa.ui.button({label, icon, kind:"primary"|"quiet"|"danger", onclick, pressed, busy, iconOnly}); icons: search refresh close play open check star heart save up down alert inbox plus trash edit more filter next back reply clock hide. At most one primary button on a page. ' +
    'ITEMS: oa.ui.grid(…cards) of oa.ui.card({title, text, image, shape:"tall"|"square", video, length:"12:40", source:item.source, meta:[author, oa.ago(date)], badge, url:item.url, play:true, done, onOpen(){…}, actions:[{label, icon, iconOnly, pressed, onclick}]}): the picture leads; with url a press opens the real item; with play:true a press on the picture plays the video in its place; onOpen runs first (mark it seen there); a card without an image becomes a text card. ALWAYS pass image when the source has one. ' +
    'oa.ui.list(…rows) of oa.ui.row({title, text, image, icon, source, meta, badge, value, url, done, actions}) for messages, tasks, orders · oa.ui.badge(text, "good"|"warn"|"danger") · oa.ui.source(id) (the site\'s mark and name). ' +
    'THE AI\'S ANSWERS HAVE THEIR OWN COMPONENTS; never join a brief\'s points into one paragraph or write your own group headings: oa.ui.brief(await oa.brief(items, ask)) draws the headline and each point on its own line (add onOpen(point){…} to open point.items) · oa.ui.groups(await oa.group(items, by), item => oa.ui.row({…})) draws one titled, counted list per group. While either is being made show oa.ui.skeleton("rows", 3), not a card that says loading. ' +
    'NUMBERS: oa.ui.stats(…tiles) of oa.ui.stat({label, value, delta:"+12%", good:"down" when less is better, note:"vs last week", trend:[numbers]}) · oa.ui.table({label, search:true (its own search box), columns:[{key, label, type:"number"|"date"|"text", value(row), show(value,row), sortable}], rows, sort:{key,dir:"desc"}, onOpen(row)}) sorts itself and becomes blocks on a phone · oa.ui.chart({type:"line"|"bar", title, note, data:[{label,value}]}) or {labels, series:[{name, values}]} (at most 4), format(value): draws itself; use line for time, bar for comparing · oa.ui.number(value). ' +
    'INPUT: oa.ui.form({fields:[{name, label, type:"text"|"textarea"|"number"|"date"|"select"|"checkbox", items, value, required, help}], submit, onSubmit(values)}). A <form> of your own NEVER submits in the sandbox. ' +
    'STATES: oa.ui.content(state, items, items => element, {empty:{title,text,action}, skeleton:"cards"|"rows"|"stats"|"chart", onRetry}) gives, as an array for page.show(…), each failed source with its reason and a retry, the loading skeleton, the empty state, or your drawing; use it for every list from oa.feed · oa.ui.sources(state) is one line saying which sites were read and when · oa.ui.empty({title, text, icon, action}) · oa.ui.problem({source, text, onRetry}) · oa.ui.skeleton("rows", 5) · oa.ui.toast(text, {action:{label,onclick}}) after an action, with Undo when it can be undone · const w = oa.ui.modal({title, side:true for a drawer, actions}, …children); w.close(). ' +
    'If the user asks for a colour: oa.ui.theme({accent:"#0a7d5a"}); it is made readable in both themes. For a layout tweak use the tokens: --oa-gap, --oa-1…--oa-7 (4–48px), --oa-bg, --oa-surface, --oa-text, --oa-muted, --oa-line, --oa-accent, --oa-soft. A board of columns: classes oa-columns and oa-column (with an <h2>; add "over" while dragging over one). ' +
    'A COMPLETE APP, built from components only; copy its shape: ' +
    '<body><script>(async () => { await oa.ready(); const ui = oa.ui; ' +
    'const t = oa.strings({ en: { title: "My videos", refresh: "Refresh", all: "All", fresh: "Not seen", saved: "Saved", search: "Search videos", save: "Save", marked: "Saved", undo: "Undo", none: "No videos yet", noneText: "New videos from the channels you follow show up here." }, ar: { title: "فيديوهاتي", refresh: "تحديث", all: "الكل", fresh: "ما شفته", saved: "المحفوظ", search: "ابحث في الفيديوهات", save: "احفظ", marked: "انحفظ", undo: "تراجع", none: "ما فيه فيديوهات للحين", noneText: "الجديد من القنوات اللي تتابعها يظهر هنا." } }); ' +
    'const seen = await oa.saved("seen", {}); const kept = await oa.saved("kept", {}); let state = { items: [], sources: {}, loading: true }; let view = "all"; let query = ""; ' +
    'const page = ui.page({ title: t("title"), actions: [{ label: t("refresh"), icon: "refresh", onclick: () => feed.refresh() }], toolbar: ui.toolbar(ui.search({ label: t("search"), onChange: (text) => { query = text.trim().toLowerCase(); render(); } }), ui.chips({ label: t("title"), items: ["all", "fresh", "saved"].map((id) => ({ id, label: t(id) })), value: view, onChange: (id) => { view = id; render(); } })) }); document.body.append(page); ' +
    'const keep = (item) => { kept.value[item.url] = !kept.value[item.url]; kept.save(); render(); if (kept.value[item.url]) ui.toast(t("marked"), { action: { label: t("undo"), onclick: () => keep(item) } }); }; ' +
    'const card = (item) => ui.card({ title: item.title, image: item.thumbnail, source: item.source, meta: [item.channel, oa.ago(item.published)], url: item.url, play: true, done: seen.value[item.url], onOpen: () => { seen.value[item.url] = true; seen.save(); }, actions: [{ label: t("save"), icon: "save", iconOnly: true, pressed: Boolean(kept.value[item.url]), onclick: () => keep(item) }] }); ' +
    'function render() { const items = state.items.filter((item) => (view === "all" || (view === "saved" ? kept.value[item.url] : !seen.value[item.url])) && (!query || (item.title + " " + item.channel).toLowerCase().includes(query))); ' +
    'page.show(ui.sources(state), ui.content(state, items, (list) => ui.grid(list.map(card)), { empty: { title: t("none"), text: t("noneText") }, onRetry: () => feed.refresh() })); } ' +
    'const feed = oa.feed(["youtube.subscriptions"], (next) => { state = next; render(); }); })();</script></body>';
