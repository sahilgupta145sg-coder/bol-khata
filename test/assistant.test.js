// Shop assistant (ADR 005) end to end with a fake provider: the server builds the snapshot, asks the
// "model" (a script here), checks the plan and carries out actions through its own routes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server.js');
const { createStorage } = require('../storage.js');
const A = require('../server/assistant.js');

const K = 'assisttest0000000001';

// fake Sarvam chat: plan = fn(utterance, { snapshot, messages, body }) ; records every request body
function fakeProvider(fn, { delayMs = 0, usage = { prompt_tokens: 4000, completion_tokens: 300 } } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const last = body.messages[body.messages.length - 1].content;
    const utter = (last.match(/UTTERANCE: ([\s\S]*)$/) || [])[1] || '';
    const snapshot = JSON.parse((last.match(/SHOP SNAPSHOT: (\{[\s\S]*\})\n\nUTTERANCE/) || [])[1] || '{}');
    if (delayMs) await new Promise((r, rej) => { const t = setTimeout(r, delayMs); init.signal && init.signal.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); }); });
    const plan = fn(utter.trim(), { snapshot, messages: body.messages, body });
    return new Response(JSON.stringify({ choices: [{ message: { content: '<think>reasoning…</think>' + JSON.stringify(plan) } }], usage }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  f.calls = calls;
  return f;
}

async function start(fn, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-assist-'));
  const storage = createStorage({ driver: 'json', dataDir: dir });
  const assistantFetch = fn ? fakeProvider(fn, opts.provider) : undefined;
  const app = createApp(Object.assign({ storage, audioDir: path.join(dir, 'audio'), keys: { sarvam: opts.noKey ? '' : 'fake-key' }, assistantFetch, limits: Object.assign({ aiIpShare: 1 }, opts.limits) }, opts.app));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Khata': K }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* */ }
    return { status: r.status, json, text };
  };
  await call('POST', '/api/reset', { confirm: 'yes', name: 'Gupta Kirana', demo: true });
  const say = (text, lang) => call('POST', '/api/assistant', { text, lang });
  const bal = async (name) => (await call('GET', '/api/state')).json.customers.find((c) => c.display_name === name || c.id === name);
  return { app, call, say, bal, fake: assistantFetch, close: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const sale = (customer, total, paid, credit, spoken, items) => ({ type: 'ledger.sale', customer, total, paid, credit, items: items || [], spoken });

test('Uma: "600 की ब्रेड उमा जी को… 300 मिले 300 उधार" -> new customer waits for one tap, then ₹300 udhaar', async () => {
  const s = await start(() => ({ say: 'उमा जी: ₹600 की ब्रेड, ₹300 मिले, ₹300 उधार।', ask: null,
    actions: [sale({ id: null, new_name: 'उमा जी' }, 600, 300, 300, '600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार', [{ name: 'ब्रेड', qty: null, unit: null, price: 600 }])] }));
  try {
    const r = await s.say('600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार');
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.fallback, null);
    assert.match(r.json.say, /उमा/);
    const a = r.json.actions[0];
    assert.strictEqual(a.status, 'confirm');
    assert.deepStrictEqual(a.reasons, ['new_customer']);
    assert.deepStrictEqual([a.total, a.paid, a.credit], [600, 300, 300]);
    assert.ok(r.json.token);
    assert.strictEqual(await s.bal('उमा जी'), undefined, 'nothing saved before the tap');
    const c = await s.call('POST', '/api/assistant/confirm', { token: r.json.token, accept: [0] });
    assert.strictEqual(c.status, 200, c.text);
    assert.strictEqual(c.json.actions[0].done, true, c.text);
    assert.strictEqual((await s.bal('उमा जी')).balance, 300, 'only the udhaar part is in the khata');
    assert.strictEqual((await s.call('POST', '/api/assistant/confirm', { token: r.json.token, accept: [0] })).status, 404, 'a token is used once');
    // the provider was asked with reasoning on and a strict schema
    const body = s.fake.calls[0];
    assert.strictEqual(body.reasoning_effort, 'medium');
    assert.strictEqual(body.response_format.type, 'json_schema');
  } finally { await s.close(); }
});

test('Uma already a customer: the same sentence saves at once (auto)', async () => {
  const s = await start((u, { snapshot }) => {
    const uma = snapshot.customers.find((c) => c.name === 'उमा जी');
    return { say: 'ठीक है', ask: null, actions: [sale({ id: uma.id, new_name: null }, 600, 300, 300, '300 मिले और 300 उधार')] };
  });
  try {
    await s.call('POST', '/api/customers', { display_name: 'उमा जी' });
    const r = await s.say('600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार');
    assert.strictEqual(r.json.actions[0].status, 'auto'); assert.strictEqual(r.json.actions[0].done, true, r.text);
    assert.strictEqual(r.json.token, null);
    assert.strictEqual((await s.bal('उमा जी')).balance, 300);
    assert.strictEqual(r.json.state.entries_partial, true);
  } finally { await s.close(); }
});

test('Verma "rest": 1000 ka saman, 400 diye, rest khate mein -> ₹600 udhaar (a difference of spoken amounts)', async () => {
  const s = await start(() => ({ say: 'Verma ji: ₹600 udhaar.', ask: null, actions: [sale({ id: 'c_verma', new_name: null }, 1000, 400, 600, '1000 ka saman liya, 400 diye, rest khate mein')] }));
  try {
    const before = (await s.bal('c_verma')).balance;
    const r = await s.say('Verma ji ne 1000 ka saman liya, 400 diye, rest khate mein');
    assert.strictEqual(r.json.actions[0].status, 'auto'); assert.strictEqual(r.json.actions[0].done, true, r.text);
    assert.strictEqual((await s.bal('c_verma')).balance, before + 600);
    const again = await s.say('Verma ji ne 1000 ka saman liya, 400 diye, rest khate mein');
    assert.strictEqual((await s.bal('c_verma')).balance, before + 1200, 'a second utterance is a second sale (new run id)');
    assert.ok(again.json.actions[0].result.entry_id !== r.json.actions[0].result.entry_id);
  } finally { await s.close(); }
});

test('an amount nobody said is never saved without a tap', async () => {
  const s = await start(() => ({ say: 'x', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 750, 0, 750, 'Pinky udhaar')] }));
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.say('Pinky 50 udhaar');
    assert.strictEqual(r.json.actions[0].status, 'confirm');
    assert.match(r.json.actions[0].reasons.join(','), /amount_not_spoken:750/);
    assert.strictEqual((await s.bal('c_pinky')).balance, before);
    // the owner corrects it on the card (✎) and taps ✓: his own number is saved
    const c = await s.call('POST', '/api/assistant/confirm', { token: r.json.token, accept: [0], edits: { 0: { credit: 50 } } });
    assert.strictEqual(c.json.actions[0].done, true, c.text);
    assert.strictEqual((await s.bal('c_pinky')).balance, before + 50);
  } finally { await s.close(); }
});

