// Shop assistant (ADR docs/decisions/005-assistant.md). Zero dependencies.
// One reasoning AI call reads the utterance against a compact snapshot of the whole shop and returns a
// plan: { say, ask, actions[] }. This module checks the plan (validatePlan: every rupee and quantity must
// trace back to what was said; refusals/promises never become actions; risky actions wait for a tap),
// then carries the actions out through the app's OWN routes (via api(), an in-process request to
// server.js), so every save follows exactly the same checks, ids and stock rules as a tap would.
//
// Sections: 1 numbers in every language · 2 snapshot · 3 conversation memory + pending plans
//           4 provider call · 5 validatePlan · 6 statements, reminders, supplier text · 7 execute · 8 run
// Never logged: utterances, names, phones, amounts, keys.
'use strict';
const crypto = require('crypto');
const P = require('../public/parser.js');
const AI = require('./ai.js');
const Prompt = require('./assistant-prompt.js');

const IST_MS = 330 * 60000;
const DAY_MS = 86400000;
const dayKey = (t) => new Date((typeof t === 'number' ? t : Date.parse(t)) + IST_MS).toISOString().slice(0, 10);
const cents = (v) => Math.round(Number(v) * 100);
const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : null);
const MAX_RUPEES = 10000000;
const MAX_ACTIONS = 20;
const LANGS = ['hi', 'en', 'mr', 'ta', 'bn', 'gu'];

// ---------------------------------------------------------------------------------------------
// 1. Numbers said in the utterance: digits in any Indian script, and number words in hi/en (the rules
//    parser) plus Marathi, Tamil, Bengali and Gujarati (a small table here).
// ---------------------------------------------------------------------------------------------
const DIGIT_ZEROS = [0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66];   // deva, beng, guru, guj, oriya, tamil, tel, kan, mal
function asciiDigits(s) {
  return String(s || '').replace(/[०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]/g, (ch) => {
    const c = ch.charCodeAt(0);
    for (const z of DIGIT_ZEROS) if (c >= z && c <= z + 9) return String(c - z);
    return ch;
  });
}
const W = (list, v) => list.split(' ').map((w) => [w, v]);
const REGIONAL = new Map([].concat(
  // Marathi
  W('एक', 1), W('दोन', 2), W('तीन', 3), W('चार', 4), W('पाच', 5), W('सहा', 6), W('सात', 7), W('आठ', 8), W('नऊ', 9), W('दहा', 10),
  W('वीस', 20), W('तीस', 30), W('चाळीस', 40), W('पन्नास', 50), W('साठ', 60), W('सत्तर', 70), W('ऐंशी', 80), W('नव्वद', 90),
  W('दीडशे', 150), W('अडीचशे', 250), W('दीड', 1.5), W('अडीच', 2.5),
  // Tamil
  W('ஒன்று ஒரு', 1), W('இரண்டு', 2), W('மூன்று', 3), W('நான்கு', 4), W('ஐந்து', 5), W('ஆறு', 6), W('ஏழு', 7), W('எட்டு', 8), W('ஒன்பது', 9), W('பத்து', 10),
  W('இருபது', 20), W('முப்பது', 30), W('நாற்பது', 40), W('ஐம்பது', 50), W('அறுபது', 60), W('எழுபது', 70), W('எண்பது', 80), W('தொண்ணூறு', 90),
  W('இருநூறு', 200), W('முந்நூறு', 300), W('நானூறு', 400), W('ஐநூறு', 500), W('அறுநூறு', 600), W('எழுநூறு', 700), W('எண்ணூறு', 800), W('தொள்ளாயிரம்', 900),
  // Bengali
  W('এক', 1), W('দুই', 2), W('তিন', 3), W('চার', 4), W('পাঁচ', 5), W('ছয়', 6), W('সাত', 7), W('আট', 8), W('নয়', 9), W('দশ', 10),
  W('বিশ', 20), W('ত্রিশ', 30), W('চল্লিশ', 40), W('পঞ্চাশ', 50), W('ষাট', 60), W('সত্তর', 70), W('আশি', 80), W('নব্বই', 90), W('দেড়শো', 150), W('আড়াইশো', 250),
  // Gujarati
  W('એક', 1), W('બે', 2), W('ત્રણ', 3), W('ચાર', 4), W('પાંચ', 5), W('છ', 6), W('સાત', 7), W('આઠ', 8), W('નવ', 9), W('દસ', 10),
  W('વીસ', 20), W('ત્રીસ', 30), W('ચાલીસ', 40), W('પચાસ', 50), W('સાઠ', 60), W('સિત્તેર', 70), W('એંસી', 80), W('નેવું', 90), W('દોઢસો', 150), W('અઢીસો', 250)
));
const HUNDRED = new Set(['शंभर', 'நூறு', 'শো', 'শত', 'একশো', 'સો']);
const THOUSAND = new Set(['हजार', 'ஆயிரம்', 'হাজার', 'હજાર']);
const HUNDRED_SUFFIX = ['शे', 'শো', 'સો'];   // पाचशे, পাঁচশো, પાંચસો = 5 × 100
function regionalWord(w) {
  if (REGIONAL.has(w)) return { v: REGIONAL.get(w) };
  if (HUNDRED.has(w)) return { mult: 100 };
  if (THOUSAND.has(w)) return { mult: 1000 };
  for (const suf of HUNDRED_SUFFIX) {
    if (w.length > suf.length && w.endsWith(suf)) { const head = w.slice(0, -suf.length); if (REGIONAL.has(head)) return { v: REGIONAL.get(head) * 100 }; }
  }
  return null;
}
// -> [{ value, next }]: each number group and the word right after it
function regionalGroups(text) {
  const out = [];
  const words = String(text || '').split(/[\s,.;:!?।()"'“”]+/).filter(Boolean);
  let cur = 0, total = 0, open = false;
  const flush = (next) => { if (open && total + cur > 0) out.push({ value: total + cur, next: next || '' }); cur = 0; total = 0; open = false; };
  words.forEach((raw, i) => {
    const r = regionalWord(raw);
    if (!r) { flush(raw); return; }
    open = true;
    if (r.v != null) cur += r.v;
    else if (r.mult === 100) cur = (cur || 1) * 100;
    else if (r.mult === 1000) { total += (cur || 1) * 1000; cur = 0; }
    if (i === words.length - 1) flush('');
  });
  return out;
}
const regionalNumbers = (text) => regionalGroups(text).map((g) => g.value);

// A number followed by a unit ("2 kilo", "5 packet", "दो किलो") is a quantity, never money.
const EXTRA_UNITS = new Set(['கிலோ', 'லிட்டர்', 'கிராம்', 'কেজি', 'কিলো', 'লিটার', 'গ্রাম', 'પેકેટ', 'કિલો', 'લીટર', 'ગ્રામ', 'ग्रॅम', 'लिटर', 'kilos', 'kgs']);
function isUnitWord(w) {
  const x = String(w || '').toLowerCase().replace(/[.,;:!?।]+$/, '');
  if (!x) return false;
  if (EXTRA_UNITS.has(x)) return true;
  try { const u = require('../stock.js').lookupUnit(x); return !!u; } catch (e) { return false; }
}
// -> { money: [...], qty: [...] } every number the utterance says, split by what follows it
function numbersIn(text) {
  const t = asciiDigits(text);
  const money = new Set(), qty = new Set();
  const put = (v, next) => { if (isFinite(v) && v > 0) (isUnitWord(next) ? qty : money).add(v); };
  for (const m of t.matchAll(/\d[\d,]*(?:\.\d+)?/g)) put(Number(m[0].replace(/,/g, '')), t.slice(m.index + m[0].length).trim().split(/\s+/)[0]);
  try {
    const toks = P.tokenize(t);
    for (const g of P.numberGroups(toks)) put(g.value, toks[g.end + 1] ? toks[g.end + 1].raw : '');
  } catch (e) { /* rules parser could not read it: digits still count */ }
  for (const g of regionalGroups(t)) put(g.value, g.next);
  // self-corrections: "300 nahi 350", "300 नहीं 350", "300 no 350": the first number was taken back
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:rs\.?|rupaye|rupees|रुपये|₹)?\s*(?:nahi|nahin|nahi\s+balki|नहीं|नही|not|no|sorry)\s*,?\s*(\d[\d,]*(?:\.\d+)?)/gi)) {
    const a = Number(m[1].replace(/,/g, '')), b = Number(m[2].replace(/,/g, ''));
    if (a !== b && money.has(a) && !new RegExp('(^|\\D)' + m[1] + '(\\D|$)').test(t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length))) money.delete(a);
  }
  try {
    const toks = P.tokenize(t), gs = P.numberGroups(toks);
    for (let k = 0; k + 1 < gs.length; k++) {
      const between = toks.slice(gs[k].end + 1, gs[k + 1].start).map((x) => x.c);
      if (between.length && between.length <= 2 && between.some((w) => /^(nahi|nahin|nhi|not|no)$/.test(w) || w === 'नहीं' || w === 'नही')) money.delete(gs[k].value);
    }
  } catch (e) { /* digits path above already handled it */ }
  return { money: [...money], qty: [...qty] };
}
// every number the utterance says (rupees or quantities)
const spokenNumbers = (text) => { const n = numbersIn(text); return [...new Set(n.money.concat(n.qty))]; };
// literal: said as money; has: literal or a sum/difference/half of literal money (derived);
// qty: any number said (quantities included), for stock
function traceable(text) {
  const n = numbersIn(text);
  const literal = new Set(n.money.map(cents));
  const allowed = new Set(literal);
  n.money.forEach((a, i) => n.money.forEach((b, j) => {
    if (i === j) return;
    if (a > b) allowed.add(cents(a - b));
    allowed.add(cents(a + b));
  }));
  for (const a of n.money) allowed.add(cents(a / 2));
  const all = new Set(n.money.concat(n.qty).map(cents));
  return { spoken: n.money, isLiteral: (v) => v != null && literal.has(cents(v)), has: (v) => v != null && allowed.has(cents(v)), qty: (v) => v != null && all.has(cents(v)) };
}
// languages whose refusals/promises the rules parser cannot read (the AI's word only)
const UNCHECKED_LANGS = new Set(['mr', 'ta', 'bn', 'gu']);
const OTHER_SCRIPT = /[\u0980-\u0D7F]/;   // Bengali … Malayalam (not Devanagari)

