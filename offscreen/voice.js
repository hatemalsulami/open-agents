// Listening for the button on every site. A page cannot hear for the extension
// (each site would ask for the microphone under its own name), so the hidden
// page listens, with the one permission given to OpenAgent in panel/mic.html.
// Chrome sends the audio to its speech service to turn it into text.
import { createVoiceInput } from '../panel/voice-input.js';

let current = null; // { tabId, input }

const tell = (tabId, event) => chrome.runtime.sendMessage({ __oaVoice: true, target: 'background', tabId, ...event }).catch(() => {});

function stop() {
  const was = current;
  current = null;
  was?.input.stop();
}

function start(tabId, lang) {
  stop();
  const input = createVoiceInput({
    lang: () => lang,
    onInterim: (text) => current?.input === input && tell(tabId, { kind: 'interim', text }),
    onFinal: (text) => tell(tabId, { kind: 'final', text }),
    onState: (listening) => {
      if (!listening && current?.input === input) current = null;
      tell(tabId, { kind: 'state', listening });
    },
    onError: (code) => tell(tabId, { kind: 'error', code }),
  });
  if (!input.supported) return tell(tabId, { kind: 'error', code: 'unsupported' });
  current = { tabId, input };
  input.toggle();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.__oaVoice !== true || msg.target !== 'offscreen') return false;
  if (msg.type === 'start') start(msg.tabId, msg.lang);
  // "done" hands over what was heard so far; "stop" throws it away.
  else if (msg.type === 'done' && current?.tabId === msg.tabId) current.input.toggle();
  else if (msg.type === 'stop' && (msg.tabId == null || current?.tabId === msg.tabId)) stop();
  return false;
});
