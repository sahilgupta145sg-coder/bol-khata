// The assistant's read tools (one extra AI round at most): entries in any date range, one customer,
// stock, totals, settings and an in-app help manual. Phone numbers never reach the model.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server.js');
const { createStorage } = require('../storage.js');
const T = require('../server/assistant-tools.js');
const Prompt = require('../server/assistant-prompt.js');
const { seedDemo } = require('../seed.js');

const NOW = Date.parse('2026-12-13T06:30:00Z');   // 12:00 IST
const view = (db) => db.customers.map((c) => {
  const bal = db.entries.filter((e) => e.customer_id === c.id && e.status !== 'deleted').reduce((a, e) => a + (e.intent === 'credit' ? e.amount : e.intent === 'payment' ? -e.amount : 0), 0);
  return Object.assign({}, c, { balance: bal });
});
function ctx() {
  const db = seedDemo(NOW);
  db.entries.push({ id: 'e_old', customer_id: 'c_pinky', intent: 'credit', amount: 777, status: 'saved', items: [], created_at: new Date(NOW - 100 * 86400000).toISOString() });
  db.entries.push({ id: 'e_cash', customer_id: 'c_pinky', intent: 'cash_sale', amount: 120, status: 'saved', items: [], created_at: new Date(NOW - 3600000).toISOString() });
  db.shop.owner_name = 'Sahil'; db.shop.upi_id = 'gupta@upi';
  return { db, customers: view(db), stock: null, now: NOW, lang: 'hi', identity: { kind: 'guest' } };
}
const noPhones = (o, db) => { const s = JSON.stringify(o); for (const c of db.customers) if (c.phone) assert.ok(!s.includes(String(c.phone).slice(-10)), 'phone leaked'); };

test('query_entries: any date range incl. older months, by customer/type, limited, newest first', () => {
  const c = ctx();
  const r = T.runTool('query_entries', { customer: 'Pinky', from: '2026-08-01', to: '2026-09-30', type: 'credit', limit: 10 }, c);
  assert.deepStrictEqual(r.entries.map((e) => e.amount), [777]);
  assert.strictEqual(r.entries[0].customer, 'Pinky');
  const all = T.runTool('query_entries', { limit: 5 }, c);
  assert.strictEqual(all.entries.length, 5);
  assert.ok(all.entries[0].date >= all.entries[4].date);
  assert.ok(all.total_matching > 5);
  assert.strictEqual(T.runTool('query_entries', { customer: 'Nobody Xyz' }, c).error, 'customer_not_found');
});

test('query_customer: balance, last payment, oldest unpaid, phone yes/no only, 30-day statement lines', () => {
  const c = ctx();
  const r = T.runTool('query_customer', { name: 'rakesh' }, c);
  assert.strictEqual(r.name, 'Rakesh Sharma');
  assert.strictEqual(r.balance, c.customers.find((x) => x.id === 'c_rakesh').balance);
  assert.strictEqual(r.has_phone, true);
  assert.ok(r.last_payment && r.last_payment.date && r.last_payment.amount > 0);
  assert.ok(r.entry_count > 0);
  assert.ok(Array.isArray(r.statement_lines) && r.statement_lines.length > 2);
  noPhones(r, c.db);
  const p = T.runTool('query_customer', { name: 'Pinky' }, c);
  assert.ok(p.oldest_unpaid && p.oldest_unpaid.days >= 0);
});

test('query_totals: credit given, paid, cash sales, per day', () => {
  const c = ctx();
  const r = T.runTool('query_totals', { from: '2026-12-07', to: '2026-12-13' }, c);
  const sum = (k) => r.by_day.reduce((a, d) => a + d[k], 0);
  assert.strictEqual(r.credit, sum('credit'));
  assert.strictEqual(r.paid, sum('paid'));
  assert.strictEqual(r.cash_sales, 120);
  assert.ok(r.by_day.length === 7);
  assert.strictEqual(T.runTool('query_totals', { from: 'nonsense' }, c).from, '2026-12-13', 'bad dates: today');
});

