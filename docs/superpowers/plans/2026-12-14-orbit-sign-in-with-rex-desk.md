# Sign in to Orbit with Rex Desk, and bug reports with no extra sign-in

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One account for Rex Desk and Orbit: people sign in to Orbit with their Rex Desk account, and reports from inside the official app reach the Rex Desk feedback goal in the background with no Orbit sign-in.

**Architecture:** The account server (`rex-desk-api`) becomes a small sign-in provider. It signs short tokens with keys that live only on the server and publishes the public half. Orbit checks those tokens against the public keys. Nothing secret ships in the app; the app only uses the person's own Rex Desk sign-in.

**Tech Stack:** rex-desk-api: Cloudflare Worker, Hono, Better Auth 1.7 (`jwt` plugin), vitest. Rex Desk: Node 24, `node:test`. Orbit: Supabase custom OIDC provider plus its own Node API.

## Key points

| | |
|---|---|
| Sign in to Orbit on the web | Orbit shows "Continue with Rex Desk". It is a normal sign-in (OpenID Connect) with the account server as the provider. |
| Report from the app | The app asks the account server for a 5 minute "this is me" token, sends it with the report to one Orbit address, and forgets it. |
| What is stored | Nothing new. No Orbit token is kept on the computer; each report gets a fresh 5 minute token, held only in memory. |
| Reporter rights | The reporter is not made a member of the feedback goal (members can read every task there). Orbit files the task as theirs; they can read only their own reports. |
| Self-built copies | Off. Only the official build workflow marks the build official, and the account server must also have the switch on. |
| Turn it off | Rex Desk side: sign out, or switch the `orbit_feedback` flag off for one account or everyone. Orbit side: block that person, or drop the trust in the account server. |

## Shared design (both sides agree on this first)

<details><summary>1. Web sign-in to Orbit (OpenID Connect)</summary>

- Orbit adds a Supabase custom OIDC provider `custom:rexdesk`. Issuer `https://api.rexdesk.dev`, scopes `openid email profile`.
- The account server serves the standard pieces:
  - `/.well-known/openid-configuration`
  - `/.well-known/jwks.json` (public keys only)
  - `/oauth/authorize`: authorization code with PKCE S256. Not signed in sends the person to the existing sign-in page, then back. The first time, a short "Orbit wants to sign you in as you@mail" page with Allow.
  - `/oauth/token`: exchanges the code once. Codes last 60 seconds and are stored hashed.
  - `/oauth/userinfo`
