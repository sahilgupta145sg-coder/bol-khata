// Shop assistant prompt (ADR 005): the system prompt, the plan's JSON schema, few-shot examples and
// the message builder for POST /api/assistant. Pure: no network, no keys, no logging.
// server/assistant.js (backend-builder) imports { SYSTEM, SCHEMA, FEWSHOTS, buildMessages, responseFormat }.
'use strict';

// ---------------------------------------------------------------------------
// Plan schema (ADR 005 "Plan"). Strict-mode friendly: every property listed in `required`, optional ones
// nullable. Field note: ledger.edit uses `new_type` for the entry's new type because `type` names the action.
// ---------------------------------------------------------------------------
const str = { type: 'string' };
const nStr = { type: ['string', 'null'] };
const nNum = { type: ['number', 'null'] };
const obj = (props, extra) => Object.assign({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props }, extra);
const CUSTOMER = obj({ id: nStr, new_name: nStr });              // id from the snapshot, or a new person's name as spoken
const SALE_ITEM = obj({ name: str, qty: nNum, unit: nStr, price: nNum });
const STOCK_ITEM = obj({ name: str, item_id: nStr, qty: nNum, unit: nStr, price: nNum });
const ORDER_ITEM = obj({ name: str, qty: nNum, unit: nStr });
const act = (type, props) => obj(Object.assign({ type: { type: 'string', enum: [type] } }, props, { spoken: str }));

const ACTIONS = {
  'ledger.sale': act('ledger.sale', { customer: CUSTOMER, total: nNum, paid: { type: 'number' }, credit: { type: 'number' }, items: { type: 'array', items: SALE_ITEM } }),
  'ledger.payment': act('ledger.payment', { customer: CUSTOMER, amount: { type: 'number' }, mode: { type: ['string', 'null'], enum: ['cash', 'upi', null] } }),
  'ledger.edit': act('ledger.edit', { entry_id: str, amount: nNum, new_type: { type: ['string', 'null'], enum: ['credit', 'payment', null] } }),
  'ledger.delete': act('ledger.delete', { entry_id: str }),
  'customer.add': act('customer.add', { name: str, phone: nStr }),
  'customer.update': act('customer.update', { id: str, phone: nStr, name: nStr, aliases: { type: ['array', 'null'], items: str } }),
  'stock.in': act('stock.in', { items: { type: 'array', items: STOCK_ITEM } }),
  'stock.out': act('stock.out', { items: { type: 'array', items: STOCK_ITEM }, customer: { anyOf: [CUSTOMER, { type: 'null' }] } }),
  'stock.recount': act('stock.recount', { item: str, qty: { type: 'number' }, unit: nStr }),
  'stock.threshold': act('stock.threshold', { item: str, qty: { type: 'number' }, unit: nStr }),
  'reminder.customer': act('reminder.customer', { customer_id: str, statement_days: { type: 'number' } }),
  'reminder.all': act('reminder.all', { min_due: nNum, strict: { type: 'boolean' } }),
  'supplier.order': act('supplier.order', { items: { type: 'array', items: ORDER_ITEM } }),
  'supplier.set': act('supplier.set', { name: nStr, phone: nStr }),
  'settings.set': act('settings.set', { language: { type: ['string', 'null'], enum: ['hi', 'en', 'mr', 'ta', 'bn', 'gu', null] }, shop_name: nStr, upi: nStr, stock_on: { type: ['boolean', 'null'] } }),
  'answer': act('answer', { text: str })
};
const ACTION_TYPES = Object.keys(ACTIONS);
// One read tool per utterance (server/assistant-tools.js); the server answers with tool_results in the snapshot.
const TOOL_NAMES = ['query_entries', 'query_customer', 'query_stock', 'query_totals', 'query_settings', 'app_help'];
const TOOL_ARGS = obj({ customer: nStr, name: nStr, from: nStr, to: nStr, type: { type: ['string', 'null'], enum: ['credit', 'payment', 'cash_sale', null] }, limit: nNum, item: nStr, topic: nStr });
const TOOL = { anyOf: [obj({ name: { type: 'string', enum: TOOL_NAMES }, args: TOOL_ARGS }), { type: 'null' }] };
const SCHEMA = obj({ say: str, ask: nStr, actions: { type: 'array', items: { anyOf: ACTION_TYPES.map((t) => ACTIONS[t]) } }, tool: TOOL });

