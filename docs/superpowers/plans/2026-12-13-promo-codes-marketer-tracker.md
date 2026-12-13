# Promo codes, marketer tracker and new Plus price: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marketers bring in subscribers with their own Stripe promo code; the owner sees who brought whom, what they paid, the commission owed, marks it paid and exports it. Rex Desk Plus moves to its new launch price; old subscribers keep theirs.

**Architecture:** Stripe stays the record of money. rex-desk-api keeps only who owns which code, which subscription came from which code, and payouts. The tracker page reads paid invoices and refunds live from Stripe for referred subscriptions only. The app and the website show the three prices from one offer the API sends.

**Tech Stack:** rex-desk-api (Hono on Cloudflare Workers, libsql store, server-rendered admin pages, node:test). rex-desk app (React `ui/`, `t()` with km and ko). rex-desk-site (Astro, en/km).

**Spec:** task L708 description plus the "LOCKED by Rex on 2026-12-13" comment (it replaces every earlier price note).

## Prices (locked)

| | Full (crossed out) | Launch (own Stripe price, kept while subscribed) | With a promo code (15% off launch, first 12 months) |
|---|---|---|---|
| Monthly | $6.99 | $4.89 | $4.16, then $4.89 |
| Yearly | $69 | $48 | $40.80, then $48 |
| Old subscribers | | keep $2.99 / $24 | |

- Commission: 20% default per marketer, editable; first 12 months of each referred subscription only; on money received (paid minus tax), refunds taken back.
- The $1 / $10 storage add-on is on the same subscription, so the promo code discount and the commission cover it too.
- No discount stacking needed: launch is a price, the code is the only coupon.

## Global Constraints

