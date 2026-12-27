// Listening for the button on every site. A page cannot hear for the extension
// (each site would ask for the microphone under its own name), so the hidden
// page listens, with the one permission given to OpenAgent in panel/mic.html.
// Chrome sends the audio to its speech service to turn it into text.
//
// It keeps hearing through short pauses, and hands the sentence over once the
// person has been quiet for a moment, so a breath does not cut them off.

const QUIET_MS = 1300; // quiet after speech: the sentence is finished
const WAIT_MS = 8000; // nothing said at all

let current = null; // { tabId, recognition, heard, timer, done }

const tell = (tabId, event) => chrome.runtime.sendMessage({ __oaVoice: true, target: 'background', tabId, ...event }).catch(() => {});

function finish(session, { keep }) {
  if (!session || session.done) return;
  session.done = true;
  clearTimeout(session.timer);
  if (current === session) current = null;
  try {
    session.recognition.abort();
  } catch {
    // already stopped
  }
  tell(session.tabId, { kind: 'state', listening: false });
  if (keep && session.heard) tell(session.tabId, { kind: 'final', text: session.heard });
  else if (keep) tell(session.tabId, { kind: 'error', code: 'no-speech' });
}

function start(tabId, lang) {
  finish(current, { keep: false });
  const Recognition = globalThis.webkitSpeechRecognition || globalThis.SpeechRecognition;
  if (!Recognition) return tell(tabId, { kind: 'error', code: 'unsupported' });
  const recognition = new Recognition();
  const session = { tabId, recognition, heard: '', timer: null, done: false };
  const arm = (ms) => {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => finish(session, { keep: true }), ms);
  };
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    if (session.done) return;
    let text = '';
    for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
    session.heard = text.replace(/\s+/g, ' ').trim();
    tell(tabId, { kind: 'interim', text: session.heard });
    arm(QUIET_MS);
  };
  recognition.onerror = (event) => {
    if (session.done || event.error === 'aborted') return;
    if (event.error === 'no-speech') return finish(session, { keep: true });
    session.done = true;
    clearTimeout(session.timer);
    if (current === session) current = null;
    tell(tabId, { kind: 'state', listening: false });
    tell(tabId, { kind: 'error', code: event.error || 'unknown' });
  };
  // Chrome ends a session by itself now and then; what was heard still counts.
  recognition.onend = () => finish(session, { keep: true });
  current = session;
  try {
    recognition.start();
    tell(tabId, { kind: 'state', listening: true });
    arm(WAIT_MS);
  } catch (error) {
    current = null;
    session.done = true;
    tell(tabId, { kind: 'error', code: error?.name === 'NotAllowedError' ? 'not-allowed' : 'unknown' });
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.__oaVoice !== true || msg.target !== 'offscreen') return false;
  if (msg.type === 'start') start(msg.tabId, msg.lang);
  // "done" hands over what was heard so far; "stop" throws it away.
  else if (msg.type === 'done' && current?.tabId === msg.tabId) finish(current, { keep: true });
  else if (msg.type === 'stop' && (msg.tabId == null || current?.tabId === msg.tabId)) finish(current, { keep: false });
  return false;
});