test('negated amount: "Verma ji ne 500 nahi diye" never becomes a payment, even if the AI says so', async () => {
  const s = await start(() => ({ say: 'Theek hai.', ask: null, actions: [{ type: 'ledger.payment', customer: { id: 'c_verma', new_name: null }, amount: 500, mode: null, spoken: '500 nahi diye' }] }));
  try {
    const before = (await s.bal('c_verma')).balance;
    const r = await s.say('Verma ji ne 500 nahi diye, kal denge bole');
    assert.deepStrictEqual(r.json.actions, [], 'a refused action is not offered on the card');
    assert.match(r.json.rejected[0].reasons[0], /^not_entry/);
    assert.strictEqual(r.json.token, null);
    assert.strictEqual((await s.bal('c_verma')).balance, before);
  } finally { await s.close(); }
});

test('English: "Pinky took bread for 200, paid 50, rest on credit" -> ₹150 udhaar', async () => {
  const s = await start(() => ({ say: 'Pinky: ₹150 on credit.', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 200, 50, 150, 'took bread for 200, paid 50, rest on credit', [{ name: 'bread', qty: null, unit: null, price: null }])] }));
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.say('Pinky took bread for 200, paid 50, rest on credit', 'en');
    assert.strictEqual(r.json.actions[0].status, 'auto'); assert.strictEqual(r.json.actions[0].done, true, r.text);
    assert.strictEqual((await s.bal('c_pinky')).balance, before + 150);
  } finally { await s.close(); }
});

test('Marathi: "पिंकीला पाचशे रुपये उधार" and Marathi digits (५००) are traced, then wait for one tap', async () => {
  const s = await start((u) => ({ say: 'पिंकी: ₹500 उधार.', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 500, 0, 500, u)] }));
  try {
    const before = (await s.bal('c_pinky')).balance;
    for (const u of ['पिंकीला पाचशे रुपये उधार दिले', 'पिंकीला ५०० रुपये उधार दिले']) {
      const r = await s.say(u, 'mr');
      assert.strictEqual(r.json.actions[0].status, 'confirm', u);
      assert.deepStrictEqual(r.json.actions[0].reasons, ['language_unchecked'], u + ': the amount itself was heard');
      assert.strictEqual((await s.call('POST', '/api/assistant/confirm', { plan_id: r.json.plan_id, action_ids: ['a0'] })).status, 200);
    }
    assert.strictEqual((await s.bal('c_pinky')).balance, before + 1000);
  } finally { await s.close(); }
  assert.deepStrictEqual(A.regionalNumbers('ஐநூறு ரூபாய்'), [500]);
  assert.deepStrictEqual(A.regionalNumbers('পাঁচশো টাকা'), [500]);
  assert.deepStrictEqual(A.regionalNumbers('બે હજાર'), [2000]);
  assert.ok(A.spokenNumbers('૫૦૦ રૂપિયા').includes(500));
});

async function stockOn(s) { assert.strictEqual((await s.call('PUT', '/api/stock/settings', { enabled: true })).status, 200); }

test('multi-item stock in: "10 kilo cheeni aur 5 litre tel aaya" -> both items in stock; the ledger untouched', async () => {
  const s = await start((u, { snapshot }) => ({ say: 'Stock: cheeni +10 kg, tel +5 l.', ask: null,
    actions: [{ type: 'stock.in', items: [{ name: 'cheeni', item_id: null, qty: 10, unit: 'kg', price: 42 }, { name: 'tel', item_id: null, qty: 5, unit: 'l', price: null }], spoken: u }] }));
  try {
    await stockOn(s);
    const ledgerBefore = JSON.stringify((await s.call('GET', '/api/state')).json.customers);
    const r = await s.say('10 kilo cheeni aur 5 litre tel aaya, cheeni 42 rupaye kilo');
    assert.strictEqual(r.json.actions[0].status, 'auto'); assert.strictEqual(r.json.actions[0].done, true, r.text);
    const st = (await s.call('GET', '/api/stock')).json;
    const cheeni = st.items.find((i) => i.name === 'cheeni'), tel = st.items.find((i) => i.name === 'tel');
    assert.strictEqual(cheeni.on_hand_base, 10000);
    assert.strictEqual(tel.on_hand_base, 5000);
    assert.strictEqual(JSON.stringify((await s.call('GET', '/api/state')).json.customers), ledgerBefore, 'stock never writes the ledger');
  } finally { await s.close(); }
});

