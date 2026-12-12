// Natural shop sentences, written the way Sarvam / Chrome transcribe them.
// Each one is checked for its exact effect on the khata.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');
const customers = require('../seed.js').seedDemo().customers;

// what the khata should change by, per customer name: + is udhaar added, - is paid off
function ledgerEffect(r) {
  const out = {};
  const name = (x) => (x.customer ? x.customer.name : x.newName);
  const txs = r.intent === 'multi' ? r.transactions : ['credit', 'payment'].includes(r.intent) ? [r] : [];
  for (const x of txs) {
    if (x.cashForPurchase || !x.amount) continue;
    const n = name(x) || '?';
    out[n] = (out[n] || 0) + (x.intent === 'payment' ? -x.amount : x.amount);
  }
  return out;
}
const S = [
  // [sentence, expected effect, note]
  // English (word order: the amount comes after the verb)
  ['Khushi paid me 500 rupees and owes 500 more.', { 'Khushi': 500 }],
  ['Khushi paid 500 and 500 is pending', { 'Khushi': 500 }],
  ['Khushi paid 500, balance 500 on credit', { 'Khushi': 500 }],
  ['Khushi bought groceries for 1000, paid 500', { 'Khushi': 500 }],
  ['Rakesh took goods worth 800, paid 300, rest on credit', { 'Rakesh Sharma': 500 }],
  ['Verma ji paid 500 and took 200 on credit', { 'Verma ji': 200 }],
  ['Verma ji paid 500 towards old dues and took 200 on credit', { 'Verma ji': -300 }],
  ['Rakesh paid 300 and Verma ji took 200 on credit', { 'Rakesh Sharma': -300, 'Verma ji': 200 }],
  ['Give Verma ji 200 on credit', { 'Verma ji': 200 }],
  ["Add 150 to Rakesh's account", { 'Rakesh Sharma': 150 }],
  ['Verma ji owes 300', { 'Verma ji': 300 }],
  ['Verma ji gave me 500', { 'Verma ji': -500 }],
  ['खुशी गुप्ता ने 200 ग्राम चीनी खरीदी जिसके उसने 200 रुपये दिए और 300 उधार हुए।', { 'खुशी गुप्ता': 300 }],
  ['राकेश शर्मा ने 300 दिए, 500 उधार।', { 'Rakesh Sharma': 500 }],          // today's goods: 300 cash + 500 udhaar
  ['राकेश शर्मा ने 500 का सामान खरीदा, 200 दिए, 300 उधार हुए।', { 'Rakesh Sharma': 300 }],
  ['पिंकी को 300 का सामान उधार दिया।', { 'Pinky': 300 }],
  ['पिंकी को 300 का सामान दिया।', { 'Pinky': 300 }],
  ['पिंकी ने 300 दिए।', { 'Pinky': -300 }],
  ['पिंकी 300 उधार ले गई।', { 'Pinky': 300 }],
  ['अब्दुल भाई ने 200 जमा किए।', { 'Abdul Bhai': -200 }],
  ['अब्दुल भाई ने 200 वापस किए।', { 'Abdul Bhai': -200 }],
  ['अब्दुल भाई का 200 उधार लिख दो।', { 'Abdul Bhai': 200 }],
  ['अब्दुल भाई के खाते में 450 लिखो।', { 'Abdul Bhai': 450 }],
  ['वर्मा जी ने ₹500 दिए।', { 'Verma ji': -500 }],
  ['वर्मा जी ने यूपीआई से 500 भेजे।', { 'Verma ji': -500 }],
  ['सुनीता जी ने पूरा हिसाब चुका दिया।', { 'सुनीता देवी': -530 }],
  ['जोशी काका पौने 300 उधार।', { 'Joshi Kaka': 275 }],
  ['मोहन शर्मा डेढ़ सौ उधार।', { 'Mohan Sharma': 150 }],
  ['लक्ष्मी जी 2 किलो चावल 180 और 1 लीटर तेल 160 उधार।', { 'Lakshmi Iyer': 340 }],
  ['लक्ष्मी जी चावल 180 तेल 160 कुल 340 उधार।', { 'Lakshmi Iyer': 340 }],
  ['पिंकी 50 उधार, अब्दुल भाई ने 100 दिए।', { 'Pinky': 50, 'Abdul Bhai': -100 }],
  ['गुड्डू को ₹60 उधार।', { 'गुड्डू': 60 }],
  ['वंश रस्तोगी ने 300 दिए, 500 उधार।', { 'वंश रस्तोगी': 500 }],
  ['Rakesh Sharma ne 300 diye, 500 udhaar', { 'Rakesh Sharma': 500 }],
  ['Vansh Rastogi ne 200 diye aur 200 udhaar', { 'Vansh Rastogi': 200 }],
  ['वंश रस्तोगी ने 200 दिए और 200 उधार', { 'वंश रस्तोगी': 200 }],
  ['Verma ji ne purane hisaab ke 500 diye aur 200 udhaar', { 'Verma ji': -300 }],   // old dues paid + new udhaar
  ['Verma ji ne 500 jama kiye aur 200 udhaar', { 'Verma ji': -300 }],
  ['Pinky 500 udhaar aur 200 diye', { 'Pinky': 500 }],          // one breath: 200 cash + 500 udhaar
  ['Khushi Gupta ne 500 ka saman kharida, 200 diye, 300 udhaar hue', { 'Khushi Gupta': 300 }],
  ['Abdul bhai 400 ka saman le gaye', { 'Abdul Bhai': 400 }],
  ['Abdul bhai 100 nahi 200 udhaar', { 'Abdul Bhai': 200 }],
  ['Verma ji ne paanch sau diye', { 'Verma ji': -500 }],
  ['Pinky ne poora hisaab clear kar diya', { 'Pinky': -95 }],
  ['Rakesh Sharma ko 250 udhaar diya', { 'Rakesh Sharma': 250 }],
  ['Joshi kaka 2 packet doodh 60 udhaar', { 'Joshi Kaka': 60 }],
  ['खुशी गुप्ता ने 500 का सामान खरीदा, 200 दिए।', { 'खुशी गुप्ता': 300 }],
  ['खुशी गुप्ता ने 500 का सामान खरीदा, 200 दिए, बाकी उधार।', { 'खुशी गुप्ता': 300 }],
  ['खुशी गुप्ता ने 500 का सामान खरीदा और पूरे 500 दिए।', {}],
  ['खुशी गुप्ता ने 500 का सामान खरीदा और 700 दिए।', { 'खुशी गुप्ता': -200 }],
  ['राकेश शर्मा ने 500 का सामान लिया, 200 नकद दिए।', { 'Rakesh Sharma': 300 }],
  ['पिंकी ने 400 का सामान खरीदा।', { 'Pinky': 400 }],
  ['वरमा जी ने यूपीआई से 500 भेजे।', { 'Verma ji': -500 }],
  ['शरमा जी 100 उधार', null],
  ['राकेश सरमा 100 उधार', { 'Rakesh Sharma': 100 }],
  ['अबदुल भाई 50 उधार', { 'Abdul Bhai': 50 }],
  ['खुशी गुप्ता ने 500 रुपये की चीनी खरीदी, जिसमें से उसने 200 दिया और 300 उधार करा दिए।', { 'खुशी गुप्ता': 300 }],
  ['खुशी गुप्ता ने चीनी ली, जिसके लिए उसने 200 दिए और 300 उधार रहे।', { 'खुशी गुप्ता': 300 }],
  ['खुशी गुप्ता ने 500 का सामान लिया, उन्होंने 200 दिए, बाकी उधार।', { 'खुशी गुप्ता': 300 }],
  ['खुशी गुप्ता ने 500 का सामान लिया, इसमें से 200 दिए।', { 'खुशी गुप्ता': 300 }],
  ['आज सुबह गुड्डू ने 100 दिए।', { 'गुड्डू': -100 }],
  ['अच्छा, गुड्डू को 60 उधार।', { 'गुड्डू': 60 }],
  ['पिंकी 50 उधार, गुड्डू ने 100 दिए।', { 'Pinky': 50, 'गुड्डू': -100 }],
  ['पिंकी ने 200 दिए, उसके बाद 300 उधार लिए।', { 'Pinky': 100 }],
  ['उसने 200 दिए।', { '?': -200 }],
  ['जिसने 300 उधार लिया।', { '?': 300 }],
  ['रमेश यादव ने 400 का सामान लिया, उन्होंने 150 दिए, बाकी उधार।', { 'रमेश यादव': 250 }],
  ['रणेश यादव ने 400 का सामान लिया, उन्हें 150 दिए, बाकी उधार।', { 'रणेश यादव': 250 }],
  ['खुशी गुप्ता ने 500 का सामान लिया, इन्होंने 200 दिए।', { 'खुशी गुप्ता': 300 }],
  ['पिंकी 50 उधार, फिर 20 और उधार।', { 'Pinky': 70 }]
];

