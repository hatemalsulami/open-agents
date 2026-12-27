// Works in one place only: the frame of a player or a piece shown inside an
// app. Registered while the app is open (apps/hold.js); in any other frame or
// tab it stops at its first line. While the app has a dialog open over the
// frame, what plays here is paused; when the dialog closes it goes on. It
// reads nothing and says nothing about the page.
(() => {
  const HOME = new URL(chrome.runtime.getURL('')).origin;
  if (location.ancestorOrigins[0] !== HOME || globalThis.__openagentHold) return;
  globalThis.__openagentHold = true;

  const paused = new Set();
  let held = false;
  const pause = (media) => {
    paused.add(media);
    media.pause();
  };
  // Something that starts late, such as a video still loading when the dialog opened.
  document.addEventListener('play', (event) => { if (held) pause(event.target); }, true);
  addEventListener('message', (event) => {
    // Sent by the app's tab, two pages up; only the extension has this origin.
    if (event.origin !== HOME || event.data?.type !== 'oa-hold') return;
    held = event.data.on === true;
    if (held) {
      for (const media of document.querySelectorAll('video, audio')) if (!media.paused) pause(media);
      return;
    }
    for (const media of paused) if (media.isConnected) media.play().catch(() => {});
    paused.clear();
  });
  parent.postMessage({ type: 'oa-hold-here' }, HOME); // a page that loads while it is covered is told so at once
})();