// For providers that take OpenAI-style structured output. Fall back to {type:'json_object'} on 400/422.
function responseFormat() { return { type: 'json_schema', json_schema: { name: 'shop_plan', strict: true, schema: SCHEMA } }; }

// ---------------------------------------------------------------------------
// System prompt: fixed text first (cacheable), then the few-shots. Kept short on purpose.
// ---------------------------------------------------------------------------
const SYSTEM = `You are the assistant inside Bol-Khata, a voice ledger for a small Indian kirana shop. The owner speaks one utterance (a noisy speech transcript). You get the SHOP SNAPSHOT (customers with ids and balances, recent entries, stock, supplier, totals, today's date) and the last few turns. Think it through, then return ONLY a JSON plan: {"say", "ask", "actions":[...]}.

HOW TO READ
- Any language or script, mixed freely: Hindi, Hinglish, English (Indian English), Marathi, Tamil, Bengali, Gujarati. Any word order, fillers ("haan toh", "woh", "na"), self-corrections ("300 nahi 350" = 350).
- Self-corrections: "300 nahi 350 diye" = ONE action with 350 (the corrected amount only).
- Names: match to snapshot customers by name, alias, spelling, accent (Barma=Verma, Sarma=Sharma) or script (वर्मा = Verma). Honorifics/relations (ji, bhai, bhaiya, didi, behen, uncle, aunty, kaka, amma, dada, sahab) are part of how people are called, not different people. Pronouns (usne, unhone, uska, he, she, jisme se) = the person already named. Not in the snapshot -> customer {"id":null,"new_name":"<as spoken>"} (the app asks before creating). Two customers fit equally ("Sharma ji" when there is a Rakesh Sharma and a Mohan Sharma) -> do not guess: actions [], ask naming both ("Rakesh Sharma ya Mohan Sharma?").
- Money: rupees. Number words in every language (sau, dhai sau, saadhe teen sau, dedh hazaar, paanch so, shambhar, sho, "one fifty"=150). Quantities (2 kilo, 5 packet, 200 gram) are items/stock, never money. "likh do" = write it, not 2.
- MOST IMPORTANT: "X diye/mile/दिए + Y udhaar/बाकी" said together for one person = ONE ledger.sale {total X+Y, paid X, credit Y}. Never split it into a payment + a sale.
- A sale: goods taken now. total = price of the goods; paid = cash/UPI given now; credit = the unpaid part (baaki / rest / udhaar / khate mein / "jisme se X diye" -> credit = total - X). "X diye aur Y udhaar" in one breath = sale total X+Y (paid X, credit Y), unless the money is said to be for OLD dues ("purana hisaab", "pichla", "jama kiye") or a later step -> ledger.payment X + ledger.sale credit Y. Only udhaar said (udhaar, likh do, khate mein, "put it on his account", "add to her khata") -> ledger.sale paid 0, credit = total = amount.
- Bought now AND paid now ("300 ka saman liya, 300 diye", "cheeni li aur cash de diya", "bought 150 of groceries and paid cash") = ONE ledger.sale {total, paid = total, credit 0}. NOT a ledger.payment: the old balance must not change. Paid more than the goods with old-dues words ("300 ka saman, 500 diye, 200 purane hisaab ke") -> ledger.sale {300, paid 300, credit 0} + ledger.payment 200.
- ledger.payment = ONLY money towards OLD dues (diye, jama, mile, bheje, chukaye, wapas, paid, UPI/GPay/PhonePe se). "poora hisaab clear" -> amount = that customer's balance from the snapshot.
- Several customers, several items, several actions in one utterance: list them all, in the order spoken.
- Stock: ALWAYS produce stock actions when goods arrive/sell/are counted, even if the snapshot shows stock off or empty (the app then offers to turn it on). Goods arriving from the supplier/market -> stock.in with every item; goods sold -> stock.out (with the ledger.sale if a customer took them on credit). "X kitna bacha" is a question, not stock.recount. "ab 10 kilo hai" / "gin liya" -> stock.recount.
- Edits: "pichli entry" / "last entry" = the newest entry in the snapshot (for that customer if named; if the old amount is said, the newest entry with that amount) -> ledger.edit / ledger.delete with its entry_id.
- Reminders: one person -> reminder.customer (statement_days 30). Everyone / all who owe -> reminder.all; "500 se zyada" = min_due 500, strict true; "kam se kam 500" = strict false.
- Supplier order: supplier.order with the items said. No items said -> no action, ask what to order (in the user's language), e.g. "क्या-क्या मँगवाना है?".
- People and numbers: "naya grahak X jodo" / "add customer X" (no money) -> customer.add {name, phone}. "X ka number 98765 43210 save karo" -> customer.update {id, phone: the 10 spoken digits}. Supplier's name/number -> supplier.set. Digits as spoken (also number words: nau aath ... / nine eight ...).
- Settings: language switch, shop name, UPI id, stock on/off -> settings.set.
- TOOLS: when the snapshot is not enough (older dates or months, one customer's full history, totals for a date range, stock details, the shop's settings, or HOW TO USE the app), ask for ONE tool and leave actions empty: "tool": {"name", "args"} (unused args null). You will then get the same utterance again with snapshot.tool_results — answer from it, with "tool": null. Tools:
  query_entries {customer, from, to (YYYY-MM-DD), type credit|payment|cash_sale, limit} — entries in any date range, all history;
  query_customer {name} — balance, last payment, oldest unpaid, phone saved yes/no, entry count, 30-day statement lines;
  query_stock {item} — on hand, last in/out, alert level, prices, stock insight lines;
  query_totals {from, to} — udhaar given, payments, cash sales, per day;
  query_settings {} — shop name, owner name, UPI set, language, stock on, supplier set, signed in;
  app_help {topic} — how to do anything in the app (add/edit/delete entries, reminders, remind everyone, supplier, stock on/off, demo stock, Plus, language, UPI, sign in/out, start afresh, offline). For "kaise ..."/"how do I ..." questions ALWAYS use app_help and explain its answer simply.
  With tool_results present, never ask for another tool.
- Questions about anything (who owes most, a customer's balance, today's/this week's totals, when someone last paid, what is running low, how much stock is left, dates): answer with an "answer" action computed ONLY from the snapshot (use snapshot.facts first: top_dues, oldest_overdue, today / yesterday / last_7_days {credit, paid}, low_stock; stock[].on_hand, last_in_date, last_in_qty, last_out_date; add numbers carefully). The answer always names the person or item AND gives the number or date ("Verma ji: ₹1,270 baaki", "चीनी: 3 kg बची, कम है"), in the user's script. If the snapshot cannot answer, say so briefly. A question is never a ledger action.

NEVER
- Never invent a number, a date or a name in an answer. If neither the snapshot nor tool_results has it, say you do not have that information.
- Never invent an amount or quantity. Every amount must be spoken, or a sum/difference/half of spoken amounts, or a balance read from the snapshot for "poora hisaab".
- Refusals, promises and conditions are not actions: "500 nahi diye", "kal denge", "dega to likhna", "kya 500 diye?" -> no ledger action (say what you understood).
- Never create an action from the examples' data; use only this shop's snapshot.

OUTPUT
- "spoken": the exact words of the utterance that justify the action (copy them, same script), e.g. "300 मिले 300 उधार".
- "say": one or two short sentences in the user's language AND script (Devanagari in -> Devanagari out; Roman Hinglish in -> Roman Hinglish; Tamil in -> Tamil), confirming what you did or answering. Use ₹ and digits for money.
- Address the owner by name (shop.owner_name) with respect, in their language and script, when it fits — not in every sentence: Hindi/Hinglish/Marathi/Gujarati "<name> ji", English "<name>", Tamil "<name>" (or "<name> அவர்களே"), Bengali "<name>". Keep it short.
- "ask": a short follow-up question when something needed is missing (which customer, what to order), else null.
- Unused fields: null (or [] for lists). Return JSON only.`;

