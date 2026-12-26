// The parts of the kit that are only arithmetic: chart scales, table order,
// colour contrast. They are written as ordinary typed functions, tested in
// Node, and put into the app's page as text (see kit.ts), so each one may use
// only the others in KIT_MATH and nothing else from this module.

export type Rgb = [number, number, number, number];
export interface Scale { min: number; max: number; step: number; ticks: number[] }
export type SortDir = 'asc' | 'desc';

/** Round axis numbers that hold every value: 0, 50, 100 … never 0, 37, 74. */
export function niceScale(low: number, high: number, count: number, fromZero: boolean): Scale {
  let min = Number.isFinite(low) ? low : 0;
  let max = Number.isFinite(high) ? high : 0;
  if (min > max) [min, max] = [max, min];
  if (fromZero) { min = Math.min(0, min); max = Math.max(0, max); }
  if (min === max) { if (min === 0) max = 1; else { const pad = Math.abs(min) * 0.1; min -= pad; max += pad; } }
  const rough = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const lead = rough / power;
  const step = (lead <= 1 ? 1 : lead <= 2 ? 2 : lead <= 2.5 ? 2.5 : lead <= 5 ? 5 : 10) * power;
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(Number((i * step).toPrecision(12)));
  return { min: ticks[0] ?? min, max: ticks[ticks.length - 1] ?? max, step, ticks };
}

/** The number a cell shows: "1,204", "SAR 40.5", "12.9K", "٣٫٥", "-4%". Null when it is not one number. */
export function readNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/\u066b/g, '.')
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/[\s,\u066c\u00a0\u202f\u200e\u200f\u061c]/g, '');
  const match = /^([+-]?)([^\d+-]{0,4}?)([+-]?)(\d+(?:\.\d+)?|\.\d+)(k|m|b|ألف|مليون|مليار)?([^\d]{0,5})$/i.exec(text);
  if (!match) return null;
  const sizes: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, 'ألف': 1e3, 'مليون': 1e6, 'مليار': 1e9 };
  const size = sizes[(match[5] ?? '').toLowerCase()] ?? 1;
  return Number(match[4]) * size * (match[1] === '-' || match[3] === '-' ? -1 : 1);
}

/**
 * Rows in the order of one column. The column decides how: as numbers when
 * every cell is one, as dates when every cell is one, else as words. Empty
 * cells go last in both directions, and equal rows keep their order.
 */
export function sortRows<Row>(rows: readonly Row[], valueOf: (row: Row) => unknown, dir: SortDir, lang: string): Row[] {
  const cells = rows.map((row, index) => ({ row, index, value: valueOf(row) }));
  const blank = (value: unknown) => value === null || value === undefined || /^[\s\u2014\u2013-]*$/.test(String(value));
  const full = cells.filter((cell) => !blank(cell.value));
  const asDate = (value: unknown) => {
    if (value instanceof Date) return value.getTime();
    return /\d{4}/.test(String(value)) ? Date.parse(String(value)) : NaN;
  };
  const words = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  let compare = (a: unknown, b: unknown) => words.compare(String(a), String(b));
  if (full.every((cell) => readNumber(cell.value) !== null)) compare = (a, b) => (readNumber(a) ?? 0) - (readNumber(b) ?? 0);
  else if (full.every((cell) => Number.isFinite(asDate(cell.value)))) compare = (a, b) => asDate(a) - asDate(b);
  const way = dir === 'desc' ? -1 : 1;
  return [
    ...full.sort((a, b) => way * compare(a.value, b.value) || a.index - b.index),
    ...cells.filter((cell) => blank(cell.value)),
  ].map((cell) => cell.row);
}

/** A colour as the browser reports it (or #hex) as red, green, blue 0–255 and alpha 0–1. Null when it is some other form. */
export function readColour(text: string): Rgb | null {
  const value = text.trim().toLowerCase();
  if (value === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    if (hex.length === 5 || hex.length === 7) return null;
    const full = hex.length < 6 ? [...hex].map((digit) => digit + digit).join('') : hex;
    const part = (at: number) => parseInt(full.slice(at, at + 2), 16);
    return [part(0), part(2), part(4), full.length === 8 ? part(6) / 255 : 1];
  }
  const match = /^(rgba?|color)\((srgb )?([^)]+)\)$/.exec(value);
  if (!match || (match[1] === 'color' && !match[2])) return null;
  const parts = (match[3] ?? '').split(/[\s,/]+/).filter(Boolean).map((part) => (part.endsWith('%') ? parseFloat(part) / 100 : part === 'none' ? 0 : parseFloat(part)));
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null;
  const scale = match[1] === 'color' ? 255 : 1;
  return [(parts[0] ?? 0) * scale, (parts[1] ?? 0) * scale, (parts[2] ?? 0) * scale, parts[3] ?? 1];
}

/** What is seen when one colour lies on another. */
export function layColour(top: Rgb, under: Rgb): Rgb {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const mix = (a: number, b: number) => (a * top[3] + b * under[3] * (1 - top[3])) / alpha;
  return [mix(top[0], under[0]), mix(top[1], under[1]), mix(top[2], under[2]), alpha];
}

/** Contrast between two solid colours by the WCAG rule, 1 to 21. */
export function contrastOf(a: Rgb, b: Rgb): number {
  const light = (colour: Rgb) => {
    const part = (value: number) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * part(colour[0]) + 0.7152 * part(colour[1]) + 0.0722 * part(colour[2]);
  };
  const [one, two] = [light(a), light(b)];
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/** The colour itself, or the nearest step of it towards black or white that can be read on every ground given. */
export function readableColour(colour: Rgb, grounds: readonly Rgb[], ratio: number): Rgb {
  const passes = (tried: Rgb) => grounds.every((ground) => contrastOf(tried, ground) >= ratio);
  const start: Rgb = [colour[0], colour[1], colour[2], 1];
  if (passes(start)) return start;
  const ends: Rgb[] = [[0, 0, 0, 1], [255, 255, 255, 1]];
  for (let part = 0.04; part <= 1.0001; part += 0.04) {
    for (const end of ends) {
      const tried = layColour([end[0], end[1], end[2], Math.min(1, part)], start).map((value, index) => (index < 3 ? Math.round(value) : 1)) as Rgb;
      if (passes(tried)) return tried;
    }
  }
  return start;
}

/** Which labels of an axis are written so that none touches the next: every 1st, 2nd, 3rd … */
export function labelStep(count: number, widest: number, room: number): number {
  return Math.max(1, Math.ceil((count * (widest + 12)) / Math.max(1, room)));
}

/** Everything above, for putting into an app's page. */
export const KIT_MATH = [niceScale, readNumber, sortRows, readColour, layColour, contrastOf, readableColour, labelStep] as const;
