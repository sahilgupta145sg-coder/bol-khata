# Bol-Khata — from prototype to deployable product

_Written 9 Dec 2026 for the Round 3 finale (Sun 13 Dec). Prices checked on the web on 9 Dec 2026;
re-check before paying for anything._

## 1. Where we are

Working today (live on Render, 37 browser tests + 24 unit tests green):
- Voice entries in Hindi / Hinglish / English (Devanagari too): udhaar, payment, purchase split,
  multi-customer sentences, item sums, full settlement, questions about a customer.
- Confirm card with auto-save for confident entries, "nahi" to stop, flip cash ↔ old dues.
- Sarvam Saaras STT + Bulbul TTS + Sarvam-105B double-check (when keys are set); Chrome speech + rules
  when not.
- WhatsApp reminders and receipts via `wa.me` links (₹0), UPI pay link with amount.
- Phone numbers by voice (Hindi/English digit words), language switch by voice or tap,
  shop name / UPI by voice, help, "ask your khata".
- Private khata per browser, PWA with offline queue.

What stops it being a real product:

| Gap | Why it matters | Fix (see §3) |
|---|---|---|
| **Data is not durable** — Render free disk is wiped on deploy/restart | A shop loses its whole khata | Postgres (Supabase, Mumbai) |
| **No login** — khata lives in one browser's localStorage | New phone / cleared browser = khata gone; can't use 2 devices | Google sign-in now, phone OTP next |
| **No abuse/cost limits** on `/api/stt`, `/api/tts`, `/api/ask`, `/api/parse` | Anyone can burn the Sarvam credits once real keys are live | Per-khata + per-IP rate limits and a daily budget |
| A request without `X-Khata` lands in one shared `default` khata anyone can write | Data mixing, vandalism | Require an id/auth on every API call |
| No security headers, no privacy notice, no delete/export | DPDP Act + jury trust | §5 |
| With zero keys, shop-level questions ("kal kitna udhaar diya") get "Kiske khaate mein?" | Looks broken in demo if keys fail | Rules answers for shop totals |

## 2. Product principles (what the jury should feel)
1. **Speak, don't type.** Every action has a voice path; screens are for checking, not entering.
2. **Never wrong silently.** Unsure → ask. Money is never invented.
3. **Free for the shopkeeper by default.** The zero-key path (Chrome speech + rules) costs us ₹0 per shop.
   Paid AI only where it clearly helps (regional languages, noisy shops).
4. **Data stays the shop's, in India.** Exportable, deletable, stored in Mumbai.

## 3. Architecture for deployment

```
Phone (PWA, Chrome)                    Bol-Khata server (Node 22, 0 deps)            Supabase (Mumbai, ap-south-1)
 ├ mic → silence detection ─ audio ──▶  /api/stt  → Sarvam Saaras                    ├ Auth: Google OAuth (+ phone OTP later)
 ├ rules parser (offline)               /api/parse → Sarvam-105B + validation         ├ Postgres: shops, customers, entries,
 ├ Supabase JS: sign-in ──── JWT ────▶  verifies JWT (JWKS), maps user → shop         │   members (owner/helper), audit_log
 └ offline queue (IndexedDB)            /api/*  → Postgres via REST (PostgREST)       └ Row-level security: shop_id = user's shop
                                        rate limits + daily AI budget per shop
```

Decisions (architect agent writes the full ADRs in `docs/decisions/`):
- **Auth: Supabase Auth.** Google sign-in is free to run; Supabase's free plan includes 50,000
  monthly active users. Phone OTP is what most shopkeepers expect, but Indian SMS needs DLT
  registration (sender ID + templates approved) which takes days to weeks, and costs roughly
  ₹0.10–0.45 per delivered OTP (MSG91 ~₹0.15–0.25 at small volume). → Ship Google sign-in + "continue
  without account" (today's private khata) for the finale; add phone OTP (MSG91 or WhatsApp OTP)
  after DLT is approved. A guest khata must move into the account on first sign-in.
- **Database: Supabase Postgres in Mumbai.** Free plan: 500 MB per project, 2 active projects, 5 GB
  egress — a khata entry is ~300 bytes, so 500 MB ≈ 1.5 million entries. Catch: free projects
  **pause after 7 days with no database requests**; the server's health check should touch the DB
  so the existing UptimeRobot ping keeps it awake. Pro is $25/month when real shops depend on it
  (removes the pause, adds daily backups). Alternative: Neon free (up to 100 projects, scale to zero) —
  but then auth is a separate service.
- **Stay zero-dependency on the server**: talk to Postgres through Supabase's REST API with `fetch`,
  verify JWTs with Node's `crypto`. Keep the JSON-file store as the local/dev and fallback driver
  behind one storage interface, so tests and offline demos still run with no internet.
