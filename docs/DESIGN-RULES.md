# Rex Desk design system rule (from Rex, 2026-12-15)

Use the project's existing tokens, components, and patterns. Don't recreate what exists or introduce a parallel styling system.

Pages, screens, panels and modals also follow [LAYOUT-RULES.md](LAYOUT-RULES.md) (Contextual Layout Before Page Creation).

## Context (fill in before building)
- Primary task: the one job this screen must make effortless
- User: role, environment, expertise, constraints
- First thing they should notice: primary element
- Brand character: three specific traits

### Rex Desk context
- Primary task: give work to AI agents and see what they are doing, in one chat per agent or group room, without leaving the app. Every screen should make it effortless to read an agent's reply and answer it, or to answer what Needs you.
- User: a solo developer or small team lead running AI agents on their own computers. Works on Windows or Mac and checks in from the phone; uses the app in English, Khmer or Korean. Technical, but does not want to manage tools, terminals or settings to get work done. Often has several agents busy at once and comes back after a break.
- First thing they should notice: the open chat and its message box. On other screens, the one item that needs the person now.
- Brand character, taken from the current UI:
  1. Native desktop app: system font (Segoe UI on Windows, the system font on Mac), title bar, flat compact sidebar; it should feel like the Claude, Codex and Grok desktop apps, not a web page.
  2. Quiet and chat first: neutral greys with one blue accent, plain-text replies, one big rounded message box, dark first with light mirroring it.
  3. Dense working tool: compact icon rows with tooltips instead of big text button lists, small type, sidebar space kept for agents and chats.

## Build one point of view
State your strongest visual decision before building: type, layout, density, or color. Everything else supports it. If the screen could belong to any SaaS product with a logo swap, it isn't specific enough.

## Prevent these known failure modes

### Visual defaults
- No blue-purple gradients, neon glow, blurred orbs, dot grids, or decorative blobs.
- No glassmorphism unless it communicates a real layer or state.
- No oversized radii or pill shapes applied to everything.
- Don't use one typeface with no contrast in scale, weight, or spacing.
- Don't spread one accent color across buttons, icons, links, borders, and backgrounds.

### Layout and hierarchy
- Don't default to hero, subtitle, two CTAs, screenshot, feature grid, testimonials, FAQ.
- Don't give every section equal weight or make every card identical.
- Establish one clear primary action per view and group related content deliberately.
- Keep navigation stable. Don't reorganize structure without a reason.
- Native full-bleed: sidebar and list rows, buttons and headers fill their container edge to edge on desktop and phone, like native apps. No side gutters around rows; only inner content padding. The sidebar is a flat panel flush with the window edges, one hairline from the chat, never a floating rounded card. A real exception says why in a `/* layout: ... */` comment.
- The chat and the side panel are flat panes too: they sit flush beside the sidebar with no gap, glow or margin between them, split by 1px hairlines, one surface color per pane. The chat's name is a plain header title, not a floating pill.
- Two badge types only: an accent count for unread and a red count for needs-you, both at the row's right edge. Never an amber or gray count badge.
- One place for each kind of button: navigation goes in the sidebar as labeled rows, chat actions in the chat header, input actions in the composer, and global alerts behind one bell. Nothing is icon-only except send, mic, +, close, back, "..." and the window controls. Targets are at least 32px on desktop and 44px on a phone.
- Button size and spacing: an icon button has a hit area of at least 32x32 with a 20px icon on desktop and 44x44 on a phone, measured on screen at the default text size. Buttons in a group sit 8px apart. A row is spread evenly or packed together, never one button stranded after dead space; only send at the composer's right end and close at a panel's right end may stand apart, with the input or the tabs filling the space before them. `test/button-size.test.js` measures it.

### Content
- Use real copy and realistic data lengths. No lorem ipsum.
- No invented metrics, testimonials, logos, or uptime claims.
- Don't stack label, sublabel, helper text, and hint saying the same thing.
- Use proper visible labels. Placeholder text is not a label.

### States and interaction
- Design empty, loading, error, success, disabled, and long-content states.
- Don't use modals for routine tasks or confirmations the user already committed to.
- Motion must explain state, direct attention, or reward interaction. No decorative bouncing, wiggling, or floating badges.
- Preserve user context. No full reloads that lose scroll position or input.

### Accessibility
- Meet contrast requirements in every theme, not just the default.
- Include landmarks, semantic structure, visible focus states, and correct ARIA only where native semantics aren't enough.
- Respect system font scaling and zoom. Don't lock type sizes.
- Ensure touch targets are large enough and errors are announced clearly.

### System and responsiveness
- Reuse components before creating new ones.
- Use the spacing scale consistently; no arbitrary one-off values.
- Test long headings, long names, narrow viewports, and translated text (en, km, ko) for overflow.
- Don't let generated code drift from the project's tokens.

## Review before finishing
Compare the result against every failure mode above. Then answer:
1. Which parts still look like generic AI output?
2. Which visual choices are decorative rather than functional?
3. Which states or accessibility requirements are missing?
4. What did you assume instead of checking in the project?

Revise once based on your answers. If a requirement conflicts with an existing pattern, flag the conflict rather than inventing a workaround.

## How the repo checks it
`test/design-rules.test.js` runs `scripts/design-check.mjs` on `ui/src` in every test run and in CI. It fails on new raw colors, gradients, glow, blur or glass, spacing and radius off the scale, fields with only a placeholder, type that ignores zoom, clickable elements without focus, translations far longer than their English, side gutters around list rows (a list scroller with side padding, a row with side margins, or the sidebar as a rounded or inset card; allowed with a `/* layout: ... */` comment), and a centered max-width column with auto side margins (from [LAYOUT-RULES.md](LAYOUT-RULES.md); allowed with a `/* layout: <what it constrains and why> */` comment on the line or just above). It reads `ui/src` and, for the layout and gutter rules, `public/*.css`. Each failure names its rule by file and line. Breaks that were there before the check are listed in `test/design-allowlist.json`; fix new code instead of adding to it.
Run it alone with `node scripts/design-check.mjs`.

CI also runs `scripts/review-check.mjs`: every commit of a push (or the pull request description) that changes `ui/src` needs a `Design review:` block with the 4 answers above, one per line under the heading, and a change to a page, screen, panel or modal also a `Layout review:` block with the 5 answers of [LAYOUT-RULES.md](LAYOUT-RULES.md). Without them the run fails and says what is missing.
