# UX review — every screen at 360 px, Hindi + English

_9 Dec 2026, `ux-reviewer`. Zero-key path (Chrome speech + rules parser, no Sarvam/LLM keys),
demo shop, 360 x 780 phone viewport. Sentences were typed through `window.BolKhata.handleUtterance`
(the same path as the mic). Screenshots: `docs/ux/screens/` (58 PNGs, `360-<lang>-<nn>-<screen>.png`).
`-full` files are full-page captures of the same screen. No product code was changed._

Persona: Ramesh, 52, kirana owner, reads Hindi slowly, cracked Android screen, customers waiting.

## What already works well
- The confirm card (`360-hi-08-confirm-autosave.png`) is the best screen: huge ₹500, green "PAISE MILE",
  Pehle baaki → Ab baaki, countdown bar, two big buttons (≥ 56 px tall). Clear at a glance.
- Red = udhaar, green = paise mile is used everywhere and consistently (home list, customer list, khata table).
- WhatsApp reminder card (`360-hi-17-whatsapp-reminder.png`) shows the exact message, last 4 entries and the UPI ID — trustworthy.
- Customer detail (`360-hi-25-customer-detail-full.png`) reads like a paper khata: date / udhaar / jama / baaki,
  plus the words the shopkeeper actually said. Very strong for trust.
- Keypad (`360-hi-13-edit-amount-keypad.png`) has big keys, nothing cut off.
- No horizontal overflow on any screen at 360 px (`scrollWidth` = 360 on all 58).

---

## Blocker (fix before the finale)

### B1. The app's own English example creates a fake customer "How Much Does"
`360-en-27-hint-example-misread.png` — tapping the home hint **"How much does Abdul owe"** (shown under
"TRY SAYING" in English mode) opens a NEW CUSTOMER card named "How Much Does", CREDIT GIVEN ₹ ?. A juror
who taps the suggested sentence sees the app fail at once. "how much does Abdul bhai owe" gives
"I could not hear clearly" (`360-en-15-answer-balance.png`).
**Fix (voice-nlu-engineer):** treat `how much / what is ... balance / owe(s)` + a known name as
`balance_query` (rule 4: a question with no amount is never an entry). Until then, change the English hint to
"What is Abdul bhai's balance", which works (`360-en-28-answer-balance-working.png`). Add both to e2e.

### B2. "send reminder to Verma ji" → "Which customer?" in English
`360-en-17-whatsapp-reminder.png`, `360-en-18-ask-phone.png` — the most natural English phrasing fails even
though Verma ji / Pinky exist. "Remind Verma ji" works (`360-en-29-whatsapp-reminder-working.png`).
**Fix:** parser must strip `send reminder to / send a reminder to / remind` before name matching. Add e2e.

### B3. Split card: the Save buttons are hidden below the tab bar
`360-hi-11-split-card.png`, `360-en-11-split-card.png` — for "Rakesh Sharma ne 500 diye aur 200 udhaar"
the card is ~1,050 px tall; "Sahi hai / Galat hai" are under the bottom nav and the mic is pushed off screen.
Ramesh will think the app is stuck. (After the flip, `360-hi-12-split-flipped.png`, they just fit.)
**Fix (frontend-builder):** on any card, `scrollIntoView({block:'end'})` the actions row, or make the
actions row `position: sticky; bottom: <tab-bar height>`. Shorten the card: put the "Saman ₹700 = ₹500 cash +
₹200 udhaar" banner **instead of** the grey cash row + "Khaate mein nahi judta" line, not in addition to it.

---

## Major

### M1. "Hindi" mode is Roman Hinglish, not Hindi script
All `360-hi-*` screens — the language chip says **हिन्दी**, but every label is Latin script
("Aaj udhaar diya", "Sahi hai", "Grahak"). A shopkeeper who reads Hindi slowly reads Devanagari, not
Roman. Only customer names like सुनीता देवी are in Devanagari.
**Fix:** add a `hi-Deva` string set (or make `hi` Devanagari and keep Hinglish as a third option
"Hinglish"). Core words first: आज उधार दिया / आज पैसे मिले / कुल बाकी / सही है / गलत है / ग्राहक / दुकान /
बोलिए / याद दिलाओ / हिसाब. Keep numbers as ₹ digits.

### M2. Disabled languages + "Sarvam key chahiye" on the very first screen
`360-hi-01-setup.png`, `360-en-01-setup.png`, `360-hi-21-language-picker.png` — 4 of 6 language tiles are
greyed out with developer jargon ("Sarvam key chahiye" / "needs Sarvam key"). To a shopkeeper it looks
broken; to a juror it looks unfinished. It also pushes the main button off screen (M3).
**Fix:** when the key is missing, hide unavailable languages; show one line instead:
"Aur bhashayein jald aa rahi hain" / "More languages coming soon".

### M3. Setup: the "Meri dukaan shuru karein" button is below the fold
`360-hi-01-setup.png`, `360-en-01-setup.png` — the sheet is 798 px tall in a 718 px area; the main button is
half cut at 780 px tall and fully hidden on a 640 px phone. Five decisions on one screen (language, name,
UPI, start, demo).
**Fix:** two steps. Step 1: only Hindi / English (two huge tiles) — tap = next. Step 2: shop name (+ optional
UPI) and a sticky full-width green "Shuru karein" button. Move "Pehle demo dekhein" to a text link.

### M4. Setup errors appear as a 2.6-second toast that covers the field it talks about
`360-hi-02-setup-need-name.png`, `360-hi-03-setup-upi-error.png`, `360-hi-04-setup-upi-ask.png` — the black
toast sits on top of the UPI input, has 5 lines of text, and vanishes in 2.6 s, before a slow reader
finishes. The UPI-ask message tells him to press the same button again to skip — hard to understand.
**Fix:** show the error inline, in red, under the field, and keep it until the field changes:
"UPI ID galat lag rahi hai — jaise sharma@okaxis" / "This UPI ID looks wrong — e.g. sharma@okaxis".
For a missing UPI, show a clear second button: "UPI baad mein" / "Add UPI later".