- **Hosting:** keep Render for the finale (it works; UptimeRobot keeps it awake). For production,
  Google Cloud Run in Mumbai (asia-south1) has a free tier of 2 million requests and 180,000
  vCPU-seconds a month and keeps latency low for Indian users; Render's nearest region is Singapore.
- **Multi-device:** account → shop → members (owner, helper). Helper can add entries, not delete or export.
- **WhatsApp:** keep `wa.me` click-to-chat links (free, no approval). The WhatsApp Business API
  (automatic reminders) charges per message and needs Meta approval — a later, paid-tier feature.

## 4. Cost per shop (what keeps it cheap for the user)

Sarvam rates (docs.sarvam.ai, 9 Dec 2026): Speech-to-text ₹30/hour (billed per second);
Bulbul v3 TTS ₹30 per 10,000 characters (Bulbul v2 ₹15); Sarvam-105B has introductory pricing
through the end of 2026. Every account starts with free credits.

Assume a busy shop: 40 voice entries a day, ~5 s of speech each, ~60 characters spoken back.

| Item | Per month | Cost |
|---|---|---|
| Speech-to-text | 40 × 5 s × 30 = 1.7 h | ≈ ₹50 |
| Voice reply, Bulbul v3 | 72,000 chars | ≈ ₹216 → **cut to ≈ ₹45** with short replies + cached fixed phrases, or use Chrome's free voice for Hindi/English |
| Sarvam-105B double-check | ~2 M tokens | small (introductory pricing) |
| Hosting + DB | shared | ₹0 on free tiers until ~hundreds of shops |

**Pricing idea for the pitch:** Free forever on Chrome speech + rules (₹0 cost to us). "Bol-Khata
Plus" ₹49–99/month for Sarvam accuracy in 11 Indian languages, noisy-shop mode, multi-device,
cloud backup. Unit cost ≈ ₹60–100/shop/month at heavy use, much less at typical use — so price on
usage tiers, and keep the free tier genuinely useful.

## 5. Compliance and trust (DPDP Act 2023 + DPDP Rules 2025)
The Rules were notified on 13–14 Nov 2025 with a phased rollout; the main obligations (notice,
security safeguards, breach reporting, data-principal rights) apply from **May 2027**. Penalties reach
₹250 crore for failing to keep reasonable security safeguards. Building it in now is cheap and a
strong jury point.

Bol-Khata holds personal data about **two groups**: the shopkeeper (account) and the shop's customers
(names, phone numbers, debts). For the shop's customer list, the shop decides why data is collected;
Bol-Khata processes it for the shop.

Build list:
- Plain-language notice at sign-up (Hindi + English): what we store, why, where (India), how long.
- Consent checkbox; withdraw = delete account.
- "Download my khata" (CSV/PDF) and "Delete my shop" (hard delete after 30 days, logged).
- Encryption in transit (HTTPS) and at rest (Postgres), keys only on the server, RLS per shop.
- Audit log of edits/deletes (also a dispute-resolution feature for shopkeepers).
- Breach plan: detect → inform affected users → detailed report to the Data Protection Board
  within 72 hours. Keep a one-page runbook in `docs/security/`.
- Store data in India (Supabase Mumbai). Voice recordings: keep max 7 days, then delete.
- No children's accounts (18+ checkbox).

## 6. Release path
1. **Finale build (by 12 Dec night):** P0 items in `docs/BACKLOG.md`.
2. **Pilot (Jan):** 5–10 real kirana shops, phone OTP, daily backups, Sentry-style error alerts.
3. **Play Store:** wrap the PWA as a Trusted Web Activity (Bubblewrap); Google Play developer account
   is a one-time fee.
4. **Paid tier:** Razorpay subscriptions + usage caps.

## Sources
- Sarvam pricing: https://docs.sarvam.ai/api/getting-started/pricing · https://sarvam.ai/api-pricing
- Supabase free plan & pause rule: https://supabase.com/docs/guides/platform/billing-on-supabase · https://supabase.com/pricing
- Neon vs Supabase free plans: https://neon.com/guides/neon-vs-supabase-free-plan
- Cloud Run pricing & Mumbai region: https://cloud.google.com/run/pricing
- SMS OTP prices in India: https://productgrowth.in/numbers/sms-otp-cost-india/ · https://www.messagecentral.com/en-in/blog/sms-otp-pricing-india
- DPDP Rules 2025: https://pib.gov.in/PressReleasePage.aspx?PRID=2190655 · https://www.mondaq.com/india/privacy-protection/1707558/digital-personal-data-protection-rules-2025-highlights
- Claude Code subagents / agent teams / skills: https://code.claude.com/docs/en/sub-agents · https://code.claude.com/docs/en/agent-teams · https://code.claude.com/docs/en/skills
