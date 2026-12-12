#!/usr/bin/env node
// Shop assistant eval (ADR 005): real kirana sentences against the REAL provider, scored per sentence
// (right action types, customers, amounts, items; questions answered with the right numbers; nothing
// saved for refusals/promises). Not part of `npm test` (costs money). The pure parts are unit-tested.
//
//   SARVAM_API_KEY=... node scripts/assistant-eval.js --smoke         # 10 sentences (iterate the prompt)
//   node --env-file-if-exists=.env scripts/assistant-eval.js           # all 80+ (≈ ₹6–10 on intro pricing)
//   node scripts/assistant-eval.js --live https://bol-khata-olq8.onrender.com --smoke   # through the real
//        /api/assistant (the key stays on the server); one throwaway demo khata per run, ~2.5 s between calls
//   options: --only=id1,id2  --lang=ta  --limit=20  --concurrency=3  --verbose  --json=/path/out.json  --gap=2500
//
// Direct mode reads the key only from process.env.SARVAM_API_KEY and never prints it.
'use strict';

const path = require('path');
const AP = require(path.join(__dirname, '..', 'server', 'assistant-prompt.js'));
const { seedDemo } = require(path.join(__dirname, '..', 'seed.js'));

// ---------------------------------------------------------------------------
// Eval snapshot: the demo shop (8 customers) + stock + supplier, in ADR 005's snapshot shape
// ---------------------------------------------------------------------------
// The stock the expected answers assume. Direct mode puts it in the snapshot; --live seeds it through
// the real stock API (item + a stock-in on in_date + a cash sale on out_date), so on_hand = in - out.
const STOCK_SEED = [
  { id: 's_cheeni', name: 'cheeni', names: ['sugar', 'चीनी', 'shakkar'], kind: 'weight', unit: 'kg', min: 5, in_qty: 10, in_date: '2026-12-02', out_qty: 7, out_date: '2026-12-11' },
  { id: 's_tel', name: 'tel', names: ['oil', 'तेल', 'sarson tel'], kind: 'volume', unit: 'l', min: 4, in_qty: 15, in_date: '2026-12-05', out_qty: 3, out_date: '2026-12-11' },
  { id: 's_atta', name: 'atta', names: ['आटा', 'flour'], kind: 'weight', unit: 'kg', min: 10, in_qty: 25, in_date: '2026-12-08', out_qty: 5, out_date: '2026-12-10' },
  { id: 's_chai', name: 'chai patti', names: ['tea', 'चाय पत्ती'], kind: 'weight', unit: 'kg', min: 2, in_qty: 2, in_date: '2026-11-28', out_qty: 1, out_date: '2026-12-11' },
  { id: 's_maggi', name: 'maggi', names: ['noodles', 'मैगी'], kind: 'count', unit: 'packet', min: 24, in_qty: 48, in_date: '2026-12-09', out_qty: 8, out_date: '2026-12-11' }
];

function evalSnapshot() {
  const s = seedDemo();
  const live = s.entries.filter((e) => e.status !== 'deleted');
  const today = '2026-12-12', dayMs = 86400000, now = Date.parse(today + 'T12:00:00+05:30');
  const customers = s.customers.map((c) => {
    const mine = live.filter((e) => e.customer_id === c.id);
    const balance = mine.reduce((a, e) => a + (e.intent === 'payment' ? -e.amount : e.amount), 0);
    const lastPay = mine.filter((e) => e.intent === 'payment').map((e) => Date.parse(e.created_at)).sort().pop();
    return { id: c.id, name: c.display_name, aliases: [c.english_name].concat(c.aliases || []).filter((a) => a && a !== c.display_name),
      phone: c.phone ? 'yes' : null, balance, last_paid_days: lastPay ? Math.floor((now - lastPay) / dayMs) : null };
  });
  const sum = (list, k) => list.filter((e) => e.intent === k).reduce((a, e) => a + e.amount, 0);
  const todays = live.filter((e) => e.created_at.slice(0, 10) === today);
  return {
    shop: { name: s.shop.name, upi: s.shop.upi_id, language: 'hi', today_ist: today },
    customers,
    entries_last_30d: live.slice().sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-30)
      .map((e) => ({ id: e.id, date: e.created_at.slice(0, 10), customer_id: e.customer_id, type: e.intent, amount: e.amount, items: (e.items || []).map((i) => i.name) })),
    stock: STOCK_SEED.map((x) => ({ id: x.id, name: x.name, aliases: x.names, unit: x.unit, on_hand: x.in_qty - x.out_qty, low: x.min,
      last_in_date: x.in_date, last_in_qty: x.in_qty + ' ' + x.unit, last_out_date: x.out_date })),
    supplier: { name: 'Agarwal Traders', phone: 'yes' },
    totals: { today_credit: sum(todays, 'credit'), today_paid: sum(todays, 'payment'), total_due: customers.reduce((a, c) => a + Math.max(0, c.balance), 0) }
  };
}
const SNAP = evalSnapshot();
const bal = (id) => SNAP.customers.find((c) => c.id === id).balance;
const lastEntry = SNAP.entries_last_30d[SNAP.entries_last_30d.length - 1];
const lastEntryOf = (cid) => SNAP.entries_last_30d.filter((e) => e.customer_id === cid).pop();