- There is one registered client, Orbit. Its client id and secret live only in the account server's secrets and Orbit's Supabase settings, never in a repository.
- Redirect URIs must match an exact list (Orbit's Supabase callback).
- ID token: signed EdDSA, `iss` = issuer, `aud` = Orbit client id, `sub` = Rex Desk user id, `email`, `email_verified`, `name`. Lifetime 5 minutes.
- Orbit signs in only accounts with `email_verified: true`.
</details>

<details><summary>2. Background report from the app</summary>

1. The app calls `POST https://api.rexdesk.dev/v1/orbit/assertion` with its existing session.
2. The account server checks four things: the session is valid, the `orbit_feedback` flag is on for this account, the email is verified, and the account is under 120 tokens a day (about three per report).
3. It answers `{ token, expiresAt }`. The token is signed with the same keys and carries:
   - `aud: "orbit-feedback"` and `scope: "feedback:report"`
   - `sub`, `email`, `email_verified`, `name`
   - a one-time `jti`
   - a lifetime of 5 minutes
4. The app calls Orbit with `Authorization: Bearer <token>`. The calls are listed in section 3.
5. The app never writes the token to disk, events, logs or the report body. The report text check already refuses anything that looks like a token.
</details>

<details><summary>3. What Orbit must build (the Orbit side owns this)</summary>

- **Token check on every call:** verify the signature against the account server's JWKS (cache it, refresh it on an unknown key id). Then check `iss`, `aud = orbit-feedback`, `scope`, that `exp` is no more than 5 minutes after `iat`, `email_verified`, and that the `jti` has not been seen in the last 10 minutes.
- **Find or make the account:**
  1. Look up the Supabase identity `custom:rexdesk` with this `sub`. This is the same identity the web sign-in creates, so both are one account.
  2. If there is none, link the existing user with the same verified email.
  3. If there is none, create the user with the admin API.
- `POST /api/feedback/report`:
  - Body: `{ kind, title, description, tags, commentOn? }`.
  - Inserts a task in the Rex Desk feedback goal with `user_id` set to the reporter, with no `goal_members` row (like today's `report_issue`).
  - `commentOn` is accepted only on the reporter's own task.
  - Answers `{ id }`.
- `POST /api/feedback/upload`: one file of 10 MB or less, stored privately, readable by the goal owner and the uploader. Answers a markdown line.
- `GET /api/feedback/mine?q=`: up to 5 of the reporter's own tasks in that goal, for the "same problem?" check. It never returns anyone else's.
- Limits: 30 reports a day per `sub`. A block list by `sub` that the goal owner can edit.
- Nothing else is reachable with this token: no MCP tools, no other goals, no reads beyond `mine`.
</details>

<details><summary>4. Why no secret ships in the app</summary>

- Anything inside an installed app can be pulled out, so a key in the app would prove nothing and could be stolen.
- Trust comes from the person's own Rex Desk sign-in, checked on the account server. The signing keys stay on the server:
  - Better Auth `jwt` plugin keys, encrypted at rest with the server secret.
  - They can be rotated, and old keys drop out of the JWKS.
- The "official build" mark only hides the feature in self-built copies. It is not a security check. A developer who removes it still needs a real account, and the per-account flag and daily limit still apply.
</details>

## Global Constraints

- No secret in either repository or in the built app. The Orbit client secret is a Worker secret (`ORBIT_OIDC_CLIENT_SECRET`) and Orbit's Supabase setting.
- Token lifetime is 5 minutes, authorization codes 60 seconds, and the daily limit 120 tokens per account.
- Feature off unless all four hold: `officialBuild()` is true, the server flag `orbit_feedback` is exactly `true`, the person is signed in to Rex Desk, and they have no Orbit connection of their own.
  - `FeatureFlags.on()` treats unknown as on, so check `values().orbit_feedback === true`.
- A person who connected their own Orbit keeps today's path unchanged.
- Text a person sees goes through `t()` with Khmer in `public/i18n/km.json` (and Korean in the new UI).
- Tests never call the real account server or the real Orbit. No API deploy and no push without the owner's word.
- Customer data is off limits; real checks use test accounts only, removed afterwards.

## Review Focus

1. Expired or reused token (slow network, retry): the app gets a fresh token per attempt and Orbit refuses a reused `jti`. Test: two calls get two tokens.
2. Signed out of Rex Desk, or session ended (401): the report falls back to today's guide steps, with no crash and no endless retry. Test in Task 4.
3. Flag off for this account: the account server answers 403. The app shows the guide steps, as when Orbit is not connected. Test in Tasks 1 and 4.
4. Unverified email: the account server refuses (403), and the authorize flow refuses too. Tests in Tasks 1 and 2.
5. Self-built copy with a valid account: there is no `build-info.json`, so it takes today's path. Test in Task 3.

---

### Task 1: Account server signs "this is me" tokens (rex-desk-api)

Work in a worktree of rex-desk-api from `origin/master`, branch `temp/rex/L739/orbit-identity`.

**Files:**
- Modify: `src/auth.ts` (add `jwt()` plugin: EdDSA, issuer `PUBLIC_URL`, JWKS path `/.well-known/jwks.json`)
- Create: `src/orbit-identity.ts`
- Modify: `src/index.ts` (route `POST /v1/orbit/assertion`, `GET /.well-known/jwks.json`)
- Modify: migrations for the `jwks` table, and a seed for flag `orbit_feedback` (label "Bug reports to the Rex Desk team", `everyone: 'off'`)
- Test: `test/orbit-identity.test.mjs`

**Interfaces:**
- Produces: `issueAssertion(env, user: { id, email, name, emailVerified }): Promise<{ token: string; expiresAt: string }>`
- Produces: route answers `200 { token, expiresAt }`, `401` with no session, `403 { error: 'off' | 'unverified' }`, `429` over the limit.

- [ ] Write failing tests:
  - `assertion has aud orbit-feedback, scope feedback:report, exp - iat === 300, a unique jti`
  - `token verifies against /.well-known/jwks.json`
  - `403 off when orbit_feedback is off for the user`
  - `403 unverified`
  - `401 without session`
  - `429 past the daily limit`
- [ ] Run `npx vitest run test/orbit-identity.test.mjs`: FAIL.
- [ ] Implement it. Keep the daily count in the existing store, keyed by user and date.
- [ ] Run again: PASS. Commit.

### Task 2: OpenID Connect sign-in for Orbit (rex-desk-api)

**Files:**
- Create: `src/oidc.ts` (discovery, authorize, token, userinfo)
- Modify: `src/index.ts`, `src/env.ts` (`ORBIT_OIDC_CLIENT_ID`, `ORBIT_OIDC_CLIENT_SECRET`, `ORBIT_OIDC_REDIRECTS` comma list)
- Modify: `src/pages.ts` (Allow page, same look as `/desktop/start`)
- Create: migration `oauth_code(code_hash, user_id, client_id, redirect_uri, challenge, nonce, expires_at, used)` and `oauth_grant(user_id, client_id, at)`
- Test: `test/oidc.test.mjs`

**Interfaces:**
- Consumes: the Task 1 signing keys and JWKS.
- Produces: the discovery document with `issuer`, `authorization_endpoint`, `token_endpoint`, `userinfo_endpoint`, `jwks_uri`, `id_token_signing_alg_values_supported: ['EdDSA']`, `code_challenge_methods_supported: ['S256']`.

- [ ] Write failing tests:
  - `discovery lists the endpoints`
  - `authorize refuses an unknown redirect_uri (400, no redirect)`
  - `authorize without session redirects to sign-in and back`
  - `code works once, within 60 s, with the right verifier and client secret`
  - `id_token has aud = client id, sub = user id, nonce echoed`
  - `unverified email gets error=access_denied`
- [ ] Run `npx vitest run test/oidc.test.mjs`: FAIL.
- [ ] Implement it.
- [ ] Run again: PASS. Commit.

### Task 3: Only the official build shows it (rex-desk)

**Files:**
- Create: `src/build-info.js` with `officialBuild(root = appRoot): boolean`. It reads `build-info.json` next to the app and is false when the file is missing or broken.
- Modify: `.github/workflows/desktop.yml` (one step writes `{"official":true}` into the payload before packing)
- Modify: `desktop/stage.mjs` (copy `build-info.json` when present)
- Modify: `docs/MAP.md`
- Test: `test/build-info.test.js`

- [ ] Write failing tests:
  - `no file is not official`
  - `broken file is not official`
  - `{"official":true} is official`
- [ ] Run `npm run test:one -- test/build-info.test.js`: FAIL.
- [ ] Implement it.
- [ ] Run again: PASS. Commit.

### Task 4: Reports go out in the background (rex-desk)

**Files:**
- Modify: `src/rexdesk-account.js`: `orbitAssertion(token, opts)`, which posts to `/v1/orbit/assertion`.
- Create: `src/orbit-feedback.js`: `FeedbackSender`, with `report(fields, files)`, `mine(query)` and `upload(file)` against `ORBIT_URL/api/feedback/*`. Each call takes a fresh token.
- Modify: `src/orbit-report.js`: `OrbitReporter` takes `feedback: () => FeedbackSender | null`.
  - When there is no own Orbit account and `feedback()` gives a sender, use it. The "similar" step uses `mine`, and the rest is unchanged.
  - A 401 or 403 from either side falls back to `guide(...)`.
- Modify: `src/coordinator.js`: build the sender only when `officialBuild()`, `flags.values().orbit_feedback === true` and `account.signedIn`.
- Modify: `docs/MAP.md`
- Test: `test/orbit-report.test.js`, `test/orbit-feedback.test.js`

**Interfaces:**
- Consumes: Task 1 route; Orbit contract section 3.
- Produces: `report()` result shape unchanged (`filed`, `taskId`, `similar`, `needsOrbit`), so `desk_report_to_orbit` and the skill do not change.

- [ ] Write failing tests with a fake fetcher:
  - `files through feedback with a fresh token per call`
  - `similar uses mine only`
  - `own Orbit connection wins over feedback`
  - `401 from account server gives guide steps`
  - `403 off gives guide steps`
  - `token never appears in store events or the result`
  - `not official means no sender`
  - `flag missing means no sender`
- [ ] Run `npm run test:one -- test/orbit-report.test.js test/orbit-feedback.test.js`: FAIL.
- [ ] Implement it.
- [ ] Run again: PASS. Commit (named files only, private index).

### Task 5: Real proof (after Orbit's side is on a preview)

- [ ] Run the account server with `wrangler dev` and a test account. Point the official test exe at it (port 4336, never 4317).
- [ ] File one bug from an agent. Check that it lands in a test copy of the feedback goal as the test account, that the test account can read only that task, and that nothing token-like is in the data folder or logs. Record it.
- [ ] Remove the test account and its tasks.

## Open questions for Rex

1. A one-line note in Settings, Connectors, Orbit ("Bug reports go to the Rex Desk team as you@mail") with an off switch? The plan leaves it out (lean). The off switch today is the server flag.
2. The Rex Desk sign-in key itself is kept encrypted in the data folder with the desk's own key, not in Windows' secret store. This design adds no new token, so it does not need moving. Should moving it be a separate task?