test('a credit sale with items moves stock out, linked to the ledger entry; a stock question is answered without writes', async () => {
  let turn = 0;
  const s = await start((u, { snapshot }) => {
    turn++;
    if (turn === 1) return { say: 'ok', ask: null, actions: [{ type: 'stock.in', items: [{ name: 'cheeni', item_id: null, qty: 10, unit: 'kg', price: null }], spoken: u }] };
    if (turn === 2) return { say: 'ok', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 90, 0, 90, u, [{ name: 'cheeni', qty: 2, unit: 'kg', price: null }])] };
    const it = snapshot.stock.find((i) => i.name === 'cheeni');
    return { say: 'Cheeni ' + it.on_hand + ' bachi hai.', ask: null, actions: [{ type: 'answer', text: 'Cheeni ' + it.on_hand + ' bachi hai.', spoken: u }] };
  });
  try {
    await stockOn(s);
    await s.say('10 kilo cheeni aayi');
    const r = await s.say('Pinky ne 2 kilo cheeni li 90 rupaye udhaar');
    const res = r.json.actions[0].result;
    assert.ok(res.entry_id && res.stock && res.stock.length === 1, r.text);
    const st = (await s.call('GET', '/api/stock')).json;
    assert.strictEqual(st.items.find((i) => i.name === 'cheeni').on_hand_base, 8000);
    const q = await s.say('cheeni kitni bachi hai?');
    assert.strictEqual(q.json.actions[0].type, 'answer');
    assert.strictEqual(q.json.actions[0].done, true);
    assert.match(q.json.say, /8 kg/);
    // deleting the ledger entry stops the linked sale counting (stock reads the ledger)
    await s.call('DELETE', '/api/entries/' + res.entry_id);
    assert.strictEqual((await s.call('GET', '/api/stock')).json.items.find((i) => i.name === 'cheeni').on_hand_base, 10000);
  } finally { await s.close(); }
});

test('supplier order: asks what to order, remembers the turn, asks for the number, then gives a WhatsApp order', async () => {
  const s = await start((u, { messages }) => {
    if (/order bhejo/.test(u)) return { say: 'Order bana deta hoon.', ask: 'Kya-kya mangwana hai?', actions: [] };
    if (/number/.test(u)) return { say: 'Supplier saved.', ask: null, actions: [{ type: 'supplier.set', name: 'Ramesh Traders', phone: '9876543210', spoken: u }] };
    // the follow-up only makes sense with the previous turn in the conversation
    assert.ok(messages.some((m) => m.role === 'assistant' && /mangwana/.test(m.content)), 'previous turn sent');
    return { say: 'Order ready.', ask: null, actions: [{ type: 'supplier.order', items: [{ name: 'cheeni', qty: 10, unit: 'kg' }, { name: 'tel', qty: 2, unit: 'l' }], spoken: u }] };
  });
  try {
    const a = await s.say('supplier ko order bhejo');
    assert.strictEqual(a.json.ask, 'Kya-kya mangwana hai?');
    assert.deepStrictEqual(a.json.actions, []);
    const b = await s.say('10 kilo cheeni aur 2 litre tel');
    assert.strictEqual(b.json.actions[0].done, false);
    assert.strictEqual(b.json.actions[0].needs, 'supplier_phone');
    assert.strictEqual(b.json.actions[0].whatsapp.phone, null);
    assert.match(b.json.ask, /नंबर/);
    assert.match(b.json.actions[0].result.order.text, /cheeni 10 kg/);
    const c = await s.say('supplier ka number 9876543210 hai, Ramesh Traders');
    assert.strictEqual(c.json.actions[0].done, true, c.text);
    const d = await s.say('10 kilo cheeni aur 2 litre tel');
    const o = d.json.actions[0].result.order;
    assert.strictEqual(d.json.actions[0].done, true);
    assert.deepStrictEqual([d.json.actions[0].whatsapp.phone, /cheeni 10 kg/.test(d.json.actions[0].whatsapp.text)], ['9876543210', true]);
    assert.match(o.whatsapp_url, /^https:\/\/wa\.me\/919876543210\?text=/);
    assert.match(decodeURIComponent(o.whatsapp_url), /Ramesh Traders/);
    // the snapshot tells the model a supplier number exists, never the number itself
    const msgs = s.fake.calls[s.fake.calls.length - 1].messages;
    const snap = msgs[msgs.length - 1].content.match(/SHOP SNAPSHOT: (\{[\s\S]*\})\n\nUTTERANCE/)[1];
    assert.match(snap, /"supplier":\{"name":"Ramesh Traders","phone":true\}/);
    assert.doesNotMatch(snap, /9876543210/);
  } finally { await s.close(); }
});

