# AGENTS.md

Read [CLAUDE.md](CLAUDE.md). It holds the instructions for every AI. To find the code behind something on screen, start at [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md).

**Design:** every UI change follows [docs/DESIGN-RULES.md](docs/DESIGN-RULES.md), the one source of truth for how any screen looks. `node scripts/design-check.mjs` (also in `npm test`) must pass: fix the code, never grow `test/design-allowlist.json`. A UI commit ends with a `Design review:` block answering the 4 review questions in one line each. Any page, screen, panel or modal change also follows [docs/LAYOUT-RULES.md](docs/LAYOUT-RULES.md): look at the app shell and the nearest sibling page first, never center a page in a max-width column without a `/* layout: <reason> */` comment, and answer its 5 acceptance questions in a `Layout review:` block of the commit or pull request text.
