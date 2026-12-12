# ADR 002 — AI-first voice understanding (Sarvam STT → Sarvam-105B JSON → strict validation)

- Status: **Proposed** (architect, 11 Dec 2026). Builders: `voice-nlu-engineer` (prompt, validation),
  `backend-builder` (endpoint, STT order, cost meter), `frontend-builder` (decision policy in `app.js`).
- Depends on: **BACKLOG P0-3 (rate limits + daily AI budget) — AI-first must not go live without it.**
- Prices checked on the web on 11 Dec 2026, ₹ excl. 18% GST unless said. US$ at ~₹88.

## 1. Context

Sahil: *"We can't just handle specific sentences — owners speak with accents, it'll be buggy forever."*

How it works today (read from `server.js` and `public/app.js`):

1. **Hearing.** With no keys: Chrome speech. With keys: the phone records, converts to 16 kHz WAV and
   posts to `/api/stt`, which tries **Wispr first for hi/en**, then Sarvam `saaras:v4` (with `keyterms` =
   customer names, retry without them on 400/422). Non-hi/en languages use Sarvam `translate` mode → English.
2. **Understanding.** `P.parseCommand` then `P.parse` (rules) run first. If an LLM key exists and the
   sentence looks like money (credit/payment/multi/unknown or confidence < 0.85), the browser calls
   `/api/parse` (`llmParse` → `aiChat` → Sarvam-105B, `response_format: json_object`, `reasoning_effort: null`)
   with a 4.5 s client timeout (`askAi`).
3. **Trust.** `reconcileAi` accepts the AI only if (a) it has the same ledger effect as the rules
   (`agree`), or (b) two AI reads agree with each other (`fixed`); otherwise it keeps the rules and marks
   `unsure` (never auto-saves). `fromAi` rejects any amount not traceable to spoken numbers (each number,
   sum, difference, half) and any new name not actually heard.

So the AI already reads most money sentences — but **the rules are the boss**. When the rules misread an
accent-mangled transcript ("Barma ji ne paanch so diye"), the AI can only win with *two* matching reads,
which costs a second call and often blows the 4.5 s budget, so the user sees "unsure" or a wrong card.
And rules that fire early (`parseCommand`, `notEntry`, `isConfirm`) never reach the AI at all.

