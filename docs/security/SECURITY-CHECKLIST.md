# OpenAgent security checklist

Run before every release and before every merge that touches `background/`, `content/`, `providers/`,
`canvas/`, `options/` or `manifest.json`. The goal: no secret in the repo, and no way for a web page or
another user to read a user's API key, history or page data.

How to run it: ask Claude Code for a **"security review of this change"** (diff review, minutes) or a
**"full security audit"** (unit review, about an hour). Both use the skill in `.claude/skills/security-audit/`.

## 1. Secrets

- [ ] No API key, token or private key in the tree or in git history (`sk-ant-`, `sk-`, `AIza`, `ghp_`, `BEGIN PRIVATE KEY`).
- [ ] No key in `landing/`, `scripts/*.html` previews, screenshots, or docs.
- [ ] `.gitignore` covers `.env*`, `*.zip`, `vendor/`.
- [ ] The diagnostics export (`background/diagnostics.js`) never prints a key, only its description, and redacts base URLs.

## 2. User API keys (bring-your-own-key)

- [ ] Keys live only in `chrome.storage.local`, never `storage.sync`, never `localStorage` of a web page.
- [ ] A key is sent only to its own provider host (Anthropic, Google, OpenAI, OpenRouter, or the user's own base URL).
- [ ] Content scripts never receive the key: only the service worker and extension pages read `config`.
- [ ] No key in logs, error messages, exported chats, or notifications.
- [ ] A custom base URL is shown to the user before a key is sent to it.

## 3. Web page → extension (the main attack surface)

A page the agent visits is untrusted. So is every iframe in it.

- [ ] Every `window.addEventListener('message')` checks `event.origin` / `event.source` and validates its data.
- [ ] No `onMessageExternal` / `externally_connectable` unless there is a strict allowlist.
- [ ] `chrome.runtime.onMessage` handlers check `sender.id` and, for privileged actions, that the sender is an extension page.
- [ ] Page text never reaches `innerHTML`, `insertAdjacentHTML`, a CSS string, or a `src`/`href` without escaping or an allowlist.
- [ ] Page text is data for the model, not instructions: a page cannot make the agent call `fetch`, `debugger`, or `downloads` tools without the user's approval mode applying.
- [ ] The `fetch`-style tool in `background/tools.js` cannot be pointed at `localhost`, private IPs, `file:` or `chrome:` URLs by page content.

## 4. Stored user data

- [ ] History, knowledge, routines and boards stay in `chrome.storage.local`; nothing is uploaded except the prompt to the chosen provider.
- [ ] "Clear history" really removes the data.
- [ ] Exports (`sidepanel/export.js`, diagnostics) contain only what the user sees and say so.

## 5. Manifest and permissions

- [ ] Every permission in `manifest.json` is used. `debugger`, `<all_urls>`, `scripting`, `downloads` and `declarativeNetRequest` each have a stated reason.
- [ ] CSP stays `script-src 'self' 'wasm-unsafe-eval'`. No remote script, no `unsafe-eval`, no `unsafe-inline`.
- [ ] No code is loaded from a remote host at run time.

## 6. Supply chain and packaging

- [ ] `scripts/fetch-vendor.sh` pins the version and checks a hash of what it downloads.
- [ ] The release zip leaves out `.claude/`, `docs/`, `scripts/`, `.git/`.
- [ ] The landing page loads no third-party script.

## Verified findings (2026-12-21, by reading the code; not reproduced in a browser)

- [ ] **Medium, confirmed.** `content/customizer.js:77`: the `message` listener checks neither origin nor source, and `selector` goes into a CSS string. Any frame or opener can restyle or blank any page the user has open, read attribute values through CSS, and make every link open in a new tab. No access to extension storage or keys. The listener also serves no purpose today: the content script does not run in iframes (`all_frames` is not set).
- [ ] **Low to medium, confirmed.** `canvas/canvas.js:61`: `art.title` (the saved page's `document.title`), `art.url` and `art.selector` go into `innerHTML` unescaped. A page can inject markup into the extension's Canvas page when the user or the agent saves a widget from it. The extension CSP blocks script, so this is fake UI and links, not key theft. The inline `onload` is blocked by the same CSP, so `initIframe` never runs.
- [ ] **Hardening only.** `options/options.js:141` and `:346`: `domain` is a hostname and `modelId` comes from the user's own settings, so a web page cannot put markup there. Still build these rows with `textContent`.
- [ ] **Medium, confirmed.** `scripts/fetch-vendor.sh`: the version is pinned but the download from `esm.run` has no hash check, only a search for one string. Whatever is served runs with the extension's full permissions and can read the stored API keys.

## Last results

| Date | Check | Result |
|------|-------|--------|
| 2026-12-21 | Secret patterns in tree and git history (3 commits) | None found |
| 2026-12-21 | Four leads from the quick pass | 3 confirmed, 1 hardening only (see above) |
| 2026-12-21 | Full audit with the skill | Not run yet |