// ---------------------------------------------------------------------------------------------
// 2. Snapshot (≤ ~6 KB compact JSON). Trimmed lists are marked so a read tool can fill the gap.
// ---------------------------------------------------------------------------------------------
// input: { shop, customers: customerView rows, entries, stockItems (computeItems rows) | null, supplier, now }
function buildSnapshot(input, maxBytes = 6000) {
  const now = input.now || Date.now();
  const today = dayKey(now);
  const from = dayKey(now - 30 * DAY_MS);
  const live = (input.entries || []).filter((e) => e && e.status !== 'deleted');
  const recent = live.filter((e) => dayKey(e.created_at) >= from).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const lastPaid = new Map();
  for (const e of live) if (e.intent === 'payment' && (!lastPaid.has(e.customer_id) || e.created_at > lastPaid.get(e.customer_id))) lastPaid.set(e.customer_id, e.created_at);
  const lastAny = new Map();
  for (const e of live) if (!lastAny.has(e.customer_id) || e.created_at > lastAny.get(e.customer_id)) lastAny.set(e.customer_id, e.created_at);
  const customers = (input.customers || []).map((c) => {
    const o = { id: c.id, name: str(c.display_name, 40) };
    const al = [c.english_name].concat(c.aliases || []).filter((a) => typeof a === 'string' && a && a !== c.display_name).slice(0, 4).map((a) => str(a, 30));
    if (al.length) o.aliases = al;
    // whether a number is saved, not the number: phone numbers never go to the AI provider
    if (c.phone) o.phone = true;
    o.balance = c.balance;
    if (lastPaid.has(c.id)) o.last_paid_days = Math.floor((now - Date.parse(lastPaid.get(c.id))) / DAY_MS);
    if (c.due_days) o.overdue_days = c.due_days;
    return o;
  }).sort((a, b) => (lastAny.get(b.id) || '').localeCompare(lastAny.get(a.id) || '') || b.balance - a.balance);
  const entries = recent.map((e) => {
    const o = { id: e.id, date: dayKey(e.created_at), customer_id: e.customer_id, type: e.intent, amount: e.amount };
    const it = (e.items || []).map((i) => i && i.name).filter(Boolean).slice(0, 4);
    if (it.length) o.items = it.join(', ').slice(0, 60);
    return o;
  });
  const stock = input.stockItems ? input.stockItems.map((i) => {
    const o = { id: i.id, name: str(i.name, 30), unit: i.display_unit, on_hand: String(i.on_hand_display || '').replace(/^≈\s*/, '') };
    const al = (i.names || []).filter((n) => n && n !== i.name).slice(0, 3);
    if (al.length) o.aliases = al;
    if (i.low) o.low = true;
    if (i.last_in_at) o.last_in_date = dayKey(i.last_in_at);
    if (i.last_in_display) o.last_in_qty = String(i.last_in_display).replace(/^≈\s*/, '');
    if (i.last_sale_at) o.last_out_date = dayKey(i.last_sale_at);
    return o;
  }) : null;
  const sum = (list, t) => list.filter((e) => e.intent === t).reduce((a, e) => a + e.amount, 0);
  const todays = live.filter((e) => dayKey(e.created_at) === today);
  const shop = input.shop || {};
  const snap = {
    shop: { name: str(shop.name, 60), owner_name: str(shop.owner_name, 40) || null, upi: shop.upi_id ? true : false, language: shop.language || 'hi', today_ist: today },
    customers, entries_last_30d: entries,
    totals: { today_credit: sum(todays, 'credit'), today_paid: sum(todays, 'payment'), total_due: (input.customers || []).reduce((a, c) => a + Math.max(0, c.balance), 0) }
  };
  if (stock) snap.stock = stock;
  // exact facts for questions, computed here (the model reads them, it does not add up)
  const period = (fromDay, toDay) => { const l = live.filter((e) => { const d = dayKey(e.created_at); return d >= fromDay && d <= toDay; }); return { credit: sum(l, 'credit'), paid: sum(l, 'payment') }; };
  const yday = dayKey(now - DAY_MS);
  const owing = (input.customers || []).filter((c) => c.balance > 0);
  const oldest = owing.filter((c) => c.due_days > 0).sort((a, b) => b.due_days - a.due_days)[0];
  snap.facts = {
    top_dues: owing.slice().sort((a, b) => b.balance - a.balance).slice(0, 5).map((c) => ({ name: str(c.display_name, 40), amount: c.balance })),
    oldest_overdue: oldest ? { name: str(oldest.display_name, 40), days: oldest.due_days, amount: oldest.balance } : null,
    today: period(today, today), yesterday: period(yday, yday), last_7_days: period(dayKey(now - 6 * DAY_MS), today)
  };
  if (input.stockInsights && input.stockInsights.length) snap.facts.stock_insights = input.stockInsights.slice(0, 3).map((l) => str(l, 160));
  if (stock) snap.facts.low_stock = (input.stockItems || []).filter((i) => i.low).map((i) => ({ name: str(i.name, 30), on_hand: String(i.on_hand_display || '').replace(/^≈\s*/, '') }));
  const sup = input.supplier || {};
  if (sup.name || sup.phone) snap.supplier = { name: sup.name || null, phone: !!sup.phone };
  // fit: drop the oldest entries first, then the least active customers, then stock items
  const trimmed = {};
  const size = () => Buffer.byteLength(JSON.stringify(snap));
  for (const key of ['entries_last_30d', 'customers', 'stock']) {
    while (snap[key] && snap[key].length && size() > maxBytes) { snap[key].length = Math.floor(snap[key].length * 0.8); trimmed[key] = true; }
  }
  if (Object.keys(trimmed).length) snap.trimmed = trimmed;
  return snap;
}

