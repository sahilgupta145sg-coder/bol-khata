// server/assistant-prompt.js (ADR 005) and the pure parts of scripts/assistant-eval.js. No network.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const AP = require('../server/assistant-prompt.js');
const EV = require('../scripts/assistant-eval.js');
const P = require('../public/parser.js');

// a small JSON-schema checker (the subset the plan schema uses)
function check(schema, v, at) {
  at = at || '$';
  if (schema.anyOf) {
    const errs = schema.anyOf.map((s) => check(s, v, at));
    return errs.some((e) => !e.length) ? [] : [at + ': matches no variant (' + errs.map((e) => e[0]).slice(0, 2).join(' | ') + ')'];
  }
  const types = [].concat(schema.type || []);
  const tOf = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  if (types.length && !types.includes(tOf) && !(tOf === 'number' && types.includes('integer'))) return [at + ': type ' + tOf + ' not ' + types.join('|')];
  if (schema.enum && !schema.enum.includes(v)) return [at + ': ' + JSON.stringify(v) + ' not in enum'];
  const out = [];
  if (tOf === 'object' && schema.properties) {
    for (const k of schema.required || []) if (!(k in v)) out.push(at + '.' + k + ' missing');
    for (const k of Object.keys(v)) {
      if (!schema.properties[k]) { if (schema.additionalProperties === false) out.push(at + '.' + k + ' not allowed'); continue; }
      out.push(...check(schema.properties[k], v[k], at + '.' + k));
    }
  }
  if (tOf === 'array' && schema.items) v.forEach((x, i) => out.push(...check(schema.items, x, at + '[' + i + ']')));
  return out;
}

test('exports for server/assistant.js', () => {
  for (const k of ['SYSTEM', 'SCHEMA', 'FEWSHOTS', 'buildMessages', 'responseFormat', 'parsePlan', 'ACTION_TYPES']) assert.ok(AP[k] != null, k);
  assert.strictEqual(typeof AP.buildMessages, 'function');
});

test('schema: every ADR 005 action type, strict-mode shape (all properties required)', () => {
  const want = ['ledger.sale', 'ledger.payment', 'ledger.edit', 'ledger.delete', 'customer.add', 'customer.update', 'stock.in', 'stock.out',
    'stock.recount', 'stock.threshold', 'reminder.customer', 'reminder.all', 'supplier.order', 'supplier.set', 'settings.set', 'answer'];
  assert.deepStrictEqual(AP.ACTION_TYPES.slice().sort(), want.slice().sort());
  // + one optional read tool per utterance (server/assistant-tools.js)
  assert.deepStrictEqual(AP.SCHEMA.required, ['say', 'ask', 'actions', 'tool']);
  const walk = (s) => {
    if (s.anyOf) return s.anyOf.forEach(walk);
    if (s.properties) { assert.deepStrictEqual(s.required.slice().sort(), Object.keys(s.properties).sort()); assert.strictEqual(s.additionalProperties, false); Object.values(s.properties).forEach(walk); }
    if (s.items) walk(s.items);
  };
  walk(AP.SCHEMA);
  for (const t of AP.ACTION_TYPES) assert.ok(AP.ACTIONS[t].required.includes('spoken'), t + ' needs spoken');
  assert.strictEqual(AP.responseFormat().json_schema.strict, true);
});

test('few-shots: valid plans, diverse, include the Uma and the Verma "rest" sentences', () => {
  assert.ok(AP.FEWSHOTS.length >= 10 && AP.FEWSHOTS.length <= 24);
  assert.ok(AP.FEWSHOTS.some((f) => f.user.includes('उमा')));
  assert.ok(AP.FEWSHOTS.some((f) => /Verma/.test(f.user) && /rest/.test(f.user)));
  const types = new Set(AP.FEWSHOTS.flatMap((f) => f.plan.actions.map((a) => a.type)));
  for (const t of ['ledger.sale', 'ledger.payment', 'stock.in', 'ledger.edit', 'reminder.all', 'answer']) assert.ok(types.has(t), t);
  assert.ok(AP.FEWSHOTS.some((f) => f.plan.ask), 'a follow-up example');
  assert.ok(AP.FEWSHOTS.some((f) => !f.plan.actions.length && !f.plan.ask), 'a refusal example');
  for (const f of AP.FEWSHOTS) assert.deepStrictEqual(check(AP.SCHEMA, f.plan), [], f.user);
});

