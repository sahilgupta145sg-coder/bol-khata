// voice-qa 2026-12-09: 200+ sentences a kirana shopkeeper actually says, each with its exact khata effect.
// Run: node --test test/voice-qa.test.js
//
// How to read a case:
//   ['Verma ji 200 udhaar', { 'Verma ji': 200 }]          + = udhaar added, - = paid off
//   ['... 300 diye aur 200 udhaar', fx({ X: 200 }, 300)]   purchase split: 200 on the khata, 300 cash for today's goods
//   ['Verma ji ka kitna baaki hai', NONE]                  must not change the khata at all
//   ['Sharma ji 340 udhaar', ASK]                          must ask who/which before saving (never auto-save)
//   ['English mein bolo', cmd({ cmd: 'set_language', ... })]  app command via parseCommand
//   ['Verma ji ko yaad dilao', intent('reminder', 'Verma ji')]
// New customers are written 'new:Name' (matched loosely: honorifics/case ignored).
// FULL = "poora hisaab clear": the amount is filled from the demo balance, as the app does.
//
// Failing groups are real failures (parser gaps). Shop-level questions (BACKLOG P0-5) must come back as
// intent 'shop_query' with the exact { metric, period }, and must never save money (invariant 4).
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');
const seed = require('../seed.js').seedDemo();
const customers = seed.customers;

const balance = {};
for (const e of seed.entries) balance[e.customer_id] = (balance[e.customer_id] || 0) + (e.intent === 'credit' ? e.amount : -e.amount);

const NONE = { none: true };
const ASK = { ask: true };
const fx = (effect, cash) => ({ fx: effect, cash });
const card = (effect) => ({ fx: effect, card: true });   // right effect, but shown on a card: must never auto-save
const cmd = (c) => ({ cmd: c });
const intent = (name, who, extra) => Object.assign({ intent: name, who }, extra || {});
const shop = (metric, period) => ({ shop: { metric, period } });

function wouldAutoSave(r) {
  return ['credit', 'payment'].includes(r.intent) && !!r.customer && r.amount != null && r.confidence >= 0.85 && !r.flags.ambiguous;
}
function ledgerEffect(r) {
  const out = {};
  const txs = r.intent === 'multi' ? r.transactions : ['credit', 'payment'].includes(r.intent) ? [r] : [];
  for (const x of txs) {
    if (x.cashForPurchase || !x.amount) continue;
    const n = x.customer ? x.customer.name : x.newName ? 'new:' + x.newName : '?';
    out[n] = (out[n] || 0) + (x.intent === 'payment' ? -x.amount : x.amount);
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 100) / 100;
  return out;
}
function cashPart(r) {
  const txs = r.intent === 'multi' ? r.transactions : [];
  return txs.filter((x) => x.cashForPurchase).reduce((a, x) => a + (x.amount || 0), 0);
}
const norm = (s) => s.toLowerCase().replace(/\b(ji|bhai|bhaiya|didi|aunty|chacha|kaka|amma)\b/g, '').replace(/\s+/g, ' ').trim();
// map got 'new:Salim Bhai' onto expected 'new:Salim'
function alignNew(got, expected) {
  const out = {};
  for (const [k, v] of Object.entries(got)) {
    let key = k;
    if (k.startsWith('new:')) {
      const hit = Object.keys(expected).find((e) => e.startsWith('new:') && norm(k.slice(4)).includes(norm(e.slice(4))));
      if (hit) key = hit;
    }
    out[key] = (out[key] || 0) + v;
  }
  return out;
}

function run(text) {
  const c = P.parseCommand(text);
  if (c) return { c, r: null };
  const r = P.parse(text, { customers });
  const fill = (x) => { if (x.flags && x.flags.fullPayment && x.customer && x.amount == null) x.amount = balance[x.customer.id]; };
  fill(r); (r.transactions || []).forEach(fill);
  // a near match ("Ramesh" ~ Rakesh) asks first; for the ledger check take the "new customer" answer
  const near = (x) => { if (x.flags && x.flags.nearMatch) x.customer = null; };
  near(r); (r.transactions || []).forEach(near);
  return { c: null, r };
}