// read tools (ADR 005): data beyond the snapshot, ≤ ~4 KB
function queryEntries(db, { customerIds, from, to } = {}) {
  const ids = customerIds && customerIds.length ? new Set(customerIds) : null;
  const rows = (db.entries || []).filter((e) => e && e.status !== 'deleted' && (!ids || ids.has(e.customer_id))
    && (!from || dayKey(e.created_at) >= from) && (!to || dayKey(e.created_at) <= to))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((e) => ({ id: e.id, date: dayKey(e.created_at), customer_id: e.customer_id, type: e.intent, amount: e.amount }));
  while (rows.length && Buffer.byteLength(JSON.stringify(rows)) > 4000) rows.length = Math.floor(rows.length * 0.8);
  return rows;
}

// ---------------------------------------------------------------------------------------------
// 3. Conversation memory (last 6 turns per khata, 15 min) and plans waiting for a tap (15 min)
// ---------------------------------------------------------------------------------------------
function createMemory({ turns = 6, ttlMs = 15 * 60000, max = 5000, now = Date.now } = {}) {
  const m = new Map();
  return {
    get(k) {
      const v = m.get(k);
      if (!v || now() - v.at > ttlMs) { m.delete(k); return []; }
      return v.turns.slice();
    },
    add(k, user, assistant) {
      const v = m.get(k);
      const list = v && now() - v.at <= ttlMs ? v.turns : [];
      list.push({ user: String(user).slice(0, 500), assistant: String(assistant || '').slice(0, 500) });
      m.delete(k);
      m.set(k, { at: now(), turns: list.slice(-turns) });
      if (m.size > max) m.delete(m.keys().next().value);
    },
    clear(k) { m.delete(k); }
  };
}
function createPending({ ttlMs = 15 * 60000, max = 5000, now = Date.now } = {}) {
  const m = new Map();
  return {
    put(rec) {
      const token = 'as_' + crypto.randomBytes(9).toString('hex');
      m.set(token, Object.assign({ at: now() }, rec));
      if (m.size > max) m.delete(m.keys().next().value);
      return token;
    },
    // single use: the plan is removed when taken
    take(token, khata) {
      const r = m.get(token);
      if (!r) return null;
      if (now() - r.at > ttlMs || r.khata !== khata) return null;
      m.delete(token);
      return r;
    }
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Provider: one plan per call (reasoning on). -> { plan, usage, calls } ; throws { code }
// ---------------------------------------------------------------------------------------------
async function askProvider(utterance, snapshot, convo, deps) {
  const messages = Prompt.buildMessages(utterance, snapshot, convo);
  const fmt = typeof Prompt.responseFormat === 'function' ? Prompt.responseFormat() : { type: 'json_object' };
  const r = await AI.chatJson(messages, fmt, { fetch: deps.fetch, key: deps.key, base: deps.base, ms: deps.ms, reasoning: 'medium', maxTokens: 2500, spendCall: deps.spendCall });
  const plan = typeof Prompt.parsePlan === 'function' ? Prompt.parsePlan(r.content) : AI.parseReadJson(r.content);
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.actions)) throw Object.assign(new Error('bad plan'), { code: 'bad_plan' });
  return { plan, usage: r.usage, calls: r.calls };
}

// ---------------------------------------------------------------------------------------------
// 5. validatePlan: what may run now ('auto'), what waits for a tap ('confirm'), what never runs ('rejected')
// ---------------------------------------------------------------------------------------------
const MONEY = new Set(['ledger.sale', 'ledger.payment', 'ledger.edit']);
const STOCK_WRITE = new Set(['stock.in', 'stock.out', 'stock.recount', 'stock.threshold']);
const KNOWN = new Set(['ledger.sale', 'ledger.payment', 'ledger.edit', 'ledger.delete', 'customer.add', 'customer.update', 'stock.in', 'stock.out',
  'stock.recount', 'stock.threshold', 'reminder.customer', 'reminder.all', 'supplier.order', 'supplier.set', 'settings.set', 'answer']);