test('reminder.customer: a 30-day statement with dated lines, total due, WhatsApp + UPI links', async () => {
  const s = await start((u) => ({ say: 'Reminder ready.', ask: null, actions: [{ type: 'reminder.customer', customer_id: 'c_rakesh', statement_days: 30, spoken: u }] }));
  try {
    await s.call('POST', '/api/shop', { upi_id: 'gupta@upi' });
    const r = await s.say('Rakesh ko yaad dilao');
    const st = r.json.actions[0].result.statement;
    assert.strictEqual(r.json.actions[0].done, true);
    const due = (await s.bal('c_rakesh')).balance;
    assert.strictEqual(st.due, due);
    assert.match(st.text, /नमस्ते Rakesh Sharma/);
    assert.match(st.text, new RegExp('कुल बाकी: ₹' + due));
    assert.match(st.text, /\d{1,2} [A-Z][a-z]{2} — (उधार|जमा) ₹\d+/);
    assert.match(st.texts.en, /Total due/);
    const phone = (await s.bal('c_rakesh')).phone;
    assert.ok(st.whatsapp_url.startsWith('https://wa.me/91' + phone.slice(-10) + '?text='), st.whatsapp_url.slice(0, 40));
    const shopName = (await s.call('GET', '/api/state')).json.shop.name;
    assert.ok(st.upi_url.startsWith('upi://pay?pa=gupta%40upi&pn=' + encodeURIComponent(shopName) + '&am=' + due + '&cu=INR'), st.upi_url);
  } finally { await s.close(); }
});

test('statement builder: opening balance, window, languages', () => {
  const now = Date.parse('2026-12-12T08:00:00Z');
  const c = { id: 'c1', display_name: 'Pinky', phone: null };
  const e = (id, days, intent, amount) => ({ id, customer_id: 'c1', intent, amount, status: 'saved', created_at: new Date(now - days * 86400000).toISOString() });
  const st = A.buildStatement({ customer: c, entries: [e('a', 60, 'credit', 100), e('b', 5, 'credit', 50), e('c', 2, 'payment', 30)], shop: { name: 'S' }, lang: 'mr', now });
  assert.strictEqual(st.due, 120);
  assert.strictEqual(st.lang, 'mr');
  assert.match(st.text, /आधीची बाकी: ₹100/);
  assert.match(st.text, /एकूण बाकी: ₹120/);
  assert.strictEqual(st.entries, 2);
  assert.strictEqual(st.upi_url, null, 'no UPI id saved: no link');
  assert.match(st.whatsapp_url, /^https:\/\/wa\.me\/\?text=/);
  for (const L of ['ta', 'bn', 'gu']) assert.match(A.buildStatement({ customer: c, entries: [], shop: {}, lang: L, now }).text, /[^\x00-\x7F]/);
});

test('fallbacks: no key, over budget, quota, timeout -> {fallback:"rules"} so the phone uses the rules', async () => {
  const s = await start(null, { noKey: true });
  try { assert.deepStrictEqual((await s.say('Pinky 50 udhaar')).json, { fallback: 'rules', reason: 'no_key' }); } finally { await s.close(); }
  const b = await start(() => ({ say: 'x', ask: null, actions: [] }), { limits: { budgetInr: 0 } });
  try {
    const r = await b.say('Pinky 50 udhaar');
    assert.strictEqual(r.json.fallback, 'rules');
    assert.strictEqual(r.json.reason, 'budget');
    assert.ok(r.json.message_hi && r.json.message_en);
    assert.strictEqual(b.fake.calls.length, 0);
  } finally { await b.close(); }
  const q = await start(() => ({ say: 'x', ask: null, actions: [] }), { limits: { aiPerDay: 1 } });
  try {
    assert.strictEqual((await q.say('a')).json.fallback, null);
    assert.strictEqual((await q.say('b')).json.reason, 'quota');
  } finally { await q.close(); }
  const t = await start(() => ({ say: 'late', ask: null, actions: [] }), { provider: { delayMs: 800 }, app: { assistantMs: 200 } });
  try {
    const r = await t.say('Pinky 50 udhaar');
    assert.deepStrictEqual(r.json, { fallback: 'rules', reason: 'timeout' });
  } finally { await t.close(); }
});

test('snapshot stays ≤ ~6 KB for a big shop and marks what was trimmed; validatePlan rejects unknown types', () => {
  const now = Date.parse('2026-12-12T08:00:00Z');
  const customers = Array.from({ length: 400 }, (_, i) => ({ id: 'c' + i, display_name: 'Customer number ' + i, english_name: 'Customer ' + i, aliases: ['alias ' + i], balance: i * 10, due_days: i % 30, phone: '98765' + String(i).padStart(5, '0') }));
  const entries = Array.from({ length: 3000 }, (_, i) => ({ id: 'e' + i, customer_id: 'c' + (i % 400), intent: i % 3 ? 'credit' : 'payment', amount: 10 + i, items: [{ name: 'cheeni' }], status: 'saved', created_at: new Date(now - (i % 30) * 86400000).toISOString() }));
  const snap = A.buildSnapshot({ shop: { name: 'Big', language: 'hi', upi_id: 'x@upi' }, customers, entries, now });
  assert.ok(Buffer.byteLength(JSON.stringify(snap)) <= 6000, 'size ' + Buffer.byteLength(JSON.stringify(snap)));
  assert.ok(snap.trimmed && snap.trimmed.entries_last_30d);
  assert.doesNotMatch(JSON.stringify(snap), /98765/, 'no phone numbers in the snapshot');
  assert.strictEqual(snap.shop.today_ist, '2026-12-12');
  const v = A.validatePlan({ say: 'x', actions: [{ type: 'shell.exec', spoken: 'x' }] }, { utterance: 'x', customers: [], entries: [] });
  assert.strictEqual(v.actions[0].status, 'rejected');
});

