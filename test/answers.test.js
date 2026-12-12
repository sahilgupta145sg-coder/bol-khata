// BACKLOG P0-5: shop-level questions answered with zero keys, from the shop's own entries.
// Days, weeks (Mon-Sun) and months close in IST (invariant 6); balances come from entries (invariant 1).
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');
const A = require('../public/answers.js');

// "now" = Friday 11 Dec 2026, 3:30 PM IST
const NOW = new Date('2026-12-11T10:00:00Z');
const ist = (s) => new Date(Date.parse(s + '+05:30')).toISOString();   // write times as IST wall clock

const customers = [
  { id: 'c_verma', display_name: 'Verma ji', english_name: 'Anil Verma' },
  { id: 'c_pinky', display_name: 'Pinky', english_name: 'Pinky' },
  { id: 'c_abdul', display_name: 'Abdul Bhai', english_name: 'Abdul Rehman' },
  { id: 'c_joshi', display_name: 'Joshi Kaka', english_name: 'Prakash Joshi' }
];
let n = 0;
const e = (customer_id, intent, amount, at, extra) => Object.assign({ id: 'e' + (n++), customer_id, intent, amount, created_at: ist(at), status: 'saved' }, extra || {});
const entries = [
  // November (last month)
  e('c_joshi', 'credit', 600, '2026-11-05T10:00:00'),        // Joshi never pays: 36 days
  e('c_abdul', 'credit', 300, '2026-11-20T10:00:00'),
  e('c_abdul', 'payment', 300, '2026-11-25T10:00:00'),       // Abdul cleared, then owes again from 9 Dec
  // last week: Mon 30 Nov .. Sun 6 Dec
  e('c_verma', 'credit', 1000, '2026-12-01T09:00:00'),
  e('c_verma', 'payment', 200, '2026-12-03T18:00:00'),
  e('c_pinky', 'credit', 150, '2026-12-06T23:50:00'),        // Sunday night IST = last week
  // this week: Mon 7 Dec ..
  e('c_pinky', 'credit', 100, '2026-12-07T00:10:00'),        // Monday just after midnight IST = this week
  e('c_abdul', 'credit', 250, '2026-12-09T12:00:00'),
  // yesterday (Thu 10 Dec), late night IST
  e('c_pinky', 'credit', 80, '2026-12-10T23:30:00'),
  e('c_verma', 'payment', 100, '2026-12-10T21:00:00'),       // Verma last paid yesterday: 1 day
  // today (Fri 11 Dec): 00:30 IST is still the 10th in UTC, but it is TODAY in the shop
  e('c_pinky', 'credit', 50, '2026-12-11T00:30:00'),
  e('c_pinky', 'payment', 120, '2026-12-11T11:00:00'),
  e('c_abdul', 'credit', 40, '2026-12-11T12:00:00'),
  // deleted entries never count
  e('c_verma', 'credit', 9999, '2026-12-11T12:30:00', { status: 'deleted' })
];
const state = { customers, entries };
const ask = (metric, period) => A.answerShopQuery({ metric, period }, state, NOW);