- Admin pages need `isAdmin` (ADMIN_EMAILS + verified email). Tracker reads only Stripe subscription and billing data, never a customer's files or database.
- Never make a real payment. Proof runs in Stripe test mode (test key fetched from Rex's signed-in Stripe dashboard into `.env.stripe-test`); fallback: a 100% off live code, deactivated and its coupon deleted after.
- Old prices are never deleted or deactivated.
- No live deploy, no `stripe-setup.mjs` run on live, no app release until Rex says ship.
- Branches: api `temp/rex/L708/promo-codes` in `D:\dev\products\rex-desk-api-work\worktrees\l708` (from master; the api has no dev branch). App work in this clone. Site on top of `l500-pricing-plus` (pricing section is not on master yet).
- App text through `t()` with km and ko. New app src files get a docs/MAP.md line. No Claude co-author lines.
- Shipped screens hold no Rex personal data (no company names, no "Rex").

## Review Focus

1. A legacy $2.99 subscriber's webhook after the price change must still read as Plus (not drop to free). Test in Task 2.
2. A subscription with a code that is not a marketer's (or a deactivated code) must not crash the webhook or create a referral. Test in Task 3.
3. A refund after a payout makes the balance negative; it must show as owed back and carry, not reset to 0. Test in Task 4.
4. Invoices after month 12 earn nothing, even if the code discount were still on. Test in Task 4.
5. Double-clicking "Mark paid" must record one payout. Test in Task 5 (amount and a form token in the post; same token twice = one row).

---

### Task 1: API worktree and data tables

**Files:**
- Create: `migrations/0012_marketers.sql`
- Test: `test/marketers.test.mjs` (uses the sql-worker harness like `flow.test.mjs`)

**Interfaces:**
- Produces tables:
  - `marketer (id TEXT PK, name TEXT, email TEXT, commission_pct REAL DEFAULT 20, created_at INTEGER)`
  - `promo_code (id TEXT PK /* Stripe promo_... */, code TEXT UNIQUE, marketer_id TEXT, percent_off REAL, coupon_id TEXT, active INTEGER DEFAULT 1, created_at INTEGER)`
  - `referral (subscription_id TEXT PK, user_id TEXT, customer_id TEXT, marketer_id TEXT, promo_code_id TEXT, started_at INTEGER)`
  - `marketer_payout (id TEXT PK, marketer_id TEXT, amount_cents INTEGER, paid_at INTEGER, note TEXT)`

- [ ] Create the worktree, link nothing; check how migrations reach Turso (`scripts/migrate-parent.mjs`) and follow it.
- [ ] Test: migration applies twice without error. Commit.

### Task 2: New launch prices, legacy prices still recognised

**Files:**
- Modify: `scripts/stripe-setup.mjs` (PRICES 489 / 4800, product name "Rex Desk Plus", writes `STRIPE_PRICE_LEGACY` = ids of active cloud prices at 299 / 2400; portal lists only new prices)
- Modify: `src/billing.ts` `prices()` and `applySubscription()`; `src/env.ts` (`STRIPE_PRICE_LEGACY`, `OFFER_*` below, PRICE_*_USD defaults)
- Modify: `migrations/0012_marketers.sql`: `ALTER TABLE billing ADD COLUMN amount_cents INTEGER DEFAULT 0` (what the base item really costs)
- Test: `test/marketers.test.mjs`

**Interfaces:**
- `applySubscription` treats `STRIPE_PRICE_LEGACY` ids as base items (interval from `price.recurring.interval`) and stores `amount_cents` = base unit amount + packs.
- `limitsOf` adds `amountCents`; `/v1/...` space answer (index.ts:246) adds `amount` (dollars) and `offer: { full: {month: 6.99, year: 69}, launch: {month: 4.89, year: 48}, codePct: 15 }` from env `OFFER_FULL_MONTH/YEAR`, `OFFER_LAUNCH_MONTH/YEAR`, `OFFER_CODE_PCT` with those defaults.

- [ ] Test `legacy price stays Plus`: subscription with a legacy price id, status active, gives plan `cloud`, interval `month`, amount_cents 299.
- [ ] Test `new price`: 489 month item + 1 pack at 100 gives amount_cents 589.
- [ ] Implement, run `npm test`, `npm run typecheck`. Commit.

### Task 3: Codes and attribution

**Files:**
- Create: `src/marketers.ts` (data + Stripe calls; no HTML)
- Modify: `src/billing.ts` webhook (call `recordReferral` on checkout.session.completed and customer.subscription.created/updated)
- Test: `test/marketers.test.mjs` (Stripe answered by a fake fetch)

**Interfaces:**
- `createMarketer(env, {name, email, commissionPct}): Promise<string>`; `setCommission(env, id, pct)` (0 to 100).
- `createCode(env, marketerId, {code, percentOff = 15}): Promise<PromoRow>`: finds or makes coupon `rexdesk-promo-<pct>-12m` (percent_off, duration repeating, 12 months, no product limit so the add-on is covered), makes the promotion code with `metadata.marketer_id`. Code: 3 to 20 of A-Z 0-9, uppercased; duplicate gives a clear error.
- `setCodeActive(env, promoId, active)` (Stripe cannot delete promotion codes; old referrals stay).
- `recordReferral(env, userId, subscription)`: GET the subscription with `expand[]=discounts`, read `promotion_code` from `discounts[]` or the older `discount`; if it is in `promo_code`, insert into `referral` once (`ON CONFLICT DO NOTHING`, started_at = `start_date*1000`).

- [ ] Tests: `code belongs to marketer` (referral row written with marketer and code); `unknown code` (no row, no throw); `second event` (row unchanged); `bad code text` (error, no Stripe call).
- [ ] Implement, test, commit.

### Task 4: Commission math

**Files:**
- Modify: `src/marketers.ts`
- Test: `test/marketers.test.mjs`

**Interfaces:**
- `earnings(invoices, refunds, startedAt, pct): { receivedCents, refundedCents, commissionCents }` pure: counts paid invoices created before `startedAt + 365 days`, received = `amount_paid - tax`, refunds on those invoices' charges are subtracted, commission = round(pct% of net).
- `loadTracker(env): Promise<MarketerView[]>` where `MarketerView = { id, name, email, commissionPct, codes: PromoRow[], subscriptions: { subscriptionId, email, plan: 'month'|'year', startedAt, receivedCents, refundedCents, commissionCents, status: 'active'|'cancelled'|... }[], earnedCents, paidCents, owedCents }`. Stripe calls per referral: `/invoices?subscription=&status=paid&limit=100` and `/charges?customer=&limit=100` (refunds). Check the account's API version first; if invoices no longer carry `charge`, match refunds through invoice payments.

- [ ] Tests: `first year only` (13 monthly invoices of 416 at 20% gives 12 counted); `tax excluded`; `refund after payout` (owed goes negative and stays); `add-on counted` (pack line inside the invoice total).
- [ ] Implement, test, commit.

### Task 5: Admin tracker page

**Files:**
- Modify: `src/admin-ui.ts` (nav item "Marketers" in Money; `marketersPage`), `src/index.ts` routes
- Test: `test/flow.test.mjs` (admin routes) or `test/marketers.test.mjs`

**Interfaces / routes (all behind the admin check, posts same-origin only):**
- `GET /admin/marketers`: one card per marketer: name, commission % (editable), codes (code, discount, uses, on/off), referred subscriptions table (person email, plan, start date, paid, refunded, status), earned, paid, owed. Forms: new marketer, new code.
- `POST /admin/marketers`, `POST /admin/marketers/:id` (commission), `POST /admin/marketers/:id/codes`, `POST /admin/codes/:promoId` (on/off).
- `POST /admin/marketers/:id/paid` with `amount_cents` and a `token`; payout id = token, so a double post records once; confirm dialog shows the amount.
- `GET /admin/marketers.csv`: one row per referred subscription plus one per payout: marketer, code, email, plan, start, paid, refunded, commission, status / payout date and amount.

- [ ] Tests: non-admin gets refused on every route; CSV header and one row; double paid post = one payout.
- [ ] Implement, test, screenshot the page (desktop width and narrow), commit.

### Task 6: Prices in the app and on the website

**Files:**
- Modify: `ui/src/features/settings/tab-backup.tsx` (plan offer: full crossed out, launch price, "With a promo code: $4.16 for the first year"; current plan shows the subscriber's real `space.amount`), `public/i18n/km.json`, `public/i18n/ko.json` (change "from $2.99" string), rebuild `public/app` (`npm run build:ui`)
- Modify (site, branch on top of `l500-pricing-plus`): `src/i18n/en.js`, `src/i18n/km.js` pricing and FAQ text
- Test: existing ui/app tests that cover the plan tab; `node scripts/i18n-keys.mjs`

- [ ] Old subscriber (amount 2.99) sees $2.99, new offer card sees $6.99 crossed, $4.89, code line. Values come from `space.offer`, with the locked numbers as fallback when the API is older.
- [ ] unslop pass on the plan card, screenshots (desktop, phone), commit.

### Task 7: Proof in Stripe test mode

- [ ] Get the test secret key from the Stripe dashboard (Rex's signed-in browser) into `rex-desk-api/.env.stripe-test` (git-ignored); run `stripe-setup.mjs` against a local `wrangler dev` with that key (script gets `--env-file` and `REX_DESK_API` pointing at local, no worker secret upload in test mode).
- [ ] In the local admin: make marketer "Test Marketer" 20%, code `TEST15`. Record: checkout with `TEST15` and card 4242, Stripe shows $4.89 minus 15% = $4.16, back to the tracker showing the subscription, $4.16 paid, $0.83 commission. Mark paid, export CSV.
- [ ] Share the recording with desk_share_evidence; delete test data.

## Open (for Rex, not built here)

- Cambodia 10% tax on foreign digital services: check before launch (Stripe Tax can collect it; not switched on in this task).
- Going live (at ship): run `stripe-setup.mjs` with the live key (new prices, legacy list, webhook remade), deploy the api, release the app, merge the site branch.
- "Add more storage" offer near the limit is in L709.
