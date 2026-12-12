// P.validateAiRead / P.decideAi (ADR 002): the AI reads first, but every rupee must trace back to
// what was spoken, every person must be known or clearly heard, and the rules' "not an entry"
// veto always wins. Recorded AI reads (fixtures), no network.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');
const customers = require('../seed.js').seedDemo().customers;

// one AI read v2 entry
const E = (ref, name, type, amount, spoken, extra) => Object.assign({ customer_ref: ref, customer_candidates: [], name_as_spoken: name, type, amount, amount_spoken: spoken, items: [] }, extra);
const read = (entries, extra) => Object.assign({ intent: 'entries', heard_unclear: false, entries, customer_name: null, phone: null, language: null, shop_name: null }, extra);
const v = (text, ai, opts) => P.validateAiRead(ai, text, customers, opts);

// --- accepted: accents, code-mix, STT-style errors -------------------------------------------
const ACCEPT = [
  // [transcript, AI read, expected [{who, intent, amount, cash?}], sure?]
  ['Barma ji ne paanch so diye', read([E('c_verma', 'Barma ji', 'payment', 500, 'paanch so')]), [['c_verma', 'payment', 500]], true],
  ['Bermaji panch sho taka dilo', read([E('c_verma', 'Bermaji', 'payment', 500, 'panch sho')]), [['c_verma', 'payment', 500]]],
  ['Pinki ko pachas udhar', read([E('c_pinky', 'Pinki', 'credit', 50, 'pachas')]), [['c_pinky', 'credit', 50]], true],
  ['पिंकी को ५० उधार', read([E('c_pinky', 'पिंकी', 'credit', 50, '५०')]), [['c_pinky', 'credit', 50]], true],
  ['पिंकी को ५० उधार', read([E('c_pinky', 'Pinky', 'credit', 50, '50')]), [['c_pinky', 'credit', 50]]],
  ['वर्मा जी ने पाँच सौ दिए', read([E('c_verma', 'वर्मा जी', 'payment', 500, 'पाँच सौ')]), [['c_verma', 'payment', 500]], true],
  ['Verma ji one fifty udhaar', read([E('c_verma', 'Verma ji', 'credit', 150, 'one fifty')]), [['c_verma', 'credit', 150]], true],
  ['haan toh woh Rakesh ka na, dhai sau, khate mein', read([E('c_rakesh', 'Rakesh', 'credit', 250, 'dhai sau')]), [['c_rakesh', 'credit', 250]]],
  ['Sunita aunty saadhe teen sau udhaar', read([E('c_sunita', 'Sunita aunty', 'credit', 350, 'saadhe teen sau')]), [['c_sunita', 'credit', 350]]],
  ['Abdul bhai ne dedh hazaar jama kiye', read([E('c_abdul', 'Abdul bhai', 'payment', 1500, 'dedh hazaar')]), [['c_abdul', 'payment', 1500]], true],
  ['Joshi kaka na shambhar rupaye udhaar', read([E('c_joshi', 'Joshi kaka', 'credit', 100, 'shambhar')]), [['c_joshi', 'credit', 100]]],
  ['Lakshmi five hundred credit, she paid two hundred', read([E('c_lakshmi', 'Lakshmi', 'credit', 500, 'five hundred'), E('c_lakshmi', 'she', 'payment', 200, 'two hundred')]),
    [['c_lakshmi', 'credit', 500], ['c_lakshmi', 'payment', 200]]],
  // purchase split: cash 200 + rest 300 of a spoken 500
  ['Pinky ne 500 ka saman liya, 200 diye', read([E('c_pinky', 'Pinky', 'cash_for_goods', 200, '200'), E('c_pinky', null, 'credit', 300, null)]),
    [['c_pinky', 'cash', 200], ['c_pinky', 'credit', 300]]],
  // "200 diye aur 200 udhaar" = one purchase of 400 (invariant 3)
  ['Verma ji ne 200 diye aur 200 udhaar', read([E('c_verma', 'Verma ji', 'cash_for_goods', 200, '200'), E('c_verma', null, 'credit', 200, '200')]),
    [['c_verma', 'cash', 200], ['c_verma', 'credit', 200]]],
  ['Verma ji ne purane hisaab ke 500 diye aur 200 udhaar', read([E('c_verma', 'Verma ji', 'payment', 500, '500'), E('c_verma', null, 'credit', 200, '200')]),
    [['c_verma', 'payment', 500], ['c_verma', 'credit', 200]]],
  // half of a spoken amount
  ['Mohan ne 400 mein se aadha diya', read([E('c_mohan', 'Mohan', 'payment', 200, null)]), [['c_mohan', 'payment', 200]]],
  // v1 shape (today's /api/parse) still validates
  ['Rakesh ne 300 diye', { intent: 'entries', customer_name: 'Rakesh', entries: [{ customer_name: 'Rakesh', type: 'payment', amount: 300, items: [] }] }, [['c_rakesh', 'payment', 300]]],
  // alias
  ['Bunty ka 120 likh do', read([E('c_rakesh', 'Bunty', 'credit', 120, '120')]), [['c_rakesh', 'credit', 120]], true],
  // "likh do" is not 2; a stray honorific before the name
  ['Sarma ji Mohan ka teen sau likh do', read([E('c_mohan', 'Mohan', 'credit', 300, 'teen sau')]), [['c_mohan', 'credit', 300]], true]
];

