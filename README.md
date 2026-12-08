# Bol-Khata · बोल-खाता

**A credit ledger (khata) that kirana shop owners run by speaking.**

> "Sharma ji, do kilo cheeni, ek tel, saadhe teen sau udhaar."
> → Bol-Khata: *"Rakesh Sharma, 350 rupaye udhaar. Theek?"* → saved, with the voice clip as proof.

Built for **India Runs on Voice** (Scaler × Wispr Flow) · Theme: **Livelihoods and small business**

---

**Live demo:** https://bol-khata-olq8.onrender.com (open in Chrome; free hosting, so the first load after a quiet spell can take about a minute)

## Run it (one command, no keys)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome** (desktop or Android). On first open you pick a language and either **start your own shop** (name, optional UPI ID, an empty khata) or **see the demo shop** with 8 customers and two weeks of udhaar.

- **Every browser gets its own private khata.** Two people on the same link (or two judges on the live demo) never see or overwrite each other's data.

- **No API keys are needed.** Speech recognition and the spoken read-back use Chrome's built-in engines. Understanding the sentence is done by Bol-Khata's own Hinglish parser.
- No microphone? Type the same sentences in the box under the mic, or tap any of the example sentences.
- Without Docker: `node server.js` (Node 20+, no `npm install` needed, zero dependencies).

## Try these (speak or type)

| You say | What happens |
|---|---|
| `Sharma ji, do kilo cheeni, saadhe teen sau udhaar` | Two Sharmas exist → *"Rakesh Sharma ya Mohan Sharma?"* → say "Mohan" |
| `Rakesh Sharma 340 udhaar` | Read back aloud, auto-saves after a 4-second countdown unless you say "nahi" |
| `nahi, 430` (while a card is open) | Corrects the amount and reads it back again |
| `Verma ji ne paanch sau diye` | Payment, new balance spoken |
| `Abdul bhai ka kitna baaki hai` | Balance spoken + "Yaad dilao" button |
| `Pinky ko yaad dilao` | No number saved → asks for it by voice, then opens WhatsApp |
| `Guddu 60 udhaar` | New customer → "Save karein?" → then "Contact se jodein ya number boliye?" |
| `Pinky ka number nau aath saat chhe paanch, chaar teen do ek shunya` | Number read back in two halves; fix one half with "pehla hissa …" |
| `Pinky 5000 udhaar` | Far above Pinky's usual → read back digit by digit, never auto-saved |
| `pichla wala hatao` | Undo the last entry (after "haan") |
| `aaj ka hisaab` / `sabse zyada kiska baaki hai` | Spoken daily summary / top dues |

Desktop: hold the **space bar** to talk. Phone: hold the mic button, or tap once and speak until you pause.

## Why voice comes first

At the counter, the owner's hands are busy weighing, packing and taking cash, but his voice is free. India has ~13 million kirana stores and only ~1.4 million are digitised. Typing names and amounts into a ledger app mid-rush doesn't happen, so credit goes into a paper khata from memory, or not at all. Bol-Khata records udhaar in one spoken sentence.

## What makes it work in a real shop

- **Indian number words:** dedh sau (150), dhai sau (250), saadhe teen sau (350), paune paanch sau (475), sava do hazaar (2250), plus digits, ₹ and "1,200".
- **Nicknames and spelling:** "Sharma ji", "Bunty", "Pinki/Pinky", Devanagari or Roman script all reach the right customer (fuzzy matching on a spelling-tolerant skeleton).
- **Rush-hour confirmation:** confident entries auto-save after 4 seconds unless the owner says "nahi". Unsure ones (new name, two matches, unusual amount) always wait for "haan".
- **Never a silent mistake:** every entry is read back. Ambiguity gets one short question, and the voice clip is kept as proof in disputes.
- **Phone numbers by voice:** any style ("nau aath", "double five", "ninety eight", +91, leading 0), validated as 10 digits starting 6–9, read back in two halves, fix just one half, duplicate check with merge, "customer khud bolega", keypad after two failures, welcome WhatsApp to catch wrong numbers on day one.
- **WhatsApp reminders and receipts:** say "Verma ji ko yaad dilao" and a preview of the message appears (balance, recent udhaar and jama, the shop's UPI ID). One tap opens WhatsApp with it filled in; the owner presses Send from his own number.
- **First-time setup by voice:** language, shop name (spoken or typed) and UPI ID; "Nayi shuruaat" in settings starts afresh or brings the demo back.
- **Offline:** the app shell is cached (PWA). Entries made without internet are queued and sent later, with no double counting (idempotent `client_id`).

## Speech engines (optional keys)

| Layer | No keys (default) | With keys |
|---|---|---|
| Speech-to-text | Chrome Web Speech (hi-IN / en-IN) | **Wispr Flow API** (`WISPR_API_KEY`), customer names sent as `dictionary_context` · **Sarvam Saaras** (`SARVAM_API_KEY`), 22 Indian languages, customer names as key terms |
| Spoken replies | Browser voice | **Sarvam Bulbul** |
| Understanding | Built-in Hinglish parser | + any LLM (`LLM_API_KEY` or `ANTHROPIC_API_KEY`), **only called when the parser is unsure** (keeps cost near zero) |

Every provider falls back to the next one if it fails, and back to the browser if all fail. Copy `.env.example` to `.env` to add keys. Marathi, Tamil, Bengali and Gujarati are enabled when a Sarvam key is set (Saaras translates them, so the same ledger logic applies).

## Project layout

```
server.js            zero-dependency Node server: JSON store, REST API, Wispr/Sarvam/LLM adapters
seed.js              demo shop (8 customers, 30 entries)
public/parser.js     the Hinglish parser: numbers, intents, names, phone numbers (runs in browser + Node)
public/app.js        voice UI: listening, read-back, cards, countdown, phone flow, WhatsApp, offline queue
public/styles.css    large text, high contrast, one-thumb layout
public/sw.js         offline app shell
test/parser.test.js  14 tests: number words, Devanagari, nicknames, ambiguity, corrections, phone numbers
```

Run the tests: `node --test`

## Built by voice

This project was built hands-free with **Wispr Flow**: the idea, the specs and every instruction to the AI coding assistant were spoken, not typed.

## License

MIT

## Building it further with Claude Code

This repo is set up for Claude Code with a team of agents (builders, feature testers, voice QA,
security auditor, code reviewer, UX reviewer, devops). Start with `docs/CLAUDE_CODE_SETUP.md`.
Plan and research: `docs/PRODUCT_PLAN.md` · Work queue: `docs/BACKLOG.md` · Feature checklist: `docs/FEATURES.md`.

Tests: `npm test` (unit) · `npm run test:e2e` (browser, phone-size, no keys) · `npm run test:all`.
