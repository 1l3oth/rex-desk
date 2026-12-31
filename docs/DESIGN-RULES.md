# What the design check looks at

How things look stands in one place: [DESIGN.md](../DESIGN.md). Read that first. This page only says what is checked and what a commit must say.

## The rules `node scripts/design-check.mjs` names

It reads `ui/src` in every test run and in CI (`test/design-rules.test.js`). Each message names the line of the rule below. It says the part or the name to use instead. Old breaks stand in `test/design-allowlist.json`: repair new code, never add to that list.
For new lines it also gives advice, which holds nothing back: glass by hand, a movement without a word on Calm, a button without a word or under 32 px, text under 12 px.

- Don't let generated code drift from the project's tokens. A colour is always a name: `var(--ink)`, `var(--accent)`; the ready parts have them already.
- No blue-purple gradients, neon glow, blurred orbs, dot grids, or decorative blobs. Glass comes only from the parts of `ui/src/design/` and the names of the app.
- Use the spacing scale consistently; no arbitrary one-off values.
- No oversized radii or pill shapes applied to everything.
- Use proper visible labels. Placeholder text is not a label.
- Respect system font scaling and zoom. Don't lock type sizes.
- Include landmarks, semantic structure, visible focus states, and correct ARIA only where native semantics aren't enough.
- Test long headings, long names, narrow viewports, and translated text (en, km, ko) for overflow.

## Review before finishing

A commit that changes `ui/src` ends with a `Design review:` block, one line for each answer. A page, screen, panel or modal needs the `Layout review:` block of [LAYOUT-RULES.md](LAYOUT-RULES.md) too. `scripts/review-check.mjs` looks for both in CI. A commit that is pushed already is answered by a later commit of the same push that names its hash (7 signs or more) and has the whole block; it counts nowhere else.

1. Which parts still look like generic AI output?
2. Which visual choices are decorative rather than functional?
3. Which states or accessibility requirements are missing?
4. What did you assume instead of checking in the project?
