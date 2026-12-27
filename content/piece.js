// Works in one place only: the frame of a piece of this site shown inside an
// app. apps/pieces.js registers it for the app's sites while the app is open;
// in any other frame or tab it stops at its first line. It finds the wanted
// part of the page, keeps it in view and says where it is, so that the app's
// tab can crop to it. It reads nothing else, and changes nothing on the page.
(() => {
  const HOME = new URL(chrome.runtime.getURL('')).origin;
  if (location.ancestorOrigins[0] !== HOME || globalThis.__openagentPiece) return;
  globalThis.__openagentPiece = true;

  // A private line to the app's tab, handed to the page around this frame,
  // which is the extension's own. The site cannot listen in on it.
  const { port1: port, port2: theirs } = new MessageChannel();
  let settings = null;
  let part = null;
  let told = '';
  let stuck = '';
  let over = false;

  const sizeOf = (element) => element.getBoundingClientRect();
  const drawn = (element) => element.isConnected && sizeOf(element).width >= 1 && sizeOf(element).height >= 1;

  const find = () => {
    if (part && drawn(part)) return part;
    try {
      part = [...document.querySelectorAll(settings.selector)].find(drawn) ?? null;
    } catch {
      part = null; // not a selector this browser knows
    }
    return part;
  };

  /** Brings the part into the frame, a margin below its top, clear of a header stuck there. */
  const bringIntoView = () => {
    const { top, bottom, left, right } = sizeOf(part);
    let down = top >= settings.margin - 1 && bottom <= innerHeight ? 0 : top - settings.margin;
    let across = left < 0 || right > innerWidth ? left : 0;
    if (Math.abs(down) < 1 && Math.abs(across) < 1) return;
    // Where it could not be brought any closer, it is not tried again until something moves.
    const place = () => [sizeOf(part).top, sizeOf(part).left, innerWidth, innerHeight].map(Math.round).join();
    if (place() === stuck) return;
    for (let box = part.parentElement; box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      const before = [box.scrollTop, box.scrollLeft];
      box.scrollBy({ top: /auto|scroll/.test(overflowY) ? down : 0, left: /auto|scroll/.test(overflowX) ? across : 0, behavior: 'instant' });
      down -= box.scrollTop - before[0];
      across -= box.scrollLeft - before[1];
    }
    scrollBy({ top: down, left: across, behavior: 'instant' });
    stuck = place();
  };

  const look = () => {
    if (over || !settings?.selector) return;
    if (!find()) {
      if (told) port.postMessage({ type: 'lost' });
      told = '';
      return;
    }
    bringIntoView();
    const { left, top, width, height } = sizeOf(part);
    const now = [left, top, width, height].join();
    if (now === told) return;
    told = now;
    port.postMessage({ type: 'part', x: left, y: top, width, height });
  };

  const onSite = (host) => settings.sites.some((site) => host === site || host.endsWith(`.${site}`));
  // A link that would take the piece away from what it shows opens in a new tab instead.
  const onClick = (event) => {
    if (!settings || !event.isTrusted || event.button !== 0) return;
    const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement && node.href);
    if (!link || link.target === '_blank' || !/^https?:$/.test(link.protocol)) return;
    const leaves = settings.selector
      ? link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search
      : !onSite(link.hostname);
    if (!leaves) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.open(link.href, '_blank', 'noopener');
  };
  addEventListener('click', onClick, true);

  // Every frame while it is drawn, and now and then when the browser gives it no frames.
  const everyFrame = () => {
    if (over) return;
    look();
    requestAnimationFrame(everyFrame);
  };
  const now = setInterval(look, 400);

  port.onmessage = (event) => {
    settings = event.data;
    port.postMessage({ type: 'here' });
    if (settings.selector) requestAnimationFrame(everyFrame);
  };
  addEventListener('pagehide', () => {
    over = true;
    clearInterval(now);
    port.postMessage({ type: 'gone' });
  });
  parent.postMessage({ type: 'oa-piece-here' }, HOME, [theirs]);
})();