// returns null if OK, else a one-line description of what went wrong
function check(text, want) {
  const { c, r } = run(text);
  const said = () => c ? `command ${JSON.stringify(c)}` : `${r.intent}${r.customer ? ' ' + r.customer.name : r.newName ? ' new:' + r.newName : ''} fx=${JSON.stringify(ledgerEffect(r))}${wouldAutoSave(r) ? ' AUTO-SAVES' : ''}`;
  if (want.cmd) {
    try { assert.deepStrictEqual(c, want.cmd); return null; } catch (e) { return `want command ${JSON.stringify(want.cmd)}, got ${said()}`; }
  }
  if (want.intent) {
    if (c) return `want ${want.intent} for ${want.who}, got ${said()}`;
    const who = r.customer ? r.customer.name : r.newName;
    if (r.intent !== want.intent || (want.who && who !== want.who) || (want.phone && r.phone !== want.phone) || Object.keys(ledgerEffect(r)).length)
      return `want ${want.intent} ${want.who || ''}${want.phone ? ' ' + want.phone : ''}, got ${said()}${r.phone ? ' phone=' + r.phone : ''}`;
    return null;
  }
  if (want.none || want.shop) {
    if (c) return null;      // a command is not money
    const got = ledgerEffect(r);
    if (Object.keys(got).length) return `${wouldAutoSave(r) ? 'PHANTOM MONEY, AUTO-SAVES' : 'phantom money (card)'}: ${said()}`;
    return null;
  }
  if (want.ask) {
    if (c) return `want ask, got ${said()}`;
    const amb = r.flags.ambiguous || (r.transactions || []).some((x) => x.flags && x.flags.ambiguous);
    if (!amb || wouldAutoSave(r)) return `want "which one?" card, got ${said()}`;
    return null;
  }
  // money effect
  if (c) return `want ${JSON.stringify(want.fx || want)}, got ${said()}`;
  const expected = want.fx || want;
  const got = alignNew(ledgerEffect(r), expected);
  let bad = false;
  try { assert.deepStrictEqual(got, expected); } catch (e) { bad = true; }
  if (!bad && want.card && (wouldAutoSave(r) || (r.intent === 'multi' && r.confidence >= 0.85))) return `effect ok but AUTO-SAVES (want a card): ${said()}`;
  if (!bad && want.cash != null && Math.abs(cashPart(r) - want.cash) > 0.5) return `effect ok but cash part ${cashPart(r)} != ${want.cash}`;
  if (!bad) return null;
  const wrongAmt = Object.keys(got).some((k) => !(k in expected) || got[k] !== expected[k]);
  const tag = wouldAutoSave(r) && wrongAmt ? 'WRONG + AUTO-SAVES: ' : '';
  return `${tag}want ${JSON.stringify(expected)}, got ${said()}`;
}

