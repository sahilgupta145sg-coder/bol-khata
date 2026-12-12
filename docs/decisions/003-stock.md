# ADR 003 — Voice-first stock (inventory), optional and separate from the khata

- Status: **Proposed** (architect, 11 Dec 2026). Builders: `backend-builder` (stock store + API),
  `voice-nlu-engineer` (stock phrases, units, item names), `frontend-builder` (Settings → Stock, screens, cards).
- Builds on ADR 001 (one JSONB document per khata in Supabase Mumbai, `json` driver for tests) and
  ADR 002 (AI read v2 has a `stock` array).
- Prices checked on the web on 11 Dec 2026; ₹ excl. GST unless said; US$ ≈ ₹88.

## 1. Context

Kirana owners keep stock in their head or a notebook. They want to know **what is about to run out and
what to order**, not run an ERP. Bol-Khata today is a credit ledger; items are already captured as text on
entries (`entry.items: [{qty, unit, name}]`) but nothing counts them. Cash sales ("2 kilo cheeni becha")
never reach the ledger at all (a `cash_for_goods` line is not saved as an entry).

**Hard rule (from the brief, follows invariant 1):** the ledger never depends on stock. Turning stock on,
off, pausing, resetting or deleting it must never change any ledger entry or balance, and a stock failure
must never block saving a khata entry.

## 2. What Indian kirana apps do (research)

| App | Stock features | Price | Voice | Fit for a low-literacy, voice-first owner |
|---|---|---|---|---|
| **Vyapar** | Full inventory: per-item minimum stock alerts, units, batches, expiry, barcode, adjustments; restock reminders from past sales | Starter ~₹1,200/yr; Capterra lists from ₹3,399/yr | None noted | Powerful but "steeper learning curve for non-tech users" |
| **myBillBook** | Categories, low-stock alerts, batches, stock reports by plan; expiry alerts | Paid tiers | None noted | Billing-first, GST-heavy |
| **Khatabook** | Ledger first; "limited" inventory (stock levels, prices, low-stock) | Free (ad-supported); Pro ~₹899/yr | Voice entry in regional languages | Closest to us; stock is shallow |
| **OkCredit** | Ledger only; no inventory found | Free; Gold ~₹499/yr | — | Ultra-simple; no stock |
| **Dukaan AI / Kirana Fast** | Bill-photo scanning, camera stock logging, 2M-product catalogue (vendor claims) | — | Voice billing (claim) | Shows demand for "photo of the bill → stock" |
| **KiranaPro / ONDC / JioMart partner** | Ordering/selling network, voice orders | — | Voice ordering | Not a stock-keeping tool for the owner |

Field evidence:
- **munshiG** (voice bookkeeping for kirana, MicroSave 2019): accents and background noise were the hard
  part; **regional item names differ** (onion = *kanda* in Mumbai, *pyaaz* in Ahmedabad) → they built a
  synonym repository; **small sales in rush hours were skipped**, so stock and books drifted.
- Kirana surveys: 74% name ordering/receiving and 60% name managing inventory as top pain points; 26%
  find new tools hard to learn; 98% of stores are run by one person.

**What to include (voice-first, low-literacy):** track a *few important items* (10–30, not the whole shop);
add stock by speaking; "≈" quantities with a weekly voice recount; low-stock alert spoken + on screen;
one-tap WhatsApp order list to self/distributor; item names in the owner's words (synonyms).
**What to skip:** barcodes, batches/expiry (maybe dairy later), GST/HSN invoicing, purchase orders,
variants, multiple godowns, exact valuation. Stock will drift (munshiG) — we say "lagbhag" (about) and
ask for a recount, instead of pretending to be exact.

## 3. Options

### 3.1 Where stock lives