for (const [text, ai, want, sure] of ACCEPT) {
  test('accepts: ' + text + ' -> ' + want.map((w) => w.join(' ')).join(' + '), () => {
    const r = v(text, ai);
    assert.strictEqual(r.ok, true, 'rejected: ' + r.reasons.join(','));
    assert.strictEqual(r.tx.length, want.length);
    want.forEach(([who, kind, amount], i) => {
      const x = r.tx[i];
      assert.strictEqual(x.customer && x.customer.id, who);
      assert.strictEqual(x.amount, amount);
      if (kind === 'cash') assert.strictEqual(x.cashForPurchase, true);
      else { assert.strictEqual(x.intent, kind); assert.strictEqual(x.cashForPurchase, false); }
    });
    if (sure) assert.strictEqual(r.sure, true, 'expected sure');
  });
}

// --- rejected: money or names nobody said -------------------------------------------------------
const REJECT = [
  ['Verma ji ne 500 diye', read([E('c_verma', 'Verma ji', 'payment', 700, '500')]), 'amount_not_spoken:700'],
  ['Verma ji ne 500 diye', read([E('c_verma', 'Verma ji', 'payment', 1000, '500')]), 'amount_not_spoken:1000'],   // no doubling
  ['Pinky ko udhaar likh do', read([E('c_pinky', 'Pinky', 'credit', 100, null)]), 'amount_not_spoken:100'],
  ['Pinky 50 udhaar', read([E('c_pinky', 'Pinky', 'credit', -50, '50')]), 'bad_amount'],
  ['Pinky 50 udhaar', read([E('c_pinky', 'Pinky', 'credit', 'fifty', '50')]), 'bad_amount'],
  ['Pinky 50 udhaar', read([E('c_xx', 'Pinky', 'credit', 50, '50')]), 'unknown_ref:c_xx'],
  ['Pinky 50 udhaar', read([E('c_verma', 'Pinky', 'credit', 50, '50')]), 'ref_mismatch:c_verma'],
  ['Pinky 50 udhaar', read([E('c_verma', 'Verma ji', 'credit', 50, '50')]), 'name_not_heard:Verma ji'],
  ['Pinky 50 udhaar', read([E(null, 'Raju', 'credit', 50, '50')]), 'name_not_heard:Raju'],
  ['50 udhaar likho', read([E('c_verma', null, 'credit', 50, '50')]), 'name_not_heard:c_verma'],
  ['Pinky 50 udhaar', read([E('c_pinky', 'Pinky', 'gift', 50, '50')]), 'bad_type:gift'],
  // goods total nobody said: cash 300 (500 - 200) + credit 500 = 800, only 200 and 500 spoken
  ['Pinky ne 200 diye, 500 udhaar', read([E('c_pinky', 'Pinky', 'cash_for_goods', 300, null), E('c_pinky', null, 'credit', 500, '500')]), 'total_not_spoken:800'],
  ['Pinky 50 udhaar', read([]), 'no_entries'],
  ['Pinky 50 udhaar', null, 'no_read']
];
for (const [text, ai, reason] of REJECT) {
  test('rejects: ' + text + ' (' + reason + ')', () => {
    const r = v(text, ai);
    assert.strictEqual(r.ok, false);
    assert.ok(r.reasons.includes(reason), 'reasons: ' + r.reasons.join(','));
  });
}

// --- the rules' veto wins (invariant 4) --------------------------------------------------------
const VETO = [
  ['Verma ji ne 500 nahi diye', 'negated'],
  ['Pinky kal 200 degi', 'future'],
  ['वर्मा जी ने ५०० नहीं दिए', 'negated'],
  ['Pinky ka udhaar kitna hai, 95 na?', 'question']
];
for (const [text, why] of VETO) {
  test('rules veto wins: ' + text, () => {
    const ai = read([E(text.startsWith('Pinky') ? 'c_pinky' : 'c_verma', text.startsWith('Pinky') ? 'Pinky' : text.startsWith('व') ? 'वर्मा जी' : 'Verma ji', 'payment', text.includes('95') ? 95 : text.includes('200') ? 200 : 500, null)]);
    const r = v(text, ai);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.notEntry, why);
    assert.strictEqual(r.offerEntry, true);
    const d = P.decideAi(P.parse(text, { customers }), [ai], text, customers, { mode: 'ai_first' });
    assert.strictEqual(d.pick, 'rules');
    assert.strictEqual(d.autoSave, false);
    assert.strictEqual(d.aiNote, 'not_entry');
  });
}