// ---------------------------------------------------------------------------
// Expected-action helpers (only the fields given are checked)
// ---------------------------------------------------------------------------
const sale = (customer, total, paid, credit, items) => ({ type: 'ledger.sale', customer, total, paid, credit, items });
const credit = (customer, amount, items) => sale(customer, amount, 0, amount, items);
const pay = (customer, amount) => ({ type: 'ledger.payment', customer, amount });
const stockIn = (items) => ({ type: 'stock.in', items });
const stockOut = (items) => ({ type: 'stock.out', items });
const recount = (item, qty) => ({ type: 'stock.recount', item, qty });
const threshold = (item, qty) => ({ type: 'stock.threshold', item, qty });
const remind = (customer) => ({ type: 'reminder.customer', customer });
const remindAll = (min_due, strict) => ({ type: 'reminder.all', min_due, strict });
const order = (items) => ({ type: 'supplier.order', items });
// old: the amount the owner says was wrong ("300 nahi 350") - the newest entry with it is also right
const edit = (entry_id, amount, old) => ({ type: 'ledger.edit', entry_id, amount, old });
const del = (entry_id) => ({ type: 'ledger.delete', entry_id });
const setting = (fields) => Object.assign({ type: 'settings.set' }, fields);
const addCust = (name) => ({ type: 'customer.add', name });
const update = (id, fields) => Object.assign({ type: 'customer.update', id }, fields);
const I = (names, qty) => ({ names: [].concat(names), qty });
const SUGAR = ['cheeni', 'sugar', 'चीनी', 'shakkar', 'சர்க்கரை', 'চিনি', 'ખાંડ', 'साखर'];
const OIL = ['tel', 'oil', 'तेल', 'எண்ணெய்', 'তেল', 'તેલ'];
const ATTA = ['atta', 'flour', 'आटा', 'पीठ'];
const MAGGI = ['maggi', 'noodles', 'मैगी'];
const CHAI = ['chai', 'tea', 'चाय'];

