// The kit every app starts with: a look (KIT_CSS) and a few helpers on
// window.oa (KIT_SOURCE), so an app is assembled from parts that already
// work in Arabic and English, light and dark, phone and full tab, instead of
// being invented from nothing each time. It is injected ahead of the app's
// own page, after the library in sdk.ts. Plain strings: they run in the
// sandbox, not here.
export const KIT_CSS = `
:root{color-scheme:light dark;--oa-bg:#f6f7f9;--oa-surface:#fff;--oa-text:#14171a;--oa-muted:#667085;--oa-line:#e4e7ec;--oa-accent:#2563eb;--oa-accent-text:#fff;--oa-soft:#eef2ff;--oa-danger:#b42318;--oa-radius:14px;--oa-gap:16px}
@media (prefers-color-scheme:dark){:root{--oa-bg:#0f1115;--oa-surface:#181b21;--oa-text:#eef0f3;--oa-muted:#98a2b3;--oa-line:#2a2f38;--oa-accent:#6ea8fe;--oa-accent-text:#0b1220;--oa-soft:#1d2536;--oa-danger:#f97066}}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--oa-bg);color:var(--oa-text);font:15px/1.55 system-ui,-apple-system,"Segoe UI","Noto Sans Arabic",Tahoma,sans-serif;overflow-wrap:anywhere}
h1,h2,h3,p{margin:0}
button,input,select{font:inherit;color:inherit}
[hidden]{display:none!important}
.oa-bar{position:sticky;inset-block-start:0;z-index:5;display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px var(--oa-gap);background:color-mix(in srgb,var(--oa-bg) 88%,transparent);backdrop-filter:blur(10px);border-block-end:1px solid var(--oa-line)}
.oa-bar h1{font-size:18px;font-weight:700;margin-inline-end:auto}
.oa-main{padding:var(--oa-gap);max-inline-size:1280px;margin-inline:auto;display:grid;gap:var(--oa-gap)}
.oa-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.oa-btn{display:inline-flex;align-items:center;gap:6px;min-block-size:36px;padding:6px 14px;border:1px solid var(--oa-line);border-radius:999px;background:var(--oa-surface);cursor:pointer;font-weight:600;font-size:14px}
.oa-btn:hover{border-color:var(--oa-accent)}
.oa-btn:disabled{opacity:.55;cursor:default}
.oa-btn.primary{background:var(--oa-accent);border-color:var(--oa-accent);color:var(--oa-accent-text)}
.oa-btn.quiet{border-color:transparent;background:transparent}
.oa-chip{display:inline-flex;align-items:center;gap:6px;min-block-size:32px;padding:4px 12px;border:1px solid var(--oa-line);border-radius:999px;background:var(--oa-surface);cursor:pointer;font-size:13px}
.oa-chip[aria-pressed="true"]{background:var(--oa-accent);border-color:var(--oa-accent);color:var(--oa-accent-text)}
.oa-input{min-block-size:38px;padding:6px 14px;border:1px solid var(--oa-line);border-radius:999px;background:var(--oa-surface);min-inline-size:0;flex:1 1 200px}
.oa-input:focus-visible,.oa-btn:focus-visible,.oa-chip:focus-visible,.oa-card:focus-visible{outline:2px solid var(--oa-accent);outline-offset:2px}
.oa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:var(--oa-gap)}
.oa-list{display:grid;gap:10px}
.oa-card{display:flex;flex-direction:column;gap:8px;padding:12px;background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius);text-align:start;min-inline-size:0}
button.oa-card,.oa-card[role="button"]{cursor:pointer}
button.oa-card:hover,.oa-card[role="button"]:hover{border-color:var(--oa-accent)}
.oa-card.row{flex-direction:row;align-items:center}
.oa-card.done{opacity:.55}
.oa-thumb{display:block;inline-size:100%;aspect-ratio:16/9;object-fit:cover;border-radius:10px;background:var(--oa-line)}
.oa-card.row .oa-thumb{inline-size:132px;flex:none}
.oa-title{font-weight:650;font-size:15px;line-height:1.4}
.oa-text{white-space:pre-wrap}
.oa-meta{display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--oa-muted);font-size:13px}
.oa-muted{color:var(--oa-muted)}
.oa-badge{display:inline-flex;align-items:center;padding:1px 9px;border-radius:999px;background:var(--oa-soft);color:var(--oa-accent);font-size:12px;font-weight:650}
.oa-section{display:grid;gap:10px}
.oa-section>h2{font-size:15px;font-weight:700;display:flex;align-items:center;gap:8px}
.oa-columns{display:flex;gap:var(--oa-gap);align-items:flex-start;overflow-x:auto;padding-block-end:8px;scroll-snap-type:x proximity}
.oa-column{flex:0 0 min(86vw,300px);display:grid;gap:10px;padding:12px;background:var(--oa-soft);border-radius:var(--oa-radius);scroll-snap-align:start;align-content:start;min-block-size:120px}
.oa-column>h2{font-size:14px;font-weight:700;display:flex;justify-content:space-between;gap:8px}
.oa-column.over{outline:2px dashed var(--oa-accent)}
.oa-empty{padding:40px 16px;text-align:center;color:var(--oa-muted);border:1px dashed var(--oa-line);border-radius:var(--oa-radius)}
.oa-note{padding:10px 14px;border-radius:12px;background:color-mix(in srgb,var(--oa-danger) 12%,transparent);color:var(--oa-danger);font-size:13px}
.oa-status{color:var(--oa-muted);font-size:13px}
@media (max-width:520px){.oa-card.row .oa-thumb{inline-size:104px}.oa-bar h1{inline-size:100%}}
`;
export const KIT_SOURCE = `(() => {
  const oa = window.oa;
  let info = { lang: 'en', dir: 'ltr', adapters: [] };

  // oa.h('div', { class: 'oa-card', onclick: fn, hidden: false }, 'text', child, [more])
  oa.h = (tag, props, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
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
      state.sources[id] = { ok: reading ? reading.ok : true, problem: reading && !reading.ok ? reading.problem || 'Could not be read.' : '', fetchedAt: shown.fetchedAt || '', loading, count: shown.items.length };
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
})();`;
/** What an agent needs to know about the kit. Kept next to the kit it describes. */
export const KIT_GUIDE = 'EVERY app already has a kit loaded before its own page: a stylesheet and helpers on window.oa. USE THEM; do not write your own base styles, relative-time code, image loading or i18n. ' +
    'Helpers: await oa.ready() (sets lang and dir; call it first) · oa.strings({en:{…},ar:{…}}) → t(key,{n}) · oa.h(tag,{class,text,onclick,…},…children) builds DOM safely · ' +
    'oa.feed(ids, state => render(state)) loads the saved reading at once, reads a never-read source by itself, and gives {refresh()}; state = {items:[…each with .source = adapter id], loading, sources:{id:{ok,problem,fetchedAt,loading,count}}} · ' +
    'oa.thumb(url, alt) → a lazy <img class="oa-thumb"> · oa.ago(dateOrText) → localized "3 hours ago" (never throws) · const box = await oa.saved(key, initial); box.value…; box.save() keeps state between visits. ' +
    'Classes: oa-bar (sticky header; put an <h1> first), oa-main, oa-row, oa-btn (+primary, quiet), oa-chip (aria-pressed="true" when on), oa-input, oa-grid (card grid), oa-list, oa-card (+row for thumbnail beside text, +done for dimmed), oa-thumb, oa-title, oa-text, oa-meta, oa-muted, oa-badge, oa-section (with an <h2>), oa-columns + oa-column (a board; add class "over" while dragging over one), oa-empty, oa-note (a problem), oa-status. Colours are CSS variables: --oa-bg, --oa-surface, --oa-text, --oa-muted, --oa-line, --oa-accent, --oa-soft; light and dark are handled. Add your own <style> only for what the kit lacks. ' +
    'A complete small app, to copy the shape of: ' +
    '<body><header class="oa-bar"><h1 id="title"></h1><input id="q" class="oa-input" type="search"><button id="refresh" class="oa-btn primary"></button></header><main class="oa-main"><p id="status" class="oa-status"></p><div id="problems" class="oa-list"></div><div id="list" class="oa-grid"></div></main>' +
    '<script>(async () => { await oa.ready(); const t = oa.strings({ en: { title: "My videos", search: "Search", refresh: "Refresh", loading: "Reading…", count: "{n} videos", empty: "Nothing to show yet.", seen: "Seen" }, ar: { title: "فيديوهاتي", search: "ابحث", refresh: "حدّث", loading: "جاري القراءة…", count: "{n} فيديو", empty: "ما فيه شي للحين.", seen: "شفته" } }); ' +
    'const $ = (id) => document.getElementById(id); document.title = $("title").textContent = t("title"); $("q").placeholder = t("search"); $("refresh").textContent = t("refresh"); const seen = await oa.saved("seen", {}); let state = { items: [], sources: {}, loading: true }; ' +
    'function render() { const q = $("q").value.trim().toLowerCase(); const items = state.items.filter((i) => !q || (i.title + " " + i.channel).toLowerCase().includes(q)); $("status").textContent = state.loading ? t("loading") : t("count", { n: items.length }); $("refresh").disabled = state.loading; ' +
    '$("problems").replaceChildren(...Object.values(state.sources).filter((s) => s.problem).map((s) => oa.h("p", { class: "oa-note", text: s.problem }))); ' +
    '$("list").replaceChildren(...(items.length ? items.map((i) => oa.h("button", { class: "oa-card" + (seen.value[i.url] ? " done" : ""), onclick: () => { seen.value[i.url] = true; seen.save(); render(); oa.view(i.url); } }, oa.thumb(i.thumbnail, i.title), oa.h("span", { class: "oa-title", text: i.title }), oa.h("span", { class: "oa-meta" }, oa.h("span", { text: i.channel }), oa.h("span", { text: oa.ago(i.published) })))) : [oa.h("p", { class: "oa-empty", text: state.loading ? t("loading") : t("empty") })])); } ' +
    'const feed = oa.feed(["youtube.subscriptions"], (s) => { state = s; render(); }); $("q").oninput = render; $("refresh").onclick = () => feed.refresh(); })();</script></body>';