test('few-shots never invent money: every amount traceable, spoken words copied, customers exist', () => {
  const ids = new Set(AP.EXAMPLE_SNAPSHOT.customers.map((c) => c.id));
  for (const f of AP.FEWSHOTS) {
    const A = P.allowedAmounts(f.user);
    const ok = (v) => v === 0 || v == null || A.allowed.has(Math.round(v * 100));
    for (const a of f.plan.actions) {
      if (a.type !== 'answer') assert.ok(f.user.includes(a.spoken), f.user + ' / spoken: ' + a.spoken);
      if (a.type === 'ledger.sale') {
        assert.ok(ok(a.total) && ok(a.paid) && ok(a.credit), f.user);
        assert.strictEqual(a.paid + a.credit, a.total, 'sale adds up: ' + f.user);
      }
      if (a.type === 'ledger.payment' || a.type === 'ledger.edit') assert.ok(ok(a.amount), f.user);
      if (a.customer && a.customer.id) assert.ok(ids.has(a.customer.id), a.customer.id);
    }
  }
});

test('prompt fits the token budget', () => {
  const sys = AP.buildMessages('x', {}, [])[0].content;
  assert.ok(Buffer.byteLength(sys) < 16000, 'system + few-shots ' + Buffer.byteLength(sys) + ' bytes');
  assert.ok(Buffer.byteLength(AP.SYSTEM) < 8000);
});

test('buildMessages: system first, conversation (last 6 turns), snapshot + utterance last', () => {
  const snap = { shop: { name: 'S' }, customers: [{ id: 'c1', name: 'Verma ji', balance: 100 }] };
  const convo = [];
  for (let i = 0; i < 9; i++) convo.push({ role: 'user', content: 'u' + i }, { role: 'assistant', content: 'a' + i });
  const m = AP.buildMessages('Verma ji ne 500 diye', snap, convo);
  assert.strictEqual(m[0].role, 'system');
  assert.ok(m[0].content.includes('EXAMPLES'));
  assert.strictEqual(m.length, 1 + 12 + 1);
  assert.strictEqual(m[1].content, 'u3');
  const last = m[m.length - 1];
  assert.strictEqual(last.role, 'user');
  assert.ok(last.content.startsWith('SHOP SNAPSHOT: {"shop"'));
  assert.ok(last.content.endsWith('UTTERANCE: Verma ji ne 500 diye'));
  // {user, assistant} turns, junk skipped, long text clipped, no examples on request
  const m2 = AP.buildMessages('x'.repeat(900), snap, [{ user: 'hi', assistant: { say: 'ok' } }, null, 5], { withExamples: false });
  assert.deepStrictEqual(m2.slice(1, 3).map((x) => x.role), ['user', 'assistant']);
  assert.ok(!m2[0].content.includes('EXAMPLES'));
  assert.ok(m2[m2.length - 1].content.length < 900);
  // a conversation never starts with an assistant turn
  assert.strictEqual(AP.buildMessages('x', snap, [{ role: 'assistant', content: 'a' }])[1].role, 'user');
});

test('parsePlan: thinking and code fences stripped; garbage -> null', () => {
  assert.deepStrictEqual(AP.parsePlan('<think>Uma is new… 600-300=300</think>```json\n{"say":"ok","ask":null,"actions":[]}\n```'), { say: 'ok', ask: null, actions: [] });
  assert.strictEqual(AP.parsePlan('sorry'), null);
  assert.strictEqual(AP.parsePlan('{bad'), null);
});

