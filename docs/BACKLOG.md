# Backlog

Finale: **Sun 13 Dec 2026**. P0 = must be done and deployed by the night of Sat 12 Dec.
P1 = good to build on the day or right after. P2 = roadmap for the pitch.
Each item: owner agent → acceptance criteria (AC). Tick `[x]` only when the Definition of Done in
`CLAUDE.md` is met.

## P0 — before the finale

### P0-1 Durable data (no khata is ever lost)  · architect → backend-builder
Status 11 Dec: code done and tested (json + mocked Supabase, restart test, backup script, health touches DB,
phone keeps entries on 5xx/offline). **Live still pending:** Sahil creates Supabase project + keys in Render, then deploy.
- [x] ADR in `docs/decisions/001-storage.md` (Supabase Postgres Mumbai vs Neon vs Render disk).
- [x] One storage interface (`storage.js`, wired in `server.js`); drivers: `json` (local/dev/tests, default) and `supabase`.
  Chosen with `STORAGE=json|supabase`.
- AC: redeploying / restarting the server keeps every shop's data; `npm run test:all` passes with
  the json driver; an e2e test with the supabase driver mocked (or a test project) passes.
- AC: `/api/health` touches the DB so the uptime pinger stops the free project from pausing.
- AC: a one-command export of all data (`node scripts/backup.js`) for nightly backup.

### P0-2 Sign in with Google + guest mode
Status 12 Dec: built and tested (ADR 004); Supabase + Google configured; live after deploy.  · architect → backend-builder + frontend-builder
- [ ] Supabase Auth (Google). Server verifies the JWT with JWKS using Node `crypto` (no deps).
- AC: new user: "Google se login karein" or "Bina login ke chalaayein" on the first screen.
- AC: signing in on a second device shows the same khata.
- AC: a guest who signs in keeps everything they entered as guest (migration, tested).
- AC: signing out clears the khata from that browser.
- AC: every API call needs a valid session or guest id; a request with neither is rejected (no shared `default` khata in production).
- AC: works when Supabase keys are not set (falls back to guest-only, app still fully usable).

### P0-3 Cost and abuse protection
Status 12 Dec: built, reviewed, security re-audited (rate limits, daily budget, per-IP share, audio caps).  · backend-builder, reviewed by security-auditor
- AC: per-khata and per-IP rate limits on `/api/stt`, `/api/tts`, `/api/parse`, `/api/ask`, `/api/audio`
  (e.g. 30/min, 600/day), with a clear Hindi/English message when hit; voice falls back to Chrome speech.
- AC: a global daily Sarvam budget (`AI_DAILY_BUDGET_INR`); over budget → keyless mode, owner sees why.
- AC: audio uploads capped by size and duration; old audio files deleted after 7 days.
- AC: e2e/unit tests prove limits trigger and the app keeps working.

### P0-4 Real keys, end to end
Status 12 Dec: AI-first (ADR 002) built; Render has SARVAM_API_KEY + AI_MODE=ai_first; live phone check pending deploy.  · voice-nlu-engineer + devops-release
- AC: with real `SARVAM_API_KEY` on the live site: STT, TTS and 105B double-check all work on a phone
  in Hindi, Hinglish and English; one regional language (Marathi or Tamil) demoed.
- AC: when Sarvam is slow (>4.5 s) or down, the card still appears from the rules parser and nothing breaks.
- AC: `/api/config` and the settings screen show which engines are live (no brand tags on the main screen).

### P0-5 Shop-level questions without AI
Status 12 Dec: done (public/answers.js, voice-qa 48/48).  · voice-nlu-engineer
Found 9 Dec: with zero keys "Kal kitna udhaar diya" → "Kiske khaate mein?".
- AC: rules answer: aaj/kal/is hafte/is mahine kitna udhaar diya / kitna paisa aaya / kul baaki /
  sabse zyada baaki kiska / kisne sabse lambe samay se nahi diya — in hi + en, with and without keys.
- AC: unit tests for each phrasing (Devanagari + Roman).

### P0-6 Security hardening
Status 12 Dec: High/Critical fixed and re-audited; see docs/security/REPORT.md.  · security-auditor → backend-builder
- AC: `docs/security/REPORT.md` with findings ranked; all High/Critical fixed.
- AC: security headers (CSP, X-Content-Type-Options, Referrer-Policy, frame-ancestors none, HSTS).
- AC: static file serving cannot escape `public/`; JSON bodies size-limited per route.
- AC: no secrets or phone numbers in logs.

### P0-7 Onboarding that a shopkeeper finishes in 60 seconds  · frontend-builder, ux-reviewer
- AC: sign in → shop name (speak or type) → UPI (speak, type or skip) → language → a 3-step
  "try saying…" tutorial that makes one real entry.
- AC: every step works by voice; ux-reviewer screenshots at 360px approve it.

### P0-8 Privacy and trust screens (DPDP-ready)
Status 12 Dec: consent at sign-in + /privacy page done; download/delete shop and audit log NOT done.  · frontend-builder + backend-builder
- AC: notice + consent at sign-up (hi + en), privacy page.
- AC: "Khata download karein" (CSV and printable PDF/HTML) and "Dukaan delete karein" (confirm by voice + tap).
- AC: audit log of edits/deletes visible on each customer's page ("kisne kab badla").

### P0-9 Finale demo readiness  · devops-release + feature-tester
- AC: `/demo-prep` passes: live site warm, demo reset works, headset mic test, offline fallback,
  a printed QR to the live site, a 3-minute demo script in `docs/DEMO_SCRIPT.md`.
- AC: full `docs/FEATURES.md` walk on the live site, all green, screenshots saved.

## Stock (ADR 003)
Status 12 Dec: voice stock in/out, cash sales, sale lines on khata cards, low-stock alerts, WhatsApp order list, Settings → Stock. Photo reading and Plus insights UI not done (server parts behind flags).

## P1 — on finale day / right after
- [ ] Phone OTP login (MSG91 or WhatsApp OTP; DLT registration needed for SMS).
- [ ] "Aaj ka hisaab" spoken summary + end-of-day WhatsApp summary to the owner.
- [ ] Customer view link: the customer opens a read-only link to their own khata + UPI pay button.
- [ ] Multi-device roles: owner and helper (helper can't delete or export).
- [ ] Edit/undo by voice: "pichli entry galat thi", "Verma ji ka 500 hatao".
- [ ] Regional languages via Sarvam: Marathi, Tamil, Telugu, Bengali, Gujarati, Kannada (UI strings + parser hints).
- [ ] Noisy-shop mode: push-to-talk, louder confirmation, headset hint.
- [ ] Error monitoring (free tier) + uptime alerts to Sahil's email.

## P2 — roadmap for the pitch
- Play Store app (Trusted Web Activity).
- Bol-Khata Plus subscription (Razorpay), usage caps.
- Automatic WhatsApp reminders via Business API (paid per message).
- Risk signals: who is slipping, weekly collection plan; optional credit history for lenders (with consent).
- Voice stock notes ("10 kilo cheeni aayi") and simple GST bills.