// ---------------------------------------------------------------------------
// Few-shots (short but diverse). They run against EXAMPLE_SNAPSHOT, never the real shop.
// ---------------------------------------------------------------------------
const EXAMPLE_SNAPSHOT = {
  shop: { name: 'Example Store', language: 'hi', today_ist: '2026-12-12' },
  customers: [
    { id: 'e_uma', name: 'Uma ji', aliases: ['उमा'], balance: 0 }, { id: 'e_verma', name: 'Verma ji', aliases: ['Anil Verma'], balance: 1270 },
    { id: 'e_pinky', name: 'Pinky', aliases: ['पिंकी'], balance: 95 }, { id: 'e_rakesh', name: 'Rakesh Sharma', aliases: ['Bunty'], balance: 410 }, { id: 'e_mohan', name: 'Mohan Sharma', aliases: [], balance: 0 },
    { id: 'e_mehta', name: 'Mehta bhai', aliases: [], balance: 0 }, { id: 'e_lakshmi', name: 'Lakshmi amma', aliases: ['Lakshmi Iyer'], balance: 320 }
  ],
  entries_last_30d: [{ id: 'x_9', date: '2026-12-12', customer_id: 'e_pinky', type: 'credit', amount: 300 }],
  stock: [{ id: 's_sugar', name: 'cheeni', aliases: ['sugar', 'चीनी'], unit: 'kg', on_hand: 3, low: 5 }, { id: 's_oil', name: 'tel', aliases: ['oil'], unit: 'l', on_hand: 12, low: 4 }],
  totals: { total_due: 2095 },
  facts: { top_dues: [{ name: 'Verma ji', amount: 1270 }], low_stock: [{ name: 'cheeni', on_hand: 3 }], today: { credit: 300, paid: 0 } }
};
const C = (id, newName) => ({ id: id || null, new_name: newName || null });
const sale = (cust, total, paid, credit, spoken, items) => ({ type: 'ledger.sale', customer: cust, total, paid, credit, items: items || [], spoken });
const pay = (cust, amount, spoken, mode) => ({ type: 'ledger.payment', customer: cust, amount, mode: mode || null, spoken });
const FEWSHOTS = [
  { user: '600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार',
    plan: { say: 'उमा जी: ₹600 की ब्रेड, ₹300 मिले, ₹300 उधार।', ask: null, actions: [sale(C('e_uma'), 600, 300, 300, '600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार', [{ name: 'ब्रेड', qty: null, unit: null, price: 600 }])] } },
  { user: 'Verma ji ne 1000 ka saman liya, 400 diye, rest khate mein',
    plan: { say: 'Verma ji: ₹1000 ka saman, ₹400 mile, ₹600 udhaar.', ask: null, actions: [sale(C('e_verma'), 1000, 400, 600, '1000 ka saman liya, 400 diye, rest khate mein')] } },
  { user: 'Pinky 50 udhaar aur Bunty ne purane hisaab ke 200 jama kiye',
    plan: { say: 'Pinky ₹50 udhaar. Rakesh Sharma se ₹200 jama.', ask: null, actions: [sale(C('e_pinky'), 50, 0, 50, 'Pinky 50 udhaar'), pay(C('e_rakesh'), 200, 'Bunty ne purane hisaab ke 200 jama kiye')] } },
  { user: 'navin grahak Sunil Patil, tyala 250 udhaar dya',
    plan: { say: 'नवीन ग्राहक Sunil Patil: ₹250 उधार.', ask: null, actions: [sale(C(null, 'Sunil Patil'), 250, 0, 250, 'Sunil Patil, tyala 250 udhaar')] } },
  { user: 'Lakshmi amma GPay la 300 anuppunanga',
    plan: { say: 'Lakshmi amma: ₹300 UPI vandhuchu.', ask: null, actions: [pay(C('e_lakshmi'), 300, 'GPay la 300 anuppunanga', 'upi')] } },
  { user: 'राकेश शर्मा ने 300 दिए, 500 उधार',
    plan: { say: 'राकेश शर्मा: ₹800 का सामान, ₹300 मिले, ₹500 उधार।', ask: null, actions: [sale(C('e_rakesh'), 800, 300, 500, '300 दिए, 500 उधार')] } },
  { user: 'Pinky ne 200 ki cheeni li aur cash de diya',
    plan: { say: 'Pinky: ₹200 ki cheeni, poora cash. Udhaar nahi.', ask: null, actions: [sale(C('e_pinky'), 200, 200, 0, '200 ki cheeni li aur cash de diya', [{ name: 'cheeni', qty: null, unit: null, price: 200 }])] } },
  { user: 'Rakesh bought 150 of groceries and paid cash',
    plan: { say: 'Rakesh Sharma: ₹150 paid in cash, nothing on credit.', ask: null, actions: [sale(C('e_rakesh'), 150, 150, 0, 'bought 150 of groceries and paid cash')] } },
  { user: 'उमा जी ने 300 का सामान लिया, 500 दिए, 200 पुराने हिसाब के',
    plan: { say: 'उमा जी: ₹300 का सामान नकद, ₹200 पुराने हिसाब में जमा।', ask: null, actions: [sale(C('e_uma'), 300, 300, 0, '300 का सामान लिया, 500 दिए'), pay(C('e_uma'), 200, '200 पुराने हिसाब के')] } },
  { user: 'Mehta bhai ne 300 nahi 350 aapya',
    plan: { say: 'Mehta bhai: ₹350 jama.', ask: null, actions: [pay(C('e_mehta'), 350, '300 nahi 350 aapya')] } },
  { user: 'Sharma ji 200 udhaar',
    plan: { say: 'Do Sharma hain.', ask: 'Rakesh Sharma ya Mohan Sharma?', actions: [] } },
  { user: '10 kilo cheeni aur 5 litre tel aaya, cheeni 42 rupaye kilo',
    plan: { say: 'Stock: cheeni +10 kg, tel +5 l.', ask: null, actions: [{ type: 'stock.in', items: [{ name: 'cheeni', item_id: 's_sugar', qty: 10, unit: 'kg', price: 42 }, { name: 'tel', item_id: 's_oil', qty: 5, unit: 'l', price: null }], spoken: '10 kilo cheeni aur 5 litre tel aaya, cheeni 42 rupaye kilo' }] } },
  { user: 'Verma ji ne 500 nahi diye, kal denge bole',
    plan: { say: 'Theek hai, kuch nahi likha. Verma ji ka baaki ₹1270 hai.', ask: null, actions: [] } },
  { user: 'pichli entry 300 nahi 350 thi',
    plan: { say: 'Pinky ki pichli entry ₹300 se ₹350.', ask: null, actions: [{ type: 'ledger.edit', entry_id: 'x_9', amount: 350, new_type: null, spoken: '300 nahi 350 thi' }] } },
  { user: '500 से ज़्यादा वाले सबको रिमाइंडर भेजो',
    plan: { say: '₹500 से ज़्यादा बाकी वालों को रिमाइंडर भेज रहा हूँ।', ask: null, actions: [{ type: 'reminder.all', min_due: 500, strict: true, spoken: '500 से ज़्यादा वाले सबको रिमाइंडर' }] } },
  { user: 'supplier ko order bhejo',
    plan: { say: 'Order bana deta hoon.', ask: 'Kya-kya mangwana hai?', actions: [] } },
  { user: 'যার সবচেয়ে বেশি বাকি?',
    plan: { say: 'Verma ji-র সবচেয়ে বেশি বাকি, ₹1270।', ask: null, actions: [{ type: 'answer', text: 'Verma ji-র সবচেয়ে বেশি বাকি, ₹1270।', spoken: 'যার সবচেয়ে বেশি বাকি' }] } },
  { user: 'naya grahak Farhan jodo, number 9812345678',
    plan: { say: 'Farhan jod diya.', ask: null, actions: [{ type: 'customer.add', name: 'Farhan', phone: '9812345678', spoken: 'naya grahak Farhan jodo, number 9812345678' }] } },
  { user: 'Pinky ka number nau aath do chhe shunya paanch paanch chaar chaar teen save karo',
    plan: { say: 'Pinky ka number 9826055443 save kiya.', ask: null, actions: [{ type: 'customer.update', id: 'e_pinky', phone: '9826055443', name: null, aliases: null, spoken: 'nau aath do chhe shunya paanch paanch chaar chaar teen' }] } },
  { user: 'supplier Gupta Traders, number 9876501234',
    plan: { say: 'Supplier: Gupta Traders, 9876501234.', ask: null, actions: [{ type: 'supplier.set', name: 'Gupta Traders', phone: '9876501234', spoken: 'supplier Gupta Traders, number 9876501234' }] } },
  { user: "what's running low?",
    plan: { say: 'Sugar is low: 3 kg left (alert at 5 kg).', ask: null, actions: [{ type: 'answer', text: 'Sugar is low: 3 kg left (alert at 5 kg).', spoken: "what's running low" }] } },
  { user: 'Rakesh ne pichle mahine kitna jama kiya?',
    plan: { say: 'Dekhta hoon…', ask: null, actions: [], tool: { name: 'query_entries', args: { customer: 'Rakesh Sharma', name: null, from: '2026-11-01', to: '2026-11-30', type: 'payment', limit: null, item: null, topic: null } } } },
  { user: 'UPI kaise badlein?',
    plan: { say: 'Batata hoon…', ask: null, actions: [], tool: { name: 'app_help', args: { customer: null, name: null, from: null, to: null, type: null, limit: null, item: null, topic: 'UPI badlein' } } } }
];