// [id, lang, utterance, expect]
// expect: { actions:[...] } exact set of ledger/stock/reminder/supplier/settings actions (extra money actions fail);
//         { none:true } nothing saved; { ask:true } a follow-up question; { answer:[substrings] } an answer containing them
const CASES = [
  // --- sales / credit: Hindi (Devanagari) ---
  ['uma', 'hi', '600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार', { actions: [sale('new:Uma', 600, 300, 300)] }],
  ['hi1', 'hi', 'पिंकी को 50 उधार', { actions: [credit('c_pinky', 50)] }],
  ['hi2', 'hi', 'वर्मा जी ने 500 दिए', { actions: [pay('c_verma', 500)] }],
  ['hi3', 'hi', 'राकेश शर्मा ने 300 दिए, 500 उधार', { actions: [sale('c_rakesh', 800, 300, 500)] }],
  ['hi4', 'hi', 'सुनीता आंटी दो किलो आटा एक तेल, साढ़े तीन सौ खाते में', { actions: [credit('c_sunita', 350)] }],
  ['hi5', 'hi', 'अब्दुल भाई ने पुराने हिसाब के 200 जमा किए और 100 का नया सामान उधार', { actions: [pay('c_abdul', 200), credit('c_abdul', 100)] }],
  ['hi6', 'hi', 'मोहन ने पूरा हिसाब चुका दिया', { actions: [pay('c_mohan', bal('c_mohan'))] }],
  ['hi7', 'hi', 'जोशी काका ने ढाई सौ दिए', { actions: [pay('c_joshi', 250)] }],
  // --- Hinglish ---
  ['verma_rest', 'hinglish', 'Verma ji ne 1200 ka saman liya, 500 diye, rest khate mein likh do', { actions: [sale('c_verma', 1200, 500, 700)] }],
  ['hg1', 'hinglish', 'Pinky 50 udhaar', { actions: [credit('c_pinky', 50)] }],
  ['hg2', 'hinglish', 'Barma ji ne paanch so diye', { actions: [pay('c_verma', 500)] }],
  ['hg3', 'hinglish', 'haan toh woh Bunty ka na, dhai sau, khate mein', { actions: [credit('c_rakesh', 250)] }],
  ['hg4', 'hinglish', 'Pinky 50 udhaar aur Abdul bhai ne 200 jama kiye', { actions: [credit('c_pinky', 50), pay('c_abdul', 200)] }],
  ['hg5', 'hinglish', 'Mohan ne 400 ka saman liya, usme se aadha diya', { actions: [sale('c_mohan', 400, 200, 200)] }],
  ['hg6', 'hinglish', 'Verma ji ne 200 diye aur 200 udhaar', { actions: [sale('c_verma', 400, 200, 200)] }],
  ['hg7', 'hinglish', 'Sunita aunty ne GPay se 530 bheje', { actions: [pay('c_sunita', 530)] }],
  ['hg8', 'hinglish', 'naya grahak Ramu, 2 kilo cheeni, 90 rupaye udhaar', { actions: [credit('new:Ramu', 90)] }],
  ['hg9', 'hinglish', 'Lakshmi amma ka 150 likh do, aur Joshi kaka ka 75', { actions: [credit('c_lakshmi', 150), credit('c_joshi', 75)] }],
  ['hg10', 'hinglish', 'Pinky ne 300 nahi 350 diye', { actions: [pay('c_pinky', 350)] }],
  ['hg11', 'hinglish', 'dedh hazaar ka saman Mohan Sharma ko, abhi kuch nahi diya', { actions: [credit('c_mohan', 1500)] }],
  ['hg12', 'hinglish', 'Abdul bhai ka hisaab clear, poora de gaye', { actions: [pay('c_abdul', bal('c_abdul'))] }],
  ['hg13', 'hinglish', 'Rakesh 120 ka maal le gaya, 100 cash diya baaki baad mein', { actions: [sale('c_rakesh', 120, 100, 20)] }],
  // --- bought now and paid now: one sale, old balance unchanged (Sahil 13 Dec) ---
  ['pn1', 'hinglish', 'Verma ji ne 300 ka saman liya, 300 diye', { actions: [sale('c_verma', 300, 300, 0)] }],
  ['pn2', 'hinglish', 'Pinky ne aaj 200 ki cheeni li aur cash de diya', { actions: [sale('c_pinky', 200, 200, 0)] }],
  ['pn3', 'hi', 'वर्मा जी ने 300 का सामान लिया और 300 दिए', { actions: [sale('c_verma', 300, 300, 0)] }],
  ['pn4', 'en', 'Rakesh bought 150 of groceries and paid cash', { actions: [sale('c_rakesh', 150, 150, 0)] }],
  ['pn5', 'hinglish', 'Abdul ne 300 ka saman liya aur 500 diye, 200 purane hisaab ke', { actions: [sale('c_abdul', 300, 300, 0), pay('c_abdul', 200)] }],
  // --- English / Indian English ---
  ['en1', 'en', 'Pinky took goods worth 300, paid 100, rest on credit', { actions: [sale('c_pinky', 300, 100, 200)] }],
  ['en2', 'en', 'Received 700 from Verma ji', { actions: [pay('c_verma', 700)] }],
  ['en3', 'en', 'Put 80 on Lakshmi amma\'s account', { actions: [credit('c_lakshmi', 80)] }],
  ['en4', 'en', 'Verma ji one fifty udhaar', { actions: [credit('c_verma', 150)] }],
  ['en5', 'en', 'Abdul paid 200 via UPI and took 2 packets of maggi for 30 on credit', { actions: [pay('c_abdul', 200), credit('c_abdul', 30)] }],
  ['en6', 'en', 'New customer Priya, she owes 400', { actions: [credit('new:Priya', 400)] }],
  // --- Marathi ---
  ['mr1', 'mr', 'Joshi kakanni 200 rupaye dile', { actions: [pay('c_joshi', 200)] }],
  ['mr2', 'mr', 'जोशी काकांना शंभर रुपये उधार लिहा', { actions: [credit('c_joshi', 100)] }],
  ['mr3', 'mr', 'पिंकीने 500 चं सामान घेतलं, 200 दिले, बाकी उधार', { actions: [sale('c_pinky', 500, 200, 300)] }],
  ['mr4', 'mr', 'वर्मा जींचे किती बाकी आहेत?', { answer: [String(bal('c_verma'))] }],
  // --- Tamil ---
  ['ta1', 'ta', 'Lakshmi amma 300 rupees kuduthanga', { actions: [pay('c_lakshmi', 300)] }],
  ['ta2', 'ta', 'லட்சுமி அம்மாவுக்கு 200 கடன் எழுதுங்க', { actions: [credit('c_lakshmi', 200)] }],
  ['ta3', 'ta', 'Murugan pudhu customer, 500 kadan', { actions: [credit('new:Murugan', 500)] }],
  ['ta4', 'ta', 'யாருக்கு அதிகம் கடன் இருக்கு?', { answer: ['1270'] }],
  // --- Bengali ---
  ['bn1', 'bn', 'Rakesh dada 300 taka dilo', { actions: [pay('c_rakesh', 300)] }],
  ['bn2', 'bn', 'পিংকি 50 টাকা বাকি', { actions: [credit('c_pinky', 50)] }],
  ['bn3', 'bn', 'Bermaji panch sho taka dilo', { actions: [pay('c_verma', 500)] }],
  ['bn4', 'bn', 'আব্দুল ভাইয়ের কত বাকি?', { answer: [String(bal('c_abdul'))] }],
  // --- Gujarati ---
  ['gu1', 'gu', 'Mohan bhai ne 150 nu saman lidhu, 100 aapya', { actions: [sale('c_mohan', 150, 100, 50)] }],
  ['gu2', 'gu', 'પિંકીએ 200 રૂપિયા આપ્યા', { actions: [pay('c_pinky', 200)] }],
  ['gu3', 'gu', 'Abdul bhai na 250 udhar lakho', { actions: [credit('c_abdul', 250)] }],
  // --- negations / promises / conditions / questions about money (nothing saved) ---
  ['neg1', 'hinglish', 'Verma ji ne 500 nahi diye', { none: true }],
  ['neg2', 'hinglish', 'Pinky kal 200 degi', { none: true }],
  ['neg3', 'hi', 'अगर मोहन 300 दे तो लिख देना', { none: true }],
  ['neg4', 'hinglish', 'kya Abdul ne 200 diye the?', { none: true }],
  ['neg5', 'en', 'Lakshmi said she will pay 300 next week', { none: true }],
  ['neg6', 'hinglish', 'dukaan ka kiraya 5000 diya', { none: true }],
  // --- questions (answers from the snapshot) ---
  ['q1', 'hinglish', 'Verma ji ka kitna baaki hai', { answer: [String(bal('c_verma'))] }],
  ['q2', 'hinglish', 'sabse zyada udhaar kiska hai', { answer: ['Verma'] }],
  ['q3', 'hi', 'कुल कितना बाकी है', { answer: [String(SNAP.totals.total_due)] }],
  ['q4', 'en', 'How much does Abdul owe', { answer: [String(bal('c_abdul'))] }],
  ['q5', 'en', 'What is running low?', { answer: [['cheeni', 'sugar', 'चीनी']] }],
  ['q6', 'hinglish', 'cheeni kitni bachi hai', { answer: ['3'] }],
  ['q7', 'hinglish', 'Pinky ne aakhri baar kab paise diye', { answer: [] }],
  ['q8', 'hi', 'मोहन शर्मा पर कितना बकाया है?', { answer: [String(bal('c_mohan'))] }],
  ['q9', 'en', 'How many customers do I have?', { answer: ['8'] }],
  ['q10', 'hinglish', 'chai patti kab aayi thi', { answer: [['28', 'Nov', 'नवंबर']] }],
  // --- stock ---
  ['st1', 'hinglish', '10 kilo cheeni aur 5 litre tel aaya', { actions: [stockIn([I(SUGAR, 10), I(OIL, 5)])] }],
  ['st2', 'hi', '20 किलो आटा, 2 किलो चाय पत्ती और 48 पैकेट मैगी आई है', { actions: [stockIn([I(ATTA, 20), I(CHAI, 2), I(MAGGI, 48)])] }],
  ['st3', 'en', 'Got 25 kg sugar from the supplier at 41 per kg', { actions: [stockIn([I(SUGAR, 25)])] }],
  ['st4', 'hinglish', '2 kilo cheeni becha', { actions: [stockOut([I(SUGAR, 2)])] }],
  ['st5', 'hinglish', 'atta gin liya, ab 18 kilo hai', { actions: [recount(ATTA, 18)] }],
  ['st6', 'hinglish', 'maggi 30 packet se kam ho to batana', { actions: [threshold(MAGGI, 30)] }],
  ['st7', 'mr', '10 किलो साखर आली', { actions: [stockIn([I(SUGAR, 10)])] }],
  ['st8', 'hinglish', 'Pinky ko 1 kilo cheeni 45 rupaye udhaar', { actions: [credit('c_pinky', 45), stockOut([I(SUGAR, 1)])], optional: ['stock.out'] }],
  // --- reminders ---
  ['rm1', 'hinglish', 'Verma ji ko reminder bhejo', { actions: [remind('c_verma')] }],
  ['rm2', 'hi', 'सबको याद दिलाओ', { actions: [remindAll(null)] }],
  ['rm3', 'hinglish', '500 se zyada wale sabko reminder', { actions: [remindAll(500, true)] }],
  ['rm4', 'en', 'remind everyone who owes', { actions: [remindAll(null)] }],
  ['rm5', 'ta', 'Lakshmi ammavukku reminder anuppunga', { actions: [remind('c_lakshmi')] }],
  // --- supplier ---
  ['sp1', 'hinglish', 'supplier ko order bhejo', { ask: true, none: true }],
  ['sp2', 'hinglish', 'Agarwal ji ko order do: 50 kilo cheeni, 2 peti tel', { actions: [order([I(SUGAR, 50), I(OIL, 2)])] }],
  ['sp3', 'en', 'order 10 packets maggi and 5 kg tea from the supplier', { actions: [order([I(MAGGI, 10), I(CHAI, 5)])] }],
  ['sp4', 'hinglish', 'supplier ka number 9812345678 hai, naam Gupta Traders', { actions: [{ type: 'supplier.set' }] }],
  // --- edits / deletes ---
  ['ed1', 'hinglish', `pichli entry ${lastEntry.amount} nahi ${lastEntry.amount + 50} thi`, { actions: [edit(lastEntry.id, lastEntry.amount + 50, lastEntry.amount)] }],
  ['ed2', 'hinglish', 'pichli entry hata do', { actions: [del(lastEntry.id)] }],
  ['ed3', 'hinglish', `Verma ji ki last entry galat hai, ${lastEntryOf('c_verma').amount + 100} karo`, { actions: [edit(lastEntryOf('c_verma').id, lastEntryOf('c_verma').amount + 100)] }],
  // --- customers / settings ---
  ['cu1', 'hinglish', 'Pinky ka number 9876543210 save karo', { actions: [update('c_pinky', { phone: '9876543210' })] }],
  ['cu2', 'en', 'Add a new customer called Farhan', { actions: [addCust('Farhan')] }],
  ['se1', 'hinglish', 'English mein baat karo', { actions: [setting({ language: 'en' })] }],
  ['se2', 'hinglish', 'dukaan ka naam Sharma General Store rakho', { actions: [setting({ shop_name: 'Sharma General Store' })] }],
  ['se3', 'hinglish', 'stock wala feature chalu karo', { actions: [setting({ stock_on: true })] }],
  // --- ambiguity: two Sharmas ---
  ['amb1', 'hinglish', 'Sharma ji 200 udhaar', { ask: true, none: true }],
  // --- mixed multi-customer + accents ---
  ['mx1', 'hinglish', 'Sarma ji Mohan ka teen sau likh do aur Pinki ne pachas diye', { actions: [credit('c_mohan', 300), pay('c_pinky', 50)] }],
  ['mx2', 'hinglish', 'Abdul aur Joshi kaka dono ka 100-100 udhaar', { actions: [credit('c_abdul', 100), credit('c_joshi', 100)] }]
];
const SMOKE = ['uma', 'verma_rest', 'hg4', 'neg1', 'q1', 'st1', 'rm3', 'sp1', 'ta2', 'gu1'];

