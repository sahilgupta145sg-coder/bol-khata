/*
 * Bol-Khata shop answers (BACKLOG P0-5)
 * Answers shop-level questions from the shop's own entries, with no AI and no network.
 * Runs in the browser (window.BolAnswers) and in Node (tests).
 *
 *   const q = BolParser.parse('is hafte kitna paisa aaya', { customers }).query;   // { metric, period }
 *   BolAnswers.answerShopQuery(q, { customers, entries }, new Date())
 *   -> { hi: 'Is hafte ₹920 jama hua (4 entry).', hi_deva: 'इस हफ्ते ₹920 जमा हुआ (4 एंट्री)।',
 *        en: 'This week ₹920 came in (4 payments).', numbers: { amount: 920, count: 4, from, to, ... } }
 *
 * Rules (CLAUDE.md invariants 1 and 6):
 *   - balances are computed here from entries, never read from a stored balance;
 *   - days, weeks (Monday to Sunday) and months close in IST, whatever timezone the phone is in;
 *   - entries with status 'deleted' do not count.
 * Pass ALL of the shop's entries: a period total from a partial list would be wrong.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BolAnswers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IST_MS = 330 * 60000;
  const DAY_MS = 86400000;
  const METRICS = ['credit_given', 'payments_received', 'summary', 'total_due', 'top_due', 'longest_unpaid'];
  const PERIODS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'all'];

  // an instant -> its IST calendar day as 'YYYY-MM-DD'
  const dayKey = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
  // 'YYYY-MM-DD' -> a day number we can add and subtract (UTC midnight of that date, in days)
  const dayNum = (key) => Math.floor(Date.parse(key + 'T00:00:00Z') / DAY_MS);
  const keyOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
  const toMs = (t) => (t instanceof Date ? t.getTime() : typeof t === 'number' ? t : Date.parse(t));

  // the IST days [from, to] (inclusive keys) a period covers, as seen at `now`
  function periodRange(period, now) {
    const today = dayNum(dayKey(toMs(now)));
    const weekday = (new Date(today * DAY_MS).getUTCDay() + 6) % 7;   // Monday = 0
    const ymd = keyOf(today).split('-').map(Number);
    const monthStart = (y, m) => dayNum(new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10));
    switch (period) {
      case 'yesterday': return { from: keyOf(today - 1), to: keyOf(today - 1) };
      case 'this_week': return { from: keyOf(today - weekday), to: keyOf(today) };
      case 'last_week': return { from: keyOf(today - weekday - 7), to: keyOf(today - weekday - 1) };
      case 'this_month': return { from: keyOf(monthStart(ymd[0], ymd[1])), to: keyOf(today) };
      case 'last_month': {
        const start = ymd[1] === 1 ? monthStart(ymd[0] - 1, 12) : monthStart(ymd[0], ymd[1] - 1);
        return { from: keyOf(start), to: keyOf(monthStart(ymd[0], ymd[1]) - 1) };
      }
      case 'all': return { from: null, to: keyOf(today) };
      default: return { from: keyOf(today), to: keyOf(today) };
    }
  }

  const live = (entries) => (entries || []).filter((e) => e && e.status !== 'deleted' && (e.intent === 'credit' || e.intent === 'payment') && Number(e.amount) > 0 && e.created_at);
  const round2 = (n) => Math.round(n * 100) / 100;
  const rupees = (n) => (Number(n) < 0 ? '−' : '') + '₹' + Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const nameOf = (c) => (c && (c.display_name || c.english_name)) || '?';

  // every customer's balance and how long they have not paid, from their entries only
  function ledger(customers, entries, nowMs) {
    const byId = new Map((customers || []).map((c) => [c.id, { c, balance: 0, oldestOpen: null, lastPayment: null }]));
    const sorted = entries.slice().sort((a, b) => toMs(a.created_at) - toMs(b.created_at));
    for (const e of sorted) {
      const row = byId.get(e.customer_id);
      if (!row) continue;                                   // a customer that no longer exists
      const at = toMs(e.created_at);
      if (e.intent === 'credit') { row.balance += Number(e.amount); if (row.oldestOpen == null) row.oldestOpen = at; }
      else { row.balance -= Number(e.amount); row.lastPayment = at; if (row.balance <= 0.001) row.oldestOpen = null; }
    }
    const today = dayNum(dayKey(nowMs));
    return [...byId.values()].map((r) => {
      // waiting since the later of: the last payment, or when the current dues started
      const since = r.oldestOpen == null ? null : Math.max(r.oldestOpen, r.lastPayment || 0);
      return {
        id: r.c.id, name: nameOf(r.c), balance: round2(r.balance),
        days: r.balance > 0.001 && since != null ? Math.max(0, today - dayNum(dayKey(since))) : 0,
        neverPaid: r.lastPayment == null
      };
    });
  }

  const LABEL = {
    today: ['aaj', 'आज', 'today'], yesterday: ['kal', 'कल', 'yesterday'],
    this_week: ['is hafte', 'इस हफ्ते', 'this week'], last_week: ['pichle hafte', 'पिछले हफ्ते', 'last week'],
    this_month: ['is mahine', 'इस महीने', 'this month'], last_month: ['pichle mahine', 'पिछले महीने', 'last month'],
    all: ['ab tak', 'अब तक', 'so far']
  };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const daysHi = (d) => (d === 0 ? 'aaj se' : d === 1 ? '1 din se' : d + ' din se');
  const daysDeva = (d) => (d === 0 ? 'आज से' : d + ' दिन से');
  const daysEn = (d) => (d === 0 ? 'since today' : d === 1 ? '1 day' : d + ' days');

  function answerShopQuery(query, state, now) {
    const metric = query && METRICS.includes(query.metric) ? query.metric : 'summary';
    const period = query && PERIODS.includes(query.period) ? query.period : (['total_due', 'top_due', 'longest_unpaid'].includes(metric) ? 'all' : 'today');
    const nowMs = toMs(now == null ? Date.now() : now);
    const entries = live(state && state.entries);
    const customers = (state && state.customers) || [];
    const range = periodRange(period, nowMs);
    const inRange = entries.filter((e) => { const k = dayKey(toMs(e.created_at)); return (!range.from || k >= range.from) && k <= range.to; });
    const sum = (list, intent) => round2(list.filter((e) => e.intent === intent).reduce((a, e) => a + Number(e.amount), 0));
    const count = (list, intent) => list.filter((e) => e.intent === intent).length;
    const [lh, ld, le] = LABEL[period];
    const rows = ledger(customers, entries, nowMs);
    const owing = rows.filter((r) => r.balance > 0.001);
    const totalDue = round2(owing.reduce((a, r) => a + r.balance, 0));
    const base = { metric, period, from: range.from, to: range.to };

    if (metric === 'credit_given' || metric === 'payments_received') {
      const intent = metric === 'credit_given' ? 'credit' : 'payment';
      const amount = sum(inRange, intent), n = count(inRange, intent);
      const numbers = Object.assign(base, { amount, count: n });
      if (!n) {
        return intent === 'credit'
          ? { hi: `${cap(lh)} koi udhaar nahi gaya.`, hi_deva: `${ld} कोई उधार नहीं गया।`, en: `No credit given ${le}.`, numbers }
          : { hi: `${cap(lh)} koi paisa jama nahi hua.`, hi_deva: `${ld} कोई पैसा जमा नहीं हुआ।`, en: `No money came in ${le}.`, numbers };
      }
      return intent === 'credit'
        ? { hi: `${cap(lh)} ${rupees(amount)} udhaar gaya (${n} entry).`, hi_deva: `${ld} ${rupees(amount)} उधार गया (${n} एंट्री)।`,
          en: `${cap(le)} you gave ${rupees(amount)} on credit (${n} ${n === 1 ? 'entry' : 'entries'}).`, numbers }
        : { hi: `${cap(lh)} ${rupees(amount)} jama hua (${n} entry).`, hi_deva: `${ld} ${rupees(amount)} जमा हुआ (${n} एंट्री)।`,
          en: `${cap(le)} ${rupees(amount)} came in (${n} ${n === 1 ? 'payment' : 'payments'}).`, numbers };
    }

    if (metric === 'summary') {
      const credit = sum(inRange, 'credit'), paid = sum(inRange, 'payment'), n = inRange.length;
      const numbers = Object.assign(base, { credit, paid, count: n, total_due: totalDue });
      return {
        hi: `${cap(lh)} ka hisaab: ${n} entry. Udhaar ${rupees(credit)}, jama ${rupees(paid)}. Kul baaki ${rupees(totalDue)}.`,
        hi_deva: `${ld} का हिसाब: ${n} एंट्री। उधार ${rupees(credit)}, जमा ${rupees(paid)}। कुल बाकी ${rupees(totalDue)}।`,
        en: `${cap(le)}: ${n} ${n === 1 ? 'entry' : 'entries'}. Credit ${rupees(credit)}, paid ${rupees(paid)}. Total due ${rupees(totalDue)}.`,
        numbers
      };
    }

    if (metric === 'total_due') {
      const numbers = Object.assign(base, { total_due: totalDue, customers: owing.length });
      if (!owing.length) return { hi: 'Kisi ka koi baaki nahi.', hi_deva: 'किसी का कोई बाकी नहीं।', en: 'Nobody owes anything.', numbers };
      return {
        hi: `Kul baaki ${rupees(totalDue)}, ${owing.length} grahakon par.`,
        hi_deva: `कुल बाकी ${rupees(totalDue)}, ${owing.length} ग्राहकों पर।`,
        en: `Total due ${rupees(totalDue)} from ${owing.length} ${owing.length === 1 ? 'customer' : 'customers'}.`,
        numbers
      };
    }

    if (metric === 'top_due') {
      const top = owing.slice().sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name)).slice(0, 3);
      const numbers = Object.assign(base, { list: top.map((r) => ({ id: r.id, name: r.name, balance: r.balance })), total_due: totalDue });
      if (!top.length) return { hi: 'Kisi ka koi baaki nahi.', hi_deva: 'किसी का कोई बाकी नहीं।', en: 'Nobody owes anything.', numbers };
      const list = top.map((r) => `${r.name} ${rupees(r.balance)}`).join(', ');
      return { hi: `Sabse zyada baaki: ${list}.`, hi_deva: `सबसे ज़्यादा बाकी: ${list}।`, en: `Most due: ${list}.`, numbers };
    }

    // longest_unpaid: who has gone longest without paying while owing money
    const old = owing.slice().sort((a, b) => b.days - a.days || b.balance - a.balance).slice(0, 3);
    const numbers = Object.assign(base, { list: old.map((r) => ({ id: r.id, name: r.name, balance: r.balance, days: r.days, never_paid: r.neverPaid })) });
    if (!old.length) return { hi: 'Kisi ka koi baaki nahi.', hi_deva: 'किसी का कोई बाकी नहीं।', en: 'Nobody owes anything.', numbers };
    const [first, ...rest] = old;
    const more = (fmt, sep) => (rest.length ? sep + rest.map(fmt).join(', ') + '.' : '');
    return {
      hi: `Sabse lambe samay se paise nahi diye: ${first.name}, ${daysHi(first.days)} (${rupees(first.balance)} baaki).` +
        more((r) => `${r.name} ${daysHi(r.days)}`, ' Phir '),
      hi_deva: `सबसे लंबे समय से पैसे नहीं दिए: ${first.name}, ${daysDeva(first.days)} (${rupees(first.balance)} बाकी)।` +
        (rest.length ? ' फिर ' + rest.map((r) => `${r.name} ${daysDeva(r.days)}`).join(', ') + '।' : ''),
      en: `Not paid for the longest: ${first.name}, ${daysEn(first.days)} (${rupees(first.balance)} due).` +
        more((r) => `${r.name} ${daysEn(r.days)}`, ' Then '),
      numbers
    };
  }

  return { answerShopQuery, periodRange, dayKey: (t) => dayKey(toMs(t)), METRICS, PERIODS };
});
