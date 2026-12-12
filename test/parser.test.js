// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');

const customers = [
  { id: 'c1', display_name: 'Rakesh Sharma', english_name: 'Rakesh Sharma', aliases: ['Bunty'] },
  { id: 'c2', display_name: 'Mohan Sharma', english_name: 'Mohan Sharma', aliases: [] },
  { id: 'c3', display_name: 'Pinky', english_name: 'Pinky', aliases: [] },
  { id: 'c4', display_name: 'Abdul Bhai', english_name: 'Abdul', aliases: [] },
  { id: 'c5', display_name: 'सुनीता देवी', english_name: 'Sunita Devi', aliases: [] },
  { id: 'c6', display_name: 'Verma ji', english_name: 'Anil Verma', aliases: [] }
];
const parse = (t) => P.parse(t, { customers });

test('Hindi number words become amounts', () => {
  const cases = [
    ['Pinky 340 udhaar', 340], ['Pinky dedh sau udhaar', 150], ['Pinky dhai sau udhaar', 250],
    ['Pinky saadhe teen sau udhaar', 350], ['Pinky paune paanch sau udhaar', 475], ['Pinky sava do hazaar udhaar', 2250],
    ['Pinky teen sau pachaas rupaye likho', 350], ['Pinky do hazaar paanch sau udhaar', 2500], ['Pinky ₹1,200 udhaar', 1200],
    ['Pinky three hundred fifty credit', 350], ['पिंकी साढ़े तीन सौ उधार', 350], ['पिंकी 340 उधार', 340], ['Pinky ek hazaar udhaar', 1000]
  ];
  for (const [text, amount] of cases) assert.strictEqual(parse(text).amount, amount, text);
});

test('credit with items keeps the money amount, not the quantities', () => {
  const r = parse('Rakesh Sharma ji, do kilo cheeni, ek tel, 340 udhaar mein likho');
  assert.strictEqual(r.intent, 'credit');
  assert.strictEqual(r.amount, 340);
  assert.strictEqual(r.customer.id, 'c1');
  assert.ok(r.items.some((i) => i.qty === 2 && i.unit === 'kilo' && i.name === 'cheeni'));
  assert.ok(r.items.some((i) => i.qty === 1 && i.name === 'tel'));
  assert.ok(r.confidence >= 0.85, 'confident: ' + r.confidence);
});

test('"likh do" is not the number 2', () => {
  const r = parse('Pinky 120 udhaar likh do');
  assert.strictEqual(r.amount, 120);
  assert.strictEqual(r.customer.id, 'c3');
});

test('payments', () => {
  const r = parse('Rakesh Sharma ji ne 200 diye');
  assert.strictEqual(r.intent, 'payment');
  assert.strictEqual(r.amount, 200);
  assert.strictEqual(r.customer.id, 'c1');
  assert.strictEqual(parse('Abdul bhai ne paanch sau jama kiye').intent, 'payment');
  assert.strictEqual(parse('Abdul bhai ne paanch sau jama kiye').amount, 500);
});

test('nicknames, spellings and Devanagari names match', () => {
  assert.strictEqual(parse('Bunty 50 udhaar').customer.id, 'c1');
  assert.strictEqual(parse('Pinki 50 udhaar').customer.id, 'c3');
  assert.strictEqual(parse('Sunita 50 udhaar').customer.id, 'c5');
  assert.strictEqual(parse('सुनीता जी 50 उधार').customer.id, 'c5');
  assert.strictEqual(parse('Verma ji 80 udhar').customer.id, 'c6');
});

test('two Sharmas -> ask which one', () => {
  const r = parse('Sharma ji 340 udhaar');
  assert.ok(r.flags.ambiguous);
  assert.strictEqual(r.customer, null);
  assert.deepStrictEqual(r.candidates.map((c) => c.id).sort(), ['c1', 'c2']);
  assert.ok(r.confidence < 0.85);
  assert.strictEqual(P.pickCandidate('Mohan', r.candidates).id, 'c2');
  assert.strictEqual(P.pickCandidate('Rakesh wale', r.candidates).id, 'c1');
});

test('unknown name -> new customer, never auto-saved', () => {
  const r = parse('Guddu 60 udhaar');
  assert.ok(r.flags.newCustomer);
  assert.strictEqual(r.newName, 'Guddu');
  assert.ok(r.confidence < 0.85);
});