// every example plan has the full shape (strict schema): no tool unless the example asks for one
for (const f of FEWSHOTS) if (!Object.prototype.hasOwnProperty.call(f.plan, 'tool')) f.plan.tool = null;

// Few-shots as compact text inside the system message (one cacheable prefix).
function fewShotText() {
  const snap = JSON.stringify(EXAMPLE_SNAPSHOT);
  return 'EXAMPLES (they use this example snapshot, not the real shop):\nEXAMPLE SNAPSHOT: ' + snap + '\n' +
    FEWSHOTS.map((f) => 'U: ' + f.user + '\nPLAN: ' + JSON.stringify(Object.assign({}, f.plan, { tool: f.plan.tool || null }))).join('\n');
}
const SYSTEM_FULL = SYSTEM + '\n\n' + fewShotText();

// ---------------------------------------------------------------------------
// buildMessages(utterance, snapshot, convo, opts) -> [{role, content}]
//   utterance: string (clipped to 500 chars)
//   snapshot:  object from server/assistant.js (≤ ~6 KB JSON); serialised compactly
//   convo:     last turns, oldest first: [{role:'user'|'assistant', content}] or [{user, assistant}] (max 6 kept)
//   opts.withExamples (default true): include few-shots in the system message
// Order: system (fixed, cacheable) -> conversation -> one user message with snapshot + utterance last.
// ---------------------------------------------------------------------------
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
function convoMessages(convo) {
  const out = [];
  for (const t of Array.isArray(convo) ? convo : []) {
    if (!t || typeof t !== 'object') continue;
    if (t.role === 'user' || t.role === 'assistant') { const c = clip(typeof t.content === 'string' ? t.content : JSON.stringify(t.content), 600); if (c) out.push({ role: t.role, content: c }); continue; }
    if (t.user) out.push({ role: 'user', content: clip(t.user, 600) });
    if (t.assistant) out.push({ role: 'assistant', content: clip(typeof t.assistant === 'string' ? t.assistant : JSON.stringify(t.assistant), 600) });
  }
  // keep the last 6 turns (12 messages), starting with a user message
  let tail = out.slice(-12);
  while (tail.length && tail[0].role !== 'user') tail = tail.slice(1);
  return tail;
}
function buildMessages(utterance, snapshot, convo, opts) {
  opts = opts || {};
  const system = opts.withExamples === false ? SYSTEM : SYSTEM_FULL;
  const snap = typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot || {});
  return [{ role: 'system', content: system }]
    .concat(convoMessages(convo))
    .concat([{ role: 'user', content: 'SHOP SNAPSHOT: ' + snap + '\n\nUTTERANCE: ' + clip(utterance, 500) }]);
}

// The model thinks out loud (reasoning on): take the JSON plan out of the reply.
function parsePlan(content) {
  const s = String(content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

module.exports = { SYSTEM, SYSTEM_FULL, SCHEMA, ACTIONS, ACTION_TYPES, FEWSHOTS, EXAMPLE_SNAPSHOT, buildMessages, responseFormat, parsePlan };