test('query_settings and query_stock (stock off)', () => {
  const c = ctx();
  const s = T.runTool('query_settings', {}, c);
  assert.deepStrictEqual([s.shop_name, s.owner_name, s.upi_set, s.language, s.stock_on, s.signed_in], [c.db.shop.name, 'Sahil', true, c.db.shop.language, false, false]);
  assert.strictEqual(JSON.stringify(s).includes('gupta@upi'), false, 'UPI id not needed: yes/no');
  assert.deepStrictEqual(T.runTool('query_stock', {}, c), { stock_on: false, items: [], insights: [] });
});

test('app_help: correct how-to answers in hi + en for every feature', () => {
  const ask = (q) => T.runTool('app_help', { topic: q }, ctx());
  const upi = ask('UPI kaise badlein');
  assert.ok(upi.answers.length >= 1);
  assert.match(upi.answers[0].hi, /दुकान/);
  assert.match(upi.answers[0].hi, /UPI/);
  assert.ok(upi.answers[0].en);
  assert.match(ask('stock kaise band karein').answers[0].hi, /स्टॉक चालू/);
  for (const q of ['entry kaise hataye', 'sabko reminder', 'supplier ko order', 'demo stock', 'Plus kya hai', 'language badlo', 'login', 'logout', 'naya shuru', 'internet nahi hai', 'number kaise jode', 'how do I edit an amount']) {
    const r = ask(q);
    assert.ok(r.answers.length >= 1 && r.answers[0].hi && r.answers[0].en, q);
  }
  assert.ok(T.HELP.length >= 15);
  assert.ok(T.HELP.every((h) => /[ऀ-ॿ]/.test(h.hi) && h.en));
});

test('prompt: the model can ask for one tool, must not invent numbers, writes `say` itself', () => {
  assert.ok(Prompt.SCHEMA.properties.tool, 'tool field in the schema');
  assert.ok(Prompt.SCHEMA.required.includes('tool'));
  for (const t of ['query_entries', 'query_customer', 'query_stock', 'query_totals', 'query_settings', 'app_help']) assert.ok(Prompt.SYSTEM.includes(t), t);
  assert.match(Prompt.SYSTEM, /never invent/i);
});

test('server: one tool round — the model asks, gets the result, answers; phones never sent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-tools-'));
  const bodies = [];
  const fake = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(init.body);
    const last = body.messages[body.messages.length - 1].content;
    const snap = JSON.parse(last.match(/SHOP SNAPSHOT: (\{[\s\S]*\})\n\nUTTERANCE/)[1]);
    const plan = snap.tool_results
      ? { say: 'Rakesh ji ka ₹' + snap.tool_results.query_customer.balance + ' baaki hai.', ask: null, actions: [{ type: 'answer', text: 'x', spoken: 'x' }], tool: null }
      : { say: '', ask: null, actions: [], tool: { name: 'query_customer', args: { name: 'Rakesh' } } };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }), { status: 200 });
  };
  const app = createApp({ storage: createStorage({ driver: 'json', dataDir: dir }), audioDir: path.join(dir, 'audio'), keys: { sarvam: 'k' }, assistantFetch: fake, limits: { aiIpShare: 1 } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = (p, b) => fetch(base + p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Khata': 'toolstest00000000001' }, body: b && JSON.stringify(b) }).then((r) => r.json());
  try {
    await call('/api/reset', { confirm: 'yes', demo: true });
    const st = await call('/api/state');
    const r = await call('/api/assistant', { text: 'Rakesh ka kitna baaki hai?' });
    assert.strictEqual(bodies.length, 2, 'one extra round');
    const due = st.customers.find((c) => c.id === 'c_rakesh').balance;
    assert.strictEqual(r.say, 'Rakesh ji ka ₹' + due + ' baaki hai.');
    for (const c of st.customers) if (c.phone) assert.ok(!bodies.join('').includes(String(c.phone).slice(-10)), 'no phone in any request');
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