test('queries and commands', () => {
  assert.strictEqual(parse('Rakesh Sharma ka kitna baaki hai').intent, 'balance_query');
  assert.strictEqual(parse('Rakesh Sharma ka kitna baaki hai').customer.id, 'c1');
  // shop-level questions (BACKLOG P0-5): intent 'shop_query' + { metric, period }
  assert.deepStrictEqual(parse('aaj kitna udhaar gaya').query, { metric: 'credit_given', period: 'today' });
  assert.deepStrictEqual(parse('sabse zyada kiska baaki hai').query, { metric: 'top_due', period: 'all' });
  assert.strictEqual(parse('Pinky ko yaad dilao').intent, 'reminder');
  assert.strictEqual(parse('Pinky ko yaad dilao').customer.id, 'c3');
  assert.strictEqual(parse('pichla wala hatao').intent, 'undo');
  assert.deepStrictEqual(parse('aaj ka hisaab').query, { metric: 'summary', period: 'today' });
  assert.deepStrictEqual(parse('आज का हिसाब').query, { metric: 'summary', period: 'today' });
  assert.strictEqual(parse('आज का हिसाब').intent, 'shop_query');
});

test('yes / no', () => {
  for (const y of ['haan', 'haan ji', 'theek hai', 'sahi hai', 'ok', 'हाँ']) assert.ok(parse(y).isConfirm, y);
  for (const n of ['nahi', 'galat', 'नहीं', 'cancel']) assert.ok(parse(n).isDeny, n);
});

test('corrections while a card is open', () => {
  assert.strictEqual(P.parseCorrection('nahi, 430', customers).amount, 430);
  assert.strictEqual(P.parseCorrection('nahi saadhe chaar sau', customers).amount, 450);
  assert.strictEqual(P.parseCorrection('Sharma nahi Verma', customers).customer.id, 'c6');
  assert.ok(P.parseCorrection('nahi', customers).cancel);
});

test('phone numbers spoken every way', () => {
  const cases = [
    'Pinky ka number 98765 43210 save karo',
    'Pinky ka number nau aath saat chhe paanch chaar teen do ek shunya',
    'Pinky ka number nine eight seven six five four three two one zero',
    'Pinky ka number +91 98765 43210',
    'Pinky ka number 098765 43210',
    'Pinky ka number ninety eight seventy six five four three two one zero'
  ];
  for (const t of cases) {
    const r = parse(t);
    assert.strictEqual(r.intent, 'add_phone', t);
    assert.strictEqual(r.phone, '9876543210', t);
    assert.strictEqual(r.customer.id, 'c3', t);
  }
  assert.strictEqual(P.validatePhone(P.extractPhoneDigits('double nine eight triple seven 1234')).phone, '9987771234');
  assert.strictEqual(P.validatePhone(P.extractPhoneDigits('nau nau aath do do 4 3 2 1 0')).phone, '9982243210');
});

test('phone validation explains what is wrong', () => {
  assert.strictEqual(P.validatePhone('987654321').error, 'short');
  assert.match(P.validatePhone('987654321').message, /9 ank/);
  assert.strictEqual(P.validatePhone('5876543210').error, 'prefix');
  assert.strictEqual(P.validatePhone('919876543210').phone, '9876543210');
});

test('fix just one half of a phone number', () => {
  const r = P.parseHalfCorrection('pehla hissa 98756', '9876543210');
  assert.strictEqual(r.phone, '9875643210');
  const r2 = P.parseHalfCorrection('aakhri paanch 4 3 2 1 9', '9876543210');
  assert.strictEqual(r2.phone, '9876543219');
});

test('noise / empty input is safe', () => {
  assert.ok(parse('').flags.empty);
  const r = parse('hmm haan woh');
  assert.notStrictEqual(r.intent, 'credit');
  assert.strictEqual(parse('Rakesh Sharma udhaar').flags.missingAmount, true);
});