const CASES = {
  'credit, Hinglish': [
    ['Verma ji 200 udhaar', { 'Verma ji': 200 }],
    ['Pinky ko 50 ka saman udhaar diya', { 'Pinky': 50 }],
    ['Abdul bhai ke khate mein 300 likho', { 'Abdul Bhai': 300 }],
    ['Joshi kaka 120 likh do', { 'Joshi Kaka': 120 }],
    ['Lakshmi amma ka 400 udhaar', { 'Lakshmi Iyer': 400 }],
    ['Rakesh Sharma 75 udhaar le gaye', { 'Rakesh Sharma': 75 }],
    ['Mohan Sharma ke naam 600 chadha do', { 'Mohan Sharma': 600 }],
    ['Sunita aunty 220 udhaar', { 'सुनीता देवी': 220 }],
    ['Pinky didi 35 udhaar', { 'Pinky': 35 }],
    ['Guddu ko 60 udhaar', { 'new:Guddu': 60 }],
    ['Salim bhai 150 udhaar', { 'new:Salim': 150 }],
    ['Verma ji ka 450 udhaar likh lo', { 'Verma ji': 450 }],
    ['Abdul bhai 90 ka udhaar', { 'Abdul Bhai': 90 }],
    ['Joshi kaka ne 300 ka saman udhaar liya', { 'Joshi Kaka': 300 }],
    ['Pinky 20 aur udhaar', { 'Pinky': 20 }],
    ['Lakshmi amma ke account mein 500 daal do', { 'Lakshmi Iyer': 500 }],
    ['Mohan Sharma ko 80 ka saman diya', { 'Mohan Sharma': 80 }]
  ],
  'payment, Hinglish': [
    ['Verma ji ne 500 diye', { 'Verma ji': -500 }],
    ['Pinky ne 50 wapas kiye', { 'Pinky': -50 }],
    ['Abdul bhai ne 300 jama kiye', { 'Abdul Bhai': -300 }],
    ['Joshi kaka se 200 mile', { 'Joshi Kaka': -200 }],
    ['Lakshmi amma ne 1000 online bheje', { 'Lakshmi Iyer': -1000 }],
    ['Rakesh Sharma ne UPI se 450 bheje', { 'Rakesh Sharma': -450 }],
    ['Mohan Sharma ne 100 chukaye', { 'Mohan Sharma': -100 }],
    ['Sunita aunty ka 300 aaya', { 'सुनीता देवी': -300 }],
    ['Verma ji ne pura hisaab clear kar diya', { 'Verma ji': -balance.c_verma }],
    ['Pinky didi ne 20 diye', { 'Pinky': -20 }],
    ['Abdul bhai ne cash 150 diye', { 'Abdul Bhai': -150 }],
    ['Joshi kaka ne Google Pay kiya 250', { 'Joshi Kaka': -250 }],
    ['Verma ji se 700 mil gaye', { 'Verma ji': -700 }],
    ['Lakshmi amma ka payment aa gaya 330', { 'Lakshmi Iyer': -330 }],
    ['Lakshmi amma ne 200 pay kiye', { 'Lakshmi Iyer': -200 }],
    ['verma ji ne paytm kiya 500', { 'Verma ji': -500 }],
    ['verma ji ka 500 aa gaya', { 'Verma ji': -500 }],
    ['Abdul bhai ne 200 ka phonepe kiya', { 'Abdul Bhai': -200 }]
  ],
  'Devanagari Hindi': [
    ['वर्मा जी 200 उधार', { 'Verma ji': 200 }],
    ['पिंकी ने 50 रुपये दिए', { 'Pinky': -50 }],
    ['अब्दुल भाई के खाते में 300 लिख दो', { 'Abdul Bhai': 300 }],
    ['जोशी काका को 120 का सामान दिया', { 'Joshi Kaka': 120 }],
    ['लक्ष्मी अम्मा 400 उधार', { 'Lakshmi Iyer': 400 }],
    ['राकेश शर्मा ने 450 जमा किए', { 'Rakesh Sharma': -450 }],
    ['मोहन शर्मा 600 उधार ले गए', { 'Mohan Sharma': 600 }],
    ['सुनीता आंटी ने 300 दिए', { 'सुनीता देवी': -300 }],
    ['वर्मा जी से 700 मिले', { 'Verma ji': -700 }],
    ['पिंकी दीदी 35 उधार', { 'Pinky': 35 }],
    ['गुड्डू ने 100 वापस किए', { 'new:गुड्डू': -100 }],
    ['बंटी 200 उधार', { 'Rakesh Sharma': 200 }],
    ['काका 100 उधार', { 'Joshi Kaka': 100 }],
    ['वर्मा जी ने फोनपे से 500 भेजे', { 'Verma ji': -500 }],
    ['अब्दुल भाई ने पूरा हिसाब चुका दिया', { 'Abdul Bhai': -balance.c_abdul }],
    ['सलीम चाचा 250 उधार', { 'new:सलीम': 250 }],
    ['पिंकी का 80 उधार लिखो', { 'Pinky': 80 }],
    ['राकेश शर्मा का 150 उधार चढ़ा दो', { 'Rakesh Sharma': 150 }],
    ['वर्मा जी ने 2000 दिए', { 'Verma ji': -2000 }],
    ['लक्ष्मी जी ने 330 का पेमेंट किया', { 'Lakshmi Iyer': -330 }],
    ['सुनीता जी 90 रुपये उधार ले गईं', { 'सुनीता देवी': 90 }],
    ['मोहन शर्मा से 400 आ गए', { 'Mohan Sharma': -400 }]
  ],
  'English': [
    ['Verma ji took 200 on credit', { 'Verma ji': 200 }],
    ['Pinky paid 50', { 'Pinky': -50 }],
    ['Add 300 to Abdul bhai account', { 'Abdul Bhai': 300 }],
    ["Put 120 on Joshi kaka's khata", { 'Joshi Kaka': 120 }],
    ['Lakshmi amma owes 400', { 'Lakshmi Iyer': 400 }],
    ['Rakesh Sharma paid 450 by UPI', { 'Rakesh Sharma': -450 }],
    ['Mohan Sharma borrowed 600', { 'Mohan Sharma': 600 }],
    ['Sunita aunty gave 300', { 'सुनीता देवी': -300 }],
    ['Received 700 from Verma ji', { 'Verma ji': -700 }],
    ['Pinky didi 35 credit', { 'Pinky': 35 }],
    ['Write 90 rupees credit for Abdul bhai', { 'Abdul Bhai': 90 }],
    ['Verma ji cleared his full dues', { 'Verma ji': -balance.c_verma }],
    ['Joshi kaka returned 100', { 'Joshi Kaka': -100 }],
    ['Mohan Sharma 250 credit', { 'Mohan Sharma': 250 }],
    ['Got 500 from Pinky', { 'Pinky': -500 }],
    ['Verma ji sent 1500 on GPay', { 'Verma ji': -1500 }],
    ['Abdul bhai paid 500 rupees', { 'Abdul Bhai': -500 }],
    ['Credit 80 to Lakshmi amma', { 'Lakshmi Iyer': 80 }],
    ['Pinky took groceries worth 240 on credit', { 'Pinky': 240 }]
  ],
  'numbers as words, k, ₹, commas': [
    ['Verma ji paanch sau udhaar', { 'Verma ji': 500 }],
    ['Pinky dedh sau udhaar', { 'Pinky': 150 }],
    ['Abdul bhai ne dhai hazaar diye', { 'Abdul Bhai': -2500 }],
    ['Rakesh Sharma saade teen sau udhaar', { 'Rakesh Sharma': 350 }],
    ['Mohan Sharma 1.5k udhaar', { 'Mohan Sharma': 1500 }],
    ['Joshi kaka ₹750 udhaar', { 'Joshi Kaka': 750 }],
    ['Verma ji ne 2k diye', { 'Verma ji': -2000 }],
    ['Pinky sava sau udhaar', { 'Pinky': 125 }],
    ['Abdul bhai paune do sau udhaar', { 'Abdul Bhai': 175 }],
    ['Lakshmi amma ek hazaar do sau udhaar', { 'Lakshmi Iyer': 1200 }],
    ['Verma ji barah sau udhaar', { 'Verma ji': 1200 }],
    ['Pinky do sau pachas udhaar', { 'Pinky': 250 }],
    ['Abdul bhai ne teen sau chalis diye', { 'Abdul Bhai': -340 }],
    ['वर्मा जी ने ढाई सौ दिए', { 'Verma ji': -250 }],
    ['पिंकी को डेढ़ हज़ार उधार', { 'Pinky': 1500 }],
    ['अब्दुल भाई साढ़े चार सौ उधार', { 'Abdul Bhai': 450 }],
    ['जोशी काका ने पाँच सौ रुपये दिए', { 'Joshi Kaka': -500 }],
    ['Verma ji ne 1,200 diye', { 'Verma ji': -1200 }],
    ['Pinky Rs. 80 udhaar', { 'Pinky': 80 }],
    ['Rakesh Sharma ne 500/- diye', { 'Rakesh Sharma': -500 }],
    ['Mohan Sharma ko 2.5 hazaar udhaar', { 'Mohan Sharma': 2500 }],
    ['Verma ji ne five hundred diye', { 'Verma ji': -500 }],
    ['Pinky ko one fifty udhaar', { 'Pinky': 150 }],
    ['Abdul bhai ne dedh hazaar jama kiye', { 'Abdul Bhai': -1500 }],
    ['Verma ji sattar rupaye udhaar', { 'Verma ji': 70 }],
    ['Joshi kaka pachaas udhaar', { 'Joshi Kaka': 50 }],
    ['Lakshmi amma ne saade paanch sau diye', { 'Lakshmi Iyer': -550 }],
    ['Verma ji ne 2 hazaar 500 diye', { 'Verma ji': -2500 }],
    ['Pinky ₹ 1,050 udhaar', { 'Pinky': 1050 }],
    ['वर्मा जी ने बारह सौ रुपये दिए', { 'Verma ji': -1200 }],
    ['मोहन शर्मा सवा दो सौ उधार', { 'Mohan Sharma': 225 }],
    ['Abdul bhai ne 3 thousand diye', { 'Abdul Bhai': -3000 }]
  ],
  'purchase split (cash + udhaar)': [
    ['Verma ji ne 300 diye aur 200 udhaar', fx({ 'Verma ji': 200 }, 300)],
    ['Pinky ne 500 ka saman liya 200 diye baaki udhaar', fx({ 'Pinky': 300 }, 200)],
    ['Abdul bhai 1000 ka saman le gaye 400 cash diye', fx({ 'Abdul Bhai': 600 }, 400)],
    ['Rakesh Sharma ne 800 ka saman kharida, 800 diye', fx({}, 800)],
    ['Lakshmi amma bought for 600, paid 250 cash, rest on credit', fx({ 'Lakshmi Iyer': 350 }, 250)],
    ['मोहन शर्मा ने 700 का सामान लिया, 300 दिए', fx({ 'Mohan Sharma': 400 }, 300)],
    ['Joshi kaka ne 150 diye, 150 udhaar', fx({ 'Joshi Kaka': 150 }, 150)],
    ['Pinky ne 100 diye, uske baad 50 udhaar liye', { 'Pinky': -50 }],
    ['Verma ji ne purane 500 diye aur aaj 300 udhaar', { 'Verma ji': -200 }],
    ['Abdul bhai ne 600 ka saman liya aur 1000 diye', { 'Abdul Bhai': -400 }],
    ['सुनीता आंटी ने 400 का सामान लिया, 100 दिए, 300 उधार', fx({ 'सुनीता देवी': 300 }, 100)],
    ['Guddu ne 250 ka saman liya, 50 diye', fx({ 'new:Guddu': 200 }, 50)],
    ['Verma ji ka 900 ka bill bana, 500 diye, 400 udhaar', fx({ 'Verma ji': 400 }, 500)],
    ['Rakesh Sharma ne dhai sau diye aur dedh sau udhaar', fx({ 'Rakesh Sharma': 150 }, 250)],
    ['Rakesh Sharma bought goods for 900 and paid 400', fx({ 'Rakesh Sharma': 500 }, 400)]
  ],
  'several customers in one breath': [
    ['Pinky 50 udhaar, Abdul bhai ne 100 diye', { 'Pinky': 50, 'Abdul Bhai': -100 }],
    ['Verma ji ne 500 diye aur Joshi kaka 200 udhaar', { 'Verma ji': -500, 'Joshi Kaka': 200 }],
    ['Rakesh Sharma 100 udhaar, Mohan Sharma 200 udhaar', { 'Rakesh Sharma': 100, 'Mohan Sharma': 200 }],
    ['Pinky 30, Abdul bhai 40, Joshi kaka 50 udhaar', { 'Pinky': 30, 'Abdul Bhai': 40, 'Joshi Kaka': 50 }],
    ['Verma ji ne 1000 diye, Lakshmi amma ne 500 diye', { 'Verma ji': -1000, 'Lakshmi Iyer': -500 }],
    ['पिंकी 40 उधार और वर्मा जी ने 300 दिए', { 'Pinky': 40, 'Verma ji': -300 }],
    ['Abdul bhai 200 udhaar aur Guddu ne 50 diye', { 'Abdul Bhai': 200, 'new:Guddu': -50 }],
    ['Verma ji paid 400 and Pinky took 60 on credit', { 'Verma ji': -400, 'Pinky': 60 }],
    ['Joshi kaka ko 100 udhaar diya, Pinky didi ko 80 udhaar', { 'Joshi Kaka': 100, 'Pinky': 80 }],
    ['Lakshmi amma 300 udhaar, Sunita aunty ne 200 jama kiye', { 'Lakshmi Iyer': 300, 'सुनीता देवी': -200 }],
    ['Rakesh Sharma aur Mohan Sharma dono ko 100 100 udhaar', { 'Rakesh Sharma': 100, 'Mohan Sharma': 100 }],
    ['Verma ji ne 500 diye, Pinky ne 50 diye, Abdul bhai ne 100 diye', { 'Verma ji': -500, 'Pinky': -50, 'Abdul Bhai': -100 }]
  ],
  'item lists with prices': [
    ['Pinky 2 maggi 30 udhaar', { 'Pinky': 30 }],
    ['Verma ji ek kilo cheeni 45 aur ek tel 160 udhaar', { 'Verma ji': 205 }],
    ['Abdul bhai chai patti 120, biscuit 20, sabun 35 likho', { 'Abdul Bhai': 175 }],
    ['Joshi kaka 5 kilo atta 250 udhaar', { 'Joshi Kaka': 250 }],
    ['Lakshmi amma 2 packet doodh 56 udhaar', { 'Lakshmi Iyer': 56 }],
    ['Rakesh Sharma 1 litre tel 180 aur 2 kilo chawal 120 total 300 udhaar', { 'Rakesh Sharma': 300 }],
    ['Mohan Sharma 10 ande 70 udhaar', { 'Mohan Sharma': 70 }],
    ['Pinky didi ek Parle G 10 rupaye aur ek Kurkure 20 rupaye udhaar', { 'Pinky': 30 }],
    ['वर्मा जी 2 किलो चीनी 90 रुपये उधार', { 'Verma ji': 90 }],
    ['अब्दुल भाई एक साबुन 40, एक शैम्पू 60, कुल 100 उधार', { 'Abdul Bhai': 100 }],
    ['Sunita aunty 3 kilo aloo 90, 1 kilo pyaz 40 udhaar', { 'सुनीता देवी': 130 }],
    ['Verma ji 12 ande 84 rupaye likho', { 'Verma ji': 84 }],
    ['Pinky 1 dozen kele 60 udhaar', { 'Pinky': 60 }],
    ['Joshi kaka ek gas cylinder 950 udhaar', { 'Joshi Kaka': 950 }],
    ['Abdul bhai 500 gram ghee 320 udhaar', { 'Abdul Bhai': 320 }]
  ],
  'corrections mid-sentence': [
    ['Verma ji 500 nahi nahi 300 udhaar', { 'Verma ji': 300 }],
    ['Pinky ne 200 diye, nahi 250 diye', { 'Pinky': -250 }],
    ['Abdul bhai 400 udhaar, sorry 450', { 'Abdul Bhai': 450 }],
    ['Rakesh Sharma 100 nahi 150 udhaar', { 'Rakesh Sharma': 150 }],
    ['Joshi kaka ne 300 diye matlab 350', { 'Joshi Kaka': -350 }],
    ['वर्मा जी 600 नहीं 700 उधार', { 'Verma ji': 700 }],
    ['Lakshmi amma 250 udhaar, galat, 205 udhaar', { 'Lakshmi Iyer': 205 }],
    ['Pinky 50 udhaar, arre nahi, 60', { 'Pinky': 60 }],
    ['Verma ji ne 1000 diye, nahi nahi 100 diye', { 'Verma ji': -100 }],
    ['Mohan Sharma 80 udhaar, ek minute, 90 kar do', { 'Mohan Sharma': 90 }],
    ['पिंकी ने 300 दिए, नहीं नहीं 30 दिए', { 'Pinky': -30 }]
  ],
  'filler words and STT noise': [
    ['haan bhaiya verma ji 200 udhar likh do', { 'Verma ji': 200 }],
    ['accha sun pinky 40 udaar', { 'Pinky': 40 }],
    ['abdul bhai ne 300 rupaye die', { 'Abdul Bhai': -300 }],
    ['verma ji ne 500 rs diye', { 'Verma ji': -500 }],
    ['pinky ko 100 udhaar de diya', { 'Pinky': 100 }],
    ['ok so Rakesh Sharma 250 udhaar', { 'Rakesh Sharma': 250 }],
    ['umm Joshi kaka ne 100 dia', { 'Joshi Kaka': -100 }],
    ['Verma G ne 500 diye', { 'Verma ji': -500 }],
    ['Varma ji ne 500 diye', { 'Verma ji': -500 }],
    ['pinki 70 udhar', { 'Pinky': 70 }],
    ['Abdul bhaiya 90 udhari', { 'Abdul Bhai': 90 }],
    ['lakshmi amma 150 ka udhar', { 'Lakshmi Iyer': 150 }],
    ['Bunty 200 udhaar', { 'Rakesh Sharma': 200 }],
    ['Kaka 100 udhaar', { 'Joshi Kaka': 100 }],
    ['suniye Sunita aunty ne 500 jama kar diye', { 'सुनीता देवी': -500 }],
    ['Pinky ka 50 udhaar chadha do', { 'Pinky': 50 }],
    ['arre yaar Verma ji ka 300 likh dena udhaar mein', { 'Verma ji': 300 }],
    ['dekho Abdul bhai ne aaj 200 rupay diye hai', { 'Abdul Bhai': -200 }]
  ],
  'questions about one customer (no entry)': [
    ['Verma ji ka kitna baaki hai', NONE],
    ['Pinky ka hisaab batao', NONE],
    ['Abdul bhai ne pichli baar kab diya tha', NONE],
    ['वर्मा जी का कितना बकाया है', NONE],
    ['How much does Pinky owe?', NONE],
    ['Joshi kaka ka balance kya hai', NONE],
    ['Rakesh Sharma ne kitna diya ab tak', NONE],
    ['Lakshmi amma ka udhaar kitna hua', NONE],
    ['पिंकी ने कितने पैसे दिए', NONE],
    ['Mohan Sharma ka last payment kab aaya', NONE],
    ['Verma ji ne kitne diye is mahine', NONE],
    ['Sunita aunty ka khata dikhao', NONE],
    ['Abdul bhai ka 500 wala udhaar kab ka hai', NONE],
    ['kya Verma ji ne 500 diye?', NONE],
    ['Pinky ka udhaar kitna hai, 95 na?', NONE],
    // ux review B1 (2026-12-10): the app's own English hint must be a balance question, never a new customer "How Much Does"
    ['How much does Abdul owe', intent('balance_query', 'Abdul Bhai')],
    ['how much does Abdul bhai owe', intent('balance_query', 'Abdul Bhai')],
    ['How much does Abdul owe?', intent('balance_query', 'Abdul Bhai')],
    ['how much do abdul owes', intent('balance_query', 'Abdul Bhai')],
    ['What does Abdul owe', intent('balance_query', 'Abdul Bhai')],
    ['What is Abdul bhai\'s balance', intent('balance_query', 'Abdul Bhai')],
    ['How much is Verma ji\'s balance', intent('balance_query', 'Verma ji')],
    ['How much is pending from Pinky', intent('balance_query', 'Pinky')],
    ['Verma ji ne aaj kitna diya', intent('balance_query', 'Verma ji')],
    ['वर्मा जी ने आज कितना दिया', intent('balance_query', 'Verma ji')],
    ['Pinky ka kul kitna baaki hai', intent('balance_query', 'Pinky')]
  ],
  'app commands': [
    ['English mein bolo', cmd({ cmd: 'set_language', language: 'en' })],
    ['Hindi mein baat karo', cmd({ cmd: 'set_language', language: 'hi' })],
    ['भाषा अंग्रेज़ी करो', cmd({ cmd: 'set_language', language: 'en' })],
    ['Marathi mein bolo', cmd({ cmd: 'set_language', language: 'mr' })],
    ['madad karo', cmd({ cmd: 'help' })],
    ['kitne grahak hain', cmd({ cmd: 'customer_count' })],
    ['dukaan ka naam Gupta Kirana rakho', cmd({ cmd: 'set_shop_name', name: 'Gupta Kirana' })],
    ['UPI ID guptakirana@ybl', cmd({ cmd: 'set_upi', upi: 'guptakirana@ybl', valid: true })],
    ['Verma ji ko yaad dilao', intent('reminder', 'Verma ji')],
    ['Pinky ko reminder bhejo', intent('reminder', 'Pinky')],
    ['अब्दुल भाई को व्हाट्सएप भेजो', intent('reminder', 'Abdul Bhai')],
    ['Joshi kaka ko tagada bhejo', intent('reminder', 'Joshi Kaka')],
    ['Lakshmi amma ko Tamil mein reminder bhejo', intent('reminder', 'Lakshmi Iyer')],
    // ux review B2: English reminders
    ['send reminder to Verma ji', intent('reminder', 'Verma ji')],
    ['Send a reminder to Verma ji', intent('reminder', 'Verma ji')],
    ['send reminder to Pinky on WhatsApp', intent('reminder', 'Pinky')],
    ['please send a payment reminder to Abdul bhai', intent('reminder', 'Abdul Bhai')],
    ['send remainder to verma ji', intent('reminder', 'Verma ji')],
    ['Remind Verma ji', intent('reminder', 'Verma ji')],
    ['remind Joshi kaka to pay', intent('reminder', 'Joshi Kaka')],
    ['Pinky ka number jodo 9826055443', intent('add_phone', 'Pinky', { phone: '9826055443' })],
    ['Verma ji ka mobile number 98260 55443 save karo', intent('add_phone', 'Verma ji', { phone: '9826055443' })],
    ['राकेश शर्मा का नंबर नौ आठ दो छह शून्य पांच पांच चार चार तीन है', intent('add_phone', 'Rakesh Sharma', { phone: '9826055443' })],
    ['pichli entry hatao', intent('undo')],
    ['galti ho gayi, last wala delete karo', intent('undo')]
  ],
  'saving money here would be WRONG (invariants 2 and 4)': [
    ['Verma ji ne 500 nahi diye', NONE],
    ['Verma ji 500 kal denge', NONE],
    ['Pinky bol rahi thi 200 kal degi', NONE],
    ['agar Abdul bhai 300 de de toh hisaab clear', NONE],
    ['cheeni ka rate kitna hai, 45 rupaye kilo', NONE],
    ['tel 160 ka hai', NONE],
    ['Verma ji ka kitna baaki hai, 500 ya 600?', NONE],
    ['mujhe supplier ko 5000 dene hain', NONE],
    ['Joshi kaka 2 kilo atta le gaye', NONE],
    ['Abdul bhai aaye the', NONE],
    ['Verma ji ka 500 wala entry galat hai', NONE],
    ['aaj 5000 ki bikri hui', NONE],
    ['dukaan ka kiraya 8000 diya', NONE],
    ['bijli ka bill 1200 bhara', NONE],
    ['Verma ji ne 500 diye the pichle hafte, woh pehle hi likha hai', NONE],
    ['test test hello', NONE],
    ['9826055443', NONE],
    ['Verma ji 500 udhaar mat likhna', NONE],
    ['वर्मा जी ने 500 नहीं दिए', NONE],
    ['पिंकी कल 200 देगी', NONE],
    ['Sharma ji 340 udhaar likh do', ASK],
    ['Ramesh 100 udhaar', ASK],
    ['Sharma ji ne 200 diye', ASK]
  ],
  // code review 2026-12-09: the "not an entry" guard must only drop the amount that was negated / promised / asked
  'real entry next to a no / promise / question (card, never auto-save)': [
    ['Pinky ne 500 diye, baaki kal denge', card({ 'Pinky': -500 })],
    ['पिंकी ने 500 दिए, बाकी कल देंगे', card({ 'Pinky': -500 })],
    ['Pinky ne 200 diye, 100 nahi diye', card({ 'Pinky': -200 })],
    ['पिंकी ने 200 दिए, 100 नहीं दिए', card({ 'Pinky': -200 })],
    ['Pinky 50 udhaar, mat bhoolna', card({ 'Pinky': 50 })],
    ['पिंकी 50 उधार, मत भूलना', card({ 'Pinky': 50 })],
    ['Verma ji ne 500 diye kitna baaki hai', card({ 'Verma ji': -500 })],
    ['वर्मा जी ने 500 दिए, कितना बाकी है', card({ 'Verma ji': -500 })],
    ['वर्मा जी ने 500 दिए कितना बाकी है', card({ 'Verma ji': -500 })],
    ['Pinky paid 500, what is left', card({ 'Pinky': -500 })],
    ['Pinky did pay 500', { 'Pinky': -500 }],
    ['Got it, Pinky 50 udhaar', { 'Pinky': 50 }],
    ['Got 500 from Pinky', { 'Pinky': -500 }],
    ['Verma ji 500 udhaar, sorry Pinky ka', card({ 'Verma ji': 500 })],
    ['haan sorry Abdul bhai 60 udhaar', { 'Abdul Bhai': 60 }],
    ['Pinky ne 200 diye baaki udhaar', card({ 'Pinky': -200 })],
    ['Verma ji aur Pinky dono ko 100 udhaar', card({ 'Verma ji': 100, 'Pinky': 100 })],
    ['वर्मा जी और पिंकी दोनों को 100 उधार', card({ 'Verma ji': 100, 'Pinky': 100 })],
    ['राकेश शर्मा और मोहन शर्मा दोनों को 100 100 उधार', card({ 'Rakesh Sharma': 100, 'Mohan Sharma': 100 })],
    ['पिंकी ने 500 दिए, मतलब 450', { 'Pinky': -450 }],
    ['अब्दुल भाई 400 उधार, सॉरी 450', { 'Abdul Bhai': 450 }],
    ['बिजली का बिल 1200 भरा', NONE],
    ['दुकान का किराया 8000 दिया', NONE],
    ['Verma ji 500 udhaar kal denge', card({ 'Verma ji': 500 })],
    // re-review 2: future endings, name corrections, no amount, 'when' as a connector, zero
    ['Lakshmi amma ne 1000 bheje, 500 kal bhejengi', card({ 'Lakshmi Iyer': -1000 })],
    ['पिंकी ने 1000 दिए, 500 कल भेजेंगी', card({ 'Pinky': -1000 })],
    ['Pinky ne 1000 diye, 500 agle hafte chukayegi', card({ 'Pinky': -1000 })],
    ['पिंकी ने 1000 दिए, 500 कल चुकाएगी', card({ 'Pinky': -1000 })],
    ['Pinky ne nahi, Abdul bhai ne 500 diye', card({ 'Abdul Bhai': -500 })],
    ['पिंकी ने नहीं, अब्दुल भाई ने 500 दिए', card({ 'Abdul Bhai': -500 })],
    ['Verma ji ne paise nahi diye', NONE],
    ['वर्मा जी ने पैसे नहीं दिए', NONE],
    ['Pinky paid 500 when she came', { 'Pinky': -500 }],
    ['Pinky ne 0 diye', NONE],
    ['पिंकी ने 0 दिए', NONE]
  ]
};

