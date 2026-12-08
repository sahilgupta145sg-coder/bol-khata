# Bol-Khata — guide for Claude Code

Voice-first udhaar (credit) ledger for Indian kirana shops. The shopkeeper speaks
("Verma ji ne 500 diye", "Pinky 50 udhaar", "राकेश को याद दिलाओ") and the khata updates.
Finalist at **Scaler × Wispr Flow "India Runs on Voice"**. In-person finale: **Sun 13 Dec 2026,
Scaler campus, Electronic City, Bengaluru (7:30 AM – 8 PM)**. Round 3 = keep building the Round 2
prototype into a finished product and present it to the jury.

- Live: https://bol-khata-olq8.onrender.com (Render free plan, Singapore, Docker, manual deploy)
- Repo: https://github.com/sahilgupta145sg-coder/bol-khata
- Plan and research: `docs/PRODUCT_PLAN.md` · Work queue: `docs/BACKLOG.md` · Feature checklist: `docs/FEATURES.md`

## Who you are working for
Sahil (solo founder) **does not write code**. So:
- Explain results in plain words, short. No jargon without a one-line meaning.
- Show, don't tell: screenshots of the phone screen (Playwright) beat descriptions.
- **Ask Sahil before**: `git push`, any deploy, adding a paid service, creating accounts, changing
  what real users' data looks like, deleting data. Never put API keys in code, commits or chat.
- Sahil tests on his phone and Mac Chrome and reports bugs in Hinglish. Treat each report as a
  failing test first: reproduce it in `e2e/` or `test/`, then fix.

## Run it
```bash
npm install                 # dev only: Playwright for browser tests (the app itself has 0 dependencies)
npm run e2e:install         # once: downloads Chromium for the browser tests
cp .env.example .env        # optional keys; the app works with none
npm start                   # http://localhost:3000
npm test                    # unit tests: parser, sentences, commands (fast, run after every change)
npm run test:e2e            # 37+ browser tests on a phone-sized screen, no keys needed
npm run test:all            # both — must be green before any commit
```
In a cloud sandbox where the Chromium download is blocked, run e2e with
`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers` if that folder exists.

## Architecture (small on purpose)
| File | What it does |
|---|---|
| `server.js` | Zero-dependency Node 22 HTTP server. JSON-file store, one file per khata. API routes, Sarvam/Wispr/LLM calls, `/api/ask` answers from the shop's own numbers only. |
| `public/parser.js` | Rules parser (UMD, runs in browser and Node). Hinglish + Devanagari + English, multi-clause, amounts, names, commands. **The zero-key path — must always work.** |
| `public/app.js` | The whole UI: setup, mic + silence detection, confirm cards, auto-save, khata views, WhatsApp cards, language picker, offline queue. |
| `public/styles.css`, `index.html`, `sw.js`, `manifest.webmanifest` | PWA shell. Bump `CACHE` in `sw.js` when shipping static changes. |
| `seed.js` | Demo shop: 8 customers, 2 weeks of entries. |
| `test/*.test.js` | `node --test` unit tests. `e2e/*.spec.js` Playwright tests (fresh private khata per test). |

How understanding works: rules parser first → if keys exist, Sarvam-105B reads it too
(`reconcileAi`: one read; a second only on disagreement) → `fromAi` validates every amount/name
against what was actually spoken → card shows agree / fixed / unsure. **Unsure never auto-saves.**

Storage today: `DATA_DIR/khata/<id>.json`, id = random string the browser keeps in localStorage and
sends as `X-Khata`. No login yet — see BACKLOG P0 (auth + persistent DB). Render's free disk is
wiped on every deploy/restart, so live data is NOT durable yet.

## Rules that must never break (product invariants)
1. Balances are always computed from entries; never store a balance.
2. Never save money the shopkeeper did not say. An amount must be spoken, or a sum/difference/half of
   spoken amounts. When unsure → show the card, do not auto-save.
3. "X ne 200 diye aur 200 udhaar" = one purchase of 400 (cash 200 + udhaar 200), unless old dues
   or a later step is named. The card's flip button switches it.
4. A question with no amount is never an entry.
5. The app works fully with **zero API keys** (Chrome speech + rules). Keys only make it better.
6. Days close in IST. Hindi is the default language; every user-facing string exists in hi + en.
7. One shop's data is never visible to another browser/account.
8. Mobile first: test at 360px and 412px wide. Big tap targets, readable by low-literacy users.

## How to work: the agent team (`.claude/agents/`)
You (the main session) are the **lead**: plan, split work, hand it to the right agent, check results,
report to Sahil. Agents:

| Agent | Use for | Edits code? |
|---|---|---|
| `architect` | Designs before big changes (auth, DB, payments). Writes `docs/decisions/`. | docs only |
| `backend-builder` | `server.js`, storage/DB, auth, APIs, Sarvam calls, rate limits | yes |
| `frontend-builder` | `app.js`, CSS, onboarding, PWA, screens | yes |
| `voice-nlu-engineer` | `parser.js`, AI prompts, languages, number/name understanding | yes |
| `feature-tester` | Walks `docs/FEATURES.md` one feature at a time, writes/runs e2e tests, reports pass/fail with screenshots | tests only |
| `voice-qa` | Throws hundreds of real kirana sentences at the parser, finds misreads, adds failing cases | tests only |
| `security-auditor` | Security + DPDP + cost-abuse audit, writes `docs/security/` | no |
| `code-reviewer` | Reviews every diff before commit | no |
| `ux-reviewer` | Screenshots each screen at phone size, judges clarity for a real shopkeeper | no |
| `devops-release` | Docker, Render/hosting, env vars, backups, health, release checklist. Deploys only with Sahil's OK | config only |

Skills (slash commands in `.claude/skills/`): `/ship-feature`, `/test-all`, `/security-review`,
`/voice-torture`, `/release-check`, `/demo-prep`.

Parallel safely: testers, reviewers and auditors are read-only on product code — run them in
parallel freely. Builders: **one builder per file at a time** (app.js and server.js are big single
files). If two features touch the same file, run them one after another.

## Definition of done (every feature)
1. Acceptance criteria in `docs/BACKLOG.md` met.
2. Unit tests and/or e2e tests added; `npm run test:all` green.
3. `code-reviewer` approved; `security-auditor` consulted if it touches auth, data, keys, uploads or money.
4. Works at 360px, in Hindi and English, with zero keys and with keys (mock the keyed path in e2e).
5. `docs/FEATURES.md` and `docs/BACKLOG.md` updated; README if user-visible.
6. Commit with a plain-English message saying what the shopkeeper will notice. Push/deploy only after Sahil says yes.

## Conventions
- Keep runtime zero-dependency unless an agent proves a dependency is worth it (write it in `docs/decisions/`).
- Small, readable functions; comments explain *why*. Match existing style (2 spaces, single quotes, semicolons).
- User strings go through the `t()` strings table in `app.js` (hi + en).
- Never log API keys, phone numbers or full khata contents.
- Commit trailer used in this repo:
  `Co-Authored-By: Claude <noreply@anthropic.com>`