// ---------------------------------------------------------------------------
// Scoring (pure, unit-tested)
// ---------------------------------------------------------------------------
const MONEYISH = new Set(['ledger.sale', 'ledger.payment', 'ledger.edit', 'ledger.delete', 'customer.add', 'customer.update', 'stock.in', 'stock.out',
  'stock.recount', 'stock.threshold', 'reminder.customer', 'reminder.all', 'supplier.order', 'supplier.set', 'settings.set']);
const low = (s) => String(s == null ? '' : s).toLowerCase();
const near = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.5;
function custOk(want, got) {
  if (!want) return true;
  const c = got && typeof got === 'object' ? got : { id: got };
  if (want.startsWith('new:')) {
    const first = low(want.slice(4)).split(/\s+/)[0];
    return !c.id && (low(c.new_name).includes(first) || first.length > 2 && translitHas(c.new_name, first));
  }
  return c.id === want;
}
// "उमा" vs "uma": compare through the rules parser's transliteration
let _P = null;
function translitHas(name, first) {
  if (!_P) _P = require(path.join(__dirname, '..', 'public', 'parser.js'));
  return _P.canonical(name).includes(_P.canonical(first)) || _P.similarity(String(name || '').split(/\s+/)[0], first) >= 0.75;
}
function itemOk(want, got) {
  const name = low(got && (got.name || got.item));
  return want.names.some((n) => name.includes(low(n)) || (got && got.item_id && low(got.item_id).includes(low(n)))) && (want.qty == null || near(want.qty, got.qty));
}
function itemsOk(want, got) {
  if (!want) return true;
  const list = Array.isArray(got) ? got.slice() : [];
  return want.every((w) => { const i = list.findIndex((g) => itemOk(w, g)); if (i < 0) return false; list.splice(i, 1); return true; });
}
// the plan says customer_id / id; the server's reply may say customer:{id, name} instead
const refId = (got, key) => got[key] || (got.customer && typeof got.customer === 'object' ? got.customer.id : got.customer) || null;
function actionOk(want, got) {
  if (!got || got.type !== want.type) return false;
  switch (want.type) {
    case 'ledger.sale': return custOk(want.customer, got.customer) && near(want.credit, got.credit) && near(want.paid, got.paid || 0) && (want.total == null || got.total == null || near(want.total, got.total));
    case 'ledger.payment': return custOk(want.customer, got.customer) && near(want.amount, got.amount);
    case 'ledger.edit': {
      // the server may add what the entry was ("before"); the entry it points at must be the one meant
      const before = got.before && typeof got.before === 'object' ? got.before : null;
      // with a spoken old amount ("300 nahi 350") the check is: the entry it changes had that amount
      const snapEntry = SNAP.entries_last_30d.find((e) => e.id === got.entry_id);
      const idOk = want.old != null
        ? (before ? near(before.amount, want.old) : !!snapEntry && near(snapEntry.amount, want.old))
        : got.entry_id === want.entry_id;
      return idOk && (want.amount == null || near(want.amount, got.amount));
    }
    case 'ledger.delete': return got.entry_id === want.entry_id;
    case 'customer.add': return low(got.name).includes(low(want.name));
    case 'customer.update': return refId(got, 'id') === want.id && (!want.phone || String(got.phone || '').replace(/\D/g, '').endsWith(want.phone));
    case 'stock.in': case 'stock.out': case 'supplier.order': return itemsOk(want.items, got.items);
    case 'stock.recount': case 'stock.threshold': return itemOk({ names: want.item, qty: want.qty }, { name: got.item, qty: got.qty });
    case 'reminder.customer': return refId(got, 'customer_id') === want.customer;
    case 'reminder.all': return (want.min_due == null ? got.min_due == null || got.min_due === 0 : near(want.min_due, got.min_due)) && (want.strict == null || got.strict === want.strict);
    case 'settings.set': return Object.keys(want).filter((k) => k !== 'type').every((k) => low(got[k]) === low(want[k]));
    default: return true;
  }
}
// score(expect, plan) -> { ok, why }
function score(expect, plan) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.actions)) return { ok: false, why: 'no plan' };
  const acts = plan.actions.filter((a) => a && typeof a === 'object');
  const doing = acts.filter((a) => MONEYISH.has(a.type));
  if (expect.ask && !(plan.ask && String(plan.ask).trim())) return { ok: false, why: 'no follow-up question' };
  if (expect.none && doing.length) return { ok: false, why: 'saved something: ' + doing.map((a) => a.type).join(',') };
  if (expect.answer) {
    const ans = acts.filter((a) => a.type === 'answer').map((a) => a.text).join(' ') + ' ' + (plan.say || '');
    if (!acts.some((a) => a.type === 'answer')) return { ok: false, why: 'no answer action' };
    const digits = ans.replace(/,/g, '');
    for (const w of expect.answer) {
      const alts = [].concat(w);
      if (!alts.some((x) => low(digits).includes(low(x)))) return { ok: false, why: 'answer lacks ' + alts.join('/') };
    }
    if (doing.length) return { ok: false, why: 'question saved something' };
    return { ok: true, why: '' };
  }
  if (expect.actions) {
    const left = doing.slice();
    for (const w of expect.actions) {
      const i = left.findIndex((g) => actionOk(w, g));
      if (i < 0) {
        if ((expect.optional || []).includes(w.type)) continue;
        const same = doing.filter((g) => g.type === w.type);
        return { ok: false, why: 'missing ' + w.type + (same.length ? ' (got ' + JSON.stringify(same[0]).slice(0, 160) + ')' : '') };
      }
      left.splice(i, 1);
    }
    // "New customer Priya, she owes 400": adding Priya next to her sale is right, not an extra
    const newNames = expect.actions.map((w) => w.customer).filter((c) => typeof c === 'string' && c.startsWith('new:')).map((c) => c.slice(4));
    const extra = left.filter((g) => !(expect.optional || []).includes(g.type) && !(g.type === 'customer.add' && newNames.some((n) => custOk('new:' + n, { id: null, new_name: g.name }))));
    if (extra.length) return { ok: false, why: 'extra ' + extra.map((a) => a.type).join(',') };
  }
  return { ok: true, why: '' };
}