| | **A. Separate stock document per khata (recommended)** | B. `stock` key inside the khata document | C. Normalised tables now (`stock_items`, `stock_movements`) |
|---|---|---|---|
| Ledger isolation | **Full**: own row/file, own version; stock write failure cannot fail a ledger write; reset = delete one row | Weak: every stock change rewrites the khata row; a bug can corrupt the ledger; khata check constraint must change | Full |
| Fits ADR 001 code | Yes: same storage interface, second "collection" | Yes but touches the hot path | New driver methods, more SQL |
| Effort | ~1.5 h | ~1 h | ~5 h |
| Growth | Movements grow → cap raw history at 60 days + daily roll-up; move to C later | Same problem, worse (bigger ledger row) | Best long term |
| Cost: 10 / 1,000 / 10,000 shops | ₹0 / within Supabase Pro already advised (~₹2,200) / Pro, ~5 GB of 8 GB included | same | same |

### 3.2 Reading a photo of a handwritten list or bill (Phase B)

| | Sarvam Document AI (Extract, JSON schema) | Gemini Flash vision (paid tier) | Google Cloud Vision OCR + Sarvam-105B to structure |
|---|---|---|---|
| Price | ₹1/page basic, ₹2.50 advanced | ~$0.75/M input tokens until 31 Dec 2026, $1.50 after → roughly ₹0.2–0.5 per photo | ~$1.50 per 1,000 images after 1,000 free/month (verify) + ~₹0.03 LLM |
| Handwriting | **Not documented** → spike needed | Generally good; Hindi handwriting unverified | `DOCUMENT_TEXT_DETECTION` supports handwriting |
| Flow | Async job: submit → poll → download (latency unknown) | One synchronous call | Two synchronous calls |
| Data in India | Yes (Sarvam, India-hosted per its trust centre) | No on Gemini API (Vertex `asia-south1` possible); **free tier trains on data → paid only** | Region selectable; extra Google account + key |
| Dependency | none (fetch) | none (fetch) | none (fetch) |

### 3.3 Cost of stock per month (feature only; hosting/DB as ADR 001)

Assume a Plus shop does 20 voice stock lines/day (AI path, ADR 002: ₹0.05–0.07 each) and 8 photos/month.

| Shops | Rules-only stock (free tier) | + voice AI | + photos (Sarvam DocAI basic) | Storage |
|---|---|---|---|---|
| 10 | ₹0 | ₹300–420 | ₹80 | ₹0 (free 500 MB) |
| 1,000 | ₹0 | ₹30,000–42,000 | ₹8,000 | ~0.4 GB → Supabase Pro (already advised, ~₹2,200) |
| 10,000 | ₹0 | ₹3–4.2 lakh | ₹80,000 | ~4–5 GB, inside Pro's 8 GB |

Insights (Plus) are computed with plain arithmetic → ~₹0; an optional AI-written weekly summary
≈ ₹0.05/shop/week. Stock adds **~₹0 for free users** and **~₹38–50/month for a heavy Plus user**.

## 4. Decision

1. **Stock is a separate, optional document per khata** (option A): `DATA_DIR/stock/<id>.json` for the
   `json` driver, table `khata_stock` (one JSONB row per khata, FK to `khata.id` on delete cascade) for
   Supabase. Same storage interface with a `collection: 'stock'` option. Default **off**.
2. **Stock reads the ledger; the ledger never reads stock.** Links live only on the stock side: a stock
   movement may carry `entry_id`. Ledger entries and `/api/entries` are **not changed** in Phase A.
   A ledger entry that is later deleted simply stops counting in stock (computed at read time).
3. **On-hand quantity is computed, never stored** (same idea as invariant 1): last count (opening /
   recount) + stock-in − sales − cash sales ± adjustments since that count.
4. **Quantities are only reduced when a quantity was spoken** (or typed). "Pinky cheeni 90 udhaar" (no
   kg) saves the ledger entry as today and shows a small optional "kitni cheeni?" chip; if ignored, the sale
   is listed as "matra nahi bataayi" (quantity not given) — no guessing in Phase A. Deriving kg from the
   price is Phase B and always needs a tap.
5. **Photo of a list/bill (Phase B): Sarvam Document AI Extract** (India, no new vendor), after a 1-hour
   spike on 5 real handwritten photos. If handwriting fails or a job takes > 20 s, use Gemini Flash
   (paid tier only) for Plus shops, written up as an ADR addendum.