test('periods close in IST: today, yesterday, this/last week (Mon-Sun), this/last month', () => {
  assert.deepStrictEqual(A.periodRange('today', NOW), { from: '2026-12-11', to: '2026-12-11' });
  assert.deepStrictEqual(A.periodRange('yesterday', NOW), { from: '2026-12-10', to: '2026-12-10' });
  assert.deepStrictEqual(A.periodRange('this_week', NOW), { from: '2026-12-07', to: '2026-12-11' });
  assert.deepStrictEqual(A.periodRange('last_week', NOW), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepStrictEqual(A.periodRange('this_month', NOW), { from: '2026-12-01', to: '2026-12-11' });
  assert.deepStrictEqual(A.periodRange('last_month', NOW), { from: '2026-11-01', to: '2026-11-30' });
  // 00:20 IST on 1 Jan is still 31 Dec in UTC: the shop's "today" is already 1 Jan, last month is December
  const newYear = new Date('2026-12-31T18:50:00Z');
  assert.deepStrictEqual(A.periodRange('today', newYear), { from: '2027-01-01', to: '2027-01-01' });
  assert.deepStrictEqual(A.periodRange('last_month', newYear), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepStrictEqual(A.periodRange('this_week', newYear), { from: '2026-12-28', to: '2027-01-01' });
  // a Sunday: the week started on Monday
  assert.deepStrictEqual(A.periodRange('this_week', new Date('2026-12-13T06:00:00Z')), { from: '2026-12-07', to: '2026-12-13' });
});

test('credit given per period (today counts 00:30 IST, deleted entries ignored)', () => {
  const t = ask('credit_given', 'today');
  assert.strictEqual(t.numbers.amount, 90);           // 50 + 40, not the deleted 9999
  assert.strictEqual(t.numbers.count, 2);
  assert.strictEqual(t.hi, 'Aaj ₹90 udhaar gaya (2 entry).');
  assert.strictEqual(t.hi_deva, 'आज ₹90 उधार गया (2 एंट्री)।');
  assert.strictEqual(t.en, 'Today you gave ₹90 on credit (2 entries).');
  assert.strictEqual(ask('credit_given', 'yesterday').numbers.amount, 80);
  assert.strictEqual(ask('credit_given', 'this_week').numbers.amount, 100 + 250 + 80 + 90);
  assert.strictEqual(ask('credit_given', 'last_week').numbers.amount, 1150);
  assert.strictEqual(ask('credit_given', 'this_month').numbers.amount, 1000 + 150 + 100 + 250 + 80 + 90);
  assert.strictEqual(ask('credit_given', 'last_month').numbers.amount, 900);
  assert.strictEqual(ask('credit_given', 'all').numbers.amount, 2570);
});

test('payments received per period', () => {
  const t = ask('payments_received', 'today');
  assert.deepStrictEqual([t.numbers.amount, t.numbers.count], [120, 1]);
  assert.strictEqual(t.en, 'Today ₹120 came in (1 payment).');
  assert.strictEqual(t.hi, 'Aaj ₹120 jama hua (1 entry).');
  assert.strictEqual(ask('payments_received', 'yesterday').numbers.amount, 100);
  assert.strictEqual(ask('payments_received', 'this_week').numbers.amount, 220);
  assert.strictEqual(ask('payments_received', 'last_week').numbers.amount, 200);
  assert.strictEqual(ask('payments_received', 'last_month').numbers.amount, 300);
});

test('nothing in the period says so plainly (hi + en)', () => {
  const empty = A.answerShopQuery({ metric: 'payments_received', period: 'today' }, { customers, entries: [] }, NOW);
  assert.strictEqual(empty.numbers.amount, 0);
  assert.strictEqual(empty.hi, 'Aaj koi paisa jama nahi hua.');
  assert.strictEqual(empty.en, 'No money came in today.');
  const none = A.answerShopQuery({ metric: 'top_due', period: 'all' }, { customers, entries: [] }, NOW);
  assert.strictEqual(none.en, 'Nobody owes anything.');
});

// balances from entries: Verma 1000-200-100 = 700, Pinky 150+100+80+50-120 = 260, Abdul 250+40 = 290, Joshi 600
test('total due is the sum of what customers owe, computed from entries', () => {
  const t = ask('total_due', 'all');
  assert.strictEqual(t.numbers.total_due, 1850);
  assert.strictEqual(t.numbers.customers, 4);
  assert.strictEqual(t.hi, 'Kul baaki ₹1,850, 4 grahakon par.');
  assert.strictEqual(t.en, 'Total due ₹1,850 from 4 customers.');
  // an advance (customer paid more than owed) is not "due" and does not reduce the total
  const adv = { customers, entries: entries.concat([e('c_joshi', 'payment', 700, '2026-12-11T13:00:00')]) };
  assert.strictEqual(A.answerShopQuery({ metric: 'total_due', period: 'all' }, adv, NOW).numbers.total_due, 1250);
});

test('top dues: biggest three balances', () => {
  const t = ask('top_due', 'all');
  assert.deepStrictEqual(t.numbers.list.map((r) => [r.name, r.balance]), [['Verma ji', 700], ['Joshi Kaka', 600], ['Abdul Bhai', 290]]);
  assert.strictEqual(t.hi, 'Sabse zyada baaki: Verma ji ₹700, Joshi Kaka ₹600, Abdul Bhai ₹290.');
  assert.strictEqual(t.en, 'Most due: Verma ji ₹700, Joshi Kaka ₹600, Abdul Bhai ₹290.');
});

test('longest unpaid: days since the last payment, or since the dues started (IST days)', () => {
  const t = ask('longest_unpaid', 'all');
  assert.deepStrictEqual(t.numbers.list.map((r) => [r.name, r.days]), [['Joshi Kaka', 36], ['Abdul Bhai', 2], ['Verma ji', 1]]);
  assert.strictEqual(t.numbers.list[0].never_paid, true);
  assert.strictEqual(t.hi, 'Sabse lambe samay se paise nahi diye: Joshi Kaka, 36 din se (₹600 baaki). Phir Abdul Bhai 2 din se, Verma ji 1 din se.');
  assert.strictEqual(t.en, 'Not paid for the longest: Joshi Kaka, 36 days (₹600 due). Then Abdul Bhai 2 days, Verma ji 1 day.');
});

test('summary for a period', () => {
  const t = ask('summary', 'today');
  assert.deepStrictEqual([t.numbers.credit, t.numbers.paid, t.numbers.count, t.numbers.total_due], [90, 120, 3, 1850]);
  assert.strictEqual(t.hi, 'Aaj ka hisaab: 3 entry. Udhaar ₹90, jama ₹120. Kul baaki ₹1,850.');
  assert.strictEqual(t.en, 'Today: 3 entries. Credit ₹90, paid ₹120. Total due ₹1,850.');
  assert.strictEqual(ask('summary', 'this_week').hi.startsWith('Is hafte ka hisaab: 7 entry.'), true);
});

test('spoken question -> parser -> answer, Roman, Devanagari and English (no keys)', () => {
  const cases = [
    ['kal kitna udhaar diya', 'Kal ₹80 udhaar gaya (1 entry).'],
    ['कल कितना पैसा आया', 'Kal ₹100 jama hua (1 entry).'],
    ['is hafte kitna paisa aaya', 'Is hafte ₹220 jama hua (2 entry).'],
    ['kul kitna baaki hai', 'Kul baaki ₹1,850, 4 grahakon par.'],
    ['सबसे ज्यादा उधार किसका है', 'Sabse zyada baaki: Verma ji ₹700, Joshi Kaka ₹600, Abdul Bhai ₹290.'],
    ['kisne sabse lambe samay se paise nahi diye', 'Sabse lambe samay se paise nahi diye: Joshi Kaka, 36 din se (₹600 baaki). Phir Abdul Bhai 2 din se, Verma ji 1 din se.']
  ];
  for (const [said, hi] of cases) {
    const r = P.parse(said, { customers });
    assert.strictEqual(r.intent, 'shop_query', said);
    assert.strictEqual(A.answerShopQuery(r.query, state, NOW).hi, hi, said);
  }
  const en = P.parse('How much money came in this week?', { customers });
  assert.strictEqual(A.answerShopQuery(en.query, state, NOW).en, 'This week ₹220 came in (2 payments).');
});

test('bad or missing query falls back safely and never throws', () => {
  assert.strictEqual(A.answerShopQuery(null, state, NOW).numbers.metric, 'summary');
  assert.strictEqual(A.answerShopQuery({ metric: 'nope', period: 'nope' }, state, NOW).numbers.period, 'today');
  assert.strictEqual(A.answerShopQuery({ metric: 'total_due' }, {}, NOW).en, 'Nobody owes anything.');
  // an entry for a customer that was removed does not crash a balance answer
  const orphan = { customers, entries: entries.concat([e('c_gone', 'credit', 500, '2026-12-11T09:00:00')]) };
  assert.strictEqual(A.answerShopQuery({ metric: 'total_due', period: 'all' }, orphan, NOW).numbers.total_due, 1850);
  assert.strictEqual(A.answerShopQuery({ metric: 'credit_given', period: 'today' }, orphan, NOW).numbers.amount, 590);
});
