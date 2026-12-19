# OpenAgent

Read `ROADMAP.md` first, including Goal, Status and How we work.

The goal, in one line: a person creates a new app on the fly, inside Chrome,
on top of the sites they are signed in to. Sources, the agent, the connector
and the panel all exist to serve that. Work that does not move a person
closer to building their own app waits.

- Build and test: `npm test` (builds, then runs the unit tests). No linter.
- `dist/` is committed: rebuild before committing a change under `src/`.
- Live checks run in the author's test Chrome; see How we work in the roadmap.