test('real Sarvam transcripts (Devanagari + digits)', () => {
  const cs = require('../seed.js').seedDemo().customers;
  const pp = (x) => P.parse(x, { customers: cs });
  const cases = [
    ['राकेश शर्मा, 2 किलो चीनी, 350 उधार।', 'credit', 350, 'c_rakesh'],
    ['वर्मा जी ने ₹500 दिए।', 'payment', 500, 'c_verma'],
    ['अब्दुल भाई ने 200 जमा किए।', 'payment', 200, 'c_abdul'],
    ['पिंकी को 80 रुपये उधार लिख दो।', 'credit', 80, 'c_pinky'],
    ['सुनीता जी ने ₹1000 दिए।', 'payment', 1000, 'c_sunita'],
    ['जोशी काका पौने 300 उधार।', 'credit', 275, 'c_joshi'],
    ['राकेश शर्मा ने 300 रुपये दिए।', 'payment', 300, 'c_rakesh'],
    ['साढ़े 300 पिंकी उधार', 'credit', 350, 'c_pinky'],
    ['सवा 2000 वर्मा जी उधार', 'credit', 2250, 'c_verma']
  ];
  for (const [text, intent, amount, cid] of cases) {
    const r = pp(text);
    assert.strictEqual(r.intent, intent, text);
    assert.strictEqual(r.amount, amount, text);
    assert.strictEqual(r.customer && r.customer.id, cid, text);
  }
  const r = pp('राकेश शर्मा, 2 किलो चीनी, 350 उधार।');
  assert.strictEqual(r.items[0].name, 'चीनी');
  assert.strictEqual(pp('गुड्डू को ₹60 उधार।').newName, 'गुड्डू');
});

test('two transactions in one sentence', () => {
  const r = parse('Rakesh Sharma ne 300 diye, 500 udhaar');
  assert.strictEqual(r.intent, 'multi');
  assert.deepStrictEqual(r.transactions.map((x) => [x.intent, x.amount, x.customer && x.customer.id]), [['payment', 300, 'c1'], ['credit', 500, 'c1']]);
  assert.strictEqual(r.transactions[0].cashForPurchase, true);      // one breath = today's goods: 300 cash, 500 udhaar
  assert.ok(r.confidence < 0.85);
  const r2 = parse('Pinky 500 udhaar aur 200 diye');
  assert.deepStrictEqual(r2.transactions.map((x) => [x.intent, x.amount]), [['credit', 500], ['payment', 200]]);
  const r3 = parse('वंश रस्तोगी ने 300 दिए, 500 उधार।');
  assert.strictEqual(r3.intent, 'multi');
  assert.strictEqual(r3.newName, 'वंश रस्तोगी');
  assert.deepStrictEqual(r3.transactions.map((x) => [x.intent, x.amount]), [['payment', 300], ['credit', 500]]);
  const r4 = parse('Pinky 50 udhaar, Abdul ne 100 diye');
  assert.strictEqual(r4.sameCustomer, false);
  assert.deepStrictEqual(r4.transactions.map((x) => [x.intent, x.amount, x.customer.id]), [['credit', 50, 'c3'], ['payment', 100, 'c4']]);
});

test('prices add up, totals win, self-corrections, full payment, le gaye', () => {
  const a = parse('Pinky cheeni 90, tel 180 udhaar');
  assert.strictEqual(a.amount, 270); assert.deepStrictEqual(a.breakdown, [90, 180]); assert.ok(a.confidence < 0.85);
  assert.strictEqual(parse('Pinky cheeni 90 tel 180 kul 270 udhaar').amount, 270);
  assert.strictEqual(parse('Pinky cheeni 90 tel 180 kul 260 udhaar').amount, 260);
  assert.strictEqual(parse('Abdul bhai 100 nahi 200 udhaar').amount, 200);
  const f = parse('Pinky ne poora hisaab clear kar diya');
  assert.strictEqual(f.intent, 'payment'); assert.ok(f.flags.fullPayment); assert.strictEqual(f.customer.id, 'c3');
  const l = parse('Abdul bhai 400 ka saman le gaye');
  assert.strictEqual(l.intent, 'credit'); assert.strictEqual(l.amount, 400);
  assert.strictEqual(parse('Pinky 3 parle g 90 udhaar').amount, 90);
});

test('goods are never part of a name; known customer wins over a longer span', () => {
  assert.strictEqual(parse('Pinky cheeni 90, tel 180 udhaar').customer.id, 'c3');
  assert.strictEqual(parse('Guddu cheeni 90 udhaar').newName, 'Guddu');
  assert.strictEqual(parse('Pinky kal wali 60 udhaar').customer.id, 'c3');
});
