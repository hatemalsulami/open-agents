// While one of the app's own dialogs is open, a player or a piece under it is
// not drawn (host.css, data-covered), because the browser draws both above the
// app's whole page. So that it is not heard either, what plays in its frame is
// paused by a small script there (content/hold.js) and goes on afterwards.

/**
 * Lets scripts run on these sites while the app in this tab is open. The
 * browser cannot limit them to one tab, so each stops at its first line
 * anywhere but in a frame this extension made. Returns the way to take them back.
 */
export async function registerFrameScripts(prefix, tabId, sites, files) {
  const idOf = (id) => `${prefix}${id}`;
  const mine = idOf(tabId);
  const open = new Set((await chrome.tabs.query({})).map((tab) => idOf(tab.id)));
  const stale = (await chrome.scripting.getRegisteredContentScripts())
    .map((script) => script.id)
    .filter((id) => id.startsWith(prefix) && (id === mine || !open.has(id)));
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  await chrome.scripting.registerContentScripts([
    { id: mine, matches: sites.map((site) => `https://*.${site}/*`), js: files, allFrames: true, runAt: 'document_start', persistAcrossSessions: false },
  ]);
  addEventListener('pagehide', () => chrome.scripting.unregisterContentScripts({ ids: [mine] }).catch(() => {}), { once: true });
}

const siteOf = (node) => node.querySelector('iframe')?.contentDocument?.getElementById('site')?.contentWindow;
const tell = (node) => siteOf(node)?.postMessage({ type: 'oa-hold', on: 'covered' in node.dataset }, '*');

/** Hides or shows one overlay. It is never taken away: the video keeps its place and the page its state. */
export function setCovered(node, covered) {
  if (covered === 'covered' in node.dataset) return;
  if (covered) node.dataset.covered = '';
  else delete node.dataset.covered;
  tell(node);
}

/** Answers the script of a page that has just come into this overlay. `inner` is the loaded in-between page. */
export function answerFrame(node, inner) {
  inner.contentWindow.addEventListener('message', (event) => {
    if (event.data?.type === 'oa-hold-here' && event.source === siteOf(node)) tell(node);
  });
}