// BACKLOG P0-5: shop-level questions, answered from the shop's own entries with zero keys (public/answers.js).
// Each must be intent 'shop_query' with exactly this { metric, period }, no customer, and no money.
const SHOP_Q = [
  // the backlog phrasings, Roman
  ['aaj kitna udhaar diya', shop('credit_given', 'today')],
  ['kal kitna udhaar diya', shop('credit_given', 'yesterday')],
  ['is hafte kitna udhaar gaya', shop('credit_given', 'this_week')],
  ['is mahine kitna udhaar diya', shop('credit_given', 'this_month')],
  ['is mahine kitna paisa aaya', shop('payments_received', 'this_month')],
  ['aaj kitna paisa aaya', shop('payments_received', 'today')],
  ['kal kitna jama hua', shop('payments_received', 'yesterday')],
  ['is hafte kitna paisa mila', shop('payments_received', 'this_week')],
  ['kul kitna baaki hai', shop('total_due', 'all')],
  // nobody named: the whole shop's dues (coordinator decision 12 Dec; was a one-customer question before)
  ['kitna baaki hai', shop('total_due', 'all')],
  ['total kitna udhaar hai market mein', shop('total_due', 'all')],
  ['sabse zyada baaki kiska hai', shop('top_due', 'all')],
  ['sabse jyada udhar kiske upar hai', shop('top_due', 'all')],
  ['kisne sabse lambe samay se paise nahi diye', shop('longest_unpaid', 'all')],
  ['sabse purana baaki kiska hai', shop('longest_unpaid', 'all')],
  ['pichle hafte kitna collection hua', shop('payments_received', 'last_week')],
  ['pichle mahine kitna udhaar gaya', shop('credit_given', 'last_month')],
  ['ab tak kitna udhaar diya', shop('credit_given', 'all')],
  ['aaj ka hisaab batao', shop('summary', 'today')],
  ['is hafte ka hisaab', shop('summary', 'this_week')],
  ['aaj kitna udhaar gaya aur kitna jama hua', shop('summary', 'today')],
  // STT-style spellings
  ['aj kitna udhar diya', shop('credit_given', 'today')],
  ['is haftay kitna paisa aya', shop('payments_received', 'this_week')],
  ['kitna paisa aaya aaj', shop('payments_received', 'today')],
  // Devanagari
  ['आज कितना उधार दिया', shop('credit_given', 'today')],
  ['कल कितना उधार दिया', shop('credit_given', 'yesterday')],
  ['इस हफ्ते कितना उधार गया', shop('credit_given', 'this_week')],
  ['इस महीने कितना पैसा आया', shop('payments_received', 'this_month')],
  ['कल कितना पैसा आया', shop('payments_received', 'yesterday')],
  ['कुल कितना बाकी है', shop('total_due', 'all')],
  ['सबसे ज्यादा उधार किसका है', shop('top_due', 'all')],
  ['सबसे ज़्यादा बाकी किसका है', shop('top_due', 'all')],
  ['किसने सबसे लंबे समय से पैसे नहीं दिए', shop('longest_unpaid', 'all')],
  ['आज का हिसाब बताओ', shop('summary', 'today')],
  ['पिछले हफ्ते कितना कलेक्शन हुआ', shop('payments_received', 'last_week')],
  // English
  ['How much credit did I give today?', shop('credit_given', 'today')],
  ['How much credit did I give yesterday', shop('credit_given', 'yesterday')],
  ['How much money came in this week?', shop('payments_received', 'this_week')],
  ['How much did I collect this month', shop('payments_received', 'this_month')],
  ['How much payment received today', shop('payments_received', 'today')],
  ['What is the total due?', shop('total_due', 'all')],
  ['How much is pending in total?', shop('total_due', 'all')],
  ['Total outstanding kitna hai', shop('total_due', 'all')],
  ['Who owes me the most?', shop('top_due', 'all')],
  ['Who has the highest balance', shop('top_due', 'all')],
  ['Who has not paid for the longest time?', shop('longest_unpaid', 'all')],
  ['Which customer has the oldest dues', shop('longest_unpaid', 'all')],
  ['Show me today\'s summary', shop('summary', 'today')],
  ['last month how much credit did I give', shop('credit_given', 'last_month')]
];
// look like shop questions but are not about the shop's money: never a shop_query, never an entry
const NOT_SHOP_Q = ['kaunsa saman sabse zyada bika', 'Which item sold the most this week', 'kitna maal bacha hai',
  'Pinky ne poora hisaab clear kar diya', 'Verma ji ne paise nahi diye'];