test('30 natural sentences: exact khata effect, no fake names', () => {
  const failures = [];
  for (const [text, expected] of S) {
    const r = P.parse(text, { customers });
    // a full settlement needs the balance: fill it like the app does
    if (r.flags && r.flags.fullPayment && r.customer) r.amount = customers.find((c) => c.id === r.customer.id) ? { c_sunita: 530, c_pinky: 95 }[r.customer.id] : null;
    // a near match asks first; for the ledger check, take the "new customer" answer
    if (r.flags && r.flags.nearMatch) { const fix = (x) => { if (x.flags && x.flags.nearMatch) { x.customer = null; } }; fix(r); (r.transactions || []).forEach(fix); }
    const got = ledgerEffect(r);
    if (expected === null) { if (!r.flags.ambiguous) failures.push(text + '  -> should ask which Sharma'); continue; }
    try { assert.deepStrictEqual(got, expected); }
    catch (e) { failures.push(`${text}\n   expected ${JSON.stringify(expected)}  got ${JSON.stringify(got)}  [${r.intent}]`); }
  }
  assert.strictEqual(failures.length, 0, '\n' + failures.join('\n'));
});

test('near names never land on the wrong khata', () => {
  const r = P.parse('रमेश 100 उधार', { customers });
  assert.ok(r.flags.ambiguous && r.flags.nearMatch, 'asks first');
  assert.ok(r.candidates.some((c) => c.id === 'c_rakesh') && r.candidates.some((c) => c.isNew), 'offers Rakesh or new');
  assert.strictEqual(r.customer, null);
  assert.strictEqual(P.pickCandidate('naya', r.candidates).isNew, true);
  assert.strictEqual(P.pickCandidate('Rakesh', r.candidates).id, 'c_rakesh');
  const m = P.parse('रमेश यादव ने 400 का सामान लिया, 150 दिए', { customers });
  assert.ok(m.transactions.every((x) => !x.customer), 'never Rakesh Sharma');
});

