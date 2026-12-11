# Floating chat header (L670 part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every chat (agent chat and group chat, desktop and phone) gets the approved Variant C header: a floating glass header over one centered message column that scrolls under it, with an activity badge, a plan bar whose hover shows the last steps, Stop only while working, the side panel toggle, and a grouped "..." menu.

**Architecture:** A new `ChatHead` component (`ui/src/components/chat/head.tsx`) replaces `StageHead` only for chats; `Stage` gets a `float` prop that lays the head and the composer over the feed instead of above and below it. The head reads live data that already exists: `run.activity` (badge), the agent's task playbook through `taskTrackView` (plan bar), and the chat's tool steps (trail). No server change.

**Tech Stack:** React 18 + TypeScript in `ui/src`, classic CSS in `public/chat.css`, Playwright browser tests with `createApp` in `test/`.

**Spec:** Mockup `D:\Rex Desk\artifacts\f3b6090e-5bda-4ee1-bb8c-b2ee456b393c\juice\chat-float2.html` (Variant C, with Variant B's trail on plan bar hover) and task L670 text. Manager note: the input, settings chip and context ring are L671; this card stays out of `ui/src/components/chat/composer.tsx`.

## Global Constraints

- Truly React, no iframes. Icons people already know (pencil = editing, magnifier = reading/searching, flask = testing, terminal = command, phone = voice mode).
- Every visible string goes through `t()` and has Khmer in `public/i18n/km.json`. No em dashes, no emoji.
- No features dropped: Continue in Claude app, Move to chat, Terminal, Close run, Voice engine and language, End meeting, Away mode, room members and Info all stay reachable.
- Native desktop feel: system font, compact, flat glass; unslop polish mode audit before review.
- A new `src/*.js` or UI file gets its `docs/MAP.md` line; `test/map.test.js` must pass.
- Tests force an English locale (`--import file:///D:/tmp/l663/en.mjs`) and run single files with `REX_DESK_EXE`/`REX_DESK_VERSION` unset after `npm run build:ui`.

## Review Focus

- No task for the agent, or a task with no playbook: no plan bar, no empty row; hover on the name line still shows the trail while it works.
- Very long agent or room name at 375 px: the name ellipsizes, Stop, side toggle and "..." never wrap or hide.
- Chat in its own window (detached, `useBarSlot`): the head still draws in the slim window bar and keeps every item.
- Opening the "..." menu by hover then moving the pointer into the menu must not close it; tap on a phone opens it and a second tap or Escape closes it.
- Scrolling: the header hides on scroll up, comes back on scroll down, at the top and at the end; it never hides while the menu is open or keyboard focus is inside it.

---

### Task 1: Head data helpers

**Files:**
- Create: `ui/src/lib/chat-head.ts`
- Test: `test/chat-head.test.js` (unit part, imports the built helper through `test/ui-source.js` like other source tests, or tests pure functions copied through esbuild as existing UI unit tests do)

**Interfaces:**
- Produces:
  - `badgeOf(activity?: { verb?: string }): 'edit' | 'search' | 'test' | 'command' | 'think' | ''` maps `Writing`->edit, `Reading`->search, `Testing`->test, `Running a command`/`Waiting for a command`->command, any other verb while working->think, none->''.
  - `planOf(snap: Snapshot, run: Run, agent?: Agent): { at: number; of: number; steps: TrackView['steps'] } | null` finds the agent's current task (`run.taskId`, else the agent's in-progress task in `snap.tasks`), builds `taskTrackView`, returns null when `known` is false or there are no steps. `at` is 1-based.
  - `trailOf(rows: Row[], n = 5): { kind: ReturnType<typeof badgeOf>; text: string; current: boolean }[]` last n tool steps, oldest first, text from `ui/src/lib/tool-line.ts`; the last one is `current` only while working.

- [ ] Step 1: Write failing tests: `badgeOf({verb:'Writing'})==='edit'`, `badgeOf({verb:'Waiting for a command'})==='command'`, `badgeOf(undefined)===''`; `planOf` with a 7-step playbook at step 3 returns `{at:3, of:7}`; with no task returns null; `trailOf` on 8 tool rows returns 5, oldest first.
- [ ] Step 2: Run `npm run test:one -- test/chat-head.test.js`, expect FAIL (module missing).
- [ ] Step 3: Implement the three functions.
- [ ] Step 4: Run again, expect PASS.
- [ ] Step 5: Commit (named files only).

### Task 2: ChatHead component and float layout

**Files:**
- Create: `ui/src/components/chat/head.tsx`
- Modify: `ui/src/classic/stage.tsx` (add `float?: boolean` and `head?: React.ReactNode` to `StageProps`; when `float`, render `head` instead of `StageHead`, add class `float` to `.stage-main`, keep `useBarSlot` portal for detached windows)
- Modify: `public/chat.css` (float layout and glass head, desktop and `max-width:760px` phone rules)
- Test: `test/chat-head.test.js` (browser part)

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces: `ChatHead(props: { name: string; avatar: React.ReactNode; badge: ReturnType<typeof badgeOf>; badgeText: string; sub?: string; plan: ReturnType<typeof planOf>; trail: ReturnType<typeof trailOf>; working: boolean; onStop?: () => void; onProfile?: () => void; menu: MenuGroup[]; extra?: React.ReactNode })` and `type MenuGroup = { title: string; items: { id: string; label: string; icon: React.ReactNode; on?: boolean; run: () => void }[] }`.

