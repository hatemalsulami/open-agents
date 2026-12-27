// Speech in, through the browser's own speech recognition. One utterance at a
// time: press, speak, and the words are handed over when the person stops.
// Chrome sends the audio to its speech service to turn it into text.

/**
 * @param {object} options
 * @param {() => string} options.lang  e.g. "ar-SA"
 * @param {(text: string) => void} options.onInterim  words so far, while speaking
 * @param {(text: string) => void} options.onFinal    the finished sentence
 * @param {(listening: boolean) => void} options.onState
 * @param {(code: string) => void} options.onError    'not-allowed', 'no-speech', 'network', …
 * @param {Function} [options.Recognition]  the recognition constructor; the browser's by default
 */
export function createVoiceInput({ lang, onInterim, onFinal, onState, onError, Recognition = globalThis.webkitSpeechRecognition || globalThis.SpeechRecognition }) {
  if (!Recognition) return { supported: false, listening: () => false, toggle() {}, stop() {} };

  let recognition = null;
  let heard = '';
  let failed = false;

  function start() {
    recognition = new Recognition();
    recognition.lang = lang();
    recognition.continuous = false;
    recognition.interimResults = true;
    heard = '';
    failed = false;
    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
      heard = text.trim();
      onInterim(heard);
    };
    recognition.onerror = (event) => {
      failed = true;
      if (event.error !== 'aborted') onError(event.error || 'unknown');
    };
    recognition.onend = () => {
      recognition = null;
      onState(false);
      if (!failed && heard) onFinal(heard);
    };
    try {
      recognition.start();
      onState(true);
    } catch (error) {
      recognition = null;
      onError(error?.name === 'NotAllowedError' ? 'not-allowed' : 'unknown');
    }
  }

  return {
    supported: true,
    listening: () => recognition !== null,
    /** Starts listening, or, if already listening, stops and hands over what was heard. */
    toggle() {
      if (recognition) recognition.stop();
      else start();
    },
    stop() {
      recognition?.abort();
    },
  };
}