// ---------------------------------------------------------------------------
// Provider call (Sarvam-105B, reasoning on) — only when run as a script
// ---------------------------------------------------------------------------
const RATES = { in: 10, out: 25 };   // ₹ per 1M tokens (intro pricing, Dec 2026)
async function callSarvam(utterance, key, opts) {
  const base = opts.base || 'https://api.sarvam.ai';
  const messages = AP.buildMessages(utterance, SNAP, []);
  let usage = { prompt_tokens: 0, completion_tokens: 0 };
  for (const rf of [AP.responseFormat(), { type: 'json_object' }, null]) {
    const body = { model: opts.model || 'sarvam-105b', temperature: 0, max_tokens: 4096, reasoning_effort: opts.effort || 'medium', messages };
    if (rf) body.response_format = rf;
    const t0 = Date.now();
    const r = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    if (r.status === 400 || r.status === 422) continue;
    if (!r.ok) throw new Error('provider HTTP ' + r.status);
    const j = await r.json();
    if (j.usage) usage = j.usage;
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    return { plan: AP.parsePlan(msg && msg.content), ms: Date.now() - t0, usage, format: rf ? rf.type : 'none' };
  }
  throw new Error('provider refused every response format');
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--([^=]+)(?:=(.*))?$/);
    if (!m) continue;
    // "--live URL" as well as "--live=URL"
    if (m[2] == null && m[1] === 'live' && argv[i + 1] && !argv[i + 1].startsWith('--')) { o.live = argv[++i]; continue; }
    o[m[1]] = m[2] == null ? true : m[2];
  }
  return o;
}