### M5. Settings show raw developer text
`360-hi-26-settings.png` — "AWAAZ KA ENGINE: Speech-to-text: Browser (Chrome) · Understanding: Built-in
Hinglish parser · WISPR_API_KEY — key not set" in English, inside Hindi mode.
**Fix:** hide this block behind a long-press on the version number or `?debug=1`. For the shopkeeper show
one line: "Awaaz: ✅ chal rahi hai" / "Voice: ✅ working".

### M6. Offline: the saved entry is invisible
`360-hi-27-offline.png`, `360-en-26-offline.png` — after "Joshi Kaka ne 50 diye" offline, the card says
"Internet nahi hai. Baad mein bhejenge." but today's totals and the history list don't change. Ramesh can't
tell if the ₹50 was recorded and may say it again (double entry when back online).
**Fix:** show queued entries in the history list with a ⏳ badge and include them in "Aaj paise mile".
Card copy: "✅ Joshi Kaka ₹50 likh liya. Internet aate hi bhej denge." / "✅ Saved Joshi Kaka ₹50. Will sync when online."

### M7. Ask-for-phone card mentions a "Contact" option that isn't there
`360-hi-18-ask-phone.png`, `360-en-30-ask-phone-working.png` — text says "Contact se chuniye ya number
boliye" but there is no Contact button (Contact Picker API is missing on many phones). Also "Type" is
English in Hindi mode; "Baad mein" sits alone on a third row.
**Fix:** only mention Contact when the button is shown. Hindi button: "⌨️ Likhiye". Put the three buttons in one
column, full width, primary first.

### M8. Bottom tab bar covers content on every long screen
`360-hi-06-home-demo.png` (Bhejo button clipped), `360-hi-20-help.png` (last help items under the bar),
`360-hi-25-customer-detail-full.png` (khata rows under the bar).
**Fix:** `padding-bottom: calc(<tab-bar height> + 16px + env(safe-area-inset-bottom))` on `#view`.

---

## Minor

| # | Screen | Problem | Fix |
|---|---|---|---|
| m1 | `360-hi-10-new-customer-card.png` | "✎ Naam badlo" link is 94 × 25 px; ✎ amount buttons 40 × 40 px (< 48) | min 48 × 48 px hit area (padding) |
| m2 | `360-hi-08-confirm-autosave.png` | "✎ Rakam badlo" 288 × 39 px | min-height 48 px |
| m3 | `360-hi-24-customer-detail.png` | "← Wapas" 72 × 37 px; receipt checkbox 13 × 13 px | 48 px back button; toggle switch ≥ 48 px with the whole row tappable |
| m4 | all home screens | Language chip in header 72 × 41 px | min-height 48 px |
| m5 | all | Secondary text 11–13 px (dates "9 Dec, 12:27 am", totals labels, "17 din" badge 11 px, khata table header 12 px) | min 14 px; badge 13 px bold |
| m6 | `360-hi-13-edit-amount-keypad.png` | ✓ key looks like every other key; title doesn't say whose amount | green ✓ key; title "Rakesh Sharma — udhaar ki rakam" |
| m7 | `360-hi-22-customers.png` | "17 din" red badge is unexplained | "17 din se baaki" / "due 17 days" |
| m8 | `360-hi-22-customers.png` | No sort/filter, no list total, no "naya grahak" path (voice only) | header line "8 grahak · ₹3,900 baaki"; sort by most due (already) — say so |
| m9 | `360-en-26-offline.png` | "1 entries waiting" | plural: "1 entry waiting" |
| m10 | `360-en-01-setup.png` | After choosing English the header chip behind the sheet still says "हिन्दी" | re-render header chip on language tap |
| m11 | `360-hi-01-setup.png` | A brand-new khata shows "Gupta Kirana Store" and demo entries behind the setup sheet (seen with `SEED_DEMO=true`) | check on live; hide header shop name until setup is done |
| m12 | `360-hi-05-new-shop-empty-home.png` | New empty shop: hints use Rakesh / Verma / Abdul who don't exist; history shows a bare "—" | empty state: "Abhi koi hisaab nahi. Mic dabaiye aur boliye: 'Ramu 100 udhaar'" |
| m13 | `360-hi-11-split-card.png` | Tag "CASH MILA (IS SAMAN KA)" wraps into 2 lines in caps; flip link "Yeh purane hisaab ka paisa tha" wraps | shorter: "💵 Cash mila" + sub-line; flip link full width |
| m14 | `360-hi-26-settings.png` | "Khaali khata shuru karein" (wipes data) sits next to "Demo data wapas laayein", same style | make the reset red-outlined, move it to the bottom under "Khatra" / "Danger" |
| m15 | `360-hi-17-whatsapp-reminder.png` | Header "WHATSAPP MESSAGE TAIYAAR · VERMA JI · 90099…" in small caps wraps | two lines: name big, number small |

---

## Screens covered
Setup (start, name missing, UPI wrong, UPI ask), new empty shop home, demo home + full page, auto-save
confirm card, after "nahi", new-customer card, split card, flipped split card, edit-amount keypad, items
card, balance answer, shop-count answer, WhatsApp reminder, ask-for-phone, phone keypad, help, language
picker, customers list, customer detail, settings, offline — each in `hi` and `en` (English extras 27–31
show the misread hint and the phrasings that do work).

Not covered: 412 px width, keyed path (Sarvam/LLM), real mic flow, receipt toggle on, multi-customer card.
