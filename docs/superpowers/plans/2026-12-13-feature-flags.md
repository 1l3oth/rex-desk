# Feature Flags and Plans as Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin switches features on and off per plan (and per user for testing) on the account server without a release, and adds new plans linked to Stripe prices; the app follows those switches, local first.

**Architecture:** The account server (rex-desk-api) keeps plans, flags, per-plan and per-user values and a change history in five new tables, resolves the flags for an account in one function, and serves them at `GET /v1/flags` (signed in) and `GET /flags` (signed out, Free values). The app keeps the last answer in a JSON file in its data root, loads it at start, refreshes it in the background and never waits on it; the page reads the values from the state snapshot and hides gated features.

**Tech Stack:** rex-desk-api: Cloudflare Worker, Hono, D1/Turso SQL, `node:test` flow tests. rex-desk: Node 24 server, React UI in `ui/`, classic page in `public/`, `node:test`.

**Spec:** Task L709 description (its points are copied into Goal and Global Constraints), plus the L708 note that storage limits and add-ons are per plan.

## Global Constraints

- Build starts after L708 (promo codes) is on master of rex-desk-api and on dev of rex-desk; rebase on it first. L708 changes `billing.ts`, `index.ts`, `admin-ui.ts` and adds a migration, so take the next free migration number then.
- rex-desk-api has no dev branch: work in a worktree `D:/dev/products/rex-desk-api-work/worktrees/l709` on `temp/rex/L709/feature-flags` from master. rex-desk work stays in this clone.
- The app never waits on flags: no request, start-up step or render awaits the flags fetch.
- Offline or never fetched: the app uses the last saved values; a key it has never received counts as on.
- A flag's value for an account, strongest first: per-user value, then "everyone on/off", then the account's plan value, then the flag's default.
- Plans are rows, not code. The stored plan id `cloud` stays the id of today's paid plan (shown as "Plus") so no account row changes. `free` is the default plan.
- Admin only (`ownerOr`), same-origin POSTs, every change writes one history row with the admin's email, time, what changed, before and after.
- Generic names on every screen: plans "Free" and "Plus", flags named by what they do ("Voice", "Phone access"). No company, product or person names.
- App text a person sees goes through `t()` with Khmer and Korean. Admin pages are English like the existing admin.
- No real payments; Stripe price ids are only typed in, never charged in tests.

## Review Focus

- An admin turns a flag off while the app is offline: the app keeps the old values until it is back online, then follows within one refresh (test in Task 4).
- The flags server is slow or hangs: the app starts and every page loads at normal speed (test in Task 4: a fetch that never settles).
- A plan is deleted while accounts are on it: those accounts fall back to the default plan's values, not an error (test in Task 1).
- A per-user test value is set for an email with no account: the admin sees a plain error, nothing is saved (test in Task 3).
- A Stripe price id is linked to two plans: saving is refused (test in Task 3), so a webhook never picks a plan at random.

---

### Task 1: Server tables and flag resolution (rex-desk-api)

**Files:**
- Create: `migrations/00NN_flags.sql` (NN = next free number after L708)
- Create: `src/flags.ts`
- Test: `test/flow.test.mjs` (new `describe('flags')` block)

**Interfaces:**
- Produces tables:
  - `plan_def(id TEXT PRIMARY KEY, name TEXT, paid INTEGER, is_default INTEGER, stripe_month TEXT, stripe_year TEXT, file_mb INTEGER, db_mb INTEGER, packs INTEGER, sort INTEGER, updated_at TEXT)`; seeded `('free','Free',0,1,NULL,NULL,0,0,0,0)` and `('cloud','Plus',1,0,NULL,NULL,NULL,NULL,1,1)`. NULL Stripe ids and sizes on `cloud` mean "use today's env values" (`STRIPE_PRICE_MONTH`/`YEAR`, `PLAN_FILE_MB`, `PLAN_DB_MB`) so the live plan keeps working. `packs` = storage add-on allowed.
  - `flag(key TEXT PRIMARY KEY, label TEXT, about TEXT, everyone TEXT CHECK(everyone IN ('on','off','plan')), default_on INTEGER, updated_at TEXT)`; seeded `voice` "Voice" and `phone` "Phone access", both `everyone='plan'`, `default_on=1`.
  - `flag_plan(flag_key, plan_id, on INTEGER, PRIMARY KEY(flag_key, plan_id))`
  - `flag_user(flag_key, user_id, on INTEGER, PRIMARY KEY(flag_key, user_id))`
  - `flag_history(id INTEGER PRIMARY KEY, at TEXT, admin TEXT, target TEXT, before TEXT, after TEXT)`