// ctx: { utterance, customers: customerView rows, entries, stock: { on, items } | null }
function validatePlan(plan, ctx) {
  const out = { say: str(plan && plan.say, 400), ask: plan && plan.ask ? str(plan.ask, 200) : null, actions: [] };
  const text = String(ctx.utterance || '');
  const byId = new Map((ctx.customers || []).map((c) => [c.id, c]));
  const entryById = new Map((ctx.entries || []).filter((e) => e && e.status !== 'deleted').map((e) => [e.id, e]));
  const T = traceable(text);
  const digitsSaid = asciiDigits(text).replace(/\D/g, '');
  // refusals, promises and questions about money (rules parser's verdict, hi/en/Hinglish)
  let notEntry = null, fullPayment = false;
  try {
    const r = P.parse(text, { customers: ctx.customers || [] });
    if (r && r.flags && r.flags.notEntry && !['credit', 'payment', 'multi'].includes(r.intent)) notEntry = r.flags.notEntry;
    fullPayment = !!(r && r.flags && r.flags.fullPayment);
  } catch (e) { notEntry = null; }
  // the refusal check above reads Hindi/Hinglish/English only: in other languages money waits for a tap
  const unchecked = UNCHECKED_LANGS.has(ctx.lang) || OTHER_SCRIPT.test(text);
  const stockOn = !!(ctx.stock && ctx.stock.on);
  const money = (v) => { const n = num(v); return n != null && n >= 0 && n <= MAX_RUPEES ? Math.round(n * 100) / 100 : null; };
  const who = (c, reasons) => {
    if (!c || typeof c !== 'object') return null;
    if (c.id && byId.has(c.id)) return { id: c.id, name: byId.get(c.id).display_name };
    const nn = str(c.new_name, 60);
    if (nn) {
      // a "new" name that is really a saved customer: use them, but ask first
      const m = P.matchCustomer(P.tokenize(nn).map((t) => t.raw), ctx.customers || []);
      if (m && m.best && m.best.score >= 0.9) { reasons.push('matched_existing'); return { id: m.best.customer.id, name: m.best.customer.display_name }; }
      reasons.push('new_customer');
      return { id: null, new_name: nn };
    }
    if (c.id) reasons.push('unknown_customer');
    return null;
  };
  const items = (list, { needQty } = {}) => (Array.isArray(list) ? list : []).slice(0, 30).filter((it) => it && typeof it === 'object' && str(it.name, 40)).map((it) => {
    const o = { name: str(it.name, 40), qty: num(it.qty), unit: str(it.unit, 12) || null, price: num(it.price) };
    if (typeof it.item_id === 'string' && it.item_id) o.item_id = it.item_id.slice(0, 40);
    if (o.qty != null && !(o.qty > 0 && o.qty <= 1e6)) o.qty = null;
    if (o.price != null && !(o.price >= 0 && o.price <= MAX_RUPEES)) o.price = null;
    o.traced = (o.qty == null || T.qty(o.qty)) && (o.price == null || T.isLiteral(o.price));
    if (needQty && o.qty == null) o.traced = false;
    return o;
  });

  const list = (Array.isArray(plan && plan.actions) ? plan.actions.slice(0, MAX_ACTIONS) : []).map((a) => cashSaleGuard(a, text, T));
  list.forEach((a, i) => {
    const reasons = [];
    const act = { i, type: a && typeof a.type === 'string' ? a.type : 'unknown', spoken: str(a && a.spoken, 300) };
    const done = (status) => { act.status = status; if (reasons.length) act.reasons = reasons; out.actions.push(act); };
    if (!KNOWN.has(act.type)) { reasons.push('unknown_type'); return done('rejected'); }
    // refusals/promises are about money; goods arriving from a supplier are not ("from the supplier at 41")
    if (notEntry && MONEY.has(act.type)) { reasons.push('not_entry:' + notEntry); return done('rejected'); }
    // stock is off: offer it, the tap turns stock on first (never dropped)
    if (STOCK_WRITE.has(act.type) && !stockOn) { reasons.push('stock_off'); act.note_hi = 'स्टॉक चालू करके जोड़ूँ?'; act.note_en = 'Turn on stock and add this?'; }
    if (unchecked && (MONEY.has(act.type) || STOCK_WRITE.has(act.type))) reasons.push('language_unchecked');
    switch (act.type) {
      case 'ledger.sale': {
        act.customer = who(a.customer, reasons);
        let paid = money(a.paid) || 0, credit = money(a.credit) || 0, total = money(a.total);
        if (total == null) total = paid + credit;
        if (paid + credit <= 0 || total <= 0) { reasons.push('no_amount'); return done('rejected'); }
        if (Math.abs(paid + credit - total) > 0.01) { reasons.push('sale_mismatch'); return done('rejected'); }
        if (credit > 0 && !act.customer) { reasons.push('no_customer'); return done('rejected'); }
        Object.assign(act, { total, paid, credit, items: items(a.items) });
        if (a.converted_from) act.converted_from = a.converted_from;
        // saves without a tap only when the money was said as it is: every amount literally, or the
        // unpaid rest of a total and a payment that were both said ("1000 ka saman, 400 diye, rest")
        const L = (v) => T.isLiteral(v);
        const literal = paid === 0 ? L(credit) && cents(total) === cents(credit)
          : credit === 0 ? L(paid) && cents(total) === cents(paid)
            : L(total) && L(paid) && (L(credit) || cents(credit) === cents(total - paid));
        if (!literal) {
          const off = [total, paid, credit].find((v) => v > 0 && !T.has(v));
          reasons.push(off != null ? 'amount_not_spoken:' + off : 'amount_derived');
        }
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'ledger.payment': {
        act.customer = who(a.customer, reasons);
        act.amount = money(a.amount);
        act.mode = a.mode === 'upi' ? 'upi' : a.mode === 'cash' ? 'cash' : null;
        if (!act.amount || act.amount <= 0) { reasons.push('no_amount'); return done('rejected'); }
        if (!act.customer) { reasons.push('no_customer'); return done('rejected'); }
        // only an amount said as it is saves without a tap; "poora hisaab" (the balance) always asks
        if (!T.isLiteral(act.amount)) {
          const bal = act.customer.id && byId.get(act.customer.id) ? byId.get(act.customer.id).balance : null;
          if (fullPayment && bal != null && cents(bal) === cents(act.amount)) reasons.push('full_payment');
          else reasons.push(T.has(act.amount) ? 'amount_derived' : 'amount_not_spoken:' + act.amount);
        }
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'ledger.edit': case 'ledger.delete': {
        const e = entryById.get(a.entry_id);
        if (!e) { reasons.push('entry_not_found'); return done('rejected'); }
        act.entry_id = e.id; act.before = { amount: e.amount, type: e.intent, customer_id: e.customer_id, date: dayKey(e.created_at) };
        if (act.type === 'ledger.edit') {
          act.amount = money(a.amount);
          act.new_type = a.new_type === 'credit' || a.new_type === 'payment' ? a.new_type : (a.type_to || null);
          if (!act.amount && !act.new_type) { reasons.push('nothing_to_change'); return done('rejected'); }
          if (act.amount && !T.isLiteral(act.amount)) reasons.push('amount_not_spoken:' + act.amount);
        }
        reasons.push('changes_saved_entry');
        return done('confirm');
      }
      case 'customer.add': {
        act.name = str(a.name, 60);
        if (!act.name) { reasons.push('no_name'); return done('rejected'); }
        if (a.phone) {
          const v = P.validatePhone(String(a.phone).slice(0, 40));
          if (!v.ok) { reasons.push('bad_phone'); act.phone = null; } else { act.phone = v.phone; if (!digitsSaid.includes(v.phone.slice(-10)) && !phoneSaid(text, v.phone)) reasons.push('phone_not_spoken'); }
        }
        const m = P.matchCustomer(P.tokenize(act.name).map((t) => t.raw), ctx.customers || []);
        if (m && m.best && m.best.score >= 0.9) reasons.push('name_exists');
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'customer.update': {
        const c = byId.get(a.id);
        if (!c) { reasons.push('unknown_customer'); return done('rejected'); }
        act.id = c.id; act.customer = { id: c.id, name: c.display_name };
        if (a.phone) { const v = P.validatePhone(String(a.phone).slice(0, 40)); if (v.ok) { act.phone = v.phone; if (!digitsSaid.includes(v.phone.slice(-10)) && !phoneSaid(text, v.phone)) reasons.push('phone_not_spoken'); } else reasons.push('bad_phone'); }
        if (str(a.name, 60)) { act.name = str(a.name, 60); reasons.push('rename'); }
        const al = (Array.isArray(a.aliases) ? a.aliases : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 5);
        if (al.length) act.aliases = al;
        if (!act.phone && !act.name && !act.aliases) { reasons.push('nothing_to_change'); return done('rejected'); }
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'stock.in': case 'stock.out': {
        act.items = items(a.items, { needQty: act.type === 'stock.in' });
        if (!act.items.length) { reasons.push('no_items'); return done('rejected'); }
        if (act.type === 'stock.out' && a.customer) act.customer = who(a.customer, []);
        if (act.items.some((it) => !it.traced)) reasons.push('qty_not_spoken');
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'stock.recount': case 'stock.threshold': {
        act.item = str(a.item, 40); act.qty = num(a.qty); act.unit = str(a.unit, 12) || null;
        if (!act.item || act.qty == null || act.qty < 0 || act.qty > 1e6) { reasons.push('bad_qty'); return done('rejected'); }
        if (!T.qty(act.qty) && act.qty !== 0) reasons.push('qty_not_spoken');
        if (act.type === 'stock.recount') reasons.push('resets_stock');
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'reminder.customer': {
        const c = byId.get(a.customer_id);
        if (!c) { reasons.push('unknown_customer'); return done('rejected'); }
        act.customer = { id: c.id, name: c.display_name };
        act.statement_days = Math.min(90, Math.max(1, Math.round(num(a.statement_days) || 30)));
        return done('auto');
      }
      case 'reminder.all': {
        act.min_due = money(a.min_due) || 0; act.strict = a.strict === true;
        return done('auto');
      }
      case 'supplier.order': {
        act.items = items(a.items).map((it) => ({ name: it.name, qty: it.qty, unit: it.unit }));
        if (!act.items.length) { reasons.push('no_items'); if (!out.ask) out.ask = null; act.needs_items = true; }
        return done('auto');
      }
      case 'supplier.set': {
        act.name = str(a.name, 40) || null;
        if (a.phone) { const v = P.validatePhone(String(a.phone).slice(0, 40)); if (v.ok) { act.phone = v.phone; if (!digitsSaid.includes(v.phone.slice(-10)) && !phoneSaid(text, v.phone)) reasons.push('phone_not_spoken'); } else reasons.push('bad_phone'); }
        if (!act.name && !act.phone) { reasons.push('nothing_to_change'); return done('rejected'); }
        return done(reasons.length ? 'confirm' : 'auto');
      }
      case 'settings.set': {
        if (LANGS.includes(a.language)) act.language = a.language;
        if (str(a.shop_name, 80)) act.shop_name = str(a.shop_name, 80);
        if (typeof a.stock_on === 'boolean') act.stock_on = a.stock_on;
        if (a.upi) { const u = P.normalizeUpi ? P.normalizeUpi(String(a.upi)) : String(a.upi).trim(); if (u && (!P.isUpi || P.isUpi(u))) { act.upi = u; reasons.push('upi_change'); } else reasons.push('bad_upi'); }
        if (act.language == null && !act.shop_name && act.stock_on == null && !act.upi) { reasons.push('nothing_to_change'); return done('rejected'); }
        reasons.push('settings_change');
        return done('confirm');
      }
      case 'answer': {
        act.text = str(a.text, 600) || out.say;
        return done('auto');
      }
    }
    return done('rejected');
  });
  return out;
}
// Sahil's rule: goods paid for on the spot are ONE sale {total, paid, credit 0}; the old balance does
// not move. A "payment" whose amount is a spoken purchase amount, with no words about old dues, is
// turned into that sale.
const PURCHASE_WORDS = /(^|[^\p{L}])(saman|samaan|maal|kharid\w*|bought|purchas\w*|goods|items?|सामान|माल|खरीद\S*|सामान|सामग्री)([^\p{L}]|$)/iu;
const OLD_DUES_WORDS = /(^|[^\p{L}])(purana|purane|purani|pichla|pichle|pichli|old|dues|previous|baaki chukaya|chukaya|chukaye|chuka|jama|पुराना|पुराने|पुरानी|पिछला|पिछले|पिछली|चुकाया|चुकाए|जमा|बकाया|जुना|जुने|जुनी|मागील)([^\p{L}]|$)/iu;
function cashSaleGuard(a, text, T) {
  if (!a || a.type !== 'ledger.payment' || OLD_DUES_WORDS.test(text)) return a;
  const amount = num(a.amount);
  if (amount == null || !T.isLiteral(amount)) return a;
  const t = asciiDigits(text);
  const priced = new RegExp('(^|\\D)' + String(amount) + '\\s*(rs\\.?|rupaye|rupees|रुपये|₹)?\\s*(ka|ki|ke|का|की|के|of|worth)(\\s|$)', 'i').test(t);
  if (!priced && !PURCHASE_WORDS.test(text)) return a;
  return { type: 'ledger.sale', customer: a.customer, total: amount, paid: amount, credit: 0, items: [], spoken: a.spoken, converted_from: 'ledger.payment' };
}

// a phone number spoken as words ("nau aath saat...") read by the rules parser
function phoneSaid(text, phone) {
  try { const r = P.parse(text, {}); return !!(r && r.phone && String(r.phone).slice(-10) === String(phone).slice(-10)); } catch (e) { return false; }
}

// ---------------------------------------------------------------------------------------------
// 6. Statements (30-day per customer), reminders and supplier orders: text + WhatsApp/UPI links
// ---------------------------------------------------------------------------------------------
const T_STATEMENT = {
  hi: { hello: 'नमस्ते {name}', head: '{shop} — पिछले {days} दिन का हिसाब:', before: 'पहले का बाकी', credit: 'उधार', paid: 'जमा', cash: 'नकद', due: 'कुल बाकी', upi: 'UPI से भेजें', none: 'इन दिनों में कोई एंट्री नहीं।', thanks: 'धन्यवाद 🙏' },
  en: { hello: 'Hello {name}', head: '{shop} — your last {days} days:', before: 'Earlier balance', credit: 'credit', paid: 'paid', cash: 'cash purchase', due: 'Total due', upi: 'Pay by UPI', none: 'No entries in these days.', thanks: 'Thank you 🙏' },
  mr: { hello: 'नमस्कार {name}', head: '{shop} — मागील {days} दिवसांचा हिशोब:', before: 'आधीची बाकी', credit: 'उधार', paid: 'जमा', cash: 'रोख', due: 'एकूण बाकी', upi: 'UPI ने पाठवा', none: 'या दिवसांत एकही नोंद नाही.', thanks: 'धन्यवाद 🙏' },
  ta: { hello: 'வணக்கம் {name}', head: '{shop} — கடந்த {days} நாள் கணக்கு:', before: 'முந்தைய பாக்கி', credit: 'கடன்', paid: 'வரவு', cash: 'ரொக்கம்', due: 'மொத்த பாக்கி', upi: 'UPI மூலம் அனுப்பவும்', none: 'இந்த நாட்களில் பதிவு இல்லை.', thanks: 'நன்றி 🙏' },
  bn: { hello: 'নমস্কার {name}', head: '{shop} — গত {days} দিনের হিসাব:', before: 'আগের বাকি', credit: 'ধার', paid: 'জমা', cash: 'নগদ', due: 'মোট বাকি', upi: 'UPI-তে পাঠান', none: 'এই দিনগুলিতে কোনো হিসাব নেই।', thanks: 'ধন্যবাদ 🙏' },
  gu: { hello: 'નમસ્તે {name}', head: '{shop} — છેલ્લા {days} દિવસનો હિસાબ:', before: 'અગાઉનું બાકી', credit: 'ઉધાર', paid: 'જમા', cash: 'રોકડ', due: 'કુલ બાકી', upi: 'UPI થી મોકલો', none: 'આ દિવસોમાં કોઈ નોંધ નથી.', thanks: 'આભાર 🙏' }
};
const T_ORDER = {
  hi: { head: 'नमस्ते{name}, {shop} के लिए यह सामान भेज दीजिए:', thanks: 'धन्यवाद' },
  en: { head: 'Hello{name}, please send these for {shop}:', thanks: 'Thank you' },
  mr: { head: 'नमस्कार{name}, {shop} साठी हा माल पाठवा:', thanks: 'धन्यवाद' },
  ta: { head: 'வணக்கம்{name}, {shop} க்கு இவற்றை அனுப்பவும்:', thanks: 'நன்றி' },
  bn: { head: 'নমস্কার{name}, {shop}-এর জন্য এগুলো পাঠান:', thanks: 'ধন্যবাদ' },
  gu: { head: 'નમસ્તે{name}, {shop} માટે આ માલ મોકલો:', thanks: 'આભાર' }
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => { const d = new Date(Date.parse(iso) + IST_MS); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; };
const rupees = (n) => '₹' + Math.round(n * 100) / 100;
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? '' : v[k]));
function upiLink(upi, shopName, amount) {
  if (!upi || !(amount > 0)) return null;
  return 'upi://pay?pa=' + encodeURIComponent(upi) + '&pn=' + encodeURIComponent(shopName || 'Shop') + '&am=' + (Math.round(amount * 100) / 100) + '&cu=INR&tn=' + encodeURIComponent('Bol-Khata');
}
const waLink = (phone, text) => (phone ? 'https://wa.me/91' + String(phone).replace(/\D/g, '').slice(-10) + '?text=' + encodeURIComponent(text) : 'https://wa.me/?text=' + encodeURIComponent(text));

// -> { lang, text, due, lines, whatsapp_url, upi_url, texts: { hi, en, [lang] } }
function buildStatement({ customer, entries, shop, lang, days = 30, now = Date.now() }) {
  shop = shop || {};
  const from = dayKey(now - days * DAY_MS);
  const mine = (entries || []).filter((e) => e && e.status !== 'deleted' && e.customer_id === customer.id).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const signed = (e) => (e.intent === 'credit' ? e.amount : e.intent === 'payment' ? -e.amount : 0);
  const before = mine.filter((e) => dayKey(e.created_at) < from).reduce((a, e) => a + signed(e), 0);
  const inWin = mine.filter((e) => dayKey(e.created_at) >= from);
  const due = Math.round((before + inWin.reduce((a, e) => a + signed(e), 0)) * 100) / 100;
  const render = (L) => {
    const t = T_STATEMENT[L] || T_STATEMENT.hi;
    const lines = [fill(t.hello, { name: customer.display_name }) + ',', fill(t.head, { shop: shop.name || 'Bol-Khata', days })];
    if (Math.abs(before) > 0.001) lines.push(t.before + ': ' + rupees(before));
    for (const e of inWin) {
      const it = (e.items || []).map((x) => x && x.name).filter(Boolean).slice(0, 3).join(', ');
      const kind = e.intent === 'credit' ? t.credit : e.intent === 'cash_sale' ? t.cash : t.paid;
      lines.push(shortDate(e.created_at) + ' — ' + kind + ' ' + rupees(e.amount) + (it ? ' (' + it + ')' : ''));
    }
    if (!inWin.length) lines.push(t.none);
    lines.push(t.due + ': ' + rupees(due));
    if (shop.upi_id && due > 0) lines.push(t.upi + ': ' + shop.upi_id);
    lines.push(t.thanks);
    return lines.join('\n');
  };
  const L = LANGS.includes(lang) ? lang : 'hi';
  const texts = { hi: render('hi'), en: render('en') };
  if (!texts[L]) texts[L] = render(L);
  const text = texts[L];
  return { lang: L, text, texts, due, entries: inWin.length, whatsapp_url: waLink(customer.phone, text), upi_url: upiLink(shop.upi_id, shop.name, due), has_phone: !!customer.phone };
}

function buildOrderText({ items, shop, supplier, lang }) {
  const t = T_ORDER[LANGS.includes(lang) ? lang : 'hi'] || T_ORDER.hi;
  const lines = [fill(t.head, { name: supplier && supplier.name ? ' ' + supplier.name : '', shop: (shop && shop.name) || 'Bol-Khata' })];
  for (const it of items) lines.push('- ' + it.name + (it.qty != null ? ' ' + it.qty + (it.unit ? ' ' + it.unit : '') : ''));
  lines.push(t.thanks);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// 7. Execute through the app's own routes. api(method, path, body) -> { status, json }
//    ctx: { api, cid(suffix) -> client id, utterance, db, customers, stock: { on, items }, shop, supplier, lang, plan }
// ---------------------------------------------------------------------------------------------
async function execute(actions, ctx) {
  const results = [];
  const sales = new Map();   // customer id -> credit entry id created in this run (stock.out links to it)
  const explicitOut = actions.some((a) => a.type === 'stock.out');
  const created = new Map(); // new_name -> customer id made in this run
  const ok = (r) => r && r.status >= 200 && r.status < 300;
  const err = (r) => ({ status: 'failed', error: (r && r.json && r.json.error) || 'failed', http: r && r.status, message_hi: r && r.json && r.json.message_hi, message_en: r && r.json && r.json.message_en });

  async function customerId(c, i) {
    if (!c) return null;
    if (c.id) return c.id;
    const key = String(c.new_name).toLowerCase();
    if (created.has(key)) return created.get(key);
    const r = await ctx.api('POST', '/api/customers', { display_name: c.new_name, client_id: ctx.cid(i + '-c') });
    if (!ok(r)) throw Object.assign(new Error('customer'), { res: r });
    created.set(key, r.json.customer.id);
    return r.json.customer.id;
  }
  async function stockItemId(it, i, j) {
    const items = (ctx.stock && ctx.stock.items) || [];
    if (it.item_id && items.some((x) => x.id === it.item_id)) return it.item_id;
    const Stock = require('../stock.js');
    const hit = Stock.matchItem(it.name, items);
    if (hit && hit.score >= 0.85) return hit.item.id;
    const u = Stock.lookupUnit(it.unit || '');
    const kind = u && u.kind ? u.kind : 'count';
    const r = await ctx.api('POST', '/api/stock/items', { client_id: ctx.cid(i + '-i' + j), name: it.name, unit_kind: kind, source: 'voice' });
    if (!ok(r)) throw Object.assign(new Error('item'), { res: r });
    items.push(r.json.item);
    return r.json.item.id;
  }
  async function moveItems(list, kind, i, entryId) {
    const out = [];
    for (let j = 0; j < list.length; j++) {
      const it = list[j];
      if (it.qty == null && kind !== 'sale') continue;
      const item_id = await stockItemId(it, i, j);
      const body = { client_id: ctx.cid(i + '-m' + j), kind, item_id, qty: it.qty, unit: it.unit || undefined, source: 'voice', transcript: ctx.utterance.slice(0, 300) };
      if (entryId) body.entry_id = entryId;
      if (it.price != null && kind === 'stock_in') body.price_per_unit = it.price;
      const r = await ctx.api('POST', '/api/stock/movements', body);
      if (!ok(r)) throw Object.assign(new Error('move'), { res: r });
      out.push({ item_id, movement: r.json.movement ? r.json.movement.id : null });
    }
    return out;
  }
  const itemsForLedger = (list) => (list || []).map((it) => ({ name: it.name, qty: it.qty, unit: it.unit }));

  // a confirmed stock action while stock is off: the owner's tap turns stock on first
  if (actions.some((a) => STOCK_WRITE.has(a.type)) && !(ctx.stock && ctx.stock.on)) {
    const on = await ctx.api('PUT', '/api/stock/settings', { enabled: true, paused: false });
    const view = ok(on) ? await ctx.api('GET', '/api/stock') : null;
    if (view && ok(view)) ctx.stock = { on: true, enabled: true, items: (view.json.items || []).slice(), settings: view.json.settings || {} };
  }
  for (const a of actions) {
    const i = a.i;
    try {
      switch (a.type) {
        case 'ledger.sale': {
          const cidv = await customerId(a.customer, i);
          const res = { customer_id: cidv };
          if (a.credit > 0) {
            const r = await ctx.api('POST', '/api/entries', { client_id: ctx.cid(i), customer_id: cidv, intent: 'credit', amount: a.credit, items: itemsForLedger(a.items),
              transcript: ctx.utterance, audio_id: ctx.audio_id || undefined, note: a.paid > 0 ? '+ ' + rupees(a.paid) + ' cash' : '', confidence: 0.95 });
            if (!ok(r)) { results.push(Object.assign({ i }, err(r))); continue; }
            res.entry_id = r.json.entry.id;
            if (cidv) sales.set(cidv, res.entry_id);
          } else if (a.paid > 0 && cidv) {
            // paid in full on the spot: kept in the customer's history as a cash sale, balance unchanged
            const r = await ctx.api('POST', '/api/entries', { client_id: ctx.cid(i), customer_id: cidv, intent: 'cash_sale', amount: a.paid, items: itemsForLedger(a.items), transcript: ctx.utterance, audio_id: ctx.audio_id || undefined, confidence: 0.95 });
            if (!ok(r)) { results.push(Object.assign({ i }, err(r))); continue; }
            res.cash_entry_id = r.json.entry.id;
          }
          // invariant: stock never writes the ledger; the ledger sale moves stock (linked) when stock is on
          if (ctx.stock && ctx.stock.on && !explicitOut && (a.items || []).some((it) => it.qty != null)) {
            res.stock = await moveItems(a.items.filter((it) => it.qty != null), res.entry_id ? 'sale' : 'cash_sale', i, res.entry_id);
          }
          results.push(Object.assign({ i, status: 'done' }, res));
          break;
        }
        case 'ledger.payment': {
          const cidv = await customerId(a.customer, i);
          const r = await ctx.api('POST', '/api/entries', { client_id: ctx.cid(i), customer_id: cidv, intent: 'payment', amount: a.amount, transcript: ctx.utterance, audio_id: ctx.audio_id || undefined, note: a.mode === 'upi' ? 'UPI' : '', confidence: 0.95 });
          results.push(ok(r) ? { i, status: 'done', customer_id: cidv, entry_id: r.json.entry.id } : Object.assign({ i }, err(r)));
          break;
        }
        case 'ledger.edit': {
          let r;
          if (a.new_type && a.new_type !== a.before.type) {
            r = await ctx.api('DELETE', '/api/entries/' + a.entry_id);
            if (!ok(r)) { results.push(Object.assign({ i }, err(r))); break; }
            r = await ctx.api('POST', '/api/entries', { client_id: ctx.cid(i), customer_id: a.before.customer_id, intent: a.new_type, amount: a.amount || a.before.amount, transcript: ctx.utterance });
            results.push(ok(r) ? { i, status: 'done', entry_id: r.json.entry.id, replaced: a.entry_id } : Object.assign({ i }, err(r)));
          } else {
            r = await ctx.api('PATCH', '/api/entries/' + a.entry_id, { amount: a.amount });
            results.push(ok(r) ? { i, status: 'done', entry_id: a.entry_id } : Object.assign({ i }, err(r)));
          }
          break;
        }
        case 'ledger.delete': {
          const r = await ctx.api('DELETE', '/api/entries/' + a.entry_id);
          results.push(ok(r) ? { i, status: 'done', entry_id: a.entry_id } : Object.assign({ i }, err(r)));
          break;
        }
        case 'customer.add': {
          const r = await ctx.api('POST', '/api/customers', { display_name: a.name, phone: a.phone || undefined, phone_source: 'voice', client_id: ctx.cid(i) });
          results.push(ok(r) ? { i, status: 'done', customer_id: r.json.customer.id } : Object.assign({ i }, err(r)));
          break;
        }
        case 'customer.update': {
          const body = {};
          if (a.phone) { body.phone = a.phone; body.phone_source = 'voice'; body.force = true; }
          if (a.name) body.display_name = a.name;
          let r = Object.keys(body).length ? await ctx.api('PATCH', '/api/customers/' + a.id, body) : { status: 200 };
          for (const al of a.aliases || []) if (ok(r)) r = await ctx.api('PATCH', '/api/customers/' + a.id, { add_alias: al });
          results.push(ok(r) ? { i, status: 'done', customer_id: a.id } : Object.assign({ i }, err(r)));
          break;
        }
        case 'stock.in': {
          results.push({ i, status: 'done', stock: await moveItems(a.items, 'stock_in', i) });
          break;
        }
        case 'stock.out': {
          const linked = a.customer && a.customer.id ? sales.get(a.customer.id) : null;
          results.push({ i, status: 'done', stock: await moveItems(a.items, linked ? 'sale' : 'cash_sale', i, linked) });
          break;
        }
        case 'stock.recount': case 'stock.threshold': {
          const item_id = await stockItemId({ name: a.item, unit: a.unit }, i, 0);
          const r = a.type === 'stock.recount'
            ? await ctx.api('POST', '/api/stock/movements', { client_id: ctx.cid(i), kind: 'recount', item_id, qty: a.qty, unit: a.unit || undefined, source: 'voice', transcript: ctx.utterance.slice(0, 300) })
            : await ctx.api('PATCH', '/api/stock/items/' + item_id, { min_qty: a.qty, min_unit: a.unit || undefined });
          results.push(ok(r) ? { i, status: 'done', item_id } : Object.assign({ i }, err(r)));
          break;
        }
        case 'reminder.customer': {
          const c = ctx.customers.find((x) => x.id === a.customer.id);
          const st = buildStatement({ customer: c, entries: ctx.db.entries, shop: ctx.shop, lang: LANGS.includes(c.language) ? c.language : ctx.lang, days: a.statement_days });
          results.push({ i, status: 'done', customer_id: c.id, statement: st });
          break;
        }
        case 'reminder.all': {
          const list = ctx.customers.filter((c) => (a.strict ? c.balance > a.min_due : c.balance >= Math.max(a.min_due, 0.01)) && c.balance > 0)
            .sort((x, y) => y.balance - x.balance).slice(0, 50)
            .map((c) => Object.assign({ customer_id: c.id, name: c.display_name, balance: c.balance },
              buildStatement({ customer: c, entries: ctx.db.entries, shop: ctx.shop, lang: LANGS.includes(c.language) ? c.language : ctx.lang, days: 30 })));
          results.push({ i, status: 'done', reminders: list });
          break;
        }
        case 'supplier.order': {
          if (a.needs_items) { results.push({ i, status: 'ask', needs: 'items' }); break; }
          const text = buildOrderText({ items: a.items, shop: ctx.shop, supplier: ctx.supplier, lang: ctx.lang });
          const phone = ctx.supplier && ctx.supplier.phone;
          results.push({ i, status: phone ? 'done' : 'ask', needs: phone ? undefined : 'supplier_phone', order: { text, items: a.items, whatsapp_url: phone ? waLink(phone, text) : null, supplier: ctx.supplier ? { name: ctx.supplier.name || null, has_phone: !!phone } : null } });
          break;
        }
        case 'supplier.set': {
          const r = await ctx.api('POST', '/api/shop', { supplier: { name: a.name || undefined, phone: a.phone || undefined } });
          if (ok(r) && a.phone && ctx.stock && ctx.stock.enabled) await ctx.api('PUT', '/api/stock/settings', { distributor: { name: a.name || (ctx.supplier && ctx.supplier.name) || '', phone: a.phone } });
          results.push(ok(r) ? { i, status: 'done' } : Object.assign({ i }, err(r)));
          break;
        }
        case 'settings.set': {
          const body = {};
          if (a.language) body.language = a.language;
          if (a.shop_name) body.name = a.shop_name;
          if (a.upi) body.upi_id = a.upi;
          let r = { status: 200 };
          if (Object.keys(body).length) r = await ctx.api('POST', '/api/shop', body);
          if (ok(r) && typeof a.stock_on === 'boolean') r = await ctx.api('PUT', '/api/stock/settings', { enabled: a.stock_on });
          results.push(ok(r) ? { i, status: 'done' } : Object.assign({ i }, err(r)));
          break;
        }
        case 'answer':
          results.push({ i, status: 'done', text: a.text });
          break;
        default:
          results.push({ i, status: 'failed', error: 'unknown_type' });
      }
    } catch (e) {
      results.push(Object.assign({ i }, e && e.res ? err(e.res) : { status: 'failed', error: 'server_error' }));
    }
  }
  return results;
}

// apply the shopkeeper's taps (✎) to a waiting action; these are typed/tapped by the owner himself
function applyEdits(a, e) {
  if (!e || typeof e !== 'object') return a;
  const b = Object.assign({}, a);
  const m = (v) => { const n = num(v); return n != null && n >= 0 && n <= MAX_RUPEES ? Math.round(n * 100) / 100 : undefined; };
  if (a.type === 'ledger.sale') {
    for (const k of ['total', 'paid', 'credit']) if (m(e[k]) !== undefined) b[k] = m(e[k]);
    if (e.total === undefined && (e.paid !== undefined || e.credit !== undefined)) b.total = b.paid + b.credit;
    if (Math.abs(b.paid + b.credit - b.total) > 0.01) b.credit = Math.max(0, b.total - b.paid);
  }
  if ((a.type === 'ledger.payment' || a.type === 'ledger.edit') && m(e.amount) !== undefined) b.amount = m(e.amount);
  if (e.customer && typeof e.customer === 'object') {
    if (typeof e.customer.id === 'string' && e.customer.id) b.customer = { id: e.customer.id.slice(0, 64) };
    else if (str(e.customer.new_name, 60)) b.customer = { id: null, new_name: str(e.customer.new_name, 60) };
  }
  if (Array.isArray(e.items) && Array.isArray(a.items)) {
    b.items = a.items.map((it, j) => { const x = e.items[j]; if (!x || typeof x !== 'object') return it; const q = num(x.qty); return Object.assign({}, it, q != null && q > 0 && q <= 1e6 ? { qty: q } : {}, str(x.unit, 12) ? { unit: str(x.unit, 12) } : {}); });
  }
  if (a.type === 'stock.recount' || a.type === 'stock.threshold') { const q = num(e.qty); if (q != null && q >= 0 && q <= 1e6) b.qty = q; }
  return b;
}

module.exports = {
  asciiDigits, regionalNumbers, spokenNumbers, numbersIn, traceable, isUnitWord, buildSnapshot, queryEntries, createMemory, createPending,
  askProvider, validatePlan, buildStatement, buildOrderText, upiLink, waLink, execute, applyEdits, LANGS
};
