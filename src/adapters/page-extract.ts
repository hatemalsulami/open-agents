// Runs INSIDE the target page. Chrome serializes this function and injects it,
// so it must be fully self-contained: no imports, no references to anything
// outside its own body. It only reads the DOM (plus the optional pre-clicks and
// scrolling an adapter asks for) and returns plain JSON.

import type { ExtractSpec, RawExtraction, SourceSpec } from './types.js';

export async function extractInPage(source: SourceSpec, extract: ExtractSpec): Promise<RawExtraction> {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const list = (sel: string | string[]): string[] => (Array.isArray(sel) ? sel : [sel]);

  const first = (root: ParentNode, sel: string | string[]): Element | null => {
    for (const candidate of list(sel)) {
      try {
        const found = root.querySelector(candidate);
        if (found) return found;
      } catch {
        // an invalid selector simply does not match
      }
    }
    return null;
  };

  const all = (root: ParentNode, sel: string | string[]): Element[] => {
    for (const candidate of list(sel)) {
      try {
        const found = root.querySelectorAll(candidate);
        if (found.length > 0) return Array.from(found);
      } catch {
        // an invalid selector simply does not match
      }
    }
    return [];
  };

  const read = (el: Element, attr: string | undefined): string | null => {
    let value: string | null;
    if (!attr || attr === 'text') {
      value = el.textContent;
    } else if (attr === 'href' || attr === 'src') {
      // The property (not the attribute) is already resolved to an absolute URL.
      const resolved = (el as unknown as Record<string, unknown>)[attr];
      value = typeof resolved === 'string' && resolved ? resolved : el.getAttribute(attr);
    } else {
      value = el.getAttribute(attr);
    }
    if (value === null) return null;
    const clean = value.replace(/\s+/g, ' ').trim();
    return clean === '' ? null : clean.slice(0, 2000);
  };

  // 1. Wait for the page to show what we came for.
  const timeoutMs = Math.min(source.timeoutMs ?? 10_000, 30_000);
  const waitFor = source.waitFor ?? extract.items;
  const deadline = Date.now() + timeoutMs;
  let ready = first(document, waitFor) !== null;
  while (!ready && Date.now() < deadline) {
    await sleep(250);
    ready = first(document, waitFor) !== null;
  }

  // 2. Optional pre-clicks (e.g. switching to a "Following" tab).
  if (ready && source.clickFirst) {
    for (const sel of source.clickFirst) {
      const target = first(document, sel);
      if (target instanceof HTMLElement) {
        target.click();
        await sleep(1200);
      }
    }
  }

  // 3. Optional scrolling to load more of an infinite list.
  const limit = Math.min(extract.limit ?? 50, 200);
  const scrolls = Math.min(source.scrolls ?? 0, 10);
  for (let i = 0; ready && i < scrolls; i++) {
    if (all(document, extract.items).length >= limit) break;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await sleep(900);
  }

  // 4. Extract.
  const elements = ready ? all(document, extract.items) : [];
  const items = elements.slice(0, limit).map((el) => {
    const item: Record<string, string | null> = {};
    for (const [name, field] of Object.entries(extract.fields)) {
      const target = field.sel ? first(el, field.sel) : el;
      item[name] = target ? read(target, field.attr) : null;
    }
    return item;
  });

  return { url: location.href, ready, itemCount: elements.length, items };
}
