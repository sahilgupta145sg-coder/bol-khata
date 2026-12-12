# ADR 004 — Sign in with Google + guest mode (BACKLOG P0-2, hooks for P0-8)

- Status: **Proposed** (architect, 11 Dec 2026). Builders: `backend-builder` (server side), `frontend-builder`
  (browser side), `feature-tester` (e2e walk). Reviewers: `code-reviewer` + **`security-auditor` (mandatory: auth)**.
- Deadline: finale Sun 13 Dec 2026. Built to ship in about 1.5 working days, with agents running in parallel.
- Builds on ADR 001 (Supabase Postgres in Mumbai, one JSONB row per khata, `owner_user_id uuid unique`
  already in `supabase/schema.sql`, so **no schema migration is needed**).

## 1. Context

Today (see `server.js` `createApp`, `public/app.js` lines ~190–280 and ~1870–1985):

- Identity = a random 24-hex id that the browser keeps in `localStorage.bk_khata` and sends as `X-Khata`.
  If the id is lost (cleared browser, new phone), **the khata is lost**. You cannot open it on a second phone.
- A request with no or a bad `X-Khata` falls back to the shared `default` khata, which anyone on the web can
  read and wipe (security REPORT **H1**).
- Things the browser keeps on the phone: `bk_khata` (id), `bk_state_<id>` (the last khata from the server, so the app
  opens offline), `bk_queue` (unsent entries; **not** per khata), `bk_setup_done`.
- The server keeps khatas in memory (`slots`), saves are serialised per khata (`slot.chain`), conflicts across
  writers are handled by `version` + `mergeDocs` (ADR 001 §3).
- The service worker caches only the app shell. It never caches `/api/*`. It does cache any GET page URL, **including
  query strings** (this matters for the `?code=` callback; see F4).