6. **AI insights are Plus-only**, gated on the server by an entitlement the client cannot set. No payment
   integration now; a demo switch turns Plus on for chosen khatas.

## 5. Behaviour

### 5.1 Turning on, pausing, turning off, resetting

| Action | Stock document | Ledger | Voice |
|---|---|---|---|
| Turn on (first time) | created: `enabled: true, enabled_at` | untouched | stock phrases understood |
| **Pause** ("stock roko") | `paused_at` set; no movements created | untouched; entries still save | stock phrases get "Stock ruka hua hai" note |
| **Resume** | `paused_at: null, resumed_at` | untouched | **No back-fill** of sales made while paused. One card: "Stock 3 din ruka tha. Shelf gin kar bata dein?" → quick voice recount |
| Turn off | `enabled: false`; data kept | untouched | stock code paths skipped entirely (ledger parsing byte-identical to today) |
| Turn on again | same as resume (no back-fill) | untouched | |
| **Reset stock** (voice + tap confirm, offers CSV export first) | stock row deleted | untouched (test proves `/api/state` identical) | |
| Delete a stock item | `archived: true` (history kept for insights) | untouched | |
| Delete a ledger entry | nothing written; its linked sale stops counting | as today | |

Why no back-fill: a shop that paused for Diwali rush would suddenly see stock drop by sales it does not
remember. A recount is honest and fast by voice.

### 5.2 Units

Base units: **g** (weight), **ml** (volume), **pc** (count). Each item has `unit_kind` and a display unit.

| Spoken | Means |
|---|---|
| kilo, kg, kilo gram, किलो | 1,000 g |
| pao, paav, पाव | 250 g |
| aadha kilo / dedh kilo / sava kilo | 500 / 1,500 / 1,250 g (parser's existing number words) |
| gram, gm, ग्राम | 1 g |
| litre, liter, लीटर | 1,000 ml |
| ml | 1 ml |
| packet, pkt, पैकेट, dabba, bottle | `item.pack_base` (asked once per item, then remembered) |
| bori (sack), peti (case), carton | `item.pack_base` of that pack name (asked once) |
| dozen, darjan | 12 pc |
| piece, nag, पीस, ek/do (no unit, count item) | 1 pc |

A unit that does not fit the item (litres of cheeni) → card asks, never saves silently.

### 5.3 Item names

- `public/items.js` (UMD, like `parser.js`): ~120 common kirana items with synonyms in Hindi, Hinglish,
  Devanagari, English and a few regional words, e.g. `cheeni|shakkar|चीनी|शक्कर|sugar`,
  `pyaaz|kanda|प्याज|onion`, `aloo|batata|आलू|potato`, `tel|sarson tel|refined|तेल|oil`,
  `atta|आटा|flour`, `chawal|चावल|rice`, `toor dal|arhar|तुअर|अरहर`, `namak|नमक|salt`, brands as said
  (`maggi`, `parle g`, `surf`).
- Each shop item stores its own `names[]` (the words *this* owner uses); a new word heard and confirmed on
  a card is added to it. Matching uses the parser's `canonical()` + `similarity()` (≥ 0.8, otherwise ask).
- With keys, ADR 002 sends the shop's item list to the AI and gets `item_ref` back; the validator only
  accepts refs that exist.

### 5.4 Low stock and refill

- Per-item `min_base` (threshold). Suggested when an item is added: 25% of the first stock-in, rounded
  to the display unit; owner can say "cheeni 5 kilo se kam ho to batana".
- When a movement takes on-hand to ≤ threshold: response carries `alerts`; the app shows a red banner and
  **speaks once per item per IST day** ("Cheeni kam hai, lagbhag 3 kilo bachi").
- Stock screen top: "Mangwana hai" (to order) list. Button **"WhatsApp par list bhejein"** → `wa.me` link
  (₹0) to the owner's own number or a saved distributor: "Cheeni 20 kg, Tel 10 L…" (qty = threshold × 3 −
  on hand, rounded; Plus uses the smarter reorder in 5.6).
