// One example of an app: four sites in one page. It is written the way an
// agent would write one, as a single self-contained page that talks to the
// browser only through window.oa. Its texts live in the TEXTS table below.

import type { AppManifest } from '../types.js';

const STYLE = String.raw`
:root {
  --paper: #f6f5fa; --surface: #ffffff; --ink: #1a1826; --muted: #676479;
  --line: #e0deea; --accent: #5b47d6; --accent-ink: #ffffff; --alert: #b4462a;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #100f17; --surface: #191724; --ink: #eceaf5; --muted: #9a96ad;
    --line: #2a2738; --accent: #a394ff; --accent-ink: #15102e; --alert: #f0906f;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--paper); color: var(--ink);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", "Noto Sans Arabic", sans-serif;
}
header {
  position: sticky; inset-block-start: 0; z-index: 1;
  background: var(--paper); border-block-end: 1px solid var(--line);
  padding: 12px 16px;
}
.top { display: flex; align-items: center; gap: 12px; }
h1 { margin: 0; font-size: 1.25rem; flex: 1; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
.primary {
  background: var(--accent); color: var(--accent-ink); border: 0;
  border-radius: 8px; padding: 8px 14px; font-weight: 600; min-block-size: 40px;
}
.primary[disabled] { opacity: .6; cursor: progress; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 10px; align-items: center; }
.chip {
  background: var(--surface); border: 1px solid var(--line); border-radius: 999px;
  padding: 6px 12px; min-block-size: 36px;
}
.chip[aria-pressed="true"] { background: var(--ink); color: var(--paper); border-color: var(--ink); }
#search {
  flex: 1; min-inline-size: 140px; background: var(--surface);
  border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; min-block-size: 36px;
}
.status { margin: 8px 0 0; padding: 0; list-style: none; color: var(--muted); font-size: .8125rem; }
.status .bad { color: var(--alert); }
main {
  display: grid; gap: 12px; padding: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); align-items: start;
}
.card {
  display: flex; flex-direction: column; text-align: start; padding: 0; overflow: hidden;
  background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
}
.card:hover, .card:focus-visible { border-color: var(--accent); outline: none; }
.card.seen { opacity: .55; }
.card img { inline-size: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: var(--line); display: block; }
.card img { cursor: pointer; }
.card img.tall { aspect-ratio: 9 / 16; }
.body { padding: 10px 12px 12px; display: grid; gap: 4px; }
.title { font-weight: 600; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.meta { color: var(--muted); font-size: .8125rem; overflow-wrap: anywhere; }
.badge { font-size: .75rem; font-weight: 700; color: var(--accent); }
.empty { grid-column: 1 / -1; color: var(--muted); text-align: center; padding: 48px 16px; }
`;