- Produces in `src/flags.ts`:
  - `planDefs(env): Promise<PlanDef[]>` (sorted by `sort`)
  - `planDefOf(env, planId: string): Promise<PlanDef>` (unknown or deleted id returns the default plan)
  - `flagsFor(env, userId: string | null, planId: string): Promise<Record<string, boolean>>`

- [ ] **Step 1: Write failing tests:** seeded `flagsFor(null,'free')` is `{voice:true, phone:true}`; with `flag_plan(voice,free,0)` Free gets `voice:false` and `cloud` gets `voice:true`; `flag_user(voice,u1,1)` makes `voice:true` for u1 on Free; `everyone='off'` makes it false for Free and Plus but a `flag_user` on still wins; `planDefOf('gone')` returns `free`.
- [ ] **Step 2: Run** `node --test --test-name-pattern flags test/flow.test.mjs`; expect FAIL (no tables).
- [ ] **Step 3: Write the migration and `src/flags.ts`.** One SQL read per table; resolve in code in the order from Global Constraints.
- [ ] **Step 4: Run** the same command; expect PASS.
- [ ] **Step 5: Commit** `migrations/00NN_flags.sql src/flags.ts test/flow.test.mjs`.

### Task 2: Billing reads plans from the table

**Files:**
- Modify: `src/billing.ts` (`CLOUD_PLANS`, `limitsOf`, `applySubscription`, `checkoutUrl`)
- Modify: `src/index.ts` (`/v1/billing/checkout` takes optional `plan`)
- Test: `test/flow.test.mjs`

**Interfaces:**
- Consumes: `planDefs`, `planDefOf` from Task 1.
- Produces: `isPaidPlan(env, planId): Promise<boolean>` replacing `CLOUD_PLANS.has`; `planForPrice(env, priceId): Promise<string | null>`; `checkoutUrl(env, user, offer, back, planId = 'cloud')`.

- [ ] **Step 1: Write failing tests:** a new plan row `('team','Team',1,0,'price_team_m','price_team_y',4096,512,1,2)` and a Stripe event with `price_team_m` gives `/v1/me` `plan:'team'`, `space.paid:true`, files limit 4096 MB; an event with today's `STRIPE_PRICE_MONTH` still gives `plan:'cloud'`; the existing billing tests stay green.
- [ ] **Step 2: Run** `node --test --test-name-pattern "billing|flags" test/flow.test.mjs`; expect the new ones FAIL.
- [ ] **Step 3: Implement.** Limits come from the plan row (`file_mb`, `db_mb`; packs only when `packs=1`). Keep L708's prices and promo logic untouched apart from the price-to-plan lookup.
- [ ] **Step 4: Run** the same; expect PASS.
- [ ] **Step 5: Commit** the three files.

### Task 3: Flags API and admin page with history

**Files:**
- Modify: `src/index.ts` (routes), `src/admin-ui.ts` (`featuresPage`, nav entry "Features"), `src/flags.ts` (writes)
- Test: `test/flow.test.mjs`

**Interfaces:**
- Consumes: Task 1 tables and `flagsFor`, Task 2 `planDefs`.
- Produces routes:
  - `GET /v1/flags` (bearer) returns `{flags: Record<string, boolean>, plan: {id, name, paid}, at: string}`
  - `GET /flags` (no auth) returns the same for the default plan, `Cache-Control: max-age=60`
  - `GET /admin/features`; `POST /admin/features` with `action` one of `set-everyone`, `set-plan`, `set-user`, `clear-user`, `add-flag`, `save-plan`, `add-plan`, `delete-plan`
- Produces in `src/flags.ts`: `changeFlags(env, admin: string, action: string, form: Record<string,string>): Promise<{ok: true} | {error: string}>`, writing the change and its `flag_history` row in one `batch`.