- Morning: first app open of the day shows the "Mangwana hai" list if not empty.

### 5.5 Recognising stock sentences (no collision with the ledger)

| Sentence | Rule | Result |
|---|---|---|
| "10 kilo cheeni aayi 42 rupaye kilo" | aaya/aayi/aaye/maal aaya/stock aaya/mangaya/le aaya + item + qty, **no customer** | stock_in card |
| "2 kilo cheeni becha" | becha/bechi/bika/bik gaya/sold + item, **no customer** | cash_sale card (stock only, not ledger) |
| "cheeni kitni bachi?" | item + kitna/kitni bacha/bachi/hai | spoken answer (≈) |
| "cheeni 8 kilo hai" during recount / "cheeni gino" | recount context or "gino/count" | recount card |
| "Pinky cheeni 2 kilo 90 udhaar" | ledger as today | ledger card + stock line "Cheeni −2 kg" (removable) |

Rule: **if any known customer is named, the ledger owns the sentence**; stock only adds a line. When stock
is off, none of these checks run (ledger output identical to today, proven by the existing test suite plus
a new "stock off" regression test). Stock cards never auto-save in Phase A (always one tap; voice "haan").

### 5.6 Plus insights (gating only, no payments)

Computed with arithmetic from movements (no AI needed for numbers; AI may only phrase them, and every
number in its text must appear in the computed facts — same rule as `/api/ask`):
- **Fast/slow movers:** units sold per day over the last 14 days (paused days excluded); top/bottom 20%.
- **Dead stock:** on hand > 0 and no sale in 30 days.
- **Days left / reorder qty:** `velocity × (lead_days 2 + cover_days 7) − on_hand`, rounded up to pack size.
- **Margin:** `(sell − buy) / sell` per item when both prices are known; weighted by sales.
- **Festival/season hints:** static calendar file (Diwali, Holi, Raksha Bandhan, Navratri, Eid, Chhath,
  Pongal/Onam by state) → item categories (cheeni, ghee, maida, dry fruits, oil, sewai) 10–14 days ahead.
- Free users see the screen with **one** live insight and the rest blurred with "Bol-Khata Plus" (a
  preview, not a paywall form). Server returns 402 `plus_required` for the full list.
- Entitlement: table `entitlements (khata_id, plan 'free'|'plus', source 'demo'|'razorpay', valid_until)`,
  service-role only. Finale: env `PLUS_DEMO_KHATAS=<ids>` (comma list). The client never sends a plan.

## 6. Data shapes and API

### 6.1 Stock document (`collection: 'stock'`)

```json
{
  "schema": 1,
  "settings": {
    "enabled": true, "enabled_at": "2026-12-12T04:30:00Z",
    "paused_at": null, "resumed_at": null,
    "speak_alerts": true,
    "distributor": { "name": "Gupta Traders", "phone": "+919800000000" }
  },
  "items": [{
    "id": "s_k3j9a1", "name": "Cheeni", "names": ["cheeni", "shakkar", "चीनी", "sugar"],
    "unit_kind": "weight", "display_unit": "kg", "pack_base": null, "packs": { "bori": 50000 },
    "min_base": 5000, "buy_price": 42, "sell_price": 45, "price_per": "kg",
    "archived": false, "created_at": "2026-12-12T04:31:00Z"
  }],
  "movements": [{
    "id": "m_8x2p", "client_id": "cl_abc123", "item_id": "s_k3j9a1",
    "kind": "opening | stock_in | sale | cash_sale | recount | adjust",
    "qty_base": 10000,
    "entry_id": null,
    "price_per_unit": 42, "unit_spoken": "kilo",
    "source": "voice | typed | photo | csv | card",
    "transcript": "10 kilo cheeni aayi 42 rupaye kilo",
    "at": "2026-12-12T04:31:05Z"
  }],
  "rollup": { "before": null, "items": {} }
}
```
- `qty_base` is always positive; `kind` gives the sign (`stock_in` +, `sale`/`cash_sale` −, `adjust` signed
  by `adjust_sign`, `opening`/`recount` = absolute count).