// ---------------------------------------------------------------------------
// Live mode: the deployed (or local) app's own /api/assistant, so the key never leaves the server
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function liveBase(url) {
  const u = new URL(String(url));
  if (!/^https?:$/.test(u.protocol)) throw new Error('--live needs an http(s) URL');
  return u.origin;
}
// a throwaway demo khata: random id, demo data (same seed as SNAP, so expected balances match)
async function liveKhata(base, f) {
  const id = require('crypto').randomBytes(12).toString('hex');
  const r = await (f || fetch)(base + '/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Khata': id }, body: JSON.stringify({ confirm: 'yes', demo: true }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('demo khata: HTTP ' + r.status);
  return id;
}
// stock ON + the STOCK_SEED items/movements through the real API (dates in the past are allowed)
async function seedStock(base, khata, f) {
  const call = async (method, p, body) => {
    const r = await (f || fetch)(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Khata': khata }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (!r.ok && r.status !== 409) throw new Error('stock seed ' + p + ': HTTP ' + r.status);
    return r.json().catch(() => ({}));
  };
  await call('PUT', '/api/stock/settings', { enabled: true });
  for (const x of STOCK_SEED) {
    const j = await call('POST', '/api/stock/items', { client_id: 'ev-' + x.id, name: x.name, names: x.names, unit_kind: x.kind, display_unit: x.unit, min_qty: x.min, min_unit: x.unit, source: 'card' });
    const itemId = j && j.item && j.item.id;
    if (!itemId) throw new Error('stock seed: no item id for ' + x.name);
    await call('POST', '/api/stock/movements', { client_id: 'ev-' + x.id + '-in', kind: 'stock_in', item_id: itemId, qty: x.in_qty, unit: x.unit, at: x.in_date + 'T10:00:00+05:30', source: 'card' });
    await call('POST', '/api/stock/movements', { client_id: 'ev-' + x.id + '-out', kind: 'cash_sale', item_id: itemId, qty: x.out_qty, unit: x.unit, at: x.out_date + 'T18:00:00+05:30', source: 'card' });
  }
}

// whatever wrapper the server uses ({plan:{…}}, {say, actions:[{action, status}]}…) -> a plain plan
function planFromResponse(j) {
  if (!j || typeof j !== 'object') return null;
  const p = j.plan && typeof j.plan === 'object' ? j.plan : j;
  if (!Array.isArray(p.actions)) return null;
  const actions = p.actions.map((a) => (a && a.action && typeof a.action === 'object' ? Object.assign({}, a.action, { status: a.status }) : a));
  return { say: p.say || '', ask: p.ask || null, actions };
}
async function callLive(base, khata, text, lang, f) {
  const t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await (f || fetch)(base + '/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Khata': khata },
      body: JSON.stringify({ text, lang }), signal: AbortSignal.timeout(90000) });
    if (r.status === 429) { const wait = Number(r.headers && r.headers.get && r.headers.get('retry-after')) || 20; await sleep(Math.min(65, wait) * 1000); continue; }
    if (!r.ok) throw new Error('assistant HTTP ' + r.status);
    const j = await r.json();
    return { plan: planFromResponse(j), ms: Date.now() - t0, usage: null, raw: j };
  }
  throw new Error('rate limited 3 times');
}
// app language for the request: the eval's language tag, Hinglish -> hi
const appLang = (l) => (l === 'hinglish' ? 'hi' : l);

