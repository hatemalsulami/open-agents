// The side panel cannot show Chrome's microphone question, so it is asked
// here, once, in an ordinary tab. The answer covers the whole extension.
import { applyLanguage, t } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';

const text = document.getElementById('mic-text');
const button = document.getElementById('mic-allow');

const config = await loadConfig().catch(() => ({}));
applyLanguage(config.language);

async function ask() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    text.textContent = t('mic.done');
    button.hidden = true;
  } catch {
    text.textContent = t('mic.blocked');
  }
}
button.addEventListener('click', ask);