- `sale` = linked to a ledger entry (`entry_id` required); `cash_sale` = no ledger entry.
- No `on_hand` field anywhere (storage check rejects it, like `balance` in the khata).
- Phase A keeps all movements; Phase B keeps 60 days raw + `rollup.items[item_id] = {count_base,
  sold_by_day: {"2026-10-01": 2000}}` and later moves movements to a row table (option C).

Computed per item (API only): `on_hand_base`, `on_hand_display` ("≈ 3 kg"), `low`, `last_in_at`,
`last_sale_at`, `unknown_qty_sales` (count of linked sales without qty).

### 6.2 Storage

- `createStorage({ ..., collection: 'stock' })` → json: `DATA_DIR/stock/<id>.json`; supabase: table
  `khata_stock`. Shape check `checkStockDoc` (has `settings`, `items[]`, `movements[]`; no `on_hand` on items).
- Stock slot is loaded lazily, only when stock is enabled or a stock route is called. A load/save failure
  returns 503 `stock_unavailable` on **stock routes only**.

```sql
create table if not exists public.khata_stock (
  id         text primary key references public.khata(id) on delete cascade,
  data       jsonb not null
             check (jsonb_typeof(data) = 'object'
                    and data ? 'settings' and data ? 'items' and data ? 'movements'
                    and not (data -> 'items' @? '$[*].on_hand')),   -- on-hand is computed, never stored
  version    integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger khata_stock_touch before update on public.khata_stock
  for each row execute function public.khata_touch();
alter table public.khata_stock enable row level security;
revoke all on public.khata_stock from anon, authenticated;
grant select, insert, update, delete on public.khata_stock to service_role;
```
(Note: the FK needs the khata row to exist first. The server saves the khata before the first stock write;
a guest who has only looked has no khata row — the stock route then creates the khata row first.)

### 6.3 API contract (all need `X-Khata` / session; JSON; errors as `{ error, message? }`)

| Method + path | Request | 200/201 response | Errors |
|---|---|---|---|
| `GET /api/stock` | — | `{ enabled, paused, settings, items: [item + computed], alerts: [{item_id, on_hand_display}], unknown_qty_sales, plan }` (`enabled:false, items:[]` if never turned on) | 503 `stock_unavailable` |
| `PUT /api/stock/settings` | `{ enabled?, paused?, speak_alerts?, distributor? }` | same as GET (+ `resume_card: true` when resuming) | 400 `bad_phone` |
| `POST /api/stock/items` | `{ client_id, name, names?, unit_kind, display_unit, pack_base?, min_base?, buy_price?, sell_price?, opening_qty?, opening_unit? }` | 201 `{ item, stock }` | 400 `bad_unit`; 409 `item_exists` `{item_id}`; 409 `stock_off` |
| `PATCH /api/stock/items/:id` | any item field except `id`; `archived:true` = delete | `{ item, stock }` | 404 `item_not_found` |
| `POST /api/stock/movements` | `{ client_id, item_id, kind, qty, unit, price_per_unit?, entry_id?, source, transcript? }` | 201 `{ movement, item, alerts }`; duplicate `client_id` → 200 `{duplicate:true}` | 400 `bad_qty`/`bad_unit`/`unit_mismatch`; 404 `item_not_found`/`entry_not_found` (for `sale`); 409 `stock_off`/`stock_paused` |
| `POST /api/stock/movements/batch` (B) | `{ movements: [...] }` ≤ 200 (photo/CSV import after the correction card) | 201 `{ saved, duplicates, stock }` | 400 with row index |
| `POST /api/stock/import/preview` (B) | `image/jpeg|png` ≤ 4 MB, or `text/csv` ≤ 200 KB, or `.xlsx` ≤ 1 MB | `{ rows: [{ name_as_written, item_ref, qty, unit, price, confidence }], source }` — **never saves** | 413, 415, 502 `ocr_failed` |
| `GET /api/stock/export.csv` | — | CSV: item, on hand, unit, min, buy, sell, last in, last sale | — |
| `DELETE /api/stock` | `{ confirm: 'yes' }` | `{ enabled:false }` (stock doc deleted) | 400 `confirm_required` |
| `GET /api/stock/insights` (B) | — | Plus: `{ insights: [{type, item_id, text_hi, text_en, numbers}] }` | 402 `plus_required` `{ preview: insight }` |

