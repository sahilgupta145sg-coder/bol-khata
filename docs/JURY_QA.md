# Jury Q&A — short answers (finale, 13 Dec 2026)

Numbers come from our design docs (docs/decisions/002-ai-first-voice.md, 003-stock.md, 004-auth.md) and
prices checked on 9–11 Dec 2026. Say "about" — these are estimates, not audited figures.

## Cost and AI
**Q: What does the AI cost per shop?**
About **6–8 paise per spoken sentence** (Sarvam speech-to-text + Sarvam-105B). A typical shop is about
**₹50–70 a month**; a very busy shop (150 sentences/day) about ₹175–255.

**Q: How do you stop AI costs from running away?**
Three caps, all already live:
1. **Per shop:** 30 AI calls a minute and 600 a day.
2. **Per network:** one Wi-Fi/IP can use at most 10% of the day's budget, and new shops per network per day are capped.
3. **Global daily budget** (`AI_DAILY_BUDGET_INR`): when it's reached, the app switches to free on-phone
   understanding — it keeps working, it just stops spending.
Only saved shops can use paid AI, so creating fake shops doesn't help an abuser.

**Q: Who pays for that?**
Free tier: a daily AI allowance per shop, then free on-phone understanding. **Bol-Khata Plus (₹49–99/month)**:
AI on every sentence, regional languages, multi-device, cloud backup, stock insights. Plus pays for itself
at our unit cost.

**Q: What happens at 10,000 shops?**
Typical shops: roughly ₹5–7 lakh a month in AI, covered if ~15–20% are on Plus. Hosting and database stay
small (a khata entry is ~300 bytes). Sarvam's pay-as-you-go limit (60 AI calls/minute) means moving to
their Pro plan at around 400 active shops — planned.

**Q: Sarvam's introductory price ends 31 Dec 2026. Then what?**
The AI layer is behind one module, so we can switch models (Sarvam, Gemini, others) without touching the app,
and we only call AI where it adds value. Price risk is real; caps and the free fallback contain it.

**Q: What if Sarvam is down or slow?**
After 4.5 seconds the app uses our on-phone rules and still shows the card. Nothing is lost: entries queue
on the phone when the server or internet is down and sync later.

**Q: Can the AI make up an amount?**
No. Every rupee the AI returns is checked against what was actually said. If it doesn't match, the entry
waits for a tap. "500 nahi diye", "kal denge", questions with numbers — nothing is saved.

**Q: Is it just speech-to-text plus rules?**
No. Sarvam hears the voice, then **Sarvam-105B reasons** over a snapshot of the whole shop (customers,
balances, 30 days of entries, stock with dates, supplier) and the last few turns of conversation, and decides
actions: sales split into paid/udhaar, payments, new customers, many stock items at once, edits, reminders with
a 30-day statement, supplier orders, answers, or a follow-up question. Live test on 87 real sentences in
7 languages: 75% on the first run, then fixes (re-tested on 13 Dec). Customer phone numbers are never sent to the AI.

**Q: What does the AI really cost?** (measured) About ₹0.10 per sentence for understanding on Sarvam-105B with
reasoning on; with speech-to-text and spoken replies, roughly ₹0.30–0.40 per interaction. Daily cap today: ₹500.

## Product and market
**Q: Who is this for, and why voice?**
Kirana owners who run udhaar on paper. At the counter their hands are busy and many aren't comfortable
typing — but everyone can talk. Voice turns a 30-second typed entry into a 3-second sentence.

**Q: How big is it?**
India has more than a crore kirana shops, and udhaar is how most of them keep regular customers. Even a
small share paying ₹49–99/month is a large business — and the khata data later enables lending (with consent).

**Q: Khatabook and OkCredit already exist. What's your edge?**
They're typing-first. We're **voice-first in Hindi and Indian languages**, we understand natural speech
("do sau diye aur do sau udhaar" = one ₹400 purchase), we never save unsaid money, and we add stock by voice.
**Moat:** our understanding layer and the corrections data from real shops (opt-in, anonymised).

**Q: Why would a shopkeeper trust it with money?**
Unsure entries never save on their own; every entry keeps the words that were spoken; data stays in India;
they can download or delete it.

## Risks
| Risk | How we handle it |
|---|---|
| Noisy shop, wrong hearing | Sarvam speech model tuned for Indian accents + customer names as hints; headset; "nahi" cancels; cards for anything unsure. |
| AI cost / price change | Per-shop, per-network and daily caps; free fallback; model can be swapped. |
| Internet drops | Works offline; entries queue and sync. |
| Data loss | Database in Mumbai (Supabase), backups before any reset, entries never thrown away on errors. |
| Privacy law (DPDP) | Consent at sign-up, privacy page, data in India, voice clips deleted after 7 days. Download/delete-my-shop is next. |
| Abuse / bots | Rate limits, budget share per network, saved-shop-only AI, security headers, audited. |
| Adoption | Free tier that works fully; Hindi-first screens; WhatsApp reminders from the shop's own number. |

## Tech depth (if asked "what did you build beyond the APIs?")
- Our own Hindi/Hinglish/English understanding rules (works with zero keys) + AI-first with money validation.
- Purchase-split logic, corrections ("nahi nahi 100"), negation and promise detection, multi-customer sentences.
- Offline-first app with a sync queue; guest → Google account migration without losing data.
- Rate limits, budget control, security audit fixes; ~340 unit + 160 browser tests.

## What's not done (be honest if asked)
Fully automatic WhatsApp sending (needs Meta's paid Business API), phone OTP login (needs DLT registration),
reading stock from photos, and the paid insights screen — all on the roadmap.