// voice-qa fixes 2026-12-09: the guard against money that was said but not given must not swallow real entries
const auto = (r) => ['credit', 'payment'].includes(r.intent) && !!r.customer && r.amount != null && r.confidence >= 0.85 && !r.flags.ambiguous;
test('real entries survive the "not an entry" guard', () => {
  const keep = [
    ['Verma ji 500 udhaar likh do na', 'credit', 500],            // tag "na" is not a no
    ['Pinky 200 udhaar le gayi, kal degi', 'credit', 200],        // the promise is about paying later; the udhaar is real
    ['पिंकी 200 उधार ले गई, कल देगी', 'credit', 200],
    ['Verma ji mat bhoolna 500 udhaar', 'credit', 500],            // "mat" with an amount after it
    ['Pinki ne 50 GPay kiye', 'payment', 50],
    ['Verma ji ne 2.5k diye', 'payment', 2500],
    ['Pinky do so udhaar', 'credit', 200]                          // "so" after a number is sau
  ];
  for (const [text, intent, amount] of keep) {
    const r = P.parse(text, { customers });
    assert.strictEqual(r.intent, intent, text);
    assert.strictEqual(r.amount, amount, text);
  }
});

test('an entry followed by a question, or with a question mark, shows a card and never auto-saves', () => {
  for (const text of ['Verma ji ne 500 diye, ab kitna baaki hai', 'Verma ji ne 500 diye?']) {
    const r = P.parse(text, { customers });
    assert.strictEqual(r.intent, 'payment', text);
    assert.strictEqual(r.amount, 500, text);
    assert.ok(!auto(r), text + ' must not auto-save');
  }
});

