// The new tab page. If the person chose one of their apps for it, that app is
// shown; otherwise the browser's own new tab page is put back, so someone who
// never chose an app sees no difference.
import { applyLanguage, t } from '../ui/i18n.js';

const KEY = 'apps.newtab';

async function chosenApp() {
  const kept = await chrome.storage.local.get([KEY, 'apps.user']);
  const id = typeof kept[KEY] === 'string' ? kept[KEY] : '';
  if (!id) return '';
  // An app that was removed since is forgotten here, not shown as an error on every new tab.
  if (kept['apps.user']?.[id]) return id;
  try {
    const { getApp } = await import('../dist/apps/index.js');
    const { createChromeStore } = await import('../dist/adapters/index.js');
    if (await getApp(createChromeStore(), id)) return id;
  } catch {
    /* fall through to the browser's page */
  }
  await chrome.storage.local.remove(KEY);
  return '';
}

async function browsersOwnPage() {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, { url: 'chrome://new-tab-page/' });
  } catch {
    // The browser would not hand its page back: say what this page is, and stay usable.
    await applyLanguage();
    const note = document.getElementById('note');
    note.textContent = t('newtab.none');
    note.hidden = false;
  }
}

const id = await chosenApp();
if (id) location.replace(`host.html?id=${encodeURIComponent(id)}`);
else await browsersOwnPage();