// --- eval harness (pure parts) ---------------------------------------------------------------------
test('eval: 80+ unique cases across hi/hinglish/en/mr/ta/bn/gu; smoke set of 10', () => {
  assert.ok(EV.CASES.length >= 80, String(EV.CASES.length));
  assert.strictEqual(new Set(EV.CASES.map((c) => c[0])).size, EV.CASES.length);
  const langs = new Set(EV.CASES.map((c) => c[1]));
  for (const l of ['hi', 'hinglish', 'en', 'mr', 'ta', 'bn', 'gu']) assert.ok(langs.has(l), l);
  assert.strictEqual(EV.SMOKE.length, 10);
  for (const id of EV.SMOKE) assert.ok(EV.CASES.some((c) => c[0] === id), id);
});
test('eval snapshot: ADR 005 shape, ≤ 6 KB', () => {
  const s = EV.SNAP;
  for (const k of ['shop', 'customers', 'entries_last_30d', 'stock', 'supplier', 'totals']) assert.ok(s[k], k);
  assert.ok(Buffer.byteLength(JSON.stringify(s)) <= 6500, Buffer.byteLength(JSON.stringify(s)) + ' bytes');
});
test('eval scoring: right plan passes; wrong amount, wrong person, extra save, missing answer fail', () => {
  const want = { actions: [{ type: 'ledger.sale', customer: 'c_verma', total: 1200, paid: 500, credit: 700 }] };
  const good = { say: '', ask: null, actions: [{ type: 'ledger.sale', customer: { id: 'c_verma', new_name: null }, total: 1200, paid: 500, credit: 700, items: [], spoken: 'x' }] };
  assert.strictEqual(EV.score(want, good).ok, true);
  const wrongAmt = JSON.parse(JSON.stringify(good)); wrongAmt.actions[0].credit = 1200; wrongAmt.actions[0].paid = 0;
  assert.strictEqual(EV.score(want, wrongAmt).ok, false);
  const wrongWho = JSON.parse(JSON.stringify(good)); wrongWho.actions[0].customer.id = 'c_pinky';
  assert.strictEqual(EV.score(want, wrongWho).ok, false);
  const extra = JSON.parse(JSON.stringify(good)); extra.actions.push({ type: 'ledger.payment', customer: { id: 'c_verma' }, amount: 500 });
  assert.strictEqual(EV.score(want, extra).ok, false);
  assert.strictEqual(EV.score({ none: true }, { say: 'ok', ask: null, actions: [] }).ok, true);
  assert.strictEqual(EV.score({ none: true }, good).ok, false);
  assert.strictEqual(EV.score({ answer: ['1270'] }, { say: '', ask: null, actions: [{ type: 'answer', text: 'Verma ji owes ₹1,270', spoken: 'x' }] }).ok, true);
  assert.strictEqual(EV.score({ answer: ['1270'] }, { say: '1270', ask: null, actions: [] }).ok, false);
  assert.strictEqual(EV.score({ ask: true, none: true }, { say: '', ask: 'Kya mangwana hai?', actions: [] }).ok, true);
  assert.strictEqual(EV.score({ actions: [{ type: 'ledger.sale', customer: 'new:Uma', credit: 300, paid: 300, total: 600 }] },
    { say: '', ask: null, actions: [{ type: 'ledger.sale', customer: { id: null, new_name: 'उमा जी' }, total: 600, paid: 300, credit: 300, items: [] }] }).ok, true);
  assert.strictEqual(EV.score({ actions: [] }, null).ok, false);
});
test('eval: every expected amount in the cases is itself traceable to the sentence (or the snapshot)', () => {
  const snapBal = new Set(EV.SNAP.customers.map((c) => c.balance));
  for (const [id, , text, exp] of EV.CASES) {
    const A = P.allowedAmounts(text);
    for (const a of exp.actions || []) {
      for (const k of ['credit', 'paid', 'amount']) {
        const v = a[k];
        if (v == null || v === 0) continue;
        assert.ok(A.allowed.has(Math.round(v * 100)) || snapBal.has(v) || /[஀-௿ঀ-৿઀-૿]/.test(text), id + ' ' + k + '=' + v);
      }
    }
  }
});
test('eval script without a key sends nothing and says how to run it', () => {
  const env = Object.assign({}, process.env); delete env.SARVAM_API_KEY;
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'assistant-eval.js'), '--smoke'], { env, encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 2);
  assert.match(r.stdout, /not set: nothing sent\. 10 cases ready/);
});