- [ ] **Step 1: Write failing tests:** `/v1/flags` for a Free user after `set-plan voice free off` returns `voice:false`, for a Plus user `voice:true`; `GET /flags` works without a token; the admin page lists both flags, both plans and the history row "one@example.com, voice, Free: on to off"; a non-admin gets 403; a cross-origin POST is refused; `set-user` with an unknown email shows "No account with that email" and saves nothing; `save-plan` with a price id already on another plan is refused; `delete-plan` on the default plan is refused.
- [ ] **Step 2: Run** `node --test --test-name-pattern "flags|features" test/flow.test.mjs`; expect FAIL.
- [ ] **Step 3: Implement.** Page, following `plansPage`: a Features table (one row per flag: name, an "Everyone" choice On / Off / By plan, then one switch per plan column); a Test users list (email, flag, on/off, remove); a Plans table (name, paid, monthly and yearly Stripe price id, storage MB, database MB, storage add-on allowed, save, delete) with an Add plan row; a History list (newest 100: when, who, what, before, after). Each switch is a small form posting `action`, so it works without client script.
- [ ] **Step 4: Run** the same; expect PASS. Then the whole file once: `node --test test/flow.test.mjs`.
- [ ] **Step 5: Commit** the files.

### Task 4: App keeps flags local first (rex-desk)

**Files:**
- Create: `src/feature-flags.js`
- Modify: `src/rexdesk-account.js` (`accountFlags(token, options)`, `publicFlags(options)`), `src/server.js` (start-up, tick, after sign-in, sign-out and `billing-paid`, state snapshot field `flags`), `docs/MAP.md`
- Test: `test/feature-flags.test.js`

**Interfaces:**
- Consumes: Task 3 `GET /v1/flags`, `GET /flags`.
- Produces: `class FeatureFlags { constructor({file, fetchFlags}); values(): Record<string, boolean>; on(key: string): boolean; refresh(): Promise<void>; onChange(fn) }`. `file` is `<data root>/feature-flags.json` (exists before any sign-in). `refresh` never throws; it saves `{flags, plan, at}` only on a good answer and calls `onChange` only when values differ. The server calls `refresh()` without `await` at start, every 15 minutes, after sign-in, sign-out and `billing-paid`, and puts `values()` in the state snapshot.

- [ ] **Step 1: Write failing tests** with the fake account service from `test/rexdesk-account.test.js`: a saved file `{voice:false}` and a fetch that never settles, the state route answers within 500 ms with `flags.voice === false`; a good answer `{voice:true}` updates the file and the snapshot; a failed fetch keeps the old values; `on('never-seen')` is true; signed in calls `/v1/flags` with the bearer, signed out calls `/flags`.
- [ ] **Step 2: Run** `npm run test:one -- test/feature-flags.test.js`; expect FAIL.
- [ ] **Step 3: Implement** and add the `docs/MAP.md` line.
- [ ] **Step 4: Run** it plus `test/rexdesk-account.test.js` and `test/map.test.js`; expect PASS.
- [ ] **Step 5: Commit** the files by name.

### Task 5: The page hides gated features

**Files:**
- Create: `ui/src/lib/flags.ts` (`useFlag(key: string): boolean`, true when the snapshot has no value)
- Modify: `ui/src/lib/types.ts` (`flags?: Record<string, boolean>` on the snapshot), `ui/src/components/chat/head.tsx` (Read aloud and Voice mode behind `voice`, Open on phone behind `phone`), the matching classic menu items in `public/` behind a `flagOn(key)` helper, `public/app` (build)
- Test: the existing chat-head UI test file, extended

- [ ] **Step 1: Write failing tests:** with `flags.voice=false` the chat "..." menu has no Read aloud and no Voice mode; with `flags.phone=false` no Open on phone; with no `flags` all three show.
- [ ] **Step 2: Run** that test file; expect FAIL.
- [ ] **Step 3: Implement**, then `npm run build:ui`.
- [ ] **Step 4: Run** the test file; expect PASS.
- [ ] **Step 5: Commit** the files by name, `public/app` included.

### Task 6: Proof recording

- [ ] Post in Big Room before starting servers and browsers.
- [ ] Start a local rex-desk-api (`wrangler dev`, test migrations) and two test copies of Rex Desk on spare ports with `REX_DATA_DIR` test folders and `REX_DESK_API` pointing at it: one signed in as a Free test account, one as a test account given Plus through the admin.
- [ ] Record: admin Features page, switch Voice off for Free; the Free copy's chat menu loses Voice after one refresh (short test refresh interval); the Plus copy still shows it; the History row shows the change. Share it as evidence.
- [ ] Stop each process by its own id when done. No release or deploy until Rex says ship.