P0-2 acceptance criteria (BACKLOG): two choices on the first screen ("Google se login karein" / "Bina login ke
chalaayein"); same khata on a second device; guest data kept after sign-in (tested); sign-out clears the khata from
that browser; every API call needs a valid session or guest id, no shared `default` in production; app fully works
without Supabase auth keys (guest-only).

## 2. Options (prices checked 11 Dec 2026; ₹ at ~₹88/US$, same as ADR 001)

| | **A. Supabase Auth (Google) via plain `fetch`, PKCE; server verifies JWT with JWKS + Node `crypto`** | B. Google Identity Services button directly; server verifies Google ID token, issues its own session | C. Vendor the `supabase-js` browser bundle into `public/` |
|---|---|---|---|
| What runs in the browser | ~150 lines of our own code (`public/auth.js`) | Google's script from `accounts.google.com` + our session code | ~100+ KB third-party library |
| Server code | JWT verify (~120 lines), owner lookup | Google JWT verify **plus** our own session tokens, refresh, revocation, users table | Same as A |
| Where user identity lives | `auth.users` in the **same Mumbai project** as the khata; `on delete cascade` already wired | Our own table (to build) | Same as A |
| Auth cost: 10 / 1,000 / 10,000 shops | **₹0 / ₹0 / ₹0** (Free: 50,000 MAU; Pro: 100,000 MAU, then $0.00325/MAU) | ₹0 / ₹0 / ₹0 | ₹0 / ₹0 / ₹0 |
| Optional: own domain on Google's screen | `auth.<domain>` = Custom Domain add-on **$10/mo (₹880)**, needs Pro $25/mo (₹2,200) | Free (Google shows our domain) | Same as A |
| Effort | **~17 h of agent work, ~9 h wall clock in parallel** | ~20 h. More security code that we own | ~12 h, but adds a library to audit, cache and update, and is heavy on cheap phones |
| Zero runtime dependency | Yes | Yes (but loads third-party JS) | No (client-side library) |

Sources: Supabase pricing (50k / 100k MAU, $0.00325 overage, $25 Pro): https://supabase.com/pricing ·
Custom domain $10/mo, paid plan only: https://supabase.com/docs/guides/platform/manage-your-usage/custom-domains ·
Google OAuth is free. Basic scopes (openid/email/profile) need no app verification, and in "Testing" status sign-in is
limited to 100 listed test users: https://support.google.com/cloud/answer/15549945

## 3. Decision

**Option A.** The browser does the Supabase PKCE flow itself with `fetch` (no library). The server checks every
`Authorization: Bearer <access_token>` against the project's public keys (JWKS) using Node's built-in `crypto`.
The token's `sub` (Supabase user id) maps to **one khata row** through `owner_user_id`.
Guests keep working exactly as today. When auth is not configured, the app is guest-only and nothing changes.

In plain words: "Login with Google" is handled by Supabase, which already holds our database in Mumbai. We don't
add any library. Our server only checks the stamp on each request ("this really is user X"). Then it opens
user X's khata. People who don't log in still get a private khata on their phone, as today.

### 3.1 Facts this design relies on (verified 11 Dec 2026)

- PKCE wire format, taken from the official client source
  (https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/GoTrueClient.ts):
  - start: browser goes to `GET {SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=<url>&code_challenge=<b64url(sha256(verifier))>&code_challenge_method=s256`
  - Supabase redirects back to `redirect_to?code=<auth_code>` (or `?error=…&error_description=…`)
  - exchange: `POST {SUPABASE_URL}/auth/v1/token?grant_type=pkce` with headers `apikey: <publishable key>`, `Content-Type: application/json`, and
    body `{"auth_code":"…","code_verifier":"…"}` returns the session JSON
  - refresh: `POST /auth/v1/token?grant_type=refresh_token` body `{"refresh_token":"…"}`
  - sign out: `POST /auth/v1/logout?scope=local` with `Authorization: Bearer <access_token>`
- Code is valid **5 minutes**, single use. The verifier must be on the same browser that started the flow
  (https://supabase.com/docs/guides/auth/sessions/pkce-flow).
- Signing keys: JWKS at `GET {SUPABASE_URL}/auth/v1/.well-known/jwks.json`. **ES256** (P-256) is recommended. RS256 is
  supported. HS256 (legacy shared secret) is "not recommended for production" and kept only for backward compatibility. Supabase's edge caches the JWKS for
  10 minutes (https://supabase.com/docs/guides/auth/signing-keys). Projects created since late 2025 use asymmetric
  keys by default (https://supabase.com/blog/jwt-signing-keys). **Our project's setting is unknown. Sahil checks it in step S1.**
- Publishable key (`sb_publishable_…`) is "safe to expose online" and is sent as the `apikey` header. Secret keys do not
  work from browsers (https://supabase.com/docs/guides/api/api-keys). Our table already denies `anon`/`authenticated`
  (RLS on, all grants revoked), so a publishable key in the browser can reach **no** khata data.
- Google setup and the redirect allow-list: https://supabase.com/docs/guides/auth/social-login/auth-google

### 3.2 Identity rules on the server (one function: `resolveKhata(req)`)

| Request carries | Result |
|---|---|
| `Authorization: Bearer <jwt>` that is valid | khata = the one owned by `sub`. If the user has none yet: **409 `no_account_khata`** (the browser must call `POST /api/session` first). `X-Khata` is ignored for choosing the khata. |
| Bearer present but bad signature / wrong `iss`/`aud` / `alg` not allowed / provider not Google | **401 `auth_invalid`** |
| Bearer expired (`exp` passed, 30 s leeway) | **401 `auth_expired`** (browser refreshes once and retries) |
| JWKS unreachable and no cached key | **503 `auth_unavailable`**, `retry: true` (entry stays queued) |
| No Bearer, valid `X-Khata` of a **guest** khata (owner null) | that khata, as today |
| No Bearer, `X-Khata` of a khata that **has an owner** | **401 `sign_in_required`**. An old guest id is never a back door into a signed-in khata. |
| Neither | **401 `no_khata`**. `default` is allowed only when `createApp({ allowDefaultKhata: true })`, which defaults to `NODE_ENV === 'test'` (fixes H1). |
| Bearer sent but auth not configured on this server | **401 `auth_off`** (should not happen: the browser only signs in when `/api/config` offers it) |

JWT checks (all must pass): header `alg` ∈ {ES256, RS256} with a matching `kid` from JWKS, or `alg` = HS256 **only if**
`SUPABASE_JWT_SECRET` is set. HS256 is never checked against a public key (blocks the "alg confusion" attack), and `none` is
always refused. `iss === SUPABASE_URL + '/auth/v1'`, `aud` includes `authenticated`, `role === 'authenticated'`,
`exp > now - 30`, `sub` is a UUID, `is_anonymous !== true`, `app_metadata.provider === 'google'` (blocks
email/password sign-ups even if someone forgets to switch that provider off). The token is ≤ 8 KB.
JWKS cache: 10 minutes. An unknown `kid` causes a refetch at most once per 30 s (a key rotation works without a restart).
Fetch timeout 3 s. Keys are imported with `crypto.createPublicKey({ key: jwk, format: 'jwk' })`. ES256 is verified with
`crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)`, RS256 with `crypto.verify('sha256', …)`, and
HS256 with `createHmac` + `timingSafeEqual`.

### 3.3 Signing in, and keeping the guest's data (`POST /api/session`)

Called once, right after the Google round-trip, with the new token **and** the browser's guest id. Single-flight per
`sub` in memory, so two tabs or devices signing in at the same moment are handled one after the other.

| Situation | What happens | `outcome` |
|---|---|---|
| User owns no khata. Guest khata is unowned (saved or never saved) | **Claim** it: `owner_user_id = sub`. Same id, same data, nothing copied. If it was never saved, insert it now with an empty shop (not the demo seed) so a second device finds it at once. | `claimed` |
| User owns a khata. Guest khata is the demo, or has no customers and no entries | Use the user's khata. The guest khata is left alone (it is the demo or empty) | `existing` |
| User owns a khata **and** the guest khata has real customers/entries (typical: second phone used as guest first) | **Merge** the guest data into the user's khata (`adoptGuest`, below). Save. Only then delete the guest row | `merged` |
| Guest khata is owned by a **different** user (shared phone) | Ignore the guest khata, use or create the user's own | `existing` / `created` |
| Race: two devices both try to claim for a user with no khata | The second claim hits the `unique(owner_user_id)` constraint, so it re-reads the owner's khata and falls into the "merge" row | `merged` / `existing` |

`adoptGuest(owner, guest)` is a pure function in `server.js`, unit-tested like `mergeDocs`:
- `guest.gen` / `owner.gen`: keep the owner's. The guest's old resets do not matter.
- Customers: same normalised phone (last 10 digits) means the **same customer**: guest entries move to the owner's customer id,
  and aliases are unioned. **No match by name.** Two different "Pinky"s must never share one balance (invariant 2). A guest
  customer with no phone match is added as a separate customer. The existing "merge customers" button handles real duplicates.
- Entries: add every guest entry whose `id` and `client_id` are not already in the owner's khata. Keep `status`,
  `created_at` and amounts **unchanged** (no money is invented or recomputed). Stamp `merged_from_guest: true` for the P0-8 audit log.
- Tombstones (`deleted_customer_ids`, `merged_into`): unioned.
- `shop`: the owner's. Use the guest's fields only where the owner's are empty.
- `consent`: both logs, concatenated (capped at 20).

### 3.4 Same khata on two devices, and conflicts

- Both phones talk to one server, so both use **one in-memory slot** per khata. Writes are serialised by
  `slot.chain`. Entries carry `client_id`, so a queue replay never doubles money. If we ever run two server instances,
  ADR 001's `version` check + `mergeDocs` already covers it. Nothing new is needed there.
- Stale screen on the other phone: the browser re-reads `/api/state` when the app comes back to the screen
  (`visibilitychange`) and every 30 s while signed in and idle (no card open, not listening).
- "Start afresh" on phone A while phone B has queued entries: each queued entry carries the `gen` it was made under.
  `POST /api/entries` with an older `gen` answers **409 `khata_reset`**, and the phone shows the existing "entry dropped" card
  (it never silently lands in the new khata). Requests without `gen` (old clients) behave as today.

### 3.5 Signing out

The browser first warns if `bk_queue` is not empty ("N entries abhi bheji nahi gayi. Sign out karne par mit jayengi."),
then: `POST /auth/v1/logout?scope=local` (best effort, 3 s), then **remove every `localStorage` and `sessionStorage` key starting with
`bk_`** (`bk_khata`, `bk_state_*`, `bk_queue`, `bk_setup_done`, `bk_session`, `bk_pkce`, `bk_consent`, and future ones),
then `location.replace('/')`. The new page gets a fresh guest id. The Cache Storage holds only the app shell (no khata
data), so it is kept: that way the app still opens offline after signing out. Nothing is deleted on the server.

### 3.6 No auth keys means guest-only

Auth is on only when `SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY` are set **and** `AUTH_GOOGLE=on`. Otherwise
`/api/config` returns `auth: null`, the first screen is today's setup sheet, and Bearer headers are refused (`auth_off`).
All 37 existing e2e tests run in this mode untouched.

### 3.7 DPDP consent (P0-8 hook)

The first screen shows a short notice in hi + en (what we store, where (Mumbai), the AI processors, a link to `/privacy`). Both
buttons are the affirmative action, and their labels say so ("Sahmat hoon — Google se login karein" / "Sahmat hoon — bina login ke
chalaayein"). The browser keeps `bk_consent = { v, at, lang, how }` until the server has it:
guests send it with `POST /api/consent`, Google users send it inside `POST /api/session`. It is stored in the khata as `consent: [...]`
(no personal data in it). P0-8 adds the privacy page text and erasure (`DELETE /api/account`, which deletes the Supabase user with the
secret key; `on delete cascade` then erases the khata).

## 4. Data shapes

Browser storage (all keys start with `bk_` so sign-out can clear them in one sweep):

```json
// localStorage.bk_session (only when signed in)
{ "access_token": "eyJ…", "refresh_token": "v1.abc…", "expires_at": 1765440000,
  "user": { "id": "6f1c…-uuid", "email": "dukaan@gmail.com", "name": "Ramesh Gupta" } }
// localStorage.bk_pkce (lives at most 10 minutes, deleted after the exchange)
{ "verifier": "43-128 chars [A-Za-z0-9-._~]", "at": 1765436400000, "guest": "<bk_khata at start>" }
// localStorage.bk_consent (until the server has acknowledged it)
{ "v": "2026-12-v1", "at": "2026-12-12T10:00:00.000Z", "lang": "hi", "how": "tap_google" }
// localStorage.bk_queue items gain two fields
{ "client_id": "…", "khata": "<khata id it was made for>", "gen": 1765400000000, "...": "existing fields" }
```

Khata document additions (inside `data`, so `checkDoc` and the SQL check are unchanged):

```json
{ "consent": [ { "v": "2026-12-v1", "at": "…", "lang": "hi", "how": "tap_guest" } ],
  "entries": [ { "id": "e_…", "merged_from_guest": true, "...": "unchanged" } ] }
```

SQL: **none.** `owner_user_id uuid unique references auth.users(id) on delete cascade` already exists (ADR 001 §6.4).
Optional (after the finale): `create index on public.khata(owner_user_id)`. The unique constraint already creates one.

json driver (tests, local): `DATA_DIR/owners.json` = `{ "<sub>": "<khataId>" }`, written with tmp file + rename. The reverse map is kept in memory.

Storage interface additions (`storage.js`, both drivers):

```js
loadKhata(id)                    // -> { data, version, owner }   owner: uuid | null   (was { data, version })
findKhataByOwner(userId)         // -> { id, data, version } | null
claimKhata(id, userId, { data }) // row exists & owner null -> set owner; row missing -> insert {id,data,version:1,owner}
                                 // -> { version }. Owned by someone else, or the user already owns a row -> StorageError('conflict')
```
Supabase: `GET ?owner_user_id=eq.<uuid>&select=id,data,version`. Claim is `PATCH ?id=eq.<id>&owner_user_id=is.null&select=id,version`
with body `{owner_user_id}`. If 0 rows come back, check whether the row exists: if not, `POST` an insert with the owner; a 409 or unique violation means `conflict`. `userId` must match the
UUID regex before it goes into any URL.

## 5. API contracts

All errors use the existing `fail()` shape: `{ error, message, message_hi, message_en, ...extra }`. New `MSG` entries
in hi + en for every code below.

**`GET /api/config`** (open). The response gains:
```json
{ "auth": { "google": true, "url": "https://<ref>.supabase.co", "publishable_key": "sb_publishable_…" } }
```
or `"auth": null` when auth is off.

**`POST /api/session`** (Bearer required; rate limit 10/min per IP via the P0-3 limiter)
```json
// request
{ "guest_khata": "a1b2c3…(16-40 [a-z0-9])", "consent": { "v": "2026-12-v1", "at": "…", "lang": "hi", "how": "tap_google" } }
// 200
{ "khata_id": "a1b2c3…", "outcome": "claimed|created|existing|merged",
  "merged": { "customers": 2, "entries": 7 }, "setup_done": true, "state": { "...": "same as GET /api/state" } }
```
Errors: 401 `auth_required` (no Bearer) / `auth_invalid` / `auth_expired` / `auth_off`; 400 `bad_request` (bad guest id or consent);
503 `storage_unavailable` / `auth_unavailable` with `retry: true`. It is idempotent: calling it again returns `existing`.
`setup_done` = the shop is not the demo and has a name other than the default, or the khata has any entry.

**`POST /api/consent`** (guest or Bearer) request `{ v, at, lang, how }` → 200 `{ ok: true }`. 400 if the fields are malformed.
The server sets `at` to its own clock and keeps the client's value as `client_at`.

**All other `/api/*` khata routes**: unchanged bodies. The khata is chosen by §3.2 (new 401/409/503 codes above).
`POST /api/entries` accepts an optional `gen` and answers 409 `khata_reset` if it is older than the khata's `gen`.

**Browser → Supabase** (direct, from `public/auth.js`): the four calls in §3.1. Session response used:
`{ access_token, refresh_token, expires_in, expires_at, user: { id, email, user_metadata: { full_name, name }, app_metadata: { provider } } }`.

## 6. Build plan (who, which file, which test proves it)

Parallel groups: **[P1]** can all start at once (different files). **[P2]** starts when its listed inputs are done.
One builder per file at a time (CLAUDE.md).

| # | Step | Files | Agent | Proof (test) | Hours | Group |
|---|---|---|---|---|---|---|
| B1 | JWT verifier module: `createAuth({ url, publishableKey, jwtSecret, fetch, now })` returns `{ enabled, verify(token) → { sub, email } }`, plus JWKS cache/refetch and the error codes in §3.2 | new `auth.js`, `Dockerfile` (add `auth.js` to `COPY`) | backend-builder | `test/auth.test.js`: an ES256 and an RS256 keypair are generated in the test, a fake JWKS is served via injected `fetch`, and the test checks: valid passes; expired, wrong iss, wrong aud, wrong provider, `is_anonymous`, bad sig, `alg:none`, HS256 without secret, HS256 signed with the public key are all refused; an unknown kid refetches once; JWKS down gives `auth_unavailable`; HS256 passes when the secret is set | 2.5 | P1 |
| B2 | Owner support in storage: `loadKhata` returns `owner`, plus `findKhataByOwner` and `claimKhata`, both drivers | `storage.js` | backend-builder (2nd instance OK: different file) | `test/storage.test.js` additions: json (owners.json survives restart, claim twice = conflict, one owner per user); supabase with fake fetch (PATCH with `owner_user_id=is.null`, insert fallback, 409 → conflict, uuid check) | 2 | P1 |
| B3 | e2e fake Supabase: ES256 keys made at start; `/auth/v1/.well-known/jwks.json`; `/authorize` serves an "account chooser" HTML page (email box + `#fake-google-continue`) and then 302s to `redirect_to?code=`; `/token` pkce (checks the `apikey` and that S256(verifier) matches, single use, 5 min) + refresh_token (rotating); `/logout`; `POST /__test/revoke`. `sub` = a uuid made from sha256(email). An email containing `+short` gets a 5 s token. CORS for the app origin. Playwright: a webServer **array**: today's app on 3111 (auth off, unchanged), fake Supabase on 3112, a second app on 3113 (own DATA_DIR, `SUPABASE_URL=http://localhost:3112`, `SUPABASE_PUBLISHABLE_KEY=sb_publishable_test`, `AUTH_GOOGLE=on`, `STORAGE=json`) | new `e2e/fake-supabase.js`, `playwright.config.js` | backend-builder | `npm run test:e2e` still green (37 tests on 3111); `curl localhost:3112/auth/v1/.well-known/jwks.json` returns 1 key | 1.5 | P1 |
| F1 | Browser auth client (UMD like `parser.js`): `pkcePair()`, `startGoogle(cfg, guestId)`, `finishFromUrl(cfg)`, `getToken()` (refreshes 60 s before `expires_at`, one refresh at a time; refresh 400/401 → `session_dead`), `signOut(cfg)`, `clearLocal()` (all `bk_*` keys) | new `public/auth.js`, `public/index.html` (script tag before `app.js`) | frontend-builder | `test/auth-client.test.js` (Node 22 has `crypto.subtle`): RFC 7636 vector (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`); `clearLocal` removes only `bk_*`; a stale `bk_pkce` older than 10 min is refused | 2 | P1 |
| F4 | Service worker: never cache a URL with a query string (the `?code=` callback), add `/auth.js` to `SHELL`, bump `CACHE` to `bolkhata-v6` | `public/sw.js` | frontend-builder (after F1, same agent) | e2e in F3 checks that `caches` has no key containing `code=` | 0.3 | P1 |
| B4 | Server wiring: `resolveKhata` (§3.2) replacing the `X-Khata`/`default` lines in `createApp`; `slot.owner`; `/api/config.auth`; `POST /api/session` with single-flight per sub; `adoptGuest`; `POST /api/consent`; `gen` check on `/api/entries`; `allowDefaultKhata`; new `MSG` codes; startup log `auth: on (jwks N keys)` / `auth: off` (never print keys) | `server.js` | backend-builder | new `test/session.test.js` (createApp + json driver + B1 with a test JWKS): each `outcome` row of §3.3; the claim race (two parallel sessions → one khata, both guests' entries present); guest id of an owned khata → 401 `sign_in_required`; no header with `allowDefaultKhata:false` → 401; `adoptGuest` cases (phone match moves entries, same name without phone stays separate, demo guest ignored, deleted entries stay deleted, amounts byte-identical); stale `gen` → 409. Existing `test/server-storage.test.js` stays green | 3.5 | P2 (after B1, B2) |
| F2 | First screen + sign-in path in `app.js`: when `config.auth` → consent notice + "Sahmat hoon — Google se login karein" / "Sahmat hoon — bina login ke chalaayein" (hi + en via `t()`, 360 px, big buttons); on boot handle `?code=` / `?error=` (strip with `history.replaceState` **before** anything else), then flush the guest queue, then `POST /api/session`, write `bk_khata = khata_id`, `bk_setup_done` if `setup_done`, delete the old `bk_state_<guest>`, toast for `merged`, `location.replace('/')`. Without `config.auth`: today's setup sheet, plus the notice line and `POST /api/consent` | `public/app.js` | frontend-builder | e2e `auth.spec.js` tests 1–4 below | 2.5 | P2 (after F1; can overlap B4 by coding to §5) |
| F3 | Signed-in running: the fetch wrapper adds `Authorization` from `getToken()`; on 401 `auth_expired` it refreshes once and retries; `sign_in_required` / `session_dead` → overlay "Dobara login karein" (queue and cache **kept**). `retryable()` also treats 401 auth codes and 503 `auth_unavailable` as "keep in queue" (**today a 4xx makes `flushQueue` drop the entry: that must not happen for auth**). Queue items get `khata` + `gen`; items for another khata are never sent. Dukaan tab: account row (email) + "Logout" with the queue warning. Re-read state on `visibilitychange` and every 30 s while idle | `public/app.js` | frontend-builder | e2e tests 5–9 below | 2 | P2 (after F2, same file) |
| T1 | `e2e/auth.spec.js` on baseURL 3113 (`test.use`): **1** first screen shows both buttons, guest path works; on 3111 only the old setup shows (auth off). **2** guest says 2 entries → Google (fake chooser, unique email) → same customers/balances, `X-Khata` id unchanged (`claimed`). **3** new browser context = second device, same email → same khata. **4** second device makes 1 guest entry first, then signs in → `merged`: both phones' entries are present, no amount changed; a demo-only guest is not merged. **5** sign-out → `localStorage` has no `bk_` key, the first screen is back, and an API request with the old khata id via `X-Khata` only → 401. **6** `+short` email: wait 6 s, speak an entry → saved after a silent refresh. **7** `__test/revoke` → "Dobara login karein", entry stays queued, re-login → it is sent. **8** consent stored in state after the guest tap and after Google. **9** `?code=` never ends up in Cache Storage or the address bar. Screenshots at 360 px of the first screen and the account row (hi + en) | `e2e/auth.spec.js` | feature-tester | itself; then `npm run test:all` green | 2 | P2 (after B3; runs fully when B4 + F3 are done) |
| R1 | Review: `code-reviewer` on every diff; `security-auditor` re-checks H1, the JWT checks of §3.2, token storage, and the redirect allow-list; `ux-reviewer` checks the first screen at 360 px | — | reviewers (read-only, parallel) | written approval | 1 | after all |

**Total ≈ 19 agent-hours; ≈ 9–10 h wall clock** (P1 ≈ 2.5 h in parallel → B4 ∥ F2 ≈ 3.5 h → F3 2 h → T1 + R1 ≈ 2 h).

Cut-line if Saturday runs short (in this order): the 30 s auto-refresh (keep `visibilitychange`); the `gen` check on
queued entries; the `+short`/revoke tests (keep the code paths). **Never cut**: §3.2 checks, guest merge + its tests,
the sign-out sweep, the auth-off path.

## 7. Click-by-click for Sahil (about 25 minutes, no code)

Nothing here costs money. Do S1–S5 before the builders' work is deployed. They can be done in any order.

**S1 — Supabase: check how your login tokens are signed** (Supabase dashboard → your Bol-Khata project)
1. Left menu **Project Settings** → **JWT Keys**.
2. If the "current key" says **ECC (P-256)** or **RSA**: nothing to do.
3. If it says **Legacy HS256 (Shared Secret)**: click **Migrate JWT secret**, then **Rotate keys** (no downtime; the docs above
   say existing tokens stay valid). Prefer this. Only if you cannot, the builder will use `SUPABASE_JWT_SECRET` instead (see S5).

**S2 — Supabase: copy the publishable key**
1. **Project Settings** → **API Keys**. Copy the key starting with `sb_publishable_`. If there is none, click
   **Create new API keys**. (This key is meant to be public: it opens nothing, because our table refuses browsers.)

**S3 — Supabase: allowed return addresses and providers**
1. **Authentication** → **URL Configuration**. **Site URL**: `https://bol-khata-olq8.onrender.com`.
   **Redirect URLs** → Add: `https://bol-khata-olq8.onrender.com/**` and `http://localhost:3000/**`. Save.
2. **Authentication** → **Sign In / Providers**: switch **off** the **Email** provider and **Anonymous sign-ins**.
   Keep "Allow new users to sign up" **on**.
3. Open **Google** on the same page and copy the **Callback URL** shown there (looks like
   `https://<your-project>.supabase.co/auth/v1/callback`). Leave this tab open.

**S4 — Google Cloud: create the login client** (https://console.cloud.google.com, your own Google account)
1. Top bar project picker → **New project** → name `Bol-Khata` → Create → select it. (No billing account is needed.)
2. Search bar: **Google Auth Platform** → **Get started**. App name `Bol-Khata`, support email = yours → Next.
   **Audience: External** → Next → contact email = yours → agree → **Create**.
3. **Data Access** → **Add or remove scopes** → tick `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` → Update → Save.
   (Add nothing else: other scopes would trigger Google's review.)
4. **Clients** → **Create client** → type **Web application**, name `Bol-Khata web`.
   **Authorised JavaScript origins**: `https://bol-khata-olq8.onrender.com` and `http://localhost:3000`.
   **Authorised redirect URIs**: paste the Supabase **Callback URL** from S3.3. → **Create**.
5. Copy the **Client ID** and the **Client secret** (download the JSON. The secret may not be shown again).
6. **Audience** → **Publish app** → confirm → status **In production**. (In "Testing", only up to 100 listed test users can log in.
   With only these basic scopes, Google does not need to review the app.) If Google asks for **authorised domains** under
   **Branding**, add `supabase.co` and `onrender.com`.
7. Note: Google's screen will say "continue to <your-project>.supabase.co". Showing our own name there needs a custom
   domain ($10/mo + Pro). That is skipped for the finale.

**S5 — Paste the values in the right places**
| Value | Where it goes | Secret? |
|---|---|---|
| Google **Client ID** + **Client secret** | Supabase → Authentication → Sign In / Providers → **Google** → enable, paste both → Save | Client secret: **yes**. It goes only into Supabase, never into Render, the code or chat |
| `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`) | Render → bol-khata → **Environment** | No: browser-safe, the app hands it to phones |
| `AUTH_GOOGLE` = `on` | Render → Environment | No (on/off switch) |
| `SUPABASE_URL` | already in Render (ADR 001) | No: browser-safe |
| `SUPABASE_SERVICE_KEY` | already in Render | **Yes**: full database access |
| `SUPABASE_JWT_SECRET` | Render, **only** if you skipped the migration in S1 | **Yes** |

Then tell the lead "keys are in". A deploy happens only after you say yes. After the deploy: open the live site on your
phone → "Google se login karein" → pick your account → you are back in the app. Open it on the Mac → same khata.

## 8. Consequences

- Good: a khata survives a new phone or a cleared browser; it works on two devices; H1 is closed; there is no new
  library or runtime dependency; user identity stays in the Mumbai project; deleting the Google user erases the khata (DPDP).
- Cost: ₹0 extra at 10 / 1,000 / 10,000 shops (50,000 free MAU). The ADR 001 advice still holds: move to Pro (₹2,200/mo)
  before real pilots, for backups.
- Tokens live in `localStorage` (same as Supabase's own library). An XSS bug could steal a token for up to 1 hour plus the refresh token.
  The mitigations are `esc()` everywhere (in place) and the P0-6 CSP. **P0-6 must add `SUPABASE_URL` to `connect-src`**, or sign-in breaks.
- The sign-in redirect leaves the installed PWA for Google's page and comes back. On Android Chrome this works in the same
  storage. Test it on Sahil's phone before the finale (T1 can't cover the installed-PWA case).
- Google shows `<project>.supabase.co` on its screen until we buy a custom domain.
- A guest's demo data is never merged into a real account (on purpose).
- Server-side processing still happens in Render Singapore (see ADR 001's DPDP note). Auth data is at rest in Mumbai.

## 9. Rollback

1. **Soft (seconds):** Render → Environment → `AUTH_GOOGLE=off` → redeploy. The first screen goes back to guest-only for new
   visitors. Signed-in phones get 401 `auth_off` → "Dobara login karein". **Their khatas stay safe in Supabase.**
2. **Full (give signed-in khatas back to their phones as guest khatas):** in Supabase SQL editor,
   `update public.khata set owner_user_id = null;`. Every phone still has its `bk_khata` id (a phone that signed in after
   the merge flow has the owner khata's id), so each phone opens its khata again as a guest. Take `npm run backup` first.
3. Code rollback: revert the P0-2 commits. `storage.js` keeps working with rows that have an owner (it ignores the column), and the schema is unchanged.

## 10. Sources (checked 11 Dec 2026)

- Supabase pricing: https://supabase.com/pricing
- Custom domain price: https://supabase.com/docs/guides/platform/manage-your-usage/custom-domains
- JWT signing keys, JWKS path, ES256/RS256/HS256 status, caching: https://supabase.com/docs/guides/auth/signing-keys
- Asymmetric keys default for new projects: https://supabase.com/blog/jwt-signing-keys
- API keys (publishable vs secret): https://supabase.com/docs/guides/api/api-keys
- PKCE flow (5 min code, same browser): https://supabase.com/docs/guides/auth/sessions/pkce-flow
- PKCE wire format (`/authorize`, `grant_type=pkce`, `auth_code`, `code_verifier`, refresh, logout):
  https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/GoTrueClient.ts
- Google provider setup + redirect allow-list: https://supabase.com/docs/guides/auth/social-login/auth-google
- Google OAuth testing vs production, basic scopes: https://support.google.com/cloud/answer/15549945
- PKCE test vector: RFC 7636 Appendix B, https://www.rfc-editor.org/rfc/rfc7636#appendix-B