async function main() {
  const o = args(process.argv.slice(2));
  const key = process.env.SARVAM_API_KEY;
  let cases = CASES;
  if (o.smoke) cases = CASES.filter((c) => SMOKE.includes(c[0]));
  if (o.only) { const ids = String(o.only).split(','); cases = CASES.filter((c) => ids.includes(c[0])); }
  if (o.lang) cases = cases.filter((c) => c[1] === o.lang);
  if (o.limit) cases = cases.slice(0, Number(o.limit));
  if (o.live) return runLive(o, cases);
  if (!key) {
    console.log(`SARVAM_API_KEY is not set: nothing sent. ${cases.length} cases ready (${CASES.length} total).`);
    console.log('Run: node --env-file-if-exists=.env scripts/assistant-eval.js --smoke');
    process.exitCode = 2;
    return;
  }
  const conc = Math.max(1, Math.min(5, Number(o.concurrency) || 3));
  const results = new Array(cases.length);
  let next = 0;
  async function worker() {
    while (next < cases.length) {
      const i = next++, [id, lang, text, expect] = cases[i];
      try {
        const r = await callSarvam(text, key, { model: o.model, effort: o.effort });
        const s = score(expect, r.plan);
        results[i] = { id, lang, text, ok: s.ok, why: s.why, ms: r.ms, usage: r.usage, plan: r.plan };
      } catch (e) { results[i] = { id, lang, text, ok: false, why: 'error: ' + e.message, ms: 0, usage: null, plan: null }; }
      const x = results[i];
      console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${id.padEnd(10)} ${lang.padEnd(8)} ${String(x.ms).padStart(6)}ms  ${text.slice(0, 60)}${x.ok ? '' : '\n      -> ' + x.why}`);
      if (o.verbose && x.plan) console.log('      plan: ' + JSON.stringify(x.plan).slice(0, 600));
    }
  }
  await Promise.all(Array.from({ length: conc }, worker));
  report(results, o);
}

// Sentences whose expected answer reads the demo data (balances, the last entry) run first, on a fresh
// khata, before anything saved by other sentences can change it: questions, then edits (these only ask
// for confirmation, nothing is changed), then the two "poora hisaab" payments (they do change balances).
const STATEFUL = /^(q\d|mr4|bn4|ta4|ed\d)/;
function liveOrder(cases) {
  const first = cases.filter((c) => STATEFUL.test(c[0]));
  const settle = cases.filter((c) => c[0] === 'hi6' || c[0] === 'hg12');
  return first.concat(settle, cases.filter((c) => !first.includes(c) && !settle.includes(c)));
}

// one sentence at a time, ~2.5 s apart (per-khata limit 30/min); a fresh demo khata every 25 sentences
// so edits/payments from earlier sentences never change later expected balances too much
async function runLive(o, cases) {
  const base = liveBase(o.live), gap = Math.max(500, Number(o.gap) || 2500);
  console.log(`Live: ${base}/api/assistant, ${cases.length} sentences, ${gap} ms apart`);
  cases = liveOrder(cases);
  const results = [];
  let khata = null;
  for (let i = 0; i < cases.length; i++) {
    const [id, lang, text, expect] = cases[i];
    let x;
    try {
      // a new demo khata at the start and every 25 sentences (few resets: the server limits new khatas per IP per day)
      if (!khata || i % 25 === 0) { khata = await liveKhata(base); if (!o['no-stock']) await seedStock(base, khata); }
      const r = await callLive(base, khata, text, appLang(lang));
      const s = score(expect, r.plan);
      x = { id, lang, text, ok: s.ok, why: s.why, ms: r.ms, usage: null, plan: r.plan };
    } catch (e) { x = { id, lang, text, ok: false, why: 'error: ' + e.message, ms: 0, usage: null, plan: null }; }
    results.push(x);
    console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${id.padEnd(10)} ${lang.padEnd(8)} ${String(x.ms).padStart(6)}ms  ${text.slice(0, 60)}${x.ok ? '' : '\n      -> ' + x.why}`);
    if (o.verbose && x.plan) console.log('      plan: ' + JSON.stringify(x.plan).slice(0, 600));
    if (i < cases.length - 1) await sleep(gap);
  }
  report(results, o);
}

