# ADR 005 — Shop assistant: one reasoning AI over the whole shop (12 Dec 2026)

## Why
Live probe (12 Dec): Sarvam-105B already reads messy sentences correctly ("600 की ब्रेड उमा जी को… 300 मिले 300 उधार"
→ Uma ji, ₹300 cash + ₹300 udhaar), but our glue loses it: a fixed result shape, the customer dropped from the 2nd
half, new customers treated as "unsure", thinking switched off, and the AI can only log entries. Sahil wants an
assistant that reasons over ALL shop data and can take ANY action, in any language, any sentence form.

## Decision
One endpoint `POST /api/assistant` → the LLM (Sarvam-105B, reasoning ON, `reasoning_effort: "medium"`; provider
swappable via `ASSISTANT_PROVIDER`) receives the utterance + a compact **shop snapshot** + the short **conversation**
(last 6 turns of this khata, server memory, 15 min) and returns a **plan**: what to say + a list of actions.
Rules parser = offline/no-key/over-budget/timeout fallback only (unchanged).

### Snapshot (server builds, ≤ ~6 KB, compact JSON)
shop {name, upi, language, today_ist}; customers [{id, name, aliases, phone?, balance, last_paid_days, overdue_days}];
entries_last_30d (slim: id, date, customer_id, type, amount, items); stock (if on) [{id, name, aliases, unit,
on_hand, low, last_in_date, last_out_date}]; supplier {name?, phone?}; totals {today_credit, today_paid, total_due}.

### Plan (the ONLY result shape; JSON schema enforced)
```
{ "say": "<short reply in the user's language/script>",
  "ask": "<follow-up question or null>",           // e.g. supplier order: "क्या-क्या मँगवाना है?"
  "actions": [ { "type": <one of below>, ...fields, "spoken": "<exact words that justify this action>" } ] }
```
Action types (all optional, any number, any mix in one sentence):
- `ledger.sale` {customer:{id|null, new_name|null}, total, paid, credit, items:[{name, qty?, unit?, price?}]}
  (covers credit-only, cash-and-credit split, full payment at purchase)
- `ledger.payment` {customer, amount, mode?:"cash|upi"}
- `ledger.edit` {entry_id, amount?, type?} · `ledger.delete` {entry_id}
- `customer.add` {name, phone?} · `customer.update` {id, phone?, name?, aliases?}
- `stock.in` {items:[{name, item_id?, qty, unit, price?}]} (many items at once)
- `stock.out` {items:[...], customer?} (cash sale or with a ledger sale) · `stock.recount` {item, qty, unit}
- `stock.threshold` {item, qty, unit}
- `reminder.customer` {customer_id, statement_days:30} · `reminder.all` {min_due?, strict?}
- `supplier.order` {items:[{name, qty?, unit?}]} (if items missing → `ask`, keep turn open)
- `supplier.set` {name?, phone?}
- `settings.set` {language?, shop_name?, upi?, stock_on?}
- `answer` {text} — for ANY question (ledger, stock, dates, who owes most, what's running low…), computed from
  the snapshot; the server also offers read tools `query_entries(customer?, from?, to?)` and `query_stock()` for
  data beyond the snapshot (one extra LLM call max).

### Safety (kept, invisible when things are right)
Server `validatePlan`: every money amount and stock qty in an action must be traceable to the utterance (digits,
number words in any supported language, sums/differences/"rest"/"baaki" of spoken amounts) or to the snapshot
for edits ("pichli entry" → that entry). Negated/future/asked amounts never become actions. Result per action:
`auto` (amounts verified, existing customer, add/payment) or `confirm` (new customer, edit/delete, stock reset,
anything unverified). Reads/answers/reminder links never need confirm. The phone shows one card listing all
actions with one ✓ tap (and per-action ✎/✕).

### Ownership (parallel, no shared files)
- backend-builder: `server/assistant.js` (snapshot, conversation memory, provider call, read tools, validatePlan,
  executing confirmed actions via existing routes/functions), `/api/assistant` + `/api/assistant/confirm` in
  server.js, budget/limits gates, statement builder (30-day per-customer statement text hi/en/regional), tests with
  a fake provider.
- voice-nlu-engineer: `server/assistant-prompt.js` (system prompt, JSON schema, few-shots in hi/hinglish/en/mr/ta/
  bn/gu, reasoning guidance) + `scripts/assistant-eval.js` (60–100 real sentences against the live/real provider,
  scored) — iterate the prompt to ≥ 90 %.
- frontend-builder: app.js — call /api/assistant first when caps.ai; render plan card (multi-action, edit, one tap),
  speak `say`, handle `ask` follow-ups (mic re-opens), reminders with 30-day statement, supplier order flow, stock
  dates in Stock tab, ledger sale items → stock.out when stock is on, regional-language UI strings (at least the
  core screens) so mr/ta/bn/gu are real, English fully working.
