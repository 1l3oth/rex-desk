# Liquid glass and coyote time on the floating chat

**Goal:** every floating piece of the chat (head pills, message box, settings popup, context popup, the ... menu, plan trail, island) wears one real glass material again, and nothing revealed on hover vanishes the instant the pointer slips off.

**Why it lost the glass:** each piece set its own look. The ... menu and plan trail are solid (`--ch-solid`), the pills are 84% opaque, the popups and island 92%, and the classic "glass" slider (`--g`) is ignored by the new look. No edge light, no sheen.

**Why hovers vanish:** the plan trail closes on the first `pointerleave` (no grace), and the 12px gap between trigger and popup counts as "left". CSS reveals (message unsend, who-sent, pin buttons, sidebar + and ...) drop to 0 at once.

## Global constraints
- Plain CSS in `ui/src`, React UI only; classic look untouched.
- Works in every skin, light and dark, and follows the glass slider (`--g`, default .72).
- Text contrast 4.5:1 or more over busy content: tint never goes below a floor, so the box behind text stays readable.
- `prefers-reduced-transparency` and no `backdrop-filter` support: solid fallback. `prefers-reduced-motion`: no scale, fade only.
- Native, not gaudy (unslop audit before review). Every new visible string through `t()` with Khmer (none expected).
- `docs/MAP.md` lists any new file.

## Task 1: one glass material
**Files:** create `ui/src/styles/glass.css` (imported in `ui/src/main.tsx`); modify `ui/src/components/chat/head.css`, `ui/src/styles/composer-float.css`, `ui/src/styles/island.css`, `ui/src/styles/tokens.css`.
- Tokens in `tokens.css` (light and dark): `--lg-tint` (surface mixed with transparent, opacity `max(.62, var(--g))`-style floor), `--lg-blur: blur(28px) saturate(180%)`, `--lg-edge` (1px inner top highlight plus a hairline inner ring), `--lg-sheen` (soft top-left white gradient, 18% light, 7% dark), `--lg-lift` (two-layer soft shadow).
- One selector list in `glass.css` applies the material: `.ch-pill`, head round buttons, `.ch-stop` (keeps its red tint over the glass), members pill, `.ch-trail`, `.ch-menu`, `.float-box`, `.set-pop`, `.ctx-panel`, `.island`, `.wk-pop`. Each file drops its own background/blur/shadow lines for these.
- Motion: popups (`.ch-trail`, `.ch-menu`, `.float-pop`, `.wk-pop`) open with fade + scale .96 to 1 from their anchor side (`transform-origin`), spring curve `var(--spring)`, 180 ms. The message box height change eases.
- Test `test/glass.test.js` (headless page, light and dark): for each piece, computed `backdrop-filter` contains `blur(28px)`, background alpha is between .55 and .9, `box-shadow` contains `inset`; with `prefers-reduced-transparency: reduce` the alpha is 1. Contrast check: ink over the tint blended on pure black and pure white backgrounds is 4.5:1 or more.

## Task 2: coyote time
**Files:** create `ui/src/lib/hover-grace.ts`; modify `ui/src/components/chat/head.tsx`, `ui/src/styles/chat.css`, `ui/src/styles/sidebar.css`, `ui/src/components/chat/head.css`.
- `useHoverGrace({ openDelay = 60, closeDelay = 250 }): { open: boolean; setOpen(v: boolean): void; hover: { onPointerEnter; onPointerLeave } }`, mouse only (touch keeps tap), clears its timer on unmount. Used by the plan trail (`PlanTrail`) and `HeadMenu` (replaces its own `later`; open wait goes 250 to 60 ms so it no longer feels jumpy).
- Hover bridge: `.ch-trail::before` and `.ch-menu::before` fill the gap between trigger and popup, so travelling across it never counts as leaving.
- CSS reveals get a hide delay: base `transition: opacity .15s ease .25s`, hovered state `transition-delay: 0s` for `.unsend`, `.msg.mine .who`, `.cpin`, `.sb-add`, `.sb-more .more-btn`, and any chip text found revealed on hover in the composer.
- Test in `test/chat-head-ui.test.js`: hover ... , move pointer off, after 120 ms the menu is still there, after 500 ms it is gone; same for the plan trail; moving straight from plan bar to the trail through the gap keeps it open. CSS check: `.unsend` hide transition-delay is 0.25s.

## Review focus
1. A popup over a very bright or very busy chat (sakura, waterfest) where text gets hard to read: floor tint must hold 4.5:1.
2. Glass slider at 0% or 100%: still readable at 100, solid at 0.
3. Pointer leaving and re-entering within the grace: no flicker, no reopen animation.
4. Touch and keyboard: tap still toggles, Escape closes at once (no grace), focus-out closes.
5. Phone: bottom-sheet popups keep their layout with the new material.

## Proof
Unit and UI tests above, then a real desktop build on the test port: screenshots in 3 skins, light and dark, over busy content, a recording of a slip-off hover, and phone shots, shared on the task.