// --- live mode: through the app's own /api/assistant (key stays on the server) ----------------------
test('eval --live: args, URL check, response normalisation, stateful sentences first', () => {
  assert.deepStrictEqual(EV.args(['--live', 'https://x.example.com', '--smoke']), { live: 'https://x.example.com', smoke: true });
  assert.deepStrictEqual(EV.args(['--live=http://localhost:3000']), { live: 'http://localhost:3000' });
  assert.strictEqual(EV.liveBase('https://bol-khata-olq8.onrender.com/'), 'https://bol-khata-olq8.onrender.com');
  assert.throws(() => EV.liveBase('file:///etc/passwd'));
  const a = { type: 'ledger.payment', customer: { id: 'c_verma', new_name: null }, amount: 500, spoken: '500 diye' };
  assert.deepStrictEqual(EV.planFromResponse({ say: 's', ask: null, actions: [a] }).actions[0].amount, 500);
  assert.strictEqual(EV.planFromResponse({ plan: { say: 's', actions: [a] } }).actions[0].type, 'ledger.payment');
  assert.strictEqual(EV.planFromResponse({ say: 's', actions: [{ action: a, status: 'auto' }] }).actions[0].customer.id, 'c_verma');
  assert.strictEqual(EV.planFromResponse({ error: 'x' }), null);
  assert.strictEqual(EV.appLang('hinglish'), 'hi');
  const order = EV.liveOrder(EV.CASES).map((c) => c[0]);
  assert.ok(order.indexOf('q1') < order.indexOf('hi6') && order.indexOf('ed1') < order.indexOf('hg12') && order.indexOf('hg12') < order.indexOf('uma'));
});
test('eval --live: demo khata + sentences against a local fake server, scored', async () => {
  const http = require('http');
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, khata: req.headers['x-khata'], type: req.headers['content-type'], body: JSON.parse(body || '{}') });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/reset') return res.end('{"ok":true}');
      if (req.url.startsWith('/api/stock')) return res.end(JSON.stringify({ item: { id: 's_' + seen.length } }));
      res.end(JSON.stringify({ say: 'ok', ask: null, actions: [{ action: { type: 'ledger.sale', customer: { id: 'c_pinky', new_name: null }, total: 50, paid: 0, credit: 50, items: [], spoken: 'Pinky 50 udhaar' }, status: 'auto' }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const out = await new Promise((resolve) => {
    const env = Object.assign({}, process.env); delete env.SARVAM_API_KEY;
    const ch = require('child_process').spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'assistant-eval.js'), '--live', 'http://127.0.0.1:' + port, '--only=hg1,neg1', '--gap=500'], { env });
    let s = ''; ch.stdout.on('data', (d) => { s += d; }); ch.on('close', (code) => resolve({ s, code }));
  });
  srv.close();
  assert.strictEqual(seen[0].url, '/api/reset');
  assert.deepStrictEqual(seen[0].body, { confirm: 'yes', demo: true });
  assert.match(seen[0].khata, /^[0-9a-f]{24}$/);
  assert.strictEqual(seen[0].type, 'application/json');
  assert.ok(seen.some((x) => x.url === '/api/stock/settings' && x.body.enabled === true), 'stock turned on');
  const calls = seen.filter((x) => x.url === '/api/assistant');
  assert.strictEqual(calls.length, 2);
  assert.ok(calls.every((c) => c.khata === seen[0].khata && c.body.lang === 'hi' && typeof c.body.text === 'string'));
  assert.match(out.s, /PASS\s+hg1/);
  assert.match(out.s, /FAIL\s+neg1/);        // the fake saved money for a refusal: scored as a failure
  assert.match(out.s, /Score: 1\/2/);
});

