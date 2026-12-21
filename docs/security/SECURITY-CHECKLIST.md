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

## Open leads (found in a first quick pass on 2026-12-21, not yet verified)

- [ ] `content/customizer.js:77`: the `message` listener has no origin check, and `selector` goes into a CSS string. Any frame can send it on any page.
- [ ] `canvas/canvas.js:61`: `art.title`, `art.url` and `art.selector` go into `innerHTML` unescaped. The inline `onload` is also blocked by the extension CSP.
- [ ] `options/options.js:141` and `:346`: `domain` and `modelId` go into `innerHTML` unescaped.
- [ ] `scripts/fetch-vendor.sh`: confirm the download from `esm.run` is hash-checked.

## Last results

| Date | Check | Result |
|------|-------|--------|
| 2026-12-21 | Secret patterns in tree and git history (3 commits) | None found |
| 2026-12-21 | Full audit with the skill | Not run yet |