test('said-but-not-given money is never an entry, and the reason is kept for the card', () => {
  const none = [
    ['Verma ji will pay 500 tomorrow', 'future'], ['Verma ji ne 500 nahi diye', 'negated'], ['वर्मा जी ने 500 नहीं दिए', 'negated'],
    ['पिंकी कल 200 देगी', 'future'], ['Verma ji 500 udhaar mat likhna', 'negated'], ['kya Verma ji ne 500 diye?', 'question'],
    ['dukaan ka kiraya 8000 diya', 'shopMoney'], ['tel 160 ka hai', 'price'], ['Verma ji ka 500 likha hai', 'alreadyWritten']
  ];
  for (const [text, why] of none) {
    const r = P.parse(text, { customers });
    assert.ok(!['credit', 'payment', 'multi'].includes(r.intent), text + ' -> ' + r.intent);
    assert.strictEqual(r.flags.notEntry, why, text);
  }
});

test('several known customers with one shared verb: one line each, always a card', () => {
  const r = P.parse('Verma ji 500 Pinky 200 udhaar', { customers });
  assert.strictEqual(r.intent, 'multi');
  assert.deepStrictEqual(ledgerEffect(r), { 'Verma ji': 500, 'Pinky': 200 });
  assert.ok(r.confidence < 0.85);
  // an unknown name in the list: no guessing
  const u = P.parse('Verma ji 500 Chintu 200 udhaar', { customers });
  assert.ok(!(u.transactions || []).some((x) => x.flags.listed), 'not split by name');
  assert.ok(!auto(u), 'never auto-saves');
});

test('a reminder in another language stays a reminder and remembers the language', () => {
  assert.strictEqual(P.parseCommand('Lakshmi amma ko Tamil mein reminder bhejo'), null);
  const r = P.parse('Lakshmi amma ko Tamil mein reminder bhejo', { customers });
  assert.strictEqual(r.intent, 'reminder');
  assert.strictEqual(r.reminderLanguage, 'ta');
  assert.deepStrictEqual(P.parseCommand('Tamil mein bolo'), { cmd: 'set_language', language: 'ta' });
});

// Sahil 13 Dec: bought now and paid now = ONE sale (total X, paid X, udhaar 0). The old balance never
// moves. Only words for old dues make money a payment against what was owed.
test('bought and paid now: cash for the goods, khata unchanged (rules path)', () => {
  const cust = require('../seed.js').seedDemo().customers;
  const effect = (r) => {
    const tx = r.intent === 'multi' ? r.transactions : [r];
    return tx.reduce((a, x) => a + (x.cashForPurchase ? 0 : x.intent === 'payment' ? -(x.amount || 0) : (x.amount || 0)), 0);
  };
  for (const [t, total, who] of [
    ['Verma ji ne 300 ka saman liya, 300 diye', 300, 'c_verma'],
    ['वर्मा जी ने 300 का सामान लिया और 300 दिए', 300, 'c_verma'],
    ['Pinky ne aaj 200 ki cheeni li aur cash de diya', 200, 'c_pinky'],
    ['Pinky ne 200 ki cheeni li, cash diya', 200, 'c_pinky'],
    ['Rakesh bought 150 of groceries and paid cash', 150, 'c_rakesh'],
    ['Abdul ne 100 ka saman liya, paise de diye', 100, 'c_abdul'],
    ['पिंकी ने 200 की चीनी ली और नकद दे दिए', 200, 'c_pinky']]) {
    const r = P.parse(t, { customers: cust });
    assert.strictEqual(r.intent, 'multi', t + ' -> ' + r.intent + ' ' + r.amount);
    assert.strictEqual(r.purchaseTotal, total, t);
    assert.strictEqual(effect(r), 0, t + ': old balance must not move');
    assert.ok(r.transactions.some((x) => x.cashForPurchase && x.amount === total), t);
    assert.strictEqual(r.customer && r.customer.id, who, t);
  }
  // money for OLD dues is a payment
  const old = P.parse('Verma ji ne purane hisaab ke 300 diye', { customers: cust });
  assert.strictEqual(old.intent, 'payment');
  assert.strictEqual(old.amount, 300);
  // mixed: 300 goods, 500 paid, 200 of it for old dues -> sale 300 cash + payment 200
  const mix = P.parse('Verma ji ne 300 ka saman liya aur 500 diye, 200 purane hisaab ke', { customers: cust });
  assert.strictEqual(mix.intent, 'multi');
  assert.strictEqual(effect(mix), -200, JSON.stringify(mix.transactions && mix.transactions.map((x) => [x.intent, x.amount, x.cashForPurchase])));
  assert.ok(mix.confidence < 0.85);
});