test('memory keeps the last 6 turns for 15 minutes', () => {
  let t = 0;
  const m = A.createMemory({ now: () => t });
  for (let i = 0; i < 8; i++) m.add('k', 'u' + i, 'a' + i);
  assert.deepStrictEqual(m.get('k').map((x) => x.user), ['u2', 'u3', 'u4', 'u5', 'u6', 'u7']);
  t += 16 * 60000;
  assert.deepStrictEqual(m.get('k'), []);
});

test('phone contract: plan_id, conversation_id, action ids, confirm by action_ids, whatsapp text for reminders', async () => {
  const s = await start((u) => ({ say: 'ok', ask: null, actions: [
    sale({ id: 'c_pinky', new_name: null }, 40, 0, 40, 'Pinky 40 udhaar'),
    { type: 'ledger.payment', customer: { id: null, new_name: 'Raju' }, amount: 100, mode: null, spoken: 'Raju ne 100 diye' },
    { type: 'reminder.customer', customer_id: 'c_rakesh', statement_days: 30, spoken: 'Rakesh ko yaad dilao' }] }));
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.call('POST', '/api/assistant', { text: 'Pinky 40 udhaar, Raju ne 100 diye, Rakesh ko yaad dilao', conversation_id: 'cv_phone_1', lang: 'hi' });
    assert.strictEqual(r.json.conversation_id, 'cv_phone_1');
    assert.match(r.json.plan_id, /^as_/);
    assert.deepStrictEqual(r.json.actions.map((a) => [a.id, a.type, a.status]), [['a0', 'ledger.sale', 'auto'], ['a1', 'ledger.payment', 'confirm'], ['a2', 'reminder.customer', 'auto']]);
    assert.strictEqual((await s.bal('c_pinky')).balance, before + 40, 'auto ran at once');
    const w = r.json.actions[2].whatsapp;
    assert.match(w.text, /कुल बाकी/);
    assert.ok(w.phone && w.url.startsWith('https://wa.me/91'));
    assert.strictEqual(r.json.state.entries_partial, true);
    const c = await s.call('POST', '/api/assistant/confirm', { plan_id: r.json.plan_id, conversation_id: 'cv_phone_1', action_ids: ['a1'] });
    assert.strictEqual(c.status, 200, c.text);
    assert.ok(c.json.state.customers.some((x) => x.display_name === 'Raju' && x.balance === -100));
  } finally { await s.close(); }
});

test('never saves after the phone has given up (deadline): falls back instead', async () => {
  const s = await start(() => ({ say: 'late', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 40, 0, 40, 'Pinky 40 udhaar')] }), { provider: { delayMs: 4400 }, app: { assistantMs: 6000 } });
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.say('Pinky 40 udhaar');
    assert.deepStrictEqual(r.json, { fallback: 'rules', reason: 'timeout' });
    assert.strictEqual((await s.bal('c_pinky')).balance, before, 'nothing saved: the phone will save it from its rules');
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Review fixes: only literally spoken money saves without a tap
// ---------------------------------------------------------------------------------------------
const pay = (id, amount, spoken) => ({ type: 'ledger.payment', customer: { id, new_name: null }, amount, mode: null, spoken });

test('BLOCKER: a payment equal to the balance with no amount said always waits for a tap (even "poora hisaab")', async () => {
  const s = await start((u, { snapshot }) => {
    const v = snapshot.customers.find((c) => c.id === 'c_verma');
    return { say: 'x', ask: null, actions: [pay('c_verma', v.balance, u)] };
  });
  try {
    const before = (await s.bal('c_verma')).balance;
    const a = await s.say('Verma ji ka hisaab dekho');
    assert.strictEqual(a.json.actions[0].status, 'confirm');
    assert.match(a.json.actions[0].reasons.join(), /amount_not_spoken/);
    const b = await s.say('Verma ji ne poora hisaab chuka diya');
    assert.strictEqual(b.json.actions[0].status, 'confirm');
    assert.match(b.json.actions[0].reasons.join(), /full_payment/);
    assert.strictEqual((await s.bal('c_verma')).balance, before, 'nothing saved');
  } finally { await s.close(); }
});

test('MAJOR: derived amounts wait for a tap; quantities never become money; Uma/Verma literal cases still save', async () => {
  const cases = [
    ['Verma ji ne 500 diye aur 200 udhaar', () => pay('c_verma', 700, 'x')],
    ['Pinky 500 udhaar', () => sale({ id: 'c_pinky', new_name: null }, 250, 0, 250, 'x')],
    ['Pinky 2 kilo cheeni, 500 udhaar', () => sale({ id: 'c_pinky', new_name: null }, 502, 0, 502, 'x')],
    ['Pinky ne 2 kilo cheeni li udhaar', () => sale({ id: 'c_pinky', new_name: null }, 2, 0, 2, 'x')]
  ];
  for (const [utter, mk] of cases) {
    const s = await start(() => ({ say: 'x', ask: null, actions: [mk()] }));
    try {
      const r = await s.say(utter);
      assert.strictEqual(r.json.actions[0].status, 'confirm', utter);
      assert.strictEqual(r.json.actions[0].done, undefined, utter + ': not executed');
    } finally { await s.close(); }
  }
  const v = A.validatePlan({ say: '', actions: [sale({ id: 'c1', new_name: null }, 600, 300, 300, 'x')] }, { utterance: '600 की ब्रेड उमा जी को दी है जिसमें से 300 मिले और 300 उधार', customers: [{ id: 'c1', display_name: 'उमा जी', balance: 0 }], entries: [] });
  assert.strictEqual(v.actions[0].status, 'auto', 'all three said');
  const w = A.validatePlan({ say: '', actions: [sale({ id: 'c1', new_name: null }, 1000, 400, 600, 'x')] }, { utterance: 'Verma ji ne 1000 ka saman liya, 400 diye, rest khate mein', customers: [{ id: 'c1', display_name: 'Verma ji', balance: 0 }], entries: [] });
  assert.strictEqual(w.actions[0].status, 'auto', 'credit = total − paid, both said');
  const x = A.validatePlan({ say: '', actions: [sale({ id: 'c1', new_name: null }, 1400, 1000, 400, 'x')] }, { utterance: 'Verma ji ne 1000 diye, 400 udhaar', customers: [{ id: 'c1', display_name: 'Verma ji', balance: 0 }], entries: [] });
  assert.strictEqual(x.actions[0].status, 'confirm', 'total 1400 was never said');
});

