// Runs INSIDE the page, in the page's own script world, as it starts loading.
// It notes the JSON answers the page's own requests bring back, so a source
// can read the site's data rather than only what is drawn. The page asks as
// it always does; nothing is sent anywhere, and what a request carried (its
// headers) stays in the page, used only to ask the same question for the next
// page of the same list. Loaded as a file of its own, before any of the page's scripts.
(function noteAnswers(): void {
  interface Seen { url: string; body: string; headers: Record<string, string>; method: string }
  const w = window as unknown as { __openAgentSeen?: Seen[]; __openAgentMore?: (match: string, param: string, pages: number) => Promise<string[]> };
  if (w.__openAgentSeen) return;
  const seen: Seen[] = (w.__openAgentSeen = []);
  const MAX_BODY = 3_000_000;
  const keep = (url: string, method: string, headers: Record<string, string>, body: string): void => {
    const start = body.trimStart()[0];
    if ((start !== '{' && start !== '[') || body.length > MAX_BODY || seen.length >= 80) return;
    seen.push({ url: new URL(url, location.href).href, body, headers, method: method.toUpperCase() });
  };
  const realFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await realFetch.call(this, input, init);
    try {
      const request = input instanceof Request ? input : null;
      const headers: Record<string, string> = {};
      new Headers(init?.headers ?? request?.headers ?? {}).forEach((value, name) => { headers[name] = value; });
      const url = request ? request.url : String(input);
      const method = init?.method ?? request?.method ?? 'GET';
      if ((response.headers.get('content-type') ?? '').includes('json')) response.clone().text().then((body) => keep(url, method, headers, body), () => undefined);
    } catch {
      // never let the note-taking break the page
    }
    return response;
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const send = XMLHttpRequest.prototype.send;
  const about = new WeakMap<XMLHttpRequest, { url: string; method: string; headers: Record<string, string> }>();
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]): void {
    about.set(this, { url: String(url), method, headers: {} });
    return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (this: XMLHttpRequest, name: string, value: string): void {
    const mine = about.get(this);
    if (mine) mine.headers[name.toLowerCase()] = value;
    return setHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null): void {
    this.addEventListener('load', () => {
      try {
        const mine = about.get(this);
        if (!mine || !(this.getResponseHeader('content-type') ?? '').includes('json')) return;
        const text = this.responseType === '' || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : '';
        if (text) keep(mine.url, mine.method, mine.headers, text);
      } catch {
        // never let the note-taking break the page
      }
    });
    return send.call(this, body);
  };
  // Further pages of a list the page already asked for: the same address with
  // the page number changed, asked the same way. Reading only (GET).
  w.__openAgentMore = async (match: string, param: string, pages: number): Promise<string[]> => {
    const first = seen.find((entry) => entry.method === 'GET' && new RegExp(match).test(entry.url));
    if (!first) return [];
    const bodies: string[] = [];
    const start = Number(new URL(first.url).searchParams.get(param) ?? '1') || 1;
    for (let page = start + 1; page < start + pages; page++) {
      const url = new URL(first.url);
      url.searchParams.set(param, String(page));
      try {
        const response = await realFetch.call(window, url.href, { method: 'GET', headers: first.headers, credentials: 'include' });
        if (!response.ok) break;
        const body = await response.text();
        if (body.length > MAX_BODY || bodies.includes(body) || body === first.body) break;
        bodies.push(body);
      } catch {
        break;
      }
    }
    return bodies;
  };
})();
