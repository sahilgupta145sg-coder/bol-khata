# Bol-Khata — security, privacy and cost-abuse audit

**Date:** 9 Dec 2026 · security-auditor · **Scope:** server.js, public/*, seed.js, Dockerfile,
docker-compose.yml, .env.example, .claude/settings.json, git history. Tested only against a local
server (port 3099, throwaway DATA_DIR). Nothing sent to the live site or outside services.

| Severity | Count |
|---|---|
| Critical | 1 |
| High | 4 |
| Medium | 7 |
| Low | 9 |

**Fine already:** khata ids are 96-bit `crypto.getRandomValues` (app.js:172), not guessable;
`../`, `%2e%2e`, `%2f` traversal → 403; `esc()` on every user string; WhatsApp/UPI links encoded;
keys server-side only, none in `git log -p --all`; zero runtime deps; cross-site requests with
X-Khata fail CORS preflight.

## C1 Critical (once keys are live) — unlimited abuse of paid AI endpoints
- **Where:** server.js:468-510, :302, :364, :398-401
- **Proof:** no auth, rate limit or budget on /api/stt (8 MB), /api/tts (2,400 chars), /api/ask,
  /api/parse. POST /api/customers stored a 3,000-char alias and an object alias (201); aliases are
  unbounded. llmParse (:302) and khataFacts (:282-298) send all names + aliases to the LLM, so a
  prompt can approach 2 MB per call.
- **Shopkeeper impact:** a bot burns the Sarvam credit; voice dies for every shop on finale day.
- **Fix:** per-khata + per-IP limits (30/min, 600/day) on all 5 routes; `AI_DAILY_BUDGET_INR` →
  keyless mode when over; aliases ≤10 × 40 chars, strings only; prompt payload ≤8 KB; TTS ≤300 chars;
  429 with hi/en message. **Owner:** backend-builder (P0-3).

## H1 High — shared "default" khata, writable cross-site
- **Where:** server.js:519-520, :50, :70
- **Proof:** `curl -X POST -H 'Content-Type: text/plain' --data '{"upi_id":"attacker@upi"}' /api/shop`
  changed the UPI ID; `GET /api/state` with no header returned customer phones; text/plain
  `/api/reset {"confirm":"yes"}` wiped it.
- **Shopkeeper impact:** anyone (or any web page) can read customers and dues, wipe the book, or
  redirect customer UPI payments.
- **Fix:** 401 if X-Khata missing/invalid (default only under NODE_ENV=test); require
  `Content-Type: application/json` on writes (415 otherwise). **Owner:** backend-builder.

## H2 High — disk can be filled
- **Where:** server.js:519-520 + :47-55; :459-466
- **Proof:** 200 `/api/health` calls with new ids created 200 seeded files (3.2 MB) in 3 s;
  3 × 4.9 MB audio uploads with no khata were all saved; audio never deleted, even on reset.
- **Shopkeeper impact:** disk fills, every shop's saves fail.
- **Fix:** open a slot only on routes that need it; create file on first write; cap new khatas per
  IP per day; audio needs valid khata, ≤1 MB / 20 s, 30/day, magic-byte check, 7-day cleanup,
  delete on reset; disk guard at 80%. **Owner:** backend-builder.

## H3 High — unknown paths never get a response
- **Where:** server.js:145
- **Proof:** `curl -m4 localhost:3099/nonexistent` timed out. `res.writeHead()` returns `res`, so
  `|| res.end(html)` never runs.
- **Shopkeeper impact:** refreshing a deep link hangs; bots can tie up connections.
- **Fix:** `res.writeHead(...); res.end(html);`; 404 for paths with an extension; e2e test.
  **Owner:** backend-builder.

## H4 High (legal) — DPDP gaps
- **Where:** app.js setup (:1774-1840), server.js:449, :459-466, :282-298
- **Proof:** no notice/consent strings; no export/erase; soft-deleted entries keep amount + transcript;
  audio kept forever; names, balances, phones sent to Sarvam/OpenAI/Anthropic; Singapore host;
  no breach runbook.
- **Shopkeeper impact:** penalties or loss of trust after a complaint or breach.
- **Fix:** hi+en notice + consent; privacy page listing processors and data location; CSV export;
  erase (khata + audio); scrub deleted entries after 30 days; 7-day audio retention;
  `docs/security/BREACH_RUNBOOK.md` (72 h). **Owner:** frontend-builder + backend-builder (P0-8).

## M1 Medium — entry edit skips the amount cap
- **Where:** server.js:452 · **Proof:** `PATCH /api/entries/e_seed29 {"amount":9e300}` saved;
  `1e999` saved Infinity. Breaks invariant 2.
- **Fix:** reuse POST check (isFinite, >0, ≤1e7, round to paise). **Owner:** backend-builder.

## M2 Medium — unvalidated entry/customer fields
- **Where:** server.js:437-439, :362-366, :398-402; app.js:759
- **Proof:** `items:[null]`, `audio_id:"../api/state"`, `created_at:"1990-01-01"` stored (Pinky showed
  13,490 days overdue); `itemsText()` crashes on null; `language` (2,000 chars) and `phone_source`
  unbounded; no alias count cap.
- **Fix:** schema checks (items ≤20 `{name≤40, qty, unit≤10}`; `audio_id` regex
  `^a_[a-f0-9]{10}\.(wav|webm)$`; date within last year; language and phone_source enums; ≤10
  aliases); null-safe `itemsText`. **Owner:** backend-builder + frontend-builder.

## M3 Medium — no security headers
- **Where:** server.js:119-122, :147
- **Fix:** CSP (`default-src 'self'`, Google Fonts allowed for now, `frame-ancestors 'none'`,
  `base-uri 'none'`, `'unsafe-inline'` in style-src only), nosniff, `Referrer-Policy: no-referrer`,
  HSTS in prod, `Permissions-Policy: microphone=(self)`. **Owner:** backend-builder (P0-6).

## M4 Medium — reset has no backup; the id is the only key
- **Where:** server.js:342-350; app.js:168-176
- **Shopkeeper impact:** a misheard "start afresh", shared phone or cleared browser loses the book.
- **Fix:** keep 3 backups before reset; audit log (P0-8); real auth (P0-2). **Owner:** backend-builder.

## M5 Medium — audio not scoped to a khata
- **Where:** server.js:523-528, :459-466
- **Proof:** audio uploaded without a khata is served to anyone at `/audio/a_xxx.wav`; content type
  from header, bytes unchecked.
- **Fix:** store under `audio/<khata>/`; require X-Khata to serve; play as blob; nosniff.
  **Owner:** backend + frontend.

## M6 Medium — 2 MB JSON body limit on every route
- **Where:** server.js:124-127, :133 · **Proof:** 1.9 MB body to /api/shop → 200.
- **Fix:** 16 KB data routes, 4 KB AI routes; check Content-Length first. **Owner:** backend-builder.

## M7 Medium — agent permissions in .claude/settings.json
- **Where:** :13, :19-22
- **Proof:** allowed `node -e` can read `.env` (bypasses the Read deny); `curl -s http://localhost:*`
  also matches `localhost.evil.com` / `localhost@evil.com`; git add/commit run without asking.
- **Risk:** a prompt injection could leak real API keys without Sahil seeing a prompt.
- **Fix:** move `node -e` to ask; pin curl to exact ports; consider ask for commit.
  **Owner:** Sahil decides (devops-release can draft).

## Low
- **L1** server.js:533, :509, :482 — `/index.html%00.js` → 500 with absolute server path; /api/parse
  and /api/stt echo 200 chars of provider error. Fix: generic error bodies.
- **L2** server.js:141 — `startsWith(PUBLIC_DIR)` without trailing separator (a sibling `public-x/`
  would be reachable; none exists). Fix: compare with `+ path.sep`; 400 on `\0`.
- **L3** server.js:480, :491, :501, :509, :532 — provider error bodies and full errors logged. Fix:
  log status + route + khata hash only.
- **L4** server.js:321-329 — /api/config reveals which paid keys are live. Fix: drop or gate.
- **L5** server.js:56-60 — LRU eviction mid-request can lose a write. Fix: refcount, or the DB (P0-1).
- **L6** app.js:155, :1017, :1287, :1543 — `t()` vars, ids, phones inserted unescaped (safe today,
  fragile). Fix: escape in `t()`; XSS name test. Owner: frontend-builder.
- **L7** Dockerfile:1, :6; compose:4, :15; seed.js:7-14 — floating base tag; `test/` in image; port on
  all interfaces; seed uses real-format phone numbers (demo WhatsApp could reach a stranger). Fix:
  pin digest, drop `COPY test`, obviously fake numbers, `SEED_DEMO=false` in prod.
- **L8** index.html:11-12, sw.js:16-19 — Google Fonts leaks shop IP; SW caches any response. Fix:
  self-host fonts; cache only same-origin `res.ok`.
- **L9** deps — 0 runtime; Playwright 1.63.0 dev; `npm audit` not run. Fix: run in CI.

**N/A:** JWT/session/migration (no login yet). Prompt injection changing amounts is mitigated by
`fromAi` validation; the remaining risk is cost (C1).

## Fix order
1. backend-builder: C1 before any real key goes live.
2. backend-builder: H1, H3, H2.
3. backend-builder: M1, M2 (+ frontend `itemsText`), M3, M6, L1-L5.
4. frontend + backend: H4, M5, L6, L8.
5. devops-release (Sahil approves): M7, L7, L9, BREACH_RUNBOOK.md.

Re-audit after steps 1-2.
