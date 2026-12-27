// Home: the launcher as a full tab. Say what you want and the agent builds
// it in the side panel; what you have is below, as cards. The cards themselves
// are the Apps view's, so the panel and this page never drift apart.

import { createAppsView } from '../panel/apps-view.js';
import { applyIcons } from '../ui/icons.js';
import { applyLanguage, t } from '../ui/i18n.js';
import { bindQuickSwitch } from '../ui/quick.js';
import { loadConfig } from '../ui/setup.js';

const $ = (name) => document.getElementById(name);
const windowId = (await chrome.windows.getCurrent()).id;

/**
 * Hands a request to the side panel, where the agent works. The panel is
 * opened first, while the click still counts as the person's own action.
 */
function hand(text, send) {
  chrome.sidePanel?.open({ windowId }).catch(() => {});
  chrome.storage.local.set({ 'launcher.ask': { text, send, at: Date.now() } });
  $('said').textContent = t(send ? 'launch.sent' : 'launch.handed');
}

$('build').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('want').value.trim();
  if (!text) return $('want').focus();
  // Built where it can be seen: this tab becomes the builder.
  location.assign(`builder.html?${new URLSearchParams({ ask: 'create', say: text, send: '1' })}`);
  return undefined;
});
$('want').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('build').requestSubmit(); }
});

const config = await loadConfig();
applyLanguage(config.language || 'auto');
applyIcons();
// The same Fast switch as the Agent composer: what is built from here starts with it.
bindQuickSwitch($('quick'), { visibility: true });
for (const key of ['launch.idea1', 'launch.idea2', 'launch.idea3']) {
  const idea = Object.assign(document.createElement('button'), { type: 'button', className: 'idea', textContent: t(key) });
  idea.addEventListener('click', () => { $('want').value = t(key); $('want').focus(); });
  $('ideas').append(idea);
}
// Customize, Remix and the rest start a sentence the person finishes in the panel.
createAppsView({
  list: $('apps-list'),
  onAsk: (prompt) => hand(prompt, false),
  onRepair: (_title, prompt) => hand(prompt, true),
  onBuild: (query) => location.assign(`builder.html?${new URLSearchParams(query)}`),
}).refresh();
