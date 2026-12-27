// One example of an app: four sites in one page. It is written the way an
// agent would write one, as a single self-contained page that talks to the
// browser only through window.oa. Its look is the kit's: no style of its own.
// Its texts live in the TEXTS table below.

import type { AppManifest } from '../types.js';

const SCRIPT = String.raw`
(async function () {
  var TEXTS = {
    en: {
      title: 'My feed', refresh: 'Refresh', refreshing: 'Refreshing…', all: 'All',
      search: 'Search', hideSeen: 'Hide opened', empty: 'Nothing to show yet.', noText: '(no text)'
    },
    ar: {
      title: 'خلاصتي', refresh: 'تحديث', refreshing: 'جاري التحديث…', all: 'الكل',
      search: 'بحث', hideSeen: 'أخفِ اللي فتحته', empty: 'ما فيه شي للحين.', noText: '(بدون نص)'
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

  var info = await oa.ready();
  var texts = TEXTS[info.lang] || TEXTS.en;

  var state = { readings: {}, busy: {}, filter: 'all', query: '', hideSeen: false, seen: {} };
  var stored = await oa.storage.get('seen');
  (stored || []).forEach(function (url) { state.seen[url] = true; });

  // The page is drawn once; the filters, the search box and the button stay as
  // they are while what is under them is drawn again.
  var refreshButton = oa.ui.button({ label: texts.refresh, icon: 'refresh', kind: 'primary', onclick: function () { refresh(); } });
  var hideSeen = oa.ui.button({ label: texts.hideSeen, icon: 'hide', pressed: false, class: 'chip', onclick: function () {
    state.hideSeen = !state.hideSeen;
    hideSeen.setAttribute('aria-pressed', String(state.hideSeen));
    render();
  } });
  var page = oa.ui.page({
    title: texts.title,
    actions: [refreshButton],
    toolbar: oa.ui.toolbar(
      oa.ui.search({ label: texts.search, onChange: function (text) { state.query = text; render(); } }),
      oa.ui.chips({
        label: texts.title, class: 'chip', value: 'all',
        items: [{ id: 'all', label: texts.all }].concat(SOURCES.map(function (source) { return { id: source.id, label: source.label, source: source.id }; })),
        onChange: function (id) { state.filter = id; render(); }
      }),
      hideSeen
    )
  });
  document.body.append(page);

  function entries() {
    // Each source is already newest first; take turns so neither buries the other.
    var lists = SOURCES.filter(function (source) { return state.filter === 'all' || state.filter === source.id; })
      .map(function (source) {
        var reading = state.readings[source.id];
        return (reading ? reading.items : []).map(function (item) {
          var entry = source.shape(item);
          entry.source = source.id;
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

  // What the kit draws its states from: which sites were read, when, and what failed.
  function reading() {
    var sources = {};
    var items = [];
    SOURCES.forEach(function (source) {
      var last = state.readings[source.id] || { items: [] };
      sources[source.id] = { ok: Boolean(last.ok), loading: Boolean(state.busy[source.id]), problem: state.busy[source.id] ? '' : last.problem || '', fetchedAt: last.fetchedAt || '' };
      items = items.concat(last.items);
    });
    return { items: items, sources: sources, loading: SOURCES.some(function (source) { return state.busy[source.id]; }) };
  }

  function drawCard(entry) {
    var card = oa.ui.card({
      class: 'card', title: entry.title || texts.noText, image: entry.image, video: Boolean(entry.image), source: entry.source,
      meta: [entry.by, entry.at ? oa.ago(entry.at) : ''], done: state.seen[entry.url], onOpen: function () { return false; }
    });
    card.querySelector('.oa-open').classList.add('title');
    card.onclick = function (event) {
      state.seen[entry.url] = true;
      card.classList.add('done');
      oa.storage.set('seen', Object.keys(state.seen).slice(-500));
      // A press on the picture plays the video in its place, inside the card.
      // Anything else, and an item with no player, opens over the feed.
      var frame = event.target.closest('.oa-media-picture');
      var picture = frame && frame.querySelector('img');
      if (!picture) { oa.view(entry.url); return; }
      oa.player(picture, entry.url).then(function (player) {
        if (player.site === 'tiktok' || player.site === 'instagram') picture.classList.add('tall');
        player.ended.then(function () { picture.classList.remove('tall'); });
      }, function () { oa.view(entry.url); });
    };
    return card;
  }

  function render() {
    var now = reading();
    page.show(oa.ui.sources(now), oa.ui.content(now, entries(), function (list) { return oa.ui.grid(list.map(drawCard)); }, {
      empty: { title: texts.empty }, onRetry: function () { refresh(); }
    }));
  }

  async function refresh(only) {
    var sources = only || SOURCES;
    refreshButton.disabled = true;
    refreshButton.setAttribute('aria-busy', 'true');
    refreshButton.lastChild.textContent = texts.refreshing;
    await Promise.all(sources.map(async function (source) {
      state.busy[source.id] = true;
      render();
      try { state.readings[source.id] = await oa.adapters.run(source.id); }
      catch (error) { state.readings[source.id] = { ok: false, items: [], problem: error.message }; }
      state.busy[source.id] = false;
      render();
    }));
    refreshButton.disabled = false;
    refreshButton.removeAttribute('aria-busy');
    refreshButton.lastChild.textContent = texts.refresh;
  }

  await Promise.all(SOURCES.map(async function (source) {
    state.readings[source.id] = await oa.adapters.last(source.id);
  }));
  render();
  // A source that has never been read is fetched once without being asked.
  var unread = SOURCES.filter(function (source) { return !state.readings[source.id].fetchedAt && !state.readings[source.id].problem; });
  if (unread.length) refresh(unread);
})();
`;

const HTML = `<!doctype html>
<html>
<body>
<script>${SCRIPT}</script>
</body>
</html>`;

export const MY_FEED: AppManifest = {
  id: 'my-feed',
  name: 'My feed',
  version: 4,
  description: 'YouTube, X, Instagram and TikTok from the accounts you follow, in one page.',
  permissions: { adapters: ['youtube.subscriptions', 'x.following', 'instagram.feed', 'tiktok.following'] },
  html: HTML,
};
