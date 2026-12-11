# Feature checklist (the tester's map)

The `feature-tester` walks this list **one feature at a time**, top to bottom. For each: run the
linked tests, try it by hand in the browser (phone size, Hindi then English), record the result.
A feature with no automated test is a gap — write the test, then mark it.

Status: ✅ tested & passing · ⚠️ works, test missing · ❌ broken · 🆕 not built yet (see BACKLOG)

| # | Feature | How to try it | Automated test | Status |
|---|---|---|---|---|
| F01 | Shop setup: name required | Tap Start with no name | `e2e/setup.spec.js` | ✅ |
| F02 | Setup: UPI validated / skippable / spoken | Type "sharma" → rejected; tap twice → skip; 🎙 | `e2e/setup.spec.js` | ✅ |
| F03 | Demo shop | Tap "Demo dukaan" → 8 customers | `e2e/setup.spec.js` | ✅ |
| F04 | New customer udhaar (needs tap) | "Ramu 100 udhaar" | `e2e/ledger.spec.js` | ✅ |
| F05 | Payment auto-saves in 3 s | "Verma ji ne 500 diye" | `e2e/ledger.spec.js` | ✅ |
| F06 | "nahi" stops auto-save | say "nahi" while counting down | `e2e/ledger.spec.js` | ✅ |
| F07 | Purchase split default (200 diye + 200 udhaar = 400) | "Vansh ne 200 diye aur 200 udhaar" | `e2e/ledger.spec.js`, `test/sentences.test.js` | ✅ |
| F08 | Flip cash ↔ old dues | tap "Yeh purane hisaab ka paisa tha" | `e2e/ledger.spec.js` | ✅ |
| F09 | Two customers in one sentence | "Pinky 50 udhaar, Abdul bhai ne 100 diye" | `e2e/ledger.spec.js` | ✅ |
| F10 | Item sums | "Pinky cheeni 90, tel 180 udhaar" | `e2e/ledger.spec.js` | ✅ |
| F11 | Devanagari sentences | "राकेश शर्मा ने 500 का सामान खरीदा, 200 दिए…" | `e2e/ledger.spec.js` | ✅ |
| F12 | English sentences | "Rakesh took goods worth 800, paid 300…" | `e2e/ledger.spec.js` | ✅ |
| F13 | Questions are never entries | "Kisne sabse lambe samay se paise nahi diye?" | `e2e/ledger.spec.js`, `test/commands.test.js` | ✅ |
| F14 | Customer balance question | "Abdul bhai ka kitna baaki hai" | `e2e/commands.spec.js` | ✅ |
| F15 | Shop-level questions without keys | "Kal kitna udhaar diya" | — | ❌ (BACKLOG P0-5) |
| F16 | Ask your khata with AI | same, with Sarvam key | `e2e/ai-mocked.spec.js` (AI mocked) | ✅ |
| F17 | Language switch by tap | 🌐 → हिंदी | `e2e/commands.spec.js` | ✅ |
| F18 | Language switch by voice, mid-card too | "English mein baat karo" | `e2e/commands.spec.js` | ✅ |
| F19 | Help | "madad" | `e2e/commands.spec.js` | ✅ |
| F20 | Customer count | "kitne grahak hain" | `e2e/commands.spec.js` | ✅ |
| F21 | Shop name by voice | "Dukaan ka naam … rakho" → "haan" | `e2e/commands.spec.js` | ✅ |
| F22 | UPI by voice | "UPI ID sharma store at the rate upi hai" | `e2e/commands.spec.js` | ✅ |
| F23 | WhatsApp reminder link | "Verma ji ko reminder send kare" | `e2e/whatsapp.spec.js` | ✅ |
| F24 | Devanagari reminder | "वर्मा जी को रिमाइंडर भेजें" | `e2e/whatsapp.spec.js` | ✅ |
| F25 | No phone → asks for number | "Pinky ko reminder bhejo" | `e2e/whatsapp.spec.js` | ✅ |
| F26 | Phone number by voice (Hindi words) | "पिंकी का नंबर जोड़ें" → speak digits | `e2e/whatsapp.spec.js` | ✅ |
| F27 | UPI pay link in reminder | reminder text has `upi://pay…&am=` | `e2e/khata-views.spec.js` | ❌ UPI ID is in the text, but no `upi://pay…&am=` link (`upiLink()` unused) |
| F28 | Receipt after payment (WhatsApp) | customer page → receipts on → pay | `e2e/khata-views.spec.js` | ✅ |
| F29 | Private khata per browser | two browsers | `e2e/privacy-layout.spec.js` | ✅ |
| F30 | Header never covers totals (360/412/1068) | look | `e2e/privacy-layout.spec.js` | ✅ |
| F31 | Customer list + detail + entry history | Grahak tab → tap a name | `e2e/khata-views.spec.js` | ✅ |
| F32 | Edit / delete an entry | customer page → entry → ✎ | `e2e/khata-views.spec.js` | ❌ Undo + "pichli entry hatao" work; no ✎/delete on customer-page rows |
| F33 | Settings: reset demo / start empty | Settings tab | `e2e/khata-views.spec.js` | ✅ |
| F34 | Offline queue (PWA) | DevTools offline → say an entry → back online; reload while offline | `e2e/offline.spec.js`, `e2e/durable-queue.spec.js` | ✅ |
| F35 | Auto-reload on new version when idle | deploy while app open | `e2e/offline.spec.js` | ✅ |
| F36 | Mic auto-listen + silence detection (Sarvam STT) | "Grahak khud bolega" | `e2e/whatsapp.spec.js`, `e2e/ai-mocked.spec.js` (STT mocked) | ✅ |
| F37 | AI double-check card notes (agree/fixed/unsure) | with Sarvam key | `e2e/ai-mocked.spec.js` (AI mocked) | ✅ |
| F38 | Sign in with Google | — | — | 🆕 P0-2 |
| F39 | Data survives redeploy | restart the server | `test/server-storage.test.js` (json + mocked Supabase) | ✅ code · live needs Supabase keys |
| F42 | Money said as "nahi diye" / "kal denge" is never saved | "Verma ji ne 500 nahi diye" | `test/voice-qa.test.js`, `e2e/not-entry-and-reminder-lang.spec.js` | ✅ |
| F40 | Rate limits / budget | — | — | 🆕 P0-3 |
| F41 | Download / delete my shop | — | — | 🆕 P0-8 |
