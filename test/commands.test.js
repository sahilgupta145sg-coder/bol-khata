// Voice commands (language, shop name, UPI ID, help, customer count) must work,
// and must never swallow a real entry or question.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');

const SHOULD = [
  ['English mein baat karo', { cmd: 'set_language', language: 'en' }],
  ['Hindi mein bolo', { cmd: 'set_language', language: 'hi' }],
  ['switch to Hindi', { cmd: 'set_language', language: 'hi' }],
  ['change language to English', { cmd: 'set_language', language: 'en' }],
  ['हिंदी में बात करो', { cmd: 'set_language', language: 'hi' }],
  ['भाषा हिंदी करो', { cmd: 'set_language', language: 'hi' }],
  ['Marathi mein bolo', { cmd: 'set_language', language: 'mr' }],
  ['Dukaan ka naam Sharma General Store rakho', { cmd: 'set_shop_name', name: 'Sharma General Store' }],
  ['change shop name to Sharma Store', { cmd: 'set_shop_name', name: 'Sharma Store' }],
  ['UPI ID sharma store at the rate upi hai', { cmd: 'set_upi', upi: 'sharmastore@upi', valid: true }],
  ['UPI ID sharmastore@okaxis', { cmd: 'set_upi', upi: 'sharmastore@okaxis', valid: true }],
  ['madad', { cmd: 'help' }],
  ['kya kar sakte ho', { cmd: 'help' }],
  ['how do I use this', { cmd: 'help' }],
  ['kitne grahak hain', { cmd: 'customer_count' }],
  ['how many customers do I have', { cmd: 'customer_count' }]
];
const NEVER = [
  'वर्मा जी को रिमाइंडर भेजें', 'पिंकी का नंबर जोड़ें', 'Vansh Rastogi ne 200 diye aur 200 udhaar',
  'वर्मा जी ने यूपीआई से 500 भेजे।', 'Verma ji ne UPI se 500 bheje', 'Pinky english 50 udhaar', 'Verma ji ne 500 diye',
  'Rakesh Sharma 350 udhaar', 'Abdul bhai ka kitna baaki hai', 'Sharma ji 340 udhaar likh do', 'Verma ji ne do sau diye',
  'Khushi paid me 500 rupees and owes 500 more.', 'Verma ji ko yaad dilao', 'aaj ka hisaab',
  'kal kitna udhaar diya', 'How much money came in this week?', 'kul kitna baaki hai', 'Who owes me the most?', 'How much does Abdul owe', 'send reminder to Verma ji'
];

test('voice commands are recognised', () => {
  for (const [text, want] of SHOULD) assert.deepStrictEqual(P.parseCommand(text), want, text);
});
test('entries, payments and questions are never taken as commands', () => {
  for (const text of NEVER) assert.strictEqual(P.parseCommand(text), null, text);
});

test('reminders and adding numbers in Devanagari and Hinglish', () => {
  const cust = [{ id: 'v', display_name: 'Verma ji', aliases: [] }, { id: 'p', display_name: 'Pinky', aliases: [] }];
  for (const t of ['वर्मा जी को रिमाइंडर भेजें', 'वर्मा जी को याद दिलाएं', 'Verma ji ko reminder send kare', 'Verma ji ko message bhejo', 'वर्मा जी को व्हाट्सएप भेजो'])
    assert.strictEqual(P.parse(t, { customers: cust }).intent, 'reminder', t);
  for (const t of ['पिंकी का नंबर जोड़ें', 'पिंकी का नंबर जोड़ो', 'Pinky ka number jodein', 'Pinky ka mobile number save karo'])
    assert.strictEqual(P.parse(t, { customers: cust }).intent, 'add_phone', t);
  assert.strictEqual(P.parse('Verma ji ne UPI se 500 bheje', { customers: cust }).intent, 'payment');
});

test('phone numbers the way Sarvam writes them', () => {
  for (const t of ['नौ आठ दो छह शून्य पांच पांच चार चार तीन', 'नौ आठ दो छः जीरो पाँच पाँच चार चार तीन', 'नाइन एट टू सिक्स ज़ीरो फाइव फाइव फोर फोर थ्री',
    'अट्ठानवे छब्बीस शून्य पचपन चौवालीस तीन', '98260 55443', 'मेरा नंबर 98260 55443 है', '+91 98260 55443'])
    assert.strictEqual(P.extractPhoneDigits(t), '9826055443', t);
});