test('MAJOR: in Marathi/Tamil/Bengali/Gujarati the refusal check cannot run, so money waits for a tap', async () => {
  for (const [utter, lang] of [['पिंकीला पाचशे रुपये उधार दिले', 'mr'], ['பிங்கிக்கு 500 ரூபாய் கடன்', 'ta'], ['পিঙ্কিকে ৫০০ টাকা ধার', 'bn'], ['પિંકીને 500 રૂપિયા ઉધાર', 'gu']]) {
    const v = A.validatePlan({ say: '', actions: [sale({ id: 'c_pinky', new_name: null }, 500, 0, 500, 'x')] }, { utterance: utter, lang, customers: [{ id: 'c_pinky', display_name: 'Pinky', balance: 0 }], entries: [] });
    assert.strictEqual(v.actions[0].status, 'confirm', lang);
    assert.match(v.actions[0].reasons.join(), /language_unchecked/, lang);
  }
});

test('MAJOR: settings.set always waits for a tap', () => {
  const v = A.validatePlan({ say: '', actions: [{ type: 'settings.set', language: 'en', shop_name: null, upi: null, stock_on: null, spoken: 'English mein bolo' }] }, { utterance: 'English mein bolo', customers: [], entries: [] });
  assert.strictEqual(v.actions[0].status, 'confirm');
});

test('MAJOR: too close to the phone\'s 4.5 s timeout, writes are not run (offered for a tap instead); answers still come', async () => {
  const s = await start(() => ({ say: 'ok', ask: null, actions: [sale({ id: 'c_pinky', new_name: null }, 40, 0, 40, 'Pinky 40 udhaar'), { type: 'answer', text: 'Pinky ka baaki', spoken: 'x' }] }), { provider: { delayMs: 4000 }, app: { assistantMs: 6000 } });
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.say('Pinky 40 udhaar');
    assert.strictEqual(r.json.fallback, null, r.text);
    assert.strictEqual(r.json.actions[0].status, 'confirm');
    assert.match(r.json.actions[0].reasons.join(), /late/);
    assert.strictEqual(r.json.actions[1].done, true);
    assert.strictEqual((await s.bal('c_pinky')).balance, before, 'not saved late');
    assert.ok(r.json.plan_id);
  } finally { await s.close(); }
});

