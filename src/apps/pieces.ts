// Pieces of real sites: a live, signed-in part of a real page (a post, a
// table, a chart), drawn by the host page over a box the app marked. The app
// names an address on a site it already reads and, if it wants, the part of
// the page; it never gets the frame, and it is never told what the piece
// shows, how tall it is, or whether the part was found.

import { hostOnSite } from '../adapters/spec.js';
import { readPlayerBox, type PlayerBox, type PlayerEnd } from './players.js';

/** How many pieces one app may have on screen at a time. Each is a whole page of the site. */
export const PIECE_LIMIT = 4;

const SELECTOR_LENGTH = 500;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** What an app asked for, read and checked. */
export interface PieceAsk {
  url: string;
  /** The part of the page to show; the whole page when absent. */
  selector?: string;
  box: PlayerBox;
}

/** What the host page is asked to draw. */
export interface PieceRequest extends PieceAsk {
  id: string;
  /** The sites the frame may show, now and after any redirect or link. */
  sites: string[];
}

/** The host page's side: it draws, and it tells the app when a piece ends. */
export interface Pieces {
  show(request: PieceRequest): Promise<void> | void;
  close(id: string, reason: PlayerEnd): Promise<void> | void;
}

/** The sites an app may show pieces of: those of the sources it declared, each once. */
export function pieceSites(sources: ReadonlyArray<{ site: string } | undefined>): string[] {
  const sites = sources.flatMap((source) => (source && HOST.test(source.site) ? [source.site] : []));
  return [...new Set(sites)].sort();
}

/** Said to the app when an address is not one it may show. */
export const pieceRefused = (sites: readonly string[]): string =>
  sites.length
    ? `A piece can only show an https address on a site this app reads (${sites.join(', ')}).`
    : 'A piece can only show a site this app reads, and it reads none. Add a source of that site to permissions.adapters.';

/** The address to load, or undefined when it is not plain https on one of the sites. */
export function pieceAddress(address: string, sites: readonly string[]): string | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return undefined;
  return sites.some((site) => hostOnSite(url.hostname, site)) ? url.href : undefined;
}

/** Reads what an app sent. Throws a sentence the app can show. */
export function readPieceAsk(params: unknown, sites: readonly string[]): PieceAsk {
  const given = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {};
  if (typeof given.url !== 'string' || !given.url) throw new Error('"url" is required.');
  const url = pieceAddress(given.url, sites);
  if (!url) throw new Error(pieceRefused(sites));
  const selector = given.selector ?? '';
  if (typeof selector !== 'string' || selector.length > SELECTOR_LENGTH) {
    throw new Error(`"selector" must be one CSS selector of at most ${SELECTOR_LENGTH} characters.`);
  }
  const box = readPlayerBox(given.box, 'oa.piece');
  return { url, box, ...(selector.trim() ? { selector: selector.trim() } : {}) };
}

/**
 * The policy put on the page around the frame. The browser then holds the
 * frame to these sites itself, through redirects and links as well.
 */
export const pieceFramePolicy = (sites: readonly string[]): string =>
  `frame-src ${sites.filter((site) => HOST.test(site)).flatMap((site) => [`https://${site}`, `https://*.${site}`]).join(' ') || "'none'"}`;

// ---------------------------------------------------------------- cropping

/** Room kept above and below the part, so a header stuck to the top of the site does not cover it. */
export const PIECE_MARGIN = 160;
const FRAME = { minWidth: 320, minHeight: 800, maxWidth: 2400, maxHeight: 4000 };
/** The least that is shown. A lone button without what is around it could be made to look like something else. */
const LEAST = { width: 160, height: 80 };
const SMALLEST_SCALE = 0.5;

export interface Size { width: number; height: number }
export interface Rect extends Size { x: number; y: number }

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

/** How large the frame is before the part has been found: as wide as the box, so the site lays itself out for it. */
export const startingFrame = (box: Size): Size => ({
  width: clamp(Math.ceil(box.width), FRAME.minWidth, FRAME.maxWidth),
  height: clamp(Math.ceil(box.height), FRAME.minHeight, FRAME.maxHeight),
});

/** The frame grown, never shrunk, until the whole part fits in it. */
export const fittingFrame = (frame: Size, part: Size): Size => ({
  width: clamp(Math.ceil(part.width), frame.width, FRAME.maxWidth),
  height: clamp(Math.ceil(part.height) + PIECE_MARGIN * 2, frame.height, FRAME.maxHeight),
});

/** Which part of the frame shows, and how much smaller it is drawn so that it fits the box's width. */
export function cropOf(box: Size, frame: Size, part: Rect): Rect & { scale: number } {
  const along = (start: number, length: number, least: number, room: number): [number, number] => {
    const size = Math.max(length, least);
    const wanted = length >= least ? start : clamp(start - (least - length) / 2, 0, Math.max(0, room - least));
    // What of the part lies outside the frame is not there to show.
    const from = clamp(wanted, 0, room - 1);
    return [from, Math.max(1, Math.min(room, wanted + size) - from)];
  };
  const [x, width] = along(part.x, part.width, LEAST.width, frame.width);
  const [y, height] = along(part.y, part.height, LEAST.height, frame.height);
  return { x, y, width, height, scale: clamp(box.width / width, SMALLEST_SCALE, 1) };
}