// A weekday the shop answers cannot express, or "who came" (visits, not money), is never read as
// "today's payments"; it stays a question (the AI / ask path answers it, nothing is saved).
test('weekday and "who came" questions are not today\'s payments', () => {
  const cust = require('../seed.js').seedDemo().customers;
  for (const t of ['Mangalvaar ko kaun kaun aaya tha', 'mangalwar ko kaun kaun aaya', 'मंगलवार को कौन कौन आया था', 'Somvaar ko kitna jama hua',
    'Who came on Tuesday?', 'kal dukaan pe kaun aaya']) {
    const r = P.parse(t, { customers: cust });
    assert.notStrictEqual(r.intent, 'shop_query', t + ' -> ' + JSON.stringify(r.query));
    assert.ok(!['credit', 'payment', 'multi'].includes(r.intent), t);
  }
  // money that came in is still a payments question
  for (const t of ['aaj kitna paisa aaya', 'aaj kitne paise aaye', 'How much money came in this week?', 'aaj kitna jama hua'])
    assert.strictEqual(P.parse(t, { customers: cust }).query && P.parse(t, { customers: cust }).query.metric, 'payments_received', t);
  // and the English balance question still finds Abdul
  const r = P.parse('How much does Abdul owe', { customers: cust });
  assert.strictEqual(r.intent, 'balance_query');
  assert.strictEqual(r.customer.id, 'c_abdul');
});

// "kitna baaki hai" with nobody named = the whole shop's dues (answered on the phone by BolAnswers)
test('"kitna baaki hai" with no customer is the shop total, not a one-customer question', () => {
  const cust = require('../seed.js').seedDemo().customers;
  const A = require('../public/answers.js');
  for (const t of ['kitna baaki hai', 'कितना बाकी है', 'कुल कितना बाकी', 'kitna baki hai bhai', 'kitna bakaya hai', 'how much is due', 'Kitna baaki hai?']) {
    const r = P.parse(t, { customers: cust });
    assert.strictEqual(r.intent, 'shop_query', t + ' -> ' + r.intent);
    assert.deepStrictEqual(r.query, { metric: 'total_due', period: 'all' }, t);
    assert.ok(!r.customer && !r.newName, t);
  }
  // a customer named: still that customer's balance
  for (const t of ['Verma ji ka kitna baaki hai', 'वर्मा जी का कितना बाकी है', 'How much does Abdul owe'])
    assert.strictEqual(P.parse(t, { customers: cust }).intent, 'balance_query', t);
  // the AI cannot turn it into an entry or a one-customer question
  const text = 'kitna baaki hai', rules = P.parse(text, { customers: cust });
  for (const ai of [{ intent: 'question', entries: [] }, { intent: 'balance_query', entries: [], customer_name: 'Verma ji' },
    { intent: 'entries', entries: [{ customer_ref: 'c_verma', customer_candidates: [], name_as_spoken: 'Verma ji', type: 'credit', amount: 500, amount_spoken: null, items: [] }] }]) {
    const d = P.decideAi(rules, [ai], text, cust, { mode: 'ai_first' });
    assert.strictEqual(d.result.intent, 'shop_query', JSON.stringify(ai));
    assert.strictEqual(d.autoSave, false);
  }
  assert.ok(typeof A.answerShopQuery === 'function');
});

// the app path: parse -> (no AI) -> shop_query routing -> BolAnswers. A weekday "who came" question
// must never be answered as today's payments.
test('app path: "Mangalvaar ko kaun kaun aaya tha" is never answered as payments', () => {
  const cust = require('../seed.js').seedDemo().customers;
  for (const t of ['Mangalvaar ko kaun kaun aaya tha', 'मंगलवार को कौन कौन आया था', 'mangalwar ko kaun aaya', 'Who came on Tuesday?']) {
    const r = P.parse(t, { customers: cust });
    assert.notStrictEqual(r.intent, 'shop_query', t + ' -> ' + JSON.stringify(r.query));
    assert.ok(!r.newName && !r.customer, t + ' name: ' + r.newName);
    assert.ok(!['credit', 'payment', 'multi', 'balance_query'].includes(r.intent), t + ' -> ' + r.intent);
    // with an AI that calls it a question, decideAi keeps it a question (never an entry, never payments)
    const d = P.decideAi(r, [{ intent: 'question', entries: [] }], t, cust, { mode: 'ai_first' });
    assert.strictEqual(d.result.intent, 'question', t);
    assert.strictEqual(d.autoSave, false);
  }
});