The root accent problem is in two places: **(1) the transcript** (Chrome speech is weak on Indian
accents and proper names; Saaras is trained on Indian speech and accepts up to 50 `keyterms`) and
**(2) the reading** (a rules parser cannot enumerate every way a transcript can be wrong; an LLM given
the shop's own customer and item list can).

## 2. Research (verified 11 Dec 2026)

| Fact | Value | Source |
|---|---|---|
| Sarvam STT model | **Saaras v4** is latest/default; 23 languages (22 Indic + Indian/Global English); modes `transcribe`, `translate`, `verbatim`, `translit`, `codemix`; auto language detection with `language_probability` | [models](https://docs.sarvam.ai/api-reference-docs/getting-started/models), [saaras](https://docs.sarvam.ai/api/api-guides-tutorials/models/saaras.md) |
| Keyterms | Up to **50** names/brands/terms; **v4 only** | [saaras](https://docs.sarvam.ai/api/api-guides-tutorials/models/saaras.md) |
| REST limit | **30 s audio max** per request (batch for longer) | same |
| Numbers | `transcribe` mode writes spoken numbers as digits (good for our amount check); `verbatim` keeps words | same |
| Accent claim | Saaras v3 ~19% WER on IndicVoices (vendor's own figure); "code-mixed, noisy, diverse accents" | [Saaras v3 blog](https://sarvam.ai/blogs/asr) |
| STT price | **₹0.49/min** PAYG, billed per second (Pro ₹0.45, Growth ₹0.41, Business ₹0.38) | [pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing) |
| LLM | `sarvam-105b`: 128K context, reasoning on (`low`) by default, **off with `reasoning_effort: null`** (reasoning tokens eat `max_tokens`) | [105B page](https://docs.sarvam.ai/api/token-factory/models/sarvam-105b) |
| LLM price | **₹10 / 1M input, ₹0.25 / 1M cached input, ₹25 / 1M output** — *introductory pricing through end of 2026* | [pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing) |
| Structured output | OpenAI-style `response_format: {type: 'json_schema', json_schema: {name, schema, strict}}` and `tools` supported on chat completions; `json_object` = valid JSON only | [chat overview](https://docs.sarvam.ai/api/api-guides-tutorials/chat-completion/overview), [v1 reference](https://docs.sarvam.ai/api-reference/chat/chat-completions-v1) |
| LLM latency | Independent: ~2 s time-to-first-token at 10K-token prompts, ~99 tokens/s (reasoning on). Vendor: 0.2 s TTFT, 330 tok/s | [Artificial Analysis](https://artificialanalysis.ai/models/sarvam-105b/providers), [Sarvam blog](https://www.sarvam.ai/blogs/sarvam-105b-1711/) |
| Rate limits (PAYG) | STT 150 req/min, **Sarvam-105B 60 req/min**, per account; Pro (₹9,999/mo) 200/min; Growth 1,000/min | [pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing) |
| Free credits | ₹100 on signup, never expire; credits out → HTTP 402 | same |
| Data | Trust Center claims data residency in India; workspace-level retention setting; training-use terms conflict between marketing and third-party summaries → **set retention to minimum and confirm in writing before pilot** | [data retention](https://docs.sarvam.ai/api/platform/data-retention), [trust center](https://www.sarvam.ai/trust-center) |
| Wispr Flow API | Billed "by usage tokens", **no public per-token/minute rate**, **no dashboard rate limits** (we must limit), region/retention not documented | [Wispr usage & billing](https://api-docs.wisprflow.ai/usage_billing) |
| Gemini (alt.) | Flash-Lite $0.10–0.30/M input; 3.6/3.8 Flash $0.75/M until 31 Dec 2026, $1.50 after; **free tier content is used to improve Google's products** | [AI Studio pricing](https://aistudio.google.com/docs/pricing) |

Not verified (measure in step 1 of the plan): Saaras v4 REST latency for a 4 s clip from Render
Singapore; whether Sarvam's cached-input price applies automatically (check `usage` in the response).

## 3. Options

Per-utterance cost model (used everywhere below):
- **STT**: average 4 s billed audio → 4/60 × ₹0.49 = **₹0.033**.
- **LLM**: ~3,000 input tokens (≈2,000 fixed instructions + few-shots, ≈1,000 shop lists + sentence),
  ~150 output tokens, reasoning off, 1.15 calls per utterance (second read on ~15%).
  Uncached: 1.15 × (3,000×₹10 + 150×₹25)/1M = **₹0.039**. If the fixed prefix is cached: **₹0.016**.
- **One AI utterance ≈ ₹0.05–0.07** (₹0.058–0.085 incl. GST).

| | A. Today: rules boss, AI double-check | **B. AI-first, rules as safety net (recommended)** | C. One audio-LLM call (e.g. Gemini audio → JSON) |
|---|---|---|---|
| How | Rules decide; AI wins only with 2 agreeing reads | Saaras v4 + keyterms → 105B with JSON schema + shop context → strict validator; rules check and fall back | Audio straight into a multimodal LLM that returns JSON |
| Accents / odd phrasing | Weak: every new phrasing needs a rule | Strong: the LLM reads intent; the validator keeps money honest | Possibly strongest, but unproven on Hindi kirana speech |
| Money safety | Strong | Strong (same validator, tightened) | Weaker: no transcript to trace amounts against unless asked for one |
| Latency (end of speech → card) | 1.5–6 s (second read often times out) | p50 ~2.5 s, cap 4.5 s | ~2–4 s (one hop), unmeasured |
| Data in India | Yes (Sarvam) | **Yes (Sarvam)** | No on Gemini API (Vertex `asia-south1` possible, more setup) |
| Cost / AI utterance | ~₹0.05–0.08 | **₹0.05–0.07** | ~₹0.01–0.04 (cheap audio tokens) |
| Effort | 0 | **~9 h finale slice, ~10 h after** | ~12 h + eval, new vendor + key |
| Zero-key path | Unchanged | **Unchanged** | Unchanged |

**Wispr Flow (brief):** excellent English/Hinglish dictation and it is the hackathon sponsor, so keep it
as an *optional* STT provider. But it has no public API price, no built-in rate limits, undocumented data
region, and fewer Indian languages than Saaras. → Make provider order configurable
(`STT_ORDER=sarvam,wispr`, default Sarvam first). For the finale, Sahil can switch to `wispr,sarvam` for
the English part of the demo if he wants to show the sponsor's engine.

Monthly AI cost at **150 utterances/shop/day** (the brief's busy shop), recommended design (option B, with
the 50 short card replies — "haan", "nahi", "500 karo" — kept on free Chrome speech + rules, so 100 go to AI):

| Shops | Busy (150/day, 100 to AI) | Typical (40/day, ~27 to AI) | + hosting/DB (ADR 001) |
|---|---|---|---|
| 10 | ₹1,750–2,550 | ₹470–690 | ₹0 |
| 1,000 | ₹1.75–2.55 lakh | ₹47,000–69,000 | ~₹2,200 (Supabase Pro) |
| 10,000 | ₹17.5–25.5 lakh | ₹4.7–6.9 lakh | ~₹3,500 |

(incl. GST; low end = prompt prefix cached. **Risk:** 105B introductory pricing ends 31 Dec 2026; if
LLM prices triple, add ~₹0.08/utterance.) Per shop: busy ≈ **₹6–8.5/day (₹175–255/month)**, typical
≈ **₹1.6–2.3/day (₹47–69/month)**.

What this means for the business (input for pricing, not a decision here):
- AI-first for *every* free shop does not pay at scale. Proposal: **Free** = AI only when the rules are
  unsure + 20 AI utterances/day; **Plus (₹99/mo)** = AI-first with a fair-use cap of 200/day.
- Rate limits bite before money does: PAYG allows 60 LLM calls/min per account. 1,000 typical shops peak at
  ~130 calls/min → **Pro plan (₹9,999/mo, 200/min) from ~400 active shops**, Growth/Business at 10,000.
  Pro also cuts STT to ₹0.45/min.
- Sarvam's ₹100 free credit ≈ 1,400–2,000 AI utterances: enough for the finale and a few pilot days.

## 4. Decision

**Option B: AI-first understanding with the rules as safety net and offline/no-key/over-budget fallback.**

In plain words: when keys are on, Sarvam hears the sentence (trained on Indian accents, told the shop's
customer names), then Sarvam's AI reads it with the shop's customer list and item list in front of it,
and fills in a strict form. The app then checks that form against what was actually said: every rupee must
have been spoken, every name must be a known customer or clearly heard. If the check fails or the AI is
slow, the rules parser answers exactly as today. **Unsure still never auto-saves.**

### 4.1 Pipeline

```
end of speech (silence detector)
  └─ phone: WAV 16 kHz ──▶ POST /api/understand?lang=hi   (one round trip; deadline 4.2 s on server)
        server: quota check (P0-3) ─ over → {fallback_reason:'budget'} (client uses Chrome+rules next time)
        server: Saaras v4 transcribe, keyterms = 35 customers (recent first) + 15 stock items  [abort 2.5 s]
        server: Sarvam-105B, json_schema, reasoning off, shop context                          [abort at deadline]
        server: returns transcript + raw AI read + timings + cost estimate
  └─ phone: rules parse(transcript)  (<10 ms, always)
  └─ phone: P.validateAiRead(ai, transcript, customers)  → accepted entries | rejection reasons
  └─ phone: decision policy (4.4) → card / auto-save / note
```

- Keep `/api/stt` and `/api/parse` (used by Chrome-speech path: browser transcript → `/api/parse`).
- Short replies while a card is open ("haan", "nahi", "300 karo") stay on Chrome speech + rules (closed
  vocabulary, free, instant). Where Chrome speech is missing, they go through `/api/stt` only (no LLM).
- `parseCommand` stays first only for the closed set: haan/nahi, language switch, help, open khata.
  Everything else goes to the AI.

### 4.2 Latency budget (end of speech → card on screen)

| Step | Target p50 | Hard cap | Notes |
|---|---|---|---|
| Silence detector decides speech ended | 0.7 s | — | existing `watchVoice` |
| Encode WAV + upload ~130 KB on 4G | 0.3 s | — | cap body at 1 MB / 30 s (Saaras REST limit) |
| Saaras v4 STT | 0.6–1.2 s | 2.5 s → abort, 502, "dobara boliye", switch to Chrome speech for next | measure from Singapore |
| Sarvam-105B (3K in, 150 out, reasoning off) | 1.0–2.0 s | server deadline 4.2 s from request start | |
| Rules + validation in browser | 0.01 s | — | |
| **Card visible** | **~2.5 s** | **4.5 s** (client, existing) | |

- **The 4.5 s fallback:** the client keeps its 4.5 s race. If the server misses the LLM deadline it still
  returns the transcript with `ai: null, fallback_reason: 'timeout'` → the rules card appears exactly
  as today (rules' own confidence rules; P0-4 AC "when Sarvam is slow the card still appears").
- **Second read** (tie-break) only if ≥ 1.8 s remain before the deadline; otherwise mark `unsure` → card.
- Show the transcript as soon as STT returns? Not for the finale (needs streaming); later upgrade: Saaras
  WebSocket streaming for live words.

### 4.3 Prompt design (v2)

Order matters for caching: **fixed part first, per-shop lists next, the sentence last.**

1. **System (fixed, ~1,200 tokens):** today's `LLM_INSTRUCTIONS` rules 1–8 kept, plus:
   - "The sentence is a speech transcript from a noisy shop. Names and numbers may be misheard. Use the
     KNOWN CUSTOMERS and KNOWN ITEMS lists to recover what was meant (Barma → Verma, Sarma → Sharma,
     Pinki → Pinky, 5 so → 500)."
   - "For every entry copy the exact words of the sentence that gave the amount into `amount_spoken`."
   - "Pick `customer_ref` only from the list. If the person is not in the list, `customer_ref` = null and
     `name_as_spoken` = the name as heard. If not sure between two people, `customer_ref` = null and list
     both ids in `customer_candidates`."
   - "If the sentence is a question, a promise (kal denge), a refusal (nahi diye) or about the shop's own
     expenses, `intent` is not `entries`."
   - "If the transcript looks garbled, set `heard_unclear: true`."
2. **Few-shot examples (fixed, ~800 tokens)** — section 4.6.
3. **Shop context (per shop, changes rarely):**
   ```
   KNOWN CUSTOMERS (id | name | also called):
   c_8f2 | Verma ji | वर्मा जी, Ramesh Verma
   c_19a | Pinky | पिंकी
   ... (max 150, most recently active first; ~6 tokens each)
   KNOWN ITEMS (id | names | unit)   ← only when stock is on (ADR 003)
   s_01 | cheeni, shakkar, चीनी, sugar | kg
   ... (max 100)
   SHOP LANGUAGE: hi
   ```
4. **User:** `Sentence: <transcript>` (+ `Previous card: <one-line summary>` when a card is open, so
   "uska 300 karo" resolves).

Request body (Sarvam chat completions):
```json
{ "model": "sarvam-105b", "temperature": 0, "max_tokens": 500, "reasoning_effort": null,
  "messages": [{"role":"system","content":"<1 + 2 + 3>"},{"role":"user","content":"Sentence: ..."}],
  "response_format": { "type": "json_schema", "json_schema": { "name": "khata_read_v2", "strict": true, "schema": { "...": "4.5" } } } }
```
Fallback chain on 400/422: `json_schema` → `json_object` → no `response_format` (as `aiChat` already does
for `json_object`). Strip `<think>…</think>` as today.

### 4.4 Decision policy (replaces the core of `reconcileAi`)

| Rules say | AI read (after validation) | Result | Auto-save? |
|---|---|---|---|
| anything | none (timeout / error / budget / invalid) | rules result, as today | per rules (≥0.85, unambiguous) |
| same ledger effect | valid | `aiNote: 'agree'` | **yes** if rules confident |
| `notEntry` (no / promise / question / shop money) | says entries | rules note + "Entry banaun?" button | **never** (invariant 4 veto stays with rules) |
| unknown / low confidence / different | valid, all customers known (score ≥ 0.9), all amounts literally spoken | AI result, `aiNote: 'ai'` | no — card, one tap |
| confident (≥ 0.85) but different | valid | second read if time: 2 AI reads agree → `fixed` card; else `unsure` | **never** |
| any | `heard_unclear: true` or new customer or ambiguous | card with choices | **never** |

Change from today: **one valid AI read beats unsure rules** (no second call needed). The second call is
only a tie-break against *confident* rules.

### 4.5 Data shapes

AI read v2 (JSON schema; every field required, nullable where shown — needed for `strict`):
```json
{
  "intent": "entries | balance_query | today_total | top_dues | reminder | add_phone | undo | summary | set_language | set_shop_name | help | question | stock | unknown",
  "heard_unclear": false,
  "entries": [{
    "customer_ref": "c_8f2 | null",
    "customer_candidates": ["c_8f2", "c_91d"],
    "name_as_spoken": "Barma ji | null",
    "type": "credit | payment | cash_for_goods",
    "amount": 500,
    "amount_spoken": "paanch so",
    "items": [{ "item_ref": "s_01 | null", "name_as_spoken": "cheeni", "qty": 2, "unit": "kg | g | l | ml | packet | piece | dozen | null" }]
  }],
  "stock": [],
  "customer_name": "string | null", "phone": "string | null", "language": "hi | en | mr | ta | bn | gu | null", "shop_name": "string | null"
}
```
(`stock` lines are defined in ADR 003 §6.4; empty unless stock is on.)

`P.validateAiRead(ai, transcript, customers, opts)` — new, in `public/parser.js` (UMD, unit-testable in
Node; `fromAi` in `app.js` becomes a thin wrapper):
```js
// → { ok: true, tx: [ {intent, amount, items, customer|newName|candidates, flags, cashForPurchase, literal} ] }
// → { ok: false, reasons: ['amount_not_spoken:700', 'unknown_ref:c_xx', 'name_not_heard:Raju'] }
```
Checks, in order (any failure rejects that read; reasons are logged for misread collection):
1. Every `amount` ∈ allowed set from `P.numberGroups(transcript)` (each number, pair sum/difference,
   half) — today's rule, unchanged. `literal: true` when it is one spoken number.
2. `amount_spoken` (canonicalised) appears in the transcript and `P.numberGroups(amount_spoken)` contains
   the amount, or the amount is the derived rest of a purchase. Missing `amount_spoken` → not literal.
3. Cash-for-goods totals must be a spoken number or pair sum (today's rule).
4. `customer_ref` must exist in this shop; `P.similarity(name_as_spoken, any of its names/aliases/
   english_name) ≥ 0.6` unless `name_as_spoken` is a pronoun and a previous entry/card supplies the person.
   Score ≥ 0.9 counts as "known for sure".
5. `customer_ref: null` + new name → every non-honorific word heard in the transcript (≥ 0.72, today's rule)
   → `newCustomer` (never auto-save).
6. Item refs must exist; unknown refs dropped (items never block money).

### 4.6 Few-shot examples (accents, code-mixing, STT errors)

Each is `transcript → compact expected JSON`. Names refer to the demo customers; at runtime the ids in
examples are fake (`c_ex1`…) and the prompt says "examples use example ids".

| # | Transcript (what STT gave) | Expected |
|---|---|---|
| 1 | `Barma ji ne paanch so diye` (b/v swap, "so" = sau) | payment 500, Verma ji, amount_spoken "paanch so" |
| 2 | `Sarma ji ka teen sau likh do` (sh→s; "likh do" ≠ 2) | credit 300, Sharma ji |
| 3 | `Pinki ko pachas udhar` | credit 50, Pinky |
| 4 | `Bermaji panch sho taka dilo` (Bengali accent/words) | payment 500, Verma ji |
| 5 | `Patil kaka na shambhar rupaye udhaar` (Marathi) | credit 100, Patil kaka |
| 6 | `Murugan five hundred credit, he paid two hundred` (Tamil-English) | credit 500 + payment 200 |
| 7 | `Mehta bhai ne dodh so nu saman lidhu, so aapya` (Gujarati) | cash_for_goods 100 + credit 50 (rest of 150) |
| 8 | `Verma ji one fifty udhaar` (English numbers, Indian order) | credit 150 |
| 9 | `haan toh woh Rakesh ka na, dhai sau, khate mein` (fillers) | credit 250, Rakesh |
| 10 | `Verma ji ne 500 nahi diye` | intent unknown, no entries (refusal) |
| 11 | `Pinky kal 200 degi` | intent unknown (promise) |
| 12 | `Kisne sabse zyada udhaar liya?` | top_dues |
| 13 | `Pinky cheeni 90 udhaar` (stock on) | credit 90, items [{item_ref s_ex1 "cheeni", qty null}] |
| 14 | `2 kilo cheeni becha` (stock on) | intent stock, stock [{kind cash_sale, qty 2, unit kg}] |

Keep the list in one array in `server.js` (`FEW_SHOTS`) so `voice-qa` can extend it; cap ~16 examples.

### 4.7 Collecting misreads to improve (opt-in, DPDP)

- **Default OFF.** Settings → "Galtiyan bhej kar app behtar banayein" / "Help improve Bol-Khata by
  sending misheard sentences". Plain hi + en text: what is sent, why, kept 90 days, in India, can be
  switched off and deleted any time. Consent timestamp stored in `shop.share_misreads_at`.
- **Signals** (client decides, only if opted in): card amount/name edited; flip tapped; "nahi"/cancel on
  an AI card; entry deleted within 10 min; AI/rules disagreement; validator rejection; `heard_unclear`;
  STT empty; timeout fallback.
- **What is stored** (`POST /api/feedback`): transcript, rules result summary, AI read, final saved
  result, signal, language, timings, app version. **Pseudonymised before sending**: customer names → `C1, C2`
  (mapping never leaves the phone), phone numbers and UPI ids removed. **No audio** by default (a separate
  opt-in later, 7-day retention, P0-3 rule).
- **Where:** table `misreads` in Supabase Mumbai, `khata_id` FK `on delete cascade` (shop deletion erases
  it), included in "Download my khata". Retention job deletes rows > 90 days.
- **Use:** weekly, `voice-qa` reviews rows, writes them as **synthetic** test cases (fake names) into
  `test/voice-qa.test.js` and, if the AI was wrong, a new few-shot or prompt line. Counts without text
  (misreads per 100 utterances, by language) can be logged for everyone as product metrics — mention in
  the privacy notice.

```sql
create table if not exists public.misreads (
  id bigint generated always as identity primary key,
  khata_id text not null references public.khata(id) on delete cascade,
  signal text not null check (signal in ('edited','flipped','cancelled','deleted_soon','disagree','rejected','unclear','stt_empty','timeout')),
  lang text, transcript text check (length(transcript) <= 500),
  rules jsonb, ai jsonb, final jsonb, timings jsonb, app_version text,
  created_at timestamptz not null default now()
);
alter table public.misreads enable row level security;
revoke all on public.misreads from anon, authenticated;
grant select, insert, delete on public.misreads to service_role;
```

### 4.8 Dependency on P0-3 (rate limits + budget) — hard gate

AI-first roughly doubles the share of utterances that cost money. Before `AI_MODE=first` on the live site:
- Per-khata and per-IP request limits (P0-3 AC) on `/api/understand` too.
- **Per-khata AI quota**: `AI_UTTERANCES_PER_DAY` (default 60; Plus later 200), IST day.
- **Global budget**: a cost meter adds `stt_seconds × rate_stt + in_tok × rate_in + cached_tok × rate_cached
  + out_tok × rate_out` per call (token counts from the response `usage`; rates from env
  `SARVAM_RATES_JSON`, because intro pricing ends 31 Dec 2026). Over `AI_DAILY_BUDGET_INR` → keyless mode,
  `/api/config` says `{ai: 'paused_budget'}`, owner sees one line in Settings.
- 402 from Sarvam (credits out) → same keyless mode + log once.
- If P0-3 is not done by Saturday, the finale slice includes **step 0** (a 1-hour minimal guard).

## 5. API contract

### `POST /api/understand?lang=hi`
- Headers: `X-Khata` (or session, P0-2), `Content-Type: audio/wav` (≤ 1 MB, ≤ 30 s) **or**
  `application/json` `{ "text": "...", "context": "previous card summary | null" }` (browser-speech path).
- 200:
```json
{ "transcript": "Barma ji ne paanch so diye",
  "stt": { "provider": "sarvam", "ms": 840, "language": "hi-IN", "language_probability": null },
  "ai": { "result": { "...": "AI read v2" }, "ms": 1430, "calls": 1, "provider": "sarvam" },
  "fallback_reason": null,
  "quota": { "used": 23, "limit": 60 } }
```
- `fallback_reason`: `null | 'timeout' | 'ai_error' | 'budget' | 'quota' | 'no_key'` → `ai: null`, transcript
  still returned (200). Client then uses rules only.
- Errors: 400 `empty_audio` · 413 `too_large` (> 1 MB / 30 s) · 429 `rate_limited` `{retry_after}` (P0-3)
  · 502 `stt_failed` (no transcript; client says "dobara boliye" and switches to Chrome speech) · 501
  `key_not_set` (no STT key and audio sent).
- Never logs transcript text or names; logs `ms`, status, cost estimate.

### `POST /api/feedback` (post-finale)
- Body `{ signal, lang, transcript, rules, ai, final, timings, app_version }` (pseudonymised by client,
  ≤ 8 KB). 204. 403 `not_opted_in` if `shop.share_misreads_at` is null. 429 above 200/day/khata.

### `GET /api/config` additions
`{ ai_mode: 'off'|'assist'|'first', ai: 'live'|'paused_budget'|'no_key', stt_order: ['sarvam','wispr'] }`

### Env
`AI_MODE=first|assist|off` (default `assist` = today), `STT_ORDER=sarvam,wispr`, `AI_UTTERANCES_PER_DAY=60`,
`AI_DAILY_BUDGET_INR=300`, `SARVAM_RATES_JSON={"stt_min":0.49,"in":10,"cached":0.25,"out":25}`.

## 6. Consequences

- Good: accents and new phrasings are handled by reading, not by adding rules; the rules stop being the
  bottleneck but stay as the money-safety check and the free path. Invariants 2, 4, 5 unchanged.
- Cost: ~₹0.06–0.085 per AI utterance (incl. GST) → a busy shop ~₹175–255/month. Needs quotas and a paid tier.
- Latency: p50 ~2.5 s (today with keys: similar or worse when a second read happens). Hard cap unchanged.
- Vendor risk: one vendor (Sarvam) for STT and LLM; intro LLM pricing ends 31 Dec 2026. Mitigations: rates
  in env, `AI_PROVIDER` already supports an OpenAI-compatible `LLM_BASE_URL`, STT order configurable.
- Privacy: transcripts + customer names go to Sarvam (India). Add to the privacy notice; set Sarvam
  workspace retention to minimum; get written confirmation of no-training before the January pilot.
- Rules parser remains maintained, but new phrasings are fixed by prompt/few-shot first, rules second.

## 7. Rollback

1. Render → Environment: `AI_MODE=assist` (today's behaviour: rules boss, AI double-check) or `off`
   (Chrome speech + rules only). Restart. No data changes; no client deploy needed (client reads `/api/config`).
2. `STT_ORDER=wispr,sarvam` restores the old provider order.
3. The `misreads` table can be dropped without affecting the khata.

## 8. Build plan

| # | Agent | Files | What | Proved by | Hours |
|---|---|---|---|---|---|
| 0 | backend-builder | `server.js` | *Only if P0-3 is not merged:* in-memory per-khata daily AI counter + global call cap (`AI_UTTERANCES_PER_DAY`, `AI_DAILY_CALLS_MAX`); over → `fallback_reason:'quota'|'budget'` | `test/ai-quota.test.js`: 61st call returns `ai:null, fallback_reason:'quota'`; IST day rollover | 1 |
| 1 | voice-nlu-engineer | `scripts/eval-ai.js` (new, not in CI) | Runs 60 recorded/typed sentences against real Sarvam with a key: accuracy vs expected, p50/p95 latency for STT and LLM, tokens, cached tokens, ₹/utterance. Prints a table; never prints keys | Run once with Sahil's key locally; numbers pasted into this ADR §2 | 1.5 |
| 2 | voice-nlu-engineer | `server.js` (`LLM_INSTRUCTIONS` → v2, `FEW_SHOTS`, `llmParse` sends ids + item list + `json_schema` with fallback chain) | Prompt v2 | `test/llm-prompt.test.js` with fake `fetch`: body has `response_format.type === 'json_schema'`, `reasoning_effort: null`, customer ids, sentence last; 400 → retries `json_object` → plain; canned v2 JSON parsed | 2 |
| 3 | voice-nlu-engineer | `public/parser.js` (`validateAiRead`) | Move/tighten `fromAi` checks (§4.5) into the parser | `test/ai-validate.test.js`: ≥ 30 cases — invented amount rejected, `amount_spoken` mismatch → not literal, unknown ref rejected, Barma→Verma accepted via ref, new name not heard rejected, pronoun carry-over, Devanagari | 3 |
| 4 | frontend-builder | `public/app.js` (`reconcileAi`, `fromAi` wrapper, `askAi`), `public/sw.js` CACHE bump | Decision policy §4.4 behind `config.ai_mode === 'first'`; `assist` keeps today's code path | `e2e/ai-mocked.spec.js` extended: mocked AI read fixes an accent transcript → card with `ai` note, no auto-save; agree → auto-save; `notEntry` veto; slow AI (5 s) → rules card within 4.6 s; `ai_mode: 'assist'` → old behaviour | 2 |
| 5 | backend-builder | `server.js` | `STT_ORDER`, keyterms = 35 customers + 15 items (recency), 30 s / 1 MB cap, `/api/understand` (STT → LLM, deadlines 2.5 s / 4.2 s, `fallback_reason`), `/api/config` fields | `test/understand.test.js` with fake fetch: order honoured; keyterms ≤ 50; STT 3 s → 502; LLM slow → 200 with transcript and `ai:null, fallback_reason:'timeout'` | 2.5 |
| 6 | frontend-builder | `public/app.js` | Recorder path calls `/api/understand` instead of `/api/stt` + `/api/parse` (keeps both as fallback) | e2e: `page.route('/api/understand')` mocked; card appears; on 502 the app switches to Chrome speech | 1 |
| 7 | voice-qa | `test/voice-qa.test.js`, `docs/` | 100 accent/code-mix transcripts (STT-style errors) run through `validateAiRead` with recorded AI reads (fixtures), no network | green, offline | 1.5 |
| 8 | backend + frontend | `server.js`, `app.js`, `supabase/schema.sql` | Misread opt-in, pseudonymiser, `/api/feedback`, `misreads` table, 90-day cleanup | unit: names replaced, phone removed; 403 when not opted in; e2e: toggle → edit card → one POST with `C1` not the real name | 4 |
| 9 | backend-builder | `server.js` | Cost meter in ₹ from `usage` + `SARVAM_RATES_JSON` (if P0-3 didn't already) | unit: meter sums STT seconds + tokens; over budget → `ai: 'paused_budget'` | 1.5 |
| 10 | code-reviewer + security-auditor | — | Review: no transcript/name in logs, quota enforced, pseudonymisation | review notes | 1 |
| 11 | devops-release (Sahil's OK) | Render env | `AI_MODE=first`, `STT_ORDER`, quotas; Sarvam workspace retention set to minimum | live check: accent sentence on phone, `/api/config` shows `first` | 0.5 |

**Finale slice (before Sat night): steps 0 (if needed), 1, 2, 3, 4, 5 (without `/api/understand` if time is
short — STT order + keyterms + caps only), 10, 11 ≈ 9–11 h.** Post-finale: 5 (full), 6, 7, 8, 9 ≈ 10 h.
If time runs out, ship with `AI_MODE=assist` (today) — nothing breaks.

## Sources
- Sarvam pricing, credits, rate limits: https://docs.sarvam.ai/api-reference-docs/getting-started/pricing
- Sarvam models (Saaras v4, 105B, Vision; 30B/M deprecated): https://docs.sarvam.ai/api-reference-docs/getting-started/models
- Saaras v4 (modes, 50 keyterms, 30 s REST, numbers as digits): https://docs.sarvam.ai/api/api-guides-tutorials/models/saaras.md
- Saaras v3 launch (accents, code-mix, WER): https://sarvam.ai/blogs/asr
- Sarvam-105B (reasoning_effort, 128K): https://docs.sarvam.ai/api/token-factory/models/sarvam-105b
- Structured output / tools: https://docs.sarvam.ai/api/api-guides-tutorials/chat-completion/overview · https://docs.sarvam.ai/api-reference/chat/chat-completions-v1
- Latency (independent): https://artificialanalysis.ai/models/sarvam-105b/providers · vendor: https://www.sarvam.ai/blogs/sarvam-105b-1711/
- Sarvam data retention / trust: https://docs.sarvam.ai/api/platform/data-retention · https://www.sarvam.ai/trust-center
- Wispr Flow API billing: https://api-docs.wisprflow.ai/usage_billing
- Gemini pricing (alternative C): https://aistudio.google.com/docs/pricing

---
**For Sahil, in 3 lines:**
1. With keys on, Sarvam's AI becomes the main reader of what the shopkeeper says (accents, mixed languages), and the rules only check its money and step in when there's no internet, no key or no budget.
2. It costs about 5–7 paise per spoken sentence: ~₹50–70/month for a typical shop, ~₹175–255 for a very busy one, so free shops get a daily AI allowance and Plus shops get AI on everything.
3. It needs the cost limits (P0-3) first; about 9–11 agent-hours for the finale version, and one setting turns it back to today's behaviour.