`/api/entries` is **unchanged**. The client posts the linked `sale` movement after the entry's 201, using
the new `entry.id`. If that call fails, the app shows "Stock update nahi hua" and keeps the ledger entry
(Phase B: stock movements join the offline queue).

### 6.4 AI read extension (ADR 002 §4.5, keyed path)
```json
"stock": [{ "kind": "stock_in | cash_sale | recount | query", "item_ref": "s_k3j9a1 | null",
            "name_as_spoken": "cheeni", "qty": 10, "qty_spoken": "10", "unit": "kg",
            "price_per_unit": 42, "price_spoken": "42 rupaye kilo" }]
```
Validator: `qty`/`price` must be spoken numbers (same traceability rule as money); unknown `item_ref` → "naya
item?" card.

## 7. Consequences

- Ledger code and data are untouched in Phase A; the riskiest part (parsing) is gated behind "stock on".
- Stock is approximate by nature (missed rush-hour sales); the UI says "≈" and asks for recounts.
- One more document per khata → one more ~60–150 ms Mumbai write per stock action (not on ledger saves).
- Movement history grows ~3–5 MB/year for a busy shop if never compacted → roll-up or row table in Phase B
  before any shop passes ~1 MB of stock doc.
- Paid gating exists before payments: risk of a jury question "how do they pay?" → answer: Razorpay
  subscriptions, P2.

## 8. Rollback

1. Env `STOCK_FEATURE=off` → stock routes 404, Settings hides the section, parser stock checks never run.
   Ledger unaffected (it never read stock).
2. Data stays in `khata_stock` / `DATA_DIR/stock/` and returns when switched on; or drop the table — the
   khata table does not reference it.

## 9. Build plan

### Phase A — finale demo slice (~7.5 h, no change to ledger routes or ledger data)

| # | Agent | Files | What | Proved by | Hours |
|---|---|---|---|---|---|
| A1 | backend-builder | `storage.js`, `supabase/schema.sql`, `e2e/fixtures/fake-supabase.js` | `collection: 'stock'` (json dir `stock/`, table `khata_stock`, `checkStockDoc`) | `test/storage.test.js`: stock round-trip; `on_hand` on item refused; deleting stock leaves khata file byte-identical | 1.25 |
| A2 | backend-builder | `server.js` | Stock slot (lazy), routes `GET /api/stock`, `PUT settings`, `POST items`, `PATCH items/:id`, `POST movements`, `DELETE /api/stock`, `export.csv`; on-hand computation; alerts; `STOCK_FEATURE` env | `test/stock-api.test.js`: on-hand math (opening+in−sale−cash, recount resets); deleted ledger entry stops counting; duplicate `client_id` once; **invariant test**: snapshot `/api/state` → enable, add items, sell, pause, disable, reset → `/api/state` deep-equal; **failing stock storage → `POST /api/entries` still 201** | 2 |
| A3 | voice-nlu-engineer | `public/parser.js` (`parseStock`, units), `public/items.js` (60 items to start) | stock_in / cash_sale / query / recount; units §5.2; item match | `test/stock-parser.test.js`: ≥ 40 sentences (Roman + Devanagari, pao/dedh kilo/packet); customer named → `null` (ledger owns it); `test/sentences.test.js` unchanged and green | 2 |
| A4 | frontend-builder | `public/app.js`, `public/styles.css`, `public/sw.js` (CACHE bump) | Settings → **Stock** section (on/off, pause, speak alerts, reset with confirm); Stock screen (big rows, "≈ 3 kg", red low, "Mangwana hai" + WhatsApp list); stock_in / cash_sale cards; stock line on ledger card when an item + qty is spoken; post linked `sale` after entry 201; spoken low-stock alert once/day; hi + en strings | `e2e/stock.spec.js` at 360 px: turn on → say "10 kilo cheeni aayi" → stock 10 kg; "Pinky cheeni 2 kilo 90 udhaar" → ledger +90 and stock 8 kg; "6 kilo cheeni becha" → low banner; turn off → ledger balances unchanged; zero keys | 2.25 |

