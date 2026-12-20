import { KIT_CSS, KIT_GUIDE, KIT_SOURCE } from './kit.js';
// The small library every app gets as `window.oa`. It is injected ahead of the
// app's own page inside the sandbox and only relays requests to the broker.
export const SDK_SOURCE = `(() => {
  const pending = new Map();
  let next = 0;
  addEventListener('message', (event) => {
    if (event.source !== parent) return;
    const message = event.data;
    if (!message || message.type !== 'oa:reply') return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.ok) waiter.resolve(message.value);
    else waiter.reject(new Error(message.error));
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    parent.postMessage({ type: 'oa:call', id, method, params }, '*');
  });
  // What went wrong in the app, kept so that whoever built it can be told.
  const problems = [];
  const note = (text) => { if (problems.length < 12) problems.push(String(text).slice(0, 300)); };
  addEventListener('error', (event) => note(event.message + (event.lineno ? ' (line ' + event.lineno + ')' : '')));
  addEventListener('unhandledrejection', (event) => note('Unhandled promise rejection: ' + ((event.reason && event.reason.message) || event.reason)));
  const consoleError = console.error.bind(console);
  console.error = (...args) => { note('console.error: ' + args.map(String).join(' ')); consoleError(...args); };
  // The host asks what the page looks like; the answer is a description, never the page itself.
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'oa:inspect') return;
    const root = document.documentElement;
    const body = document.body;
    const images = [...document.images];
    parent.postMessage({ type: 'oa:inspected', id: event.data.id, report: {
      problems: problems.slice(),
      title: document.title,
      lang: root.lang, dir: root.dir,
      text: body ? body.innerText.replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim().slice(0, 1400) : '',
      textLength: body ? body.innerText.trim().length : 0,
      elements: document.querySelectorAll('body *').length,
      controls: document.querySelectorAll('button, input, select, [role="button"]').length,
      images: images.length,
      imagesShown: images.filter((img) => img.complete && img.naturalWidth > 0).length,
      width: innerWidth,
      overflowsSideways: root.scrollWidth > innerWidth + 4,
      pageHeight: root.scrollHeight,
    } }, '*');
  });
  window.oa = {
    info: () => call('app.info'),
    adapters: {
      run: (id) => call('adapters.run', { id }),
      last: (id) => call('adapters.last', { id }),
    },
    open: (url) => call('open', { url }),
    view: (url) => (url ? call('view', { url }) : call('view.close')),
    image: (url) => call('image', { url }),
    storage: {
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value }),
    },
  };
})();`;
/**
 * The page handed to the sandbox: the kit's look, the library, the kit's
 * helpers, then the app as written. The doctype goes first so the page is
 * laid out by today's rules; the app's own is dropped.
 */
export const buildAppPage = (html) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${KIT_CSS}</style><script>${SDK_SOURCE}</script><script>${KIT_SOURCE}</script>` +
    html.replace(/^\s*<!doctype[^>]*>/i, '');
/** What an agent needs to know to write an app. Kept next to the library it describes. */
export const APP_GUIDE = 'An app is {"id":"calm-feed","name":"…","description":"one line","permissions":{"adapters":["youtube.subscriptions"]},"html":"<body>…</body>"}. ' +
    '"html" is ONE page with inline <style> and <script>. It runs in a sandbox with NO network: no fetch, no external scripts, fonts, images, frames or embeds, and plain links do not work. ' +
    'It reaches the browser only through window.oa (already defined when the page loads): ' +
    'await oa.adapters.last(id) (instant, the saved reading) and await oa.adapters.run(id) (reads the site now in a background tab; seconds) → {ok, items, fetchedAt, problem}; items are flat objects of strings whose fields list_adapters shows, so call list_adapters BEFORE writing and use only fields it lists; ' +
    'await oa.image(url) → a data: address for <img src>, only for an address an adapter returned; ' +
    'await oa.view(url) shows the REAL item at an address an adapter returned (the video playing, the post with its replies) over your page, inside the same tab, with the user signed in; call it when the user clicks an item, so they stay in the app; oa.view(null) closes it; ' +
    'await oa.open(url) opens such an address in a new tab instead; ' +
    'await oa.storage.get(key) / oa.storage.set(key, value) keep small private state between visits. ' +
    'Only adapters listed in permissions.adapters can be read; if the site the user wants has none, build one first with save_adapter. ' +
    'START FROM THE COMPLETE EXAMPLE BELOW and change it into what was asked: keep its oa.ready, oa.strings, oa.feed and kit classes. ' +
    KIT_GUIDE +
    ' Rules: every visible text goes through oa.strings with "en" and "ar" (Saudi Arabic) entries, whatever language the user wrote in; use CSS logical properties; it must work from 360px wide to a full tab; never innerHTML with data from a site. ' +
    'Make it a real app, not a list: give it what the request implies (search, filters or tabs, grouping, sorting, marking or saving things, an empty state, each source’s problem shown). ' +
    'save_app runs the app and tells you what it shows and any errors: read that, and if anything is wrong or missing, fix just that part with edit_app (do not send the whole page again) BEFORE you answer the user. Then answer in two or three sentences saying what the app does; never paste code to the user.';