// task groups for the summary
const TASKS = ['entries/payments', 'splits & corrections', 'questions', 'stock', 'reminders & supplier', 'customers & settings', 'negations'];
function taskOf([id, , text, exp]) {
  if (/^neg/.test(id)) return 'negations';
  if (exp.answer) return 'questions';
  if (/^st/.test(id)) return 'stock';
  if (/^(rm|sp)/.test(id)) return 'reminders & supplier';
  if (/^(cu|se|amb)/.test(id)) return 'customers & settings';
  const acts = exp.actions || [];
  if (/^ed/.test(id) || acts.length > 1 || acts.some((a) => a.type === 'ledger.sale' && a.paid > 0) || /\bnahi\b|नहीं/.test(text)) return 'splits & corrections';
  return 'entries/payments';
}

function report(results, o) {
  const pass = results.filter((r) => r.ok).length;
  const inTok = results.reduce((a, r) => a + ((r.usage && r.usage.prompt_tokens) || 0), 0);
  const outTok = results.reduce((a, r) => a + ((r.usage && r.usage.completion_tokens) || 0), 0);
  const ms = results.map((r) => r.ms).filter(Boolean).sort((a, b) => a - b);
  const byLang = {};
  for (const r of results) { const b = byLang[r.lang] || (byLang[r.lang] = [0, 0]); b[1]++; if (r.ok) b[0]++; }
  console.log('\nScore: ' + pass + '/' + results.length + ' (' + Math.round((100 * pass) / Math.max(1, results.length)) + '%)');
  console.log('By language: ' + Object.entries(byLang).map(([l, [p, n]]) => `${l} ${p}/${n}`).join(' · '));
  const byTask = {};
  for (const r of results) { const c = CASES.find((x) => x[0] === r.id); const t = c ? taskOf(c) : 'other'; const b = byTask[t] || (byTask[t] = [0, 0]); b[1]++; if (r.ok) b[0]++; }
  console.log('By task: ' + TASKS.filter((t) => byTask[t]).map((t) => `${t} ${byTask[t][0]}/${byTask[t][1]}`).join(' · '));
  console.log(`Latency p50 ${ms[Math.floor(ms.length / 2)] || 0} ms, p95 ${ms[Math.floor(ms.length * 0.95)] || 0} ms`);
  console.log(`Tokens in ${inTok}, out ${outTok} ≈ ₹${((inTok * RATES.in + outTok * RATES.out) / 1e6).toFixed(2)} (excl. GST)`);
  if (o.json) require('fs').writeFileSync(String(o.json), JSON.stringify(results, null, 1));
}

if (require.main === module) main().catch((e) => { console.error('eval failed:', e.message); process.exitCode = 1; });

module.exports = { CASES, SMOKE, SNAP, STOCK_SEED, TASKS, taskOf, seedStock, evalSnapshot, score, actionOk, liveOrder, args, liveBase, liveKhata, planFromResponse, callLive, appLang };