Cut list if short on time (in order): WhatsApp list button, pause (keep on/off), export CSV.
Setup-time stock step is **not** in Phase A (Settings only) to keep onboarding (P0-7) untouched.

### Phase B — after the finale (~38 h)

| # | Agent | What | Hours |
|---|---|---|---|
| B1 | backend + architect | Photo spike (5 real handwritten lists, Sarvam DocAI Extract vs Gemini) → addendum | 1 |
| B2 | backend-builder | `import/preview` (photo via chosen engine; CSV; `.xlsx` read with Node `zlib` + a small zip reader, no dependency) + `movements/batch` | 6 |
| B3 | frontend-builder | Correction card for imports (row list, fix by voice/tap, then save all) | 4 |
| B4 | frontend-builder | Optional stock step in setup (P0-7 flow, skippable) | 2 |
| B5 | voice-nlu-engineer | AI stock lines (ADR 002 §6.4) + validator; 120-item synonyms; derived qty from price ("≈ 2 kg?", tap needed) | 4 |
| B6 | backend-builder | Movements roll-up (60 days raw) → later `stock_movements` row table; offline queue for movements | 6 |
| B7 | backend + frontend | Insights (5.6), festival calendar file, `entitlements` table, `PLUS_DEMO_KHATAS`, preview/blur UI | 9 |
| B8 | frontend-builder | Distributor contacts, recount mode ("sab gino"), morning list | 2 |
| B9 | feature-tester, ux-reviewer, code-reviewer, security-auditor | e2e, 360 px review, upload limits, DPDP (photos deleted after reading) | 4 |

## Sources
- Vyapar low-stock alerts: https://vyaparapp.in/use-cases/low-stock-alerts
- Khatabook / Vyapar / OkCredit features and prices (secondary source): https://thekedarai.pages.dev/articles/digital-billing-for-kirana-khatabook-vyapar-okcredit/
- Vyapar pricing (Capterra): https://www.capterra.com/p/180579/Vyapar/pricing/
- Inventory comparisons (Vyapar, myBillBook, Khatabook): https://www.getapp.com/finance-accounting-software/a/vyapar/compare/mybillbook/
- Dukaan AI / Kirana Fast (vendor claims): https://dev.to/humeshdeshmukh/best-ai-khata-app-for-kirana-stores-in-india-2026-dukaan-ai-review-408a · https://apps.apple.com/in/app/kirana-fast/id1567324958
- munshiG field study (accents, item synonyms, rush-hour skipped sales): https://www.microsave.net/2019/07/12/munshig-digital-assistant-for-grocery-stores/
- Kirana pain points / single-operator: https://investindia.gov.in/blogs/modernization-kirana-stores-india · https://theprint.in/ani-press-releases/retails-digitization-boom-is-not-leaving-kirana-stores-behind/1145138
- Sarvam Document AI pricing and Vision: https://docs.sarvam.ai/api-reference-docs/getting-started/pricing · https://docs.sarvam.ai/api/api-guides-tutorials/models/sarvam-vision
- Gemini pricing (free tier used to improve products): https://aistudio.google.com/docs/pricing
- Google Cloud Vision pricing (page not readable on 11 Dec; figure from memory, verify before use): https://cloud.google.com/vision/pricing
- Supabase Pro (8 GB disk included, $0.125/GB extra): https://supabase.com/pricing

---
**For Sahil, in 3 lines:**
1. Stock is an optional switch in Settings; it keeps its own separate notebook, so turning it off, pausing or wiping it can never change anyone's udhaar.
2. For the finale (~7.5 agent-hours): say "10 kilo cheeni aayi", sales with a quantity reduce it, and the app warns out loud when cheeni is running low.
3. Photo of a bill, Excel upload and smart "what to order before Diwali" tips come after the finale (~38 hours); the tips are for paid Plus shops.
