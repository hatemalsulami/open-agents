# Contributing

Thanks for looking. The project is early, so the most useful help is concrete.

## Report what broke

Try it on your own sites and open an issue with:

- what you asked for, in your words
- what happened, and what you expected
- your Chrome version and which AI you used (Claude Code through the connector, a cloud API, on-device)

The build log helps a lot (Settings → Build log → Export). **Read it before you attach it:** it holds the text of your requests and the names of the sites you used. It does not hold page contents, but remove anything you would not post in public.

## Send a change

1. `npm install`, then `npm test`. It builds and runs the unit tests; there is no linter.
2. `dist/` is committed. If you change anything under `src/`, run `npm run build` and commit the result.
3. Keep UI, logic and data in separate modules, and keep TypeScript strict.
4. Every string a person sees goes in `ui/i18n.js`, in English and Arabic. Use CSS logical properties so right-to-left works.
5. Say in the pull request what you ran and what you did not. "Not tried on a real site" is a fine thing to write.

## What will not be merged

- Anything that weakens the safety model: typing into password fields, skipping Allow for a script, acting on a site without the person's yes, giving an app network access.
- Using a site's signed-in web session as a model API.
- New dependencies without a reason stated in the pull request. The extension has none at run time, and the connector has none at all.
- Telemetry or a call to any server the person did not choose.

## Sources for a site

A source (adapter) is data, not code: read-only, https-only, confined to its site. If you add a built-in one, say when and how you verified it against the live site. Sites change, and an unverified source is marked as such in the README.
