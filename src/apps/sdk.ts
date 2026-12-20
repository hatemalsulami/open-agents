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

/** The page handed to the sandbox: the library first, then the app as written. */
export const buildAppPage = (html: string): string => `<script>${SDK_SOURCE}</script>${html}`;

/** What an agent needs to know to write an app. Kept next to the library it describes. */
export const APP_GUIDE =
  'An app is {"id":"calm-feed","name":"…","description":"one line","permissions":{"adapters":["youtube.subscriptions"]},"html":"<!doctype html>…"}. ' +
  '"html" is ONE complete page with inline <style> and <script>. It runs in a sandbox with NO network: no fetch, no external scripts, fonts, images, frames or embeds, and plain links do not work. ' +
  'It reaches the browser only through window.oa (already defined when the page loads): ' +
  'await oa.info() → {lang, dir, adapters}; ' +
  'await oa.adapters.last(id) (instant, the saved reading) and await oa.adapters.run(id) (reads the site now in a background tab; seconds) → {ok, items, fetchedAt, problem}; items are flat objects of strings whose fields list_adapters shows; ' +
  'await oa.image(url) → a data: address for <img src>, only for an address an adapter returned; ' +
  'await oa.view(url) shows the REAL page at an address an adapter returned (the video playing, the post with its replies) in a pane beside your page, inside the same tab, with the user signed in; the user closes it, or call oa.view(null); your page cannot read the pane. Prefer oa.view when the user clicks an item, so they stay in the app; ' +
  'await oa.open(url) opens such an address in a new tab instead; ' +
  'await oa.storage.get(key) / oa.storage.set(key, value) keep small private state between visits. ' +
  'Only adapters listed in permissions.adapters can be read; call list_adapters to see which exist and, if the site the user wants has none, build one first with save_adapter. ' +
  'Before writing, call get_app with id "my-feed" and treat it as the reference for structure and quality; aim to do more than it, not less. Write it well: show oa.adapters.last first and offer a refresh control that calls oa.adapters.run; set document.documentElement.lang and dir from oa.info(); put every visible text in one table with "ar" (Saudi Arabic) and "en" entries; use CSS logical properties; support light and dark with prefers-color-scheme; work from 360px wide up to a full tab; build the page with textContent, never innerHTML with data from a site.';
