# Copilot instructions

Read [CLAUDE.md](../CLAUDE.md). It holds the instructions for every AI.

**Design:** every UI change follows [docs/DESIGN-RULES.md](../docs/DESIGN-RULES.md), the one source of truth for how any screen looks. `node scripts/design-check.mjs` (also in `npm test`) must pass: fix the code, never grow `test/design-allowlist.json`. A UI commit ends with a `Design review:` block answering the 4 review questions in one line each.