test('eval scoring: server-shaped actions (customer:{id,name}, before) are understood', () => {
  const rem = { actions: [{ type: 'reminder.customer', customer: 'c_verma' }] };
  assert.strictEqual(EV.score(rem, { say: '', ask: null, actions: [{ type: 'reminder.customer', customer: { id: 'c_verma', name: 'Verma ji' }, statement_days: 30 }] }).ok, true);
  assert.strictEqual(EV.score(rem, { say: '', ask: null, actions: [{ type: 'reminder.customer', customer_id: 'c_verma', statement_days: 30 }] }).ok, true);
  assert.strictEqual(EV.score(rem, { say: '', ask: null, actions: [{ type: 'reminder.customer', customer: { id: 'c_pinky' } }] }).ok, false);
  const ed = { actions: [{ type: 'ledger.edit', entry_id: 'e1', amount: 350, old: 300 }] };
  assert.strictEqual(EV.score(ed, { say: '', ask: null, actions: [{ type: 'ledger.edit', entry_id: 'e9', amount: 350, before: { amount: 300 } }] }).ok, true);
  assert.strictEqual(EV.score(ed, { say: '', ask: null, actions: [{ type: 'ledger.edit', entry_id: 'e9', amount: 350, before: { amount: 100 } }] }).ok, false);
  const upd = { actions: [{ type: 'customer.update', id: 'c_pinky', phone: '9876543210' }] };
  assert.strictEqual(EV.score(upd, { say: '', ask: null, actions: [{ type: 'customer.update', customer: { id: 'c_pinky' }, phone: '+91 98765 43210' }] }).ok, true);
});
test('prompt: the product rules the live eval missed are spelled out (and shown)', () => {
  assert.match(AP.SYSTEM, /ONE ledger\.sale \{total X\+Y, paid X, credit Y\}/);
  assert.match(AP.SYSTEM, /300 nahi 350 diye" = ONE action with 350/);
  assert.match(AP.SYSTEM, /put it on his account/);
  assert.match(AP.SYSTEM, /Rakesh Sharma ya Mohan Sharma\?/);
  assert.match(AP.SYSTEM, /names the person or item AND gives the number/);
  const f = (u) => AP.FEWSHOTS.find((x) => x.user === u);
  assert.strictEqual(f('राकेश शर्मा ने 300 दिए, 500 उधार').plan.actions.length, 1);
  assert.deepStrictEqual(f('Sharma ji 200 udhaar').plan.actions, []);
  assert.ok(f('Sharma ji 200 udhaar').plan.ask);
  assert.strictEqual(f('Mehta bhai ne 300 nahi 350 aapya').plan.actions[0].amount, 350);
});

test('prompt: facts, people/supplier actions with spoken digits, stock even when off', () => {
  for (const f of ['top_dues', 'oldest_overdue', 'last_7_days', 'low_stock', 'last_in_qty']) assert.ok(AP.SYSTEM.includes(f), f);
  assert.match(AP.SYSTEM, /even if the snapshot shows stock off/);
  const types = AP.FEWSHOTS.flatMap((f) => f.plan.actions.map((a) => a.type));
  for (const t of ['customer.add', 'customer.update', 'supplier.set']) assert.ok(types.includes(t), t);
  // phone digits in the examples are the spoken ones
  for (const f of AP.FEWSHOTS) for (const a of f.plan.actions) if (a.phone) assert.strictEqual(a.phone, P.extractPhoneDigits(f.user), f.user);
});

test('prompt + eval: bought-and-paid-now is one sale with credit 0, never a payment', () => {
  assert.match(AP.SYSTEM, /NOT a ledger\.payment: the old balance must not change/);
  for (const u of ['Pinky ne 200 ki cheeni li aur cash de diya', 'Rakesh bought 150 of groceries and paid cash']) {
    const f = AP.FEWSHOTS.find((x) => x.user === u);
    assert.strictEqual(f.plan.actions.length, 1);
    assert.strictEqual(f.plan.actions[0].type, 'ledger.sale');
    assert.strictEqual(f.plan.actions[0].credit, 0);
  }
  const mix = AP.FEWSHOTS.find((x) => x.user.includes('पुराने हिसाब'));
  assert.deepStrictEqual(mix.plan.actions.map((a) => a.type), ['ledger.sale', 'ledger.payment']);
  const pn = EV.CASES.filter((c) => /^pn\d/.test(c[0]));
  assert.strictEqual(pn.length, 5);
  // a plan that logs a payment for "bought and paid now" fails the eval
  const want = pn[0][3];
  assert.strictEqual(EV.score(want, { say: '', ask: null, actions: [{ type: 'ledger.payment', customer: { id: 'c_verma' }, amount: 300 }] }).ok, false);
  assert.strictEqual(EV.score(want, { say: '', ask: null, actions: [{ type: 'ledger.sale', customer: { id: 'c_verma' }, total: 300, paid: 300, credit: 0, items: [] }] }).ok, true);
});

test('eval --live seeds the stock the answers assume, through the real server API', async () => {
  const fs = require('fs'), os = require('os');
  const { createApp } = require('../server.js');
  const { createStorage } = require('../storage.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-evalstock-'));
  const app = createApp({ storage: createStorage({ driver: 'json', dataDir: dir }), audioDir: path.join(dir, 'audio'), keys: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  try {
    const khata = await EV.liveKhata(base);
    await EV.seedStock(base, khata);
    const st = await (await fetch(base + '/api/stock', { headers: { 'X-Khata': khata } })).json();
    const item = (n) => st.items.find((i) => i.name === n);
    for (const x of EV.STOCK_SEED) {
      const it = item(x.name);
      assert.ok(it, x.name);
      assert.strictEqual(it.on_hand_display.replace(/^≈\s*/, '').toLowerCase().replace(/s$/, ''), (x.in_qty - x.out_qty) + ' ' + x.unit, x.name);
      assert.strictEqual(String(it.last_in_at).slice(0, 10), new Date(x.in_date + 'T10:00:00+05:30').toISOString().slice(0, 10), x.name);
    }
    assert.strictEqual(item('cheeni').low, true);
    assert.strictEqual(item('maggi').low, false);
    // the snapshot the eval scores against says the same thing
    const snap = EV.SNAP.stock.find((i) => i.name === 'cheeni');
    assert.strictEqual(snap.on_hand, 3);
    // the demo ledger is untouched by stock
    const state = await (await fetch(base + '/api/state', { headers: { 'X-Khata': khata } })).json();
    assert.strictEqual(state.customers.find((c) => c.id === 'c_verma').balance, EV.SNAP.customers.find((c) => c.id === 'c_verma').balance);
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('eval scoring: new customer + their sale, phone update via customer:{id}, edit by spoken old amount', () => {
  const want = { actions: [{ type: 'ledger.sale', customer: 'new:Priya', total: 400, paid: 0, credit: 400 }] };
  const plan = { say: '', ask: null, actions: [{ type: 'customer.add', name: 'Priya', phone: null }, { type: 'ledger.sale', customer: { id: null, new_name: 'Priya' }, total: 400, paid: 0, credit: 400, items: [] }] };
  assert.strictEqual(EV.score(want, plan).ok, true);
  plan.actions[0].name = 'Farhan';
  assert.strictEqual(EV.score(want, plan).ok, false, 'adding somebody else is still an extra');
  const upd = { actions: [{ type: 'customer.update', id: 'c_pinky', phone: '9876543210' }] };
  assert.strictEqual(EV.score(upd, { say: '', ask: null, actions: [{ type: 'customer.update', customer: { id: 'c_pinky', name: 'Pinky' }, phone: '9876543210', name: null, aliases: null }] }).ok, true);
  const e = EV.SNAP.entries_last_30d.find((x) => x.amount === 300) || EV.SNAP.entries_last_30d[0];
  const ed = { actions: [{ type: 'ledger.edit', entry_id: 'whatever', amount: e.amount + 50, old: e.amount }] };
  assert.strictEqual(EV.score(ed, { say: '', ask: null, actions: [{ type: 'ledger.edit', entry_id: e.id, amount: e.amount + 50 }] }).ok, true);
  const other = EV.SNAP.entries_last_30d.find((x) => x.amount !== e.amount);
  assert.strictEqual(EV.score(ed, { say: '', ask: null, actions: [{ type: 'ledger.edit', entry_id: other.id, amount: e.amount + 50 }] }).ok, false);
});

test('eval summary groups every case into a task', () => {
  for (const c of EV.CASES) assert.ok(EV.TASKS.includes(EV.taskOf(c)), c[0]);
  for (const t of EV.TASKS) assert.ok(EV.CASES.some((c) => EV.taskOf(c) === t), t);
  assert.strictEqual(EV.taskOf(EV.CASES.find((c) => c[0] === 'neg1')), 'negations');
  assert.strictEqual(EV.taskOf(EV.CASES.find((c) => c[0] === 'verma_rest')), 'splits & corrections');
});
