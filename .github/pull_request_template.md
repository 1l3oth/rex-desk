## What changes

<!-- One or two sentences a non-developer can follow. -->

## Why

<!-- The problem or request this answers. Link the issue if there is one. -->

## How I tested it

- [ ] `npm test`
- [ ] `npm run test:browser` (for anything a person sees or clicks)
- [ ] Tried it in the running app (`npm start`, http://127.0.0.1:4318)

## Screenshots

<!-- Before and after, for UI changes. -->

## Design review (UI changes)

<!-- docs/DESIGN-RULES.md. One line each. `node scripts/design-check.mjs` must pass. CI fails a ui/src change without these answers. -->

Design review:

1. What still looks like generic AI output?
2. Which visual choices are decorative rather than functional?
3. Which states or accessibility requirements are missing?
4. What did you assume instead of checking in the project?

## Layout review (page, screen, panel or modal changes)

<!-- docs/LAYOUT-RULES.md. One line each. Needed when a page, screen, panel or modal changes. -->

Layout review:

1. Which existing page did you use as the layout reference?
2. What determines this page's width?
3. Which existing components and tokens did you reuse?
4. If you used a centered column, what content constraint justifies it?
5. Does this page look like it belongs beside its neighbors?

## Checklist

- [ ] No secrets, `.local/` files, tracker data, or personal paths in the diff
- [ ] README, PRODUCT.md, or DESIGN.md updated when behavior or the UI changed
- [ ] Commits are authored by your own Git identity, without AI co-author lines