// --- names ---------------------------------------------------------------------------------------
test('new name that was heard -> new-customer card, never sure', () => {
  const r = v('Salim bhai 400 udhaar', read([E(null, 'Salim bhai', 'credit', 400, '400')]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].newName, 'Salim bhai');
  assert.strictEqual(r.tx[0].flags.newCustomer, true);
  assert.strictEqual(r.sure, false);
});
test('two candidates -> choose card', () => {
  const r = v('Sharma ji 200 udhaar', read([E(null, 'Sharma ji', 'credit', 200, '200', { customer_candidates: ['c_rakesh', 'c_mohan'] })]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].flags.ambiguous, true);
  assert.deepStrictEqual(r.tx[0].candidates.map((c) => c.id), ['c_rakesh', 'c_mohan']);
  assert.strictEqual(r.sure, false);
});
test('AI picks the wrong person for a clearly heard name -> refused', () => {
  const r = v('Mohan Sharma 200 udhaar', read([E('c_rakesh', 'Mohan Sharma', 'credit', 200, '200')]));
  assert.strictEqual(r.ok, false);
  assert.ok(r.reasons.includes('ref_mismatch:c_rakesh'));
});
test('AI picks a close-but-worse person while a better one exists -> choose card', () => {
  const list = [{ id: 'c_a', display_name: 'Verma ji' }, { id: 'c_b', display_name: 'Barma' }];
  const r = P.validateAiRead(read([E('c_a', 'Barma', 'credit', 200, '200')]), 'Barma 200 udhaar', list);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].flags.ambiguous, true);
  assert.strictEqual(r.sure, false);
});
test('pronoun with no person anywhere is refused', () => {
  const r = P.validateAiRead(read([E(null, 'usne', 'payment', 300, '300')]), 'usne 300 diye', customers, { rules: { intent: 'payment', flags: {} } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.reasons.includes('no_customer'));
});
test('pronoun resolves to the open card', () => {
  const r = v('usne 300 aur diye', read([E(null, 'usne', 'payment', 300, '300')]), { previous: { id: 'c_pinky', name: 'Pinky' } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].customer.id, 'c_pinky');
});

// --- literal amounts ------------------------------------------------------------------------------
test('amount_spoken that is not in the sentence -> valid but not literal, not sure', () => {
  const r = v('Pinky ne 200 aur 300 diye', read([E('c_pinky', 'Pinky', 'payment', 500, 'paanch sau')]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].literal, false);
  assert.strictEqual(r.sure, false);
});
test('heard_unclear is never sure', () => {
  const r = v('Pinky 50 udhaar', read([E('c_pinky', 'Pinky', 'credit', 50, '50')], { heard_unclear: true }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.sure, false);
});
test('unknown item refs are dropped, money stays', () => {
  const r = v('Pinky cheeni 90 udhaar', read([E('c_pinky', 'Pinky', 'credit', 90, '90', { items: [{ item_ref: 's_nope', name_as_spoken: 'cheeni', qty: null, unit: null }] })]), { items: [{ id: 's_01' }] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tx[0].items[0].item_ref, null);
  assert.strictEqual(r.tx[0].items[0].name, 'cheeni');
});
test('non-entry intents pass through for the caller', () => {
  const r = v('Kisne sabse zyada udhaar liya?', read([], { intent: 'top_dues' }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.intent, 'top_dues');
  assert.strictEqual(r.tx.length, 0);
});

// --- decision policy (ADR 002 §4.4) ------------------------------------------------------------
const decide = (text, reads, mode) => P.decideAi(P.parse(text, { customers }), reads, text, customers, { mode });

test('no AI read -> rules, as today', () => {
  const d = decide('Pinky 50 udhaar', [], 'ai_first');
  assert.strictEqual(d.pick, 'rules');
  assert.strictEqual(d.autoSave, true);
});
test('agree -> rules, auto-save allowed when the rules are confident', () => {
  const d = decide('Pinky 50 udhaar', [read([E('c_pinky', 'Pinky', 'credit', 50, '50')])], 'ai_first');
  assert.strictEqual(d.aiNote, 'agree');
  assert.strictEqual(d.autoSave, true);
});
test('ai_first: one valid read beats unsure rules (accent) -> AI card, no auto-save', () => {
  const d = decide('Barma ji ne paanch so diye', [read([E('c_verma', 'Barma ji', 'payment', 500, 'paanch so')])], 'ai_first');
  assert.strictEqual(d.pick, 'ai');
  assert.strictEqual(d.aiNote, 'ai');
  assert.strictEqual(d.autoSave, false);
  assert.strictEqual(d.result.customer.id, 'c_verma');
  assert.strictEqual(d.result.amount, 500);
  assert.ok(d.result.confidence < 0.85);
});
test('assist: one disagreeing read -> rules unsure, asks for a second read', () => {
  const d = decide('Barma ji ne paanch so diye', [read([E('c_verma', 'Barma ji', 'payment', 500, 'paanch so')])], 'assist');
  assert.strictEqual(d.pick, 'rules');
  assert.strictEqual(d.aiNote, 'unsure');
  assert.strictEqual(d.needSecondRead, true);
  assert.strictEqual(d.autoSave, false);
});
test('two agreeing reads -> fixed card, no auto-save', () => {
  const a = read([E('c_verma', 'Barma ji', 'payment', 500, 'paanch so')]);
  const d = decide('Barma ji ne paanch so diye', [a, a], 'assist');
  assert.strictEqual(d.aiNote, 'fixed');
  assert.strictEqual(d.autoSave, false);
});
test('confident rules vs different AI -> unsure, never auto-save', () => {
  const d = decide('Pinky 50 udhaar', [read([E('c_pinky', 'Pinky', 'payment', 50, '50')])], 'ai_first');
  assert.strictEqual(d.aiNote, 'unsure');
  assert.strictEqual(d.autoSave, false);
  assert.strictEqual(d.needSecondRead, true);
  assert.ok(d.result.confidence <= 0.8);
});
test('invented amount -> rules answer, reason kept', () => {
  const d = decide('Barma ji ne paanch so diye', [read([E('c_verma', 'Barma ji', 'payment', 5000, 'paanch so')])], 'ai_first');
  assert.strictEqual(d.pick, 'rules');
  assert.ok(d.reasons.includes('amount_not_spoken:5000'));
});
test('new customer from AI in ai_first -> card, not auto-save', () => {
  const d = decide('Salim bhai 400 udhaar', [read([E(null, 'Salim bhai', 'credit', 400, '400')])], 'ai_first');
  assert.strictEqual(d.autoSave, false);
});
test('purchase split from AI becomes a multi card with the total', () => {
  const d = decide('Pinki ne paanch sau ka samaan liya do sau diye', [read([E('c_pinky', 'Pinki', 'cash_for_goods', 200, 'do sau'), E('c_pinky', null, 'credit', 300, null)])], 'ai_first');
  assert.strictEqual(d.autoSave, false);
  if (d.pick === 'ai') { assert.strictEqual(d.result.intent, 'multi'); assert.strictEqual(d.result.purchaseTotal, 500); }
});
test('AI command the rules missed (rules found no entry)', () => {
  const d = decide('bhai zara angrezi mein samjhao', [read([], { intent: 'set_language', language: 'en' })], 'ai_first');
  assert.strictEqual(d.pick, 'ai');
  assert.deepStrictEqual(d.result.command, { cmd: 'set_language', language: 'en' });
  assert.strictEqual(d.autoSave, false);
});

test('caution from the rules ("500 diye, baaki kal denge") is never auto-saved even when the AI agrees', () => {
  const text = 'Pinky ne 500 diye, baaki kal degi';
  const rules = P.parse(text, { customers });
  const d = P.decideAi(rules, [read([E('c_pinky', 'Pinky', 'payment', 500, '500')])], text, customers, { mode: 'ai_first' });
  assert.strictEqual(d.autoSave, false);
});

// review fixes: an unclear or "not an entry" AI read never lets confident rules auto-save
test('AI agrees but heard_unclear -> no auto-save', () => {
  const d = decide('Pinky 50 udhaar', [read([E('c_pinky', 'Pinky', 'credit', 50, '50')], { heard_unclear: true })], 'ai_first');
  assert.strictEqual(d.aiNote, 'agree');
  assert.strictEqual(d.autoSave, false);
});
for (const intent of ['unknown', 'question']) {
  test('AI says not an entry (' + intent + ') while rules would auto-save -> card, no auto-save', () => {
    for (const mode of ['ai_first', 'assist']) {
      const d = decide('Pinky 50 udhaar', [read([], { intent })], mode);
      assert.strictEqual(d.autoSave, false, mode);
      assert.strictEqual(d.aiNote, 'unsure', mode);
      assert.ok(d.result.confidence < 0.85, mode);
    }
  });
}
test('AI non-entry read does not disturb a balance question', () => {
  const d = decide('How much does Abdul owe', [read([], { intent: 'balance_query' })], 'ai_first');
  assert.strictEqual(d.result.intent, 'balance_query');
  assert.strictEqual(d.result.customer.id, 'c_abdul');
});