Layout values from the mockup: left glass pill (avatar 30 px, badge 16 px at right -4 / bottom -3, name 13 px/600, plan bar 7 segments of 14x3 px, gap 3, label "3 of 7" 10.5 px tabular); right group: red Stop pill 34 px, then a glass pill with side panel toggle and "..." (28 px icon buttons). Feed fills the whole stage; `.feed-inner` is one centered column (`max-width: 760px`) with top padding = head height and bottom padding = composer height (measured with a ResizeObserver, written to `--head-h` and `--foot-h` on `.stage-main`). The rail toggle and the phone back button stay at the left, outside the pill.

Behaviour:
- Clicking the avatar or name opens the profile (`openProfile`), as today.
- Hovering the plan bar (or the sub line when there is no plan) shows the trail popover: up to 5 square step icons, current one glowing, each with its text as tooltip; focusable for keyboard.
- Stop renders only when `working`.
- Header hides (translateY up, 180 ms) on scroll up by more than 8 px, shows on scroll down, within 40 px of top or end, while the menu is open, or while focus is inside it. Respect `prefers-reduced-motion` (no slide, no badge wiggle).

- [ ] Step 1: Write the failing browser test `the chat head floats with badge, plan bar, trail, Stop and menu` at 1280x800 and 390x844: seed a working run with `activity: {verb:'Writing'}`, a task on a 7-step playbook at step 3, and 6 tool steps; assert `.chat-head .badge[data-kind="edit"]`, `.plan-label` text `3 of 7`, hover plan bar shows 5 `.trail-step`, `Stop` visible; set run finished and assert no Stop; feed `scrollHeight > clientHeight` and first message top is under the head (feed starts at stage top); scroll up 300 px and assert head has `hidden-up`, scroll down and it is gone; long name at 390 px does not push the "..." button off screen.
- [ ] Step 2: Run it, expect FAIL.
- [ ] Step 3: Build `ChatHead`, the `float` path in `Stage`, the CSS, and the hide-on-scroll hook `useHeadHide(feed: RefObject<HTMLDivElement>, pinned: boolean): boolean` in `head.tsx`.
- [ ] Step 4: `npm run build:ui`, run the test, expect PASS.
- [ ] Step 5: Commit.

### Task 3: The "..." menu

**Files:**
- Modify: `ui/src/components/chat/head.tsx` (`HeadMenu({ groups }: { groups: MenuGroup[] })`)
- Modify: `ui/src/components/chat/page.tsx` (remove `HeadMore` and the old head buttons; build the groups)
- Test: `test/chat-head.test.js`

Groups for an agent chat: **Chat**: Hand off, Add someone, Open in its own window (hidden in a detached window, where Bring back stays as today), then Continue in Claude app when `AppControl` applies; **Voice**: Read aloud (checked when on), Voice mode (phone icon), Voice engine and language. Non-agent runs keep Move to chat, Terminal and Close run in the menu's Chat group; Stop stays the pill.

Behaviour: on a pointer that can hover, it opens 250 ms after the pointer enters the button and closes 200 ms after it leaves both button and menu; click also toggles; on touch it opens on tap only. `role="menu"`, items `role="menuitem"`, arrow keys move, Escape closes and returns focus to the button.

- [ ] Step 1: Failing test: hover the "..." 400 ms, menu shows groups `Chat` and `Voice` with the five spec items in order; move into the menu, still open; Escape closes; at 390x844 with touch, tap opens; clicking Voice mode opens the voice mode screen; clicking Hand off shows the hand off confirm.
- [ ] Step 2: Run, expect FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Build and run, expect PASS; also run `test/main-agent-side.test.js`, `test/stuck-steps.test.js`, `test/composer-ai-per-chat.test.js` (they touch the old head) and fix selectors that moved.
- [ ] Step 5: Commit.

### Task 4: Group chats

**Files:**
- Modify: `ui/src/components/rooms/room.tsx` (pass `float` and a `ChatHead`)
- Test: `test/chat-head.test.js`, plus existing `test/rooms.test.js`, `test/room-delete-ui.test.js`

Room head: avatar = up to 3 stacked member avatars (existing `Av`), name, sub line `N agents` plus who is replying; badge from the first working member's run activity; no plan bar; Stop shows while any member works and stops them all (per-member Stop buttons in the feed stay). Menu **Chat**: Add someone (opens the existing add-agent picker), Open in its own window, End meeting, Away mode / Away mode on - Stop; no Voice group (rooms have no read aloud). The members chip row stays, drawn as a slim glass strip under the head.

- [ ] Step 1: Failing test: a room with 2 members, one replying: head shows 2 stacked avatars, Stop visible, menu has Add someone, Open in its own window, End meeting, Away mode.
- [ ] Step 2: Run, expect FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Build, run the three room tests, expect PASS.
- [ ] Step 5: Commit.

### Task 5: Text, map, polish and real check

**Files:**
- Modify: `public/i18n/km.json` (new strings: `3 of 7` pattern, `Read aloud`, `Voice mode`, `Add someone`, `Open in its own window`, step trail labels, `Chat`, `Voice`), built from HEAD plus only these keys
- Modify: `docs/MAP.md` (line for `ui/src/components/chat/head.tsx` and `ui/src/lib/chat-head.ts` under Page and chat)

- [ ] Step 1: `node scripts/i18n-keys.mjs` reports no missing Khmer; `npm run test:one -- test/map.test.js` passes.
- [ ] Step 2: Unslop polish audit of the head and menu (signs list, pass order), fix findings.
- [ ] Step 3: Screenshots on the real desktop app build and at 390x844 and 375x667 (light and dark), agent chat, Rex Agent chat, group chat, detached window; share as evidence.
- [ ] Step 4: `npx eslint` on changed files; commit.