const SCRIPT = String.raw`
(async function () {
  var TEXTS = {
    en: {
      title: 'My feed', refresh: 'Refresh', refreshing: 'Refreshing…', all: 'All',
      search: 'Search', hideSeen: 'Hide opened', updated: 'updated', never: 'not read yet',
      reading: 'reading…', empty: 'Nothing to show yet.', noText: '(no text)'
    },
    ar: {
      title: 'خلاصتي', refresh: 'تحديث', refreshing: 'جاري التحديث…', all: 'الكل',
      search: 'بحث', hideSeen: 'أخفِ اللي فتحته', updated: 'آخر تحديث', never: 'ما انقرأ للحين',
      reading: 'جاري القراءة…', empty: 'ما فيه شي للحين.', noText: '(بدون نص)'
    }
  };
  var SOURCES = [
    { id: 'youtube.subscriptions', label: 'YouTube',
      shape: function (item) { return { url: item.url, title: item.title, by: item.channel, image: item.thumbnail }; } },
    { id: 'x.following', label: 'X',
      shape: function (item) { return { url: item.url, title: item.text, by: item.author, at: item.postedAt }; } },
    { id: 'instagram.feed', label: 'Instagram',
      shape: function (item) { return { url: item.url, title: item.text, by: item.author, image: item.thumbnail, at: item.postedAt }; } },
    { id: 'tiktok.following', label: 'TikTok',
      shape: function (item) { return { url: item.url, title: item.text, by: item.author, image: item.thumbnail }; } }
  ];

  var info = await oa.info();
  var texts = TEXTS[info.lang] || TEXTS.en;
  document.documentElement.lang = info.lang;
  document.documentElement.dir = info.dir;

  var state = { readings: {}, busy: {}, filter: 'all', query: '', hideSeen: false, seen: {} };
  var stored = await oa.storage.get('seen');
  (stored || []).forEach(function (url) { state.seen[url] = true; });

  var $ = function (id) { return document.getElementById(id); };
  var make = function (tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };

  $('title').textContent = texts.title;
  document.title = texts.title;
  $('search').placeholder = texts.search;
  $('hide-seen').textContent = texts.hideSeen;

  var ago = function (iso) {
    var minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    var format = new Intl.RelativeTimeFormat(info.lang, { numeric: 'auto' });
    if (minutes < 60) return format.format(-minutes, 'minute');
    if (minutes < 1440) return format.format(-Math.round(minutes / 60), 'hour');
    return format.format(-Math.round(minutes / 1440), 'day');
  };

  // Pictures are fetched by the browser on the app's behalf, and only once
  // their card is near the screen.
  var pictures = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      pictures.unobserve(entry.target);
      oa.image(entry.target.dataset.src).then(
        function (data) { entry.target.src = data; },
        function () { entry.target.remove(); }
      );
    });
  }, { rootMargin: '400px' });

  function entries() {
    // Each source is already newest first; take turns so neither buries the other.
    var lists = SOURCES.filter(function (source) { return state.filter === 'all' || state.filter === source.id; })
      .map(function (source) {
        var reading = state.readings[source.id];
        return (reading ? reading.items : []).map(function (item) {
          var entry = source.shape(item);
          entry.source = source.label;
          return entry;
        });
      });
    var merged = [];
    var longest = Math.max.apply(null, lists.map(function (list) { return list.length; }).concat(0));
    for (var i = 0; i < longest; i++) lists.forEach(function (list) { if (list[i]) merged.push(list[i]); });
    var query = state.query.trim().toLowerCase();
    return merged.filter(function (entry) {
      if (!entry.url) return false;
      if (state.hideSeen && state.seen[entry.url]) return false;
      return !query || ((entry.title || '') + ' ' + (entry.by || '')).toLowerCase().indexOf(query) >= 0;
    });
  }

  function renderStatus() {
    var list = $('status');
    list.replaceChildren();
    SOURCES.forEach(function (source) {
      var reading = state.readings[source.id] || { items: [] };
      var line = source.label + ' · ';
      if (state.busy[source.id]) line += texts.reading;
      else if (reading.fetchedAt) line += texts.updated + ' ' + ago(reading.fetchedAt);
      else line += texts.never;
      var row = make('li', '', line);
      if (reading.problem && !state.busy[source.id]) row.appendChild(make('span', 'bad', ' — ' + reading.problem));
      list.appendChild(row);
    });
  }

  function renderFilters() {
    var bar = $('filters');
    bar.replaceChildren();
    [{ id: 'all', label: texts.all }].concat(SOURCES).forEach(function (choice) {
      var chip = make('button', 'chip', choice.label);
      chip.setAttribute('aria-pressed', String(state.filter === choice.id));
      chip.onclick = function () { state.filter = choice.id; renderFilters(); renderCards(); };
      bar.appendChild(chip);
    });
  }

  function renderCards() {
    var main = $('cards');
    pictures.disconnect();
    main.replaceChildren();
    var list = entries();
    if (!list.length) { main.appendChild(make('p', 'empty', texts.empty)); return; }
    list.forEach(function (entry) {
      var card = make('button', 'card' + (state.seen[entry.url] ? ' seen' : ''));
      if (entry.image) {
        var picture = make('img');
        picture.alt = '';
        picture.dataset.src = entry.image;
        card.appendChild(picture);
        pictures.observe(picture);
      }
      var body = make('span', 'body');
      body.appendChild(make('span', 'badge', entry.source));
      body.appendChild(make('span', 'title', entry.title || texts.noText));
      var meta = [entry.by, entry.at ? ago(entry.at) : ''].filter(Boolean).join(' · ');
      if (meta) body.appendChild(make('span', 'meta', meta));
      card.appendChild(body);
      card.onclick = function (event) {
        state.seen[entry.url] = true;
        card.classList.add('seen');
        oa.storage.set('seen', Object.keys(state.seen).slice(-500));
        // A press on the picture plays the video in its place, inside the card.
        // Anything else, and an item with no player, opens over the feed.
        var picture = event.target.tagName === 'IMG' ? event.target : null;
        if (!picture) { oa.view(entry.url); return; }
        oa.player(picture, entry.url).then(function (player) {
          if (player.site === 'tiktok' || player.site === 'instagram') picture.classList.add('tall');
          player.ended.then(function () { picture.classList.remove('tall'); });
        }, function () { oa.view(entry.url); });
      };
      main.appendChild(card);
    });
  }

  function render() { renderStatus(); renderCards(); }

  async function refresh(only) {
    var sources = only || SOURCES;
    var button = $('refresh');
    button.disabled = true;
    button.textContent = texts.refreshing;
    await Promise.all(sources.map(async function (source) {
      state.busy[source.id] = true;
      renderStatus();
      try { state.readings[source.id] = await oa.adapters.run(source.id); }
      catch (error) { state.readings[source.id] = { ok: false, items: [], problem: error.message }; }
      state.busy[source.id] = false;
      render();
    }));
    button.disabled = false;
    button.textContent = texts.refresh;
  }

  $('refresh').textContent = texts.refresh;
  $('refresh').onclick = function () { refresh(); };
  $('search').oninput = function (event) { state.query = event.target.value; renderCards(); };
  $('hide-seen').onclick = function () {
    state.hideSeen = !state.hideSeen;
    $('hide-seen').setAttribute('aria-pressed', String(state.hideSeen));
    renderCards();
  };

  await Promise.all(SOURCES.map(async function (source) {
    state.readings[source.id] = await oa.adapters.last(source.id);
  }));
  renderFilters();
  render();
  // A source that has never been read is fetched once without being asked.
  var unread = SOURCES.filter(function (source) { return !state.readings[source.id].fetchedAt && !state.readings[source.id].problem; });
  if (unread.length) refresh(unread);
})();
`;

const HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${STYLE}</style>
</head>
<body>
<header>
  <div class="top">
    <h1 id="title"></h1>
    <button id="refresh" class="primary"></button>
  </div>
  <div class="controls">
    <span id="filters"></span>
    <button id="hide-seen" class="chip" aria-pressed="false"></button>
    <input id="search" type="search">
  </div>
  <ul id="status" class="status"></ul>
</header>
<main id="cards"></main>
<script>${SCRIPT}</script>
</body>
</html>`;

export const MY_FEED: AppManifest = {
  id: 'my-feed',
  name: 'My feed',
  version: 3,
  description: 'YouTube, X, Instagram and TikTok from the accounts you follow, in one page.',
  permissions: { adapters: ['youtube.subscriptions', 'x.following', 'instagram.feed', 'tiktok.following'] },
  html: HTML,
};