test('MINOR: the second call\'s real usage is booked too', async () => {
  let n = 0;
  const s = await start(() => {
    n++;
    return n === 1 ? { say: 'x', ask: null, actions: [], tool: { name: 'query_entries', args: {} } } : { say: 'Pinky ne 2 baar diya.', ask: null, actions: [{ type: 'answer', text: 'Pinky ne 2 baar diya.', spoken: 'x' }] };
  }, { provider: { usage: { prompt_tokens: 100000, completion_tokens: 0 } } });
  try {
    await s.say('Pinky ne pichle saal kitni baar diya?');
    assert.strictEqual(n, 2);
    // two calls, each ≈ ₹1.00 by usage (100k input tokens at ₹10 per 1M)
    assert.ok(s.app.budget.status().spent_inr >= 1.9, 'spent ' + s.app.budget.status().spent_inr);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Live-eval fixes (12 Dec)
// ---------------------------------------------------------------------------------------------
test('eval: customer.add, customer.update (spoken phone) and supplier.set come back and are saved', async () => {
  const plans = {
    'Add a new customer called Farhan': [{ type: 'customer.add', name: 'Farhan', phone: null, spoken: 'Add a new customer called Farhan' }],
    'Pinky ka number 9876543210 save karo': [{ type: 'customer.update', id: 'c_pinky', phone: '9876543210', name: null, aliases: null, spoken: 'Pinky ka number 9876543210' }],
    'supplier ka number 9812345678 hai, naam Gupta Traders': [{ type: 'supplier.set', name: 'Gupta Traders', phone: '9812345678', spoken: 'supplier ka number 9812345678 hai, naam Gupta Traders' }]
  };
  const s = await start((u) => ({ say: 'ok', ask: null, actions: plans[u] }));
  try {
    for (const u of Object.keys(plans)) {
      const r = await s.say(u);
      assert.strictEqual(r.json.actions.length, 1, u + ' ' + r.text);
      assert.strictEqual(r.json.actions[0].done, true, u + ' ' + r.text);
    }
    const st = (await s.call('GET', '/api/state')).json;
    assert.ok(st.customers.some((c) => c.display_name === 'Farhan'));
    assert.strictEqual(st.customers.find((c) => c.id === 'c_pinky').phone, '9876543210');
    assert.deepStrictEqual(st.shop.supplier, { name: 'Gupta Traders', phone: '9812345678' });
  } finally { await s.close(); }
});

test('eval: with stock OFF, stock actions are offered ("स्टॉक चालू करके जोड़ूँ?"); the tap turns stock on and applies them', async () => {
  const plans = {
    '20 किलो आटा, 2 किलो चाय पत्ती और 48 पैकेट मैगी आई है': [{ type: 'stock.in', items: [{ name: 'आटा', item_id: null, qty: 20, unit: 'kg', price: null }, { name: 'चाय पत्ती', item_id: null, qty: 2, unit: 'kg', price: null }, { name: 'मैगी', item_id: null, qty: 48, unit: 'packet', price: null }], spoken: 'x' }],
    'Got 25 kg sugar from the supplier at 41 per kg': [{ type: 'stock.in', items: [{ name: 'sugar', item_id: null, qty: 25, unit: 'kg', price: 41 }], spoken: 'x' }],
    'atta gin liya, ab 18 kilo hai': [{ type: 'stock.recount', item: 'आटा', qty: 18, unit: 'kg', spoken: 'x' }],
    'maggi 30 packet se kam ho to batana': [{ type: 'stock.threshold', item: 'मैगी', qty: 30, unit: 'packet', spoken: 'x' }]
  };
  const s = await start((u) => ({ say: 'ok', ask: null, actions: plans[u] }));
  try {
    const first = await s.say('20 किलो आटा, 2 किलो चाय पत्ती और 48 पैकेट मैगी आई है');
    const a = first.json.actions[0];
    assert.strictEqual(a.status, 'confirm', first.text);
    assert.ok(a.reasons.includes('stock_off'));
    assert.strictEqual(a.note_hi, 'स्टॉक चालू करके जोड़ूँ?');
    assert.ok(a.note_en);
    assert.ok(a.items.every((it) => it.traced), 'every quantity was said (48 पैकेट too)');
    const c = await s.call('POST', '/api/assistant/confirm', { plan_id: first.json.plan_id, action_ids: ['a0'] });
    assert.strictEqual(c.json.actions[0].done, true, c.text);
    let st = (await s.call('GET', '/api/stock')).json;
    assert.strictEqual(st.enabled, true, 'the tap turned stock on');
    assert.strictEqual(st.items.find((i) => i.name === 'मैगी').on_hand_base, 48);
    // now stock is on: the next ones save without a tap; price ≠ qty is fine
    const sugar = await s.say('Got 25 kg sugar from the supplier at 41 per kg');
    assert.strictEqual(sugar.json.actions[0].done, true, sugar.text);
    assert.strictEqual(sugar.json.actions[0].items[0].price, 41);
    const re = await s.say('atta gin liya, ab 18 kilo hai');
    assert.strictEqual(re.json.actions[0].status, 'confirm', 'a recount resets stock: one tap');
    await s.call('POST', '/api/assistant/confirm', { plan_id: re.json.plan_id, action_ids: ['a0'] });
    const th = await s.say('maggi 30 packet se kam ho to batana');
    assert.strictEqual(th.json.actions[0].done, true, th.text);
    st = (await s.call('GET', '/api/stock')).json;
    assert.strictEqual(st.items.find((i) => i.name === 'आटा').on_hand_base, 18000);
    assert.strictEqual(st.items.find((i) => i.name === 'मैगी').min_base, 30);
  } finally { await s.close(); }
});

test('eval: corrections "300 nahi 350 diye" -> 350 is spoken and saves; the 300 never does', async () => {
  const s = await start(() => ({ say: 'ok', ask: null, actions: [pay('c_pinky', 350, '300 nahi 350 diye')] }));
  try {
    const before = (await s.bal('c_pinky')).balance;
    const r = await s.say('Pinky ne 300 nahi 350 diye');
    assert.strictEqual(r.json.actions[0].done, true, r.text);
    assert.strictEqual((await s.bal('c_pinky')).balance, before - 350);
  } finally { await s.close(); }
  const v = A.validatePlan({ say: '', actions: [pay('c1', 300, 'x')] }, { utterance: 'Pinky ne 300 nahi 350 diye', customers: [{ id: 'c1', display_name: 'Pinky', balance: 0 }], entries: [] });
  assert.strictEqual(v.actions[0].status, 'confirm', 'the corrected-away 300 waits for a tap');
});

test('eval: the snapshot carries exact facts for answers (top dues, low stock, last stock-in, period totals, oldest overdue), ≤ 6 KB', () => {
  const now = Date.parse('2026-12-12T08:00:00Z');
  const customers = [
    { id: 'c1', display_name: 'Verma ji', balance: 1270, due_days: 40 }, { id: 'c2', display_name: 'Pinky', balance: 95, due_days: 3 },
    { id: 'c3', display_name: 'Mohan', balance: 600, due_days: 20 }, { id: 'c4', display_name: 'Clear', balance: 0 }
  ];
  const e = (id, cid, intent, amount, daysAgo) => ({ id, customer_id: cid, intent, amount, status: 'saved', created_at: new Date(now - daysAgo * 86400000).toISOString() });
  const entries = [e('a', 'c1', 'credit', 100, 0), e('b', 'c2', 'payment', 50, 1), e('c', 'c3', 'credit', 70, 5), e('d', 'c3', 'credit', 30, 20)];
  const stockItems = [
    { id: 's1', name: 'cheeni', display_unit: 'kg', on_hand_display: '≈ 3 kg', low: true, names: ['sugar'], last_in_at: new Date(now - 14 * 86400000).toISOString(), last_in_display: '10 kg' },
    { id: 's2', name: 'chai patti', display_unit: 'kg', on_hand_display: '≈ 2 kg', low: false, names: [], last_in_at: '2026-11-28T06:00:00Z', last_in_display: '5 kg' }
  ];
  const snap = A.buildSnapshot({ shop: { name: 'S' }, customers, entries, stockItems, now });
  const f = snap.facts;
  assert.deepStrictEqual(f.top_dues, [{ name: 'Verma ji', amount: 1270 }, { name: 'Mohan', amount: 600 }, { name: 'Pinky', amount: 95 }]);
  assert.deepStrictEqual(f.low_stock, [{ name: 'cheeni', on_hand: '3 kg' }]);
  assert.deepStrictEqual(f.oldest_overdue, { name: 'Verma ji', days: 40, amount: 1270 });
  assert.deepStrictEqual(f.today, { credit: 100, paid: 0 });
  assert.deepStrictEqual(f.yesterday, { credit: 0, paid: 50 });
  assert.deepStrictEqual(f.last_7_days, { credit: 170, paid: 50 });
  assert.strictEqual(snap.stock.find((i) => i.id === 's2').last_in_date, '2026-11-28');
  assert.strictEqual(snap.stock.find((i) => i.id === 's2').last_in_qty, '5 kg');
  assert.ok(Buffer.byteLength(JSON.stringify(snap)) <= 6000);
});

// ---------------------------------------------------------------------------------------------
// Sahil's rule: a purchase paid on the spot is one cash sale; the old balance never moves
// ---------------------------------------------------------------------------------------------
async function ramuWith500(s) {
  const c = (await s.call('POST', '/api/customers', { display_name: 'Ramu' })).json.customer;
  // Monday 7 Dec 2026: ₹500 udhaar
  await s.call('POST', '/api/entries', { customer_id: c.id, intent: 'credit', amount: 500, created_at: '2026-12-07T05:00:00.000Z', client_id: 'cl_ramu_mon' });
  return c;
}

test('Friday "Ramu ne 300 ka saman liya 300 diye": a cash sale in history, balance still 500 — even if the AI says payment', async () => {
  for (const wrong of [true, false]) {
    let cust;
    const s = await start(() => ({ say: 'ok', ask: null, actions: [wrong
      ? pay(cust.id, 300, '300 diye')
      : sale({ id: cust.id, new_name: null }, 300, 300, 0, '300 ka saman liya 300 diye')] }));
    try {
      cust = await ramuWith500(s);
      const paidToday = (await s.call('GET', '/api/state')).json.today.payment;
      const r = await s.say('Ramu ne 300 ka saman liya 300 diye');
      const a = r.json.actions[0];
      assert.strictEqual(a.type, 'ledger.sale', r.text);
      assert.deepStrictEqual([a.total, a.paid, a.credit], [300, 300, 0]);
      if (wrong) assert.ok(a.reasons === undefined || !a.reasons.includes('amount_not_spoken'), 'converted, not doubted');
      assert.strictEqual(a.done, true, r.text);
      assert.strictEqual((await s.bal('Ramu')).balance, 500, 'old udhaar unchanged');
      const k = (await s.call('GET', '/api/customers/' + cust.id)).json;
      const cash = k.entries.find((e) => e.intent === 'cash_sale');
      assert.ok(cash && cash.amount === 300, 'the sale is in the history');
      assert.strictEqual(cash.balance_after, 500);
      assert.strictEqual(k.totals.balance, 500);
      assert.strictEqual(k.totals.paid, 0, 'a cash sale is not a payment');
      const st = (await s.call('GET', '/api/state')).json;
      assert.strictEqual(st.today.payment, paidToday, 'today\'s payments unchanged');
    } finally { await s.close(); }
  }
});

test('old dues named ("purane hisaab ke 300 diye") stay a payment', async () => {
  let cust;
  const s = await start(() => ({ say: 'ok', ask: null, actions: [pay(cust.id, 300, 'purane hisaab ke 300 diye')] }));
  try {
    cust = await ramuWith500(s);
    const r = await s.say('Ramu ne saman liya aur purane hisaab ke 300 diye');
    assert.strictEqual(r.json.actions[0].type, 'ledger.payment');
    assert.strictEqual((await s.bal('Ramu')).balance, 200);
  } finally { await s.close(); }
});

test('"Ramu se 300 liye" (money taken, no goods) stays a payment', () => {
  const v = A.validatePlan({ say: '', actions: [pay('c1', 300, 'x')] }, { utterance: 'Ramu se 300 liye', customers: [{ id: 'c1', display_name: 'Ramu', balance: 500 }], entries: [] });
  assert.strictEqual(v.actions[0].type, 'ledger.payment');
});

test('a cash sale never counts in balances, statements or AI facts', () => {
  const now = Date.parse('2026-12-12T08:00:00Z');
  const entries = [
    { id: 'a', customer_id: 'c1', intent: 'credit', amount: 500, status: 'saved', created_at: '2026-12-07T05:00:00.000Z' },
    { id: 'b', customer_id: 'c1', intent: 'cash_sale', amount: 300, status: 'saved', created_at: '2026-12-11T05:00:00.000Z' }
  ];
  const st = A.buildStatement({ customer: { id: 'c1', display_name: 'Ramu' }, entries, shop: {}, lang: 'hi', now });
  assert.strictEqual(st.due, 500);
  assert.match(st.text, /नकद ₹300/);
});