function shopAnswered(text, want) {
  const { c, r } = run(text);
  if (c) return `got command ${JSON.stringify(c)}`;
  const got = r.intent === 'shop_query' && r.query ? `${r.query.metric}/${r.query.period}` : r.intent;
  const ok = r.intent === 'shop_query' && !r.customer && !r.newName && r.query.metric === want.metric && r.query.period === want.period && r.confidence >= 0.85;
  return ok ? null : `want shop_query ${want.metric}/${want.period}, got ${got}${r.customer ? ' ' + r.customer.name : r.newName ? ' new:' + r.newName : ''}`;
}

const total = Object.values(CASES).reduce((a, l) => a + l.length, 0) + SHOP_Q.length;
test(`voice-qa corpus has 200+ sentences (${total})`, () => assert.ok(total >= 200, String(total)));

for (const [group, list] of Object.entries(CASES)) {
  test(`voice-qa: ${group} (${list.length})`, () => {
    const fails = [];
    for (const [text, want] of list) { const f = check(text, want); if (f) fails.push(`  "${text}"\n     ${f}`); }
    assert.strictEqual(fails.length, 0, `\n${fails.length}/${list.length} misread:\n` + fails.join('\n'));
  });
}

test(`voice-qa: shop-level questions never save money (${SHOP_Q.length})`, () => {
  const fails = [];
  for (const [text, want] of SHOP_Q) { const f = check(text, want); if (f) fails.push(`  "${text}"\n     ${f}`); }
  assert.strictEqual(fails.length, 0, '\n' + fails.join('\n'));
});

test(`voice-qa: stock and one-customer questions are not shop money questions (${NOT_SHOP_Q.length})`, () => {
  for (const text of NOT_SHOP_Q) assert.notStrictEqual(run(text).r && run(text).r.intent, 'shop_query', text);
});

test(`voice-qa: shop-level questions are answered (${SHOP_Q.length})`, () => {
  const fails = [];
  for (const [text, want] of SHOP_Q) { const f = shopAnswered(text, want.shop); if (f) fails.push(`  "${text}"\n     ${f}`); }
  assert.strictEqual(fails.length, 0, `\n${fails.length}/${SHOP_Q.length} not answered:\n` + fails.join('\n'));
});