// "sabko reminder bhejo": one command for every customer who owes (frontend sends the reminders)
test('remind everyone: intent remind_all with an optional minimum due, never an entry', () => {
  const cust = require('../seed.js').seedDemo().customers;
  const ALL = [
    ['sabko reminder bhejo', null], ['sab ko yaad dilao', null], ['सबको रिमाइंडर भेजो', null], ['सबको याद दिलाओ', null],
    ['सब को याद दिलाओ', null], ['sabhi ko reminder bhej do', null], ['jinka baaki hai unko reminder bhejo', null],
    ['jinka bhi udhaar baaki hai sabko yaad dilao', null], ['remind everyone', null], ['send reminders to all', null],
    ['Send reminder to everybody', null], ['sabko rimaindar bhejo', null], ['सभी को रिमाइंडर भेज दो', null],
    ['500 se zyada wale sabko reminder', 500], ['jinka 1000 se upar baaki hai sabko yaad dilao', 1000],
    ['remind everyone who owes more than 300', 300], ['पाँच सौ से ज़्यादा वाले सबको रिमाइंडर', 500]
  ];
  for (const [t, min] of ALL) {
    const r = P.parse(t, { customers: cust });
    assert.strictEqual(r.intent, 'remind_all', t + ' -> ' + r.intent);
    assert.strictEqual(r.min_due, min, t);
    assert.strictEqual(r.amount, null, t);
    assert.ok(!r.customer && !r.newName, t);
    assert.strictEqual(P.parseCommand(t), null, t);   // reaches P.parse, like single reminders
  }
  for (const t of ['Verma ji ko reminder bhejo', 'वर्मा जी को याद दिलाओ', 'remind Pinky', 'Pinky ko reminder bhejo, sab hisaab ke saath'])
    assert.strictEqual(P.parse(t, { customers: cust }).intent, 'reminder', t);
  // not a reminder at all
  assert.notStrictEqual(P.parse('sabko 50 udhaar', { customers: cust }).intent, 'remind_all');
  // real entries that only mention "sab" / "yaad" / "message" stay entries (review 12 Dec)
  for (const [t, intent, amount] of [['Ramu ne sab 500 diye, yaad rakhna', 'payment', 500], ['sab saman 300 udhaar, yaad dilana baad mein', 'credit', 300],
    ['Naya grahak Ramu 200 udhaar sabko message', 'credit', 200], ['Pinky ne 500 diye sabko yaad dilao', 'payment', 500]]) {
    const r = P.parse(t, { customers: cust });
    assert.notStrictEqual(r.intent, 'remind_all', t);
    assert.strictEqual(r.intent, intent, t + ' -> ' + r.intent);
    assert.strictEqual(r.amount, amount, t);
  }
  // "500 se zyada" is strictly more than; "kam se kam 500" / "500 ya usse zyada" is at least
  const th = (t) => { const r = P.parse(t, { customers: cust }); return [r.intent, r.min_due, r.strict]; };
  assert.deepStrictEqual(th('500 se zyada wale sabko reminder'), ['remind_all', 500, true]);
  assert.deepStrictEqual(th('remind everyone who owes more than 300'), ['remind_all', 300, true]);
  assert.deepStrictEqual(th('jinka kam se kam 500 baaki hai sabko reminder bhejo'), ['remind_all', 500, false]);
  assert.deepStrictEqual(th('sabko reminder bhejo'), ['remind_all', null, false]);
  // commands win over any AI read
  const text = '500 se zyada wale sabko reminder', rules = P.parse(text, { customers: cust });
  for (const ai of [{ intent: 'entries', entries: [{ customer_ref: 'c_verma', customer_candidates: [], name_as_spoken: null, type: 'credit', amount: 500, amount_spoken: '500', items: [] }] },
    { intent: 'reminder', customer_name: 'Verma ji', entries: [] }, { intent: 'question', entries: [] }]) {
    const d = P.decideAi(rules, [ai], text, cust, { mode: 'ai_first' });
    assert.strictEqual(d.result.intent, 'remind_all', JSON.stringify(ai));
    assert.strictEqual(d.result.min_due, 500);
    assert.strictEqual(d.autoSave, false);
    assert.strictEqual(P.validateAiRead(ai, text, cust).tx.length, 0);
  }
});
