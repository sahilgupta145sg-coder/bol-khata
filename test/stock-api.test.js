// Stock routes (ADR 003 §6.3) through a real HTTP server. The harness mounts createStockRoutes the
// way server.js will: ctx = { khataId from the header, ledger = the khata document (read only) }.
// Hard rule: no stock action ever changes the ledger file or any balance.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createStorage, StorageError } = require('../storage.js');
const { createStockRoutes, jsonStockStore, supabaseStockStore } = require('../stock.js');
const { createFakeSupabase } = require('../e2e/fixtures/fake-supabase.js');

const K = 'stocktest00000000001';
const K2 = 'stocktest00000000002';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bk-stock-'));
const ledgerDoc = () => ({
  shop: { name: 'Sharma Store', language: 'hi', upi_id: '' },
  customers: [{ id: 'c_pinky', name: 'Pinky' }, { id: 'c_verma', name: 'Verma ji' }],
  entries: [
    { id: 'e_1', customer_id: 'c_pinky', intent: 'credit', amount: 90, status: 'saved', created_at: '2026-12-10T05:00:00.000Z' },
    { id: 'e_2', customer_id: 'c_verma', intent: 'credit', amount: 500, status: 'saved', created_at: '2026-12-10T06:00:00.000Z' },
    { id: 'e_3', customer_id: 'c_verma', intent: 'payment', amount: 200, status: 'saved', created_at: '2026-12-11T06:00:00.000Z' },
    { id: 'e_gone', customer_id: 'c_pinky', intent: 'credit', amount: 40, status: 'deleted', created_at: '2026-12-11T07:00:00.000Z' }
  ]
});
function balances(doc) {
  const b = {};
  for (const e of doc.entries) if (e.status !== 'deleted') b[e.customer_id] = (b[e.customer_id] || 0) + (e.intent === 'credit' ? e.amount : -e.amount);
  return b;
}
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

async function start({ env = {}, store, fetch: f } = {}) {
  const dir = tmp();
  const ledgerStore = createStorage({ driver: 'json', dataDir: dir });
  await ledgerStore.saveKhata(K, ledgerDoc(), { version: 0 });
  store = store || jsonStockStore({ dataDir: dir });
  const handle = createStockRoutes({ store, env, fetch: f });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const khataId = String(req.headers['x-khata'] || 'default');
    const row = khataId === 'default' ? null : await ledgerStore.loadKhata(khataId);
    // frozen: any write to the ledger by stock code would throw in strict mode
    const ledger = deepFreeze(row ? row.data : ledgerDoc());
    if (!(await handle(req, res, url, { khataId, ledger }))) { res.writeHead(404); res.end('{}'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body, { khata = K, type = 'application/json', raw } = {}) => {
    const headers = { 'Content-Type': type };
    if (khata) headers['X-Khata'] = khata;
    const r = await fetch(base + p, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    const bytes = Buffer.from(await r.arrayBuffer());
    const text = bytes.toString('utf8');
    let json = null; try { json = JSON.parse(text); } catch (e) { /* csv */ }
    return { status: r.status, json, text, bytes, type: r.headers.get('content-type') };
  };
  const ledgerFile = path.join(dir, 'khata', K + '.json');
  return { dir, call, ledgerFile, ledgerStore, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
const cid = () => 'cl_' + Math.random().toString(36).slice(2, 12);

test('HARD RULE: every stock action leaves the ledger file byte-identical and balances unchanged', async () => {
  const s = await start({ env: { PLUS_DEMO_KHATAS: K } });
  try {
    const bytes = fs.readFileSync(s.ledgerFile);
    const bal = balances(ledgerDoc());
    const same = async (what) => {
      assert.ok(fs.readFileSync(s.ledgerFile).equals(bytes), `ledger file changed after: ${what}`);
      assert.deepStrictEqual(balances((await s.ledgerStore.loadKhata(K)).data), bal, `balances changed after: ${what}`);
    };
    const step = async (what, method, p, body, want) => {
      const r = await s.call(method, p, body);
      assert.strictEqual(r.status, want, `${what}: ${r.text}`);
      await same(what);
      return r.json;
    };
    await step('enable', 'PUT', '/api/stock/settings', { enabled: true }, 200);
    const it = (await step('add item', 'POST', '/api/stock/items', { client_id: cid(), name: 'Cheeni', unit_kind: 'weight', display_unit: 'kg', opening_qty: 10, opening_unit: 'kilo' }, 201)).item;
    await step('stock in', 'POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'stock_in', qty: 5, unit: 'kg', source: 'voice' }, 201);
    await step('sale link', 'POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 2, unit: 'kilo', entry_id: 'e_1' }, 201);
    await step('cash sale', 'POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'cash_sale', qty: 1, unit: 'kg' }, 201);
    await step('adjust', 'POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'adjust', qty: -500, unit: 'gram' }, 201);
    await step('recount', 'POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'recount', qty: 9, unit: 'kg' }, 201);
    await step('batch', 'POST', '/api/stock/movements/batch', { movements: [{ client_id: cid(), item_id: it.id, kind: 'stock_in', qty: 1, unit: 'kg', source: 'csv' }] }, 201);
    await step('edit item', 'PATCH', `/api/stock/items/${it.id}`, { min_qty: 3, min_unit: 'kg', buy_price: 42, sell_price: 45 }, 200);
    await step('read', 'GET', '/api/stock', undefined, 200);
    await step('insights', 'GET', '/api/stock/insights', undefined, 200);
    await step('export', 'GET', '/api/stock/export.csv', undefined, 200);
    await step('pause', 'PUT', '/api/stock/settings', { paused: true }, 200);
    await step('resume', 'PUT', '/api/stock/settings', { paused: false }, 200);
    await step('disable', 'PUT', '/api/stock/settings', { enabled: false }, 200);
    await step('enable again', 'PUT', '/api/stock/settings', { enabled: true }, 200);
    await step('delete item', 'PATCH', `/api/stock/items/${it.id}`, { archived: true }, 200);
    await step('reset stock', 'DELETE', '/api/stock', { confirm: 'yes' }, 200);
    assert.ok(!fs.existsSync(path.join(s.dir, 'stock', K + '.json')), 'reset deletes the stock document only');
    await same('end');
  } finally { await s.close(); }
});

test('stock lives in its own document; on-hand is never written to it', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { client_id: cid(), name: 'Cheeni', unit_kind: 'weight', opening_qty: 10, opening_unit: 'kg' })).json.item;
    const file = path.join(s.dir, 'stock', K + '.json');
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!/on_hand/.test(raw), 'no on_hand in the stored document');
    assert.strictEqual(it.on_hand_base, 10000, 'computed in the answer');
    assert.strictEqual(it.min_base, 3000, 'suggested threshold = 25% of the opening stock, rounded to whole kg');
  } finally { await s.close(); }
});

test('flow: 10 kg in, Pinky buys 2 kg on udhaar, 6 kg cash sale -> low alert + WhatsApp list', async () => {
  const s = await start();
  try {
    let r = await s.call('GET', '/api/stock');
    assert.deepStrictEqual([r.json.enabled, r.json.items.length, r.json.plan], [false, 0, 'free']);
    r = await s.call('PUT', '/api/stock/settings', { enabled: true });
    assert.strictEqual(r.json.enabled, true);
    const it = (await s.call('POST', '/api/stock/items', { client_id: cid(), name: 'Cheeni', unit_kind: 'weight', min_qty: 3, min_unit: 'kg' })).json.item;
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'stock_in', qty: 10, unit: 'kilo', price_per_unit: 42, source: 'voice', transcript: '10 kilo cheeni aayi' });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.item.on_hand_display, '≈ 10 kg');
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 2, unit: 'kilo', entry_id: 'e_1' });
    assert.strictEqual(r.json.item.on_hand_base, 8000);
    assert.deepStrictEqual(r.json.alerts, []);
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'cash_sale', qty: 6, unit: 'kg' });
    assert.strictEqual(r.json.item.low, true);
    assert.deepStrictEqual(r.json.alerts, [{ item_id: it.id, name: 'Cheeni', on_hand_display: '≈ 2 kg', on_hand_display_hi: '≈ 2 kilo' }]);
    r = await s.call('GET', '/api/stock');
    assert.strictEqual(r.json.reorder_text.hi, '*Sharma Store - Mangwana hai*\n1. Cheeni - 7 kilo');
  } finally { await s.close(); }
});

test('movements: duplicate client_id saved once; sale linked once per entry; unknown entry refused', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight', opening_qty: 10, opening_unit: 'kg' })).json.item;
    const body = { client_id: 'cl_same', item_id: it.id, kind: 'cash_sale', qty: 1, unit: 'kg' };
    assert.strictEqual((await s.call('POST', '/api/stock/movements', body)).status, 201);
    const again = await s.call('POST', '/api/stock/movements', body);
    assert.deepStrictEqual([again.status, again.json.duplicate], [200, true]);
    await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 1, unit: 'kg', entry_id: 'e_2' });
    const twice = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 1, unit: 'kg', entry_id: 'e_2' });
    assert.strictEqual(twice.json.duplicate, true);
    assert.strictEqual((await s.call('GET', '/api/stock')).json.items[0].on_hand_base, 8000);
    let r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 1, unit: 'kg', entry_id: 'e_nope' });
    assert.deepStrictEqual([r.status, r.json.error], [404, 'entry_not_found']);
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', qty: 1, unit: 'kg', entry_id: 'e_gone' });
    assert.deepStrictEqual([r.status, r.json.error], [404, 'entry_not_found'], 'a deleted entry cannot be linked');
    // sale with no quantity spoken: saved as "quantity not given", stock unchanged
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'sale', entry_id: 'e_1' });
    assert.strictEqual(r.status, 201);
    assert.deepStrictEqual([r.json.item.on_hand_base, r.json.item.unknown_qty_sales], [8000, 1]);
  } finally { await s.close(); }
});

test('validation: hi+en errors for bad unit, unit mismatch, pack size, qty, kind, name, phone, confirm', async () => {
  const s = await start();
  try {
    let r = await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' });
    assert.deepStrictEqual([r.status, r.json.error], [409, 'stock_off']);
    assert.ok(r.json.message_hi && r.json.message_en);
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' })).json.item;
    const mv = (b) => s.call('POST', '/api/stock/movements', Object.assign({ client_id: cid(), item_id: it.id, kind: 'stock_in' }, b));
    const cases = [
      [mv({ qty: 2, unit: 'litre' }), 400, 'unit_mismatch'],
      [mv({ qty: 2, unit: 'bucket' }), 400, 'bad_unit'],
      [mv({ qty: 2, unit: 'packet' }), 400, 'pack_size_needed'],
      [mv({ qty: -2, unit: 'kg' }), 400, 'bad_qty'],
      [mv({ qty: '2', unit: 'kg' }), 400, 'bad_qty'],
      [mv({ qty: 0, unit: 'kg' }), 400, 'bad_qty'],
      [mv({ unit: 'kg' }), 400, 'bad_qty'],
      [mv({ qty: 2, unit: 'kg', kind: 'steal' }), 400, 'bad_kind'],
      [mv({ qty: 2, unit: 'kg', item_id: 's_nope' }), 404, 'item_not_found'],
      [mv({ qty: 2, unit: 'kg', price_per_unit: -1 }), 400, 'bad_price'],
      [s.call('POST', '/api/stock/items', { name: '   ', unit_kind: 'weight' }), 400, 'bad_name'],
      [s.call('POST', '/api/stock/items', { name: 'Tel', unit_kind: 'liquid' }), 400, 'bad_unit'],
      [s.call('POST', '/api/stock/items', { name: 'Tel', unit_kind: 'volume', display_unit: 'kg' }), 400, 'unit_mismatch'],
      [s.call('POST', '/api/stock/items', { name: 'shakkar', unit_kind: 'weight' }), 409, 'item_exists'],
      [s.call('POST', '/api/stock/items', { name: 'चीनी', unit_kind: 'weight' }), 409, 'item_exists'],
      [s.call('PATCH', `/api/stock/items/${it.id}`, { unit_kind: 'volume' }), 400, 'unit_mismatch'],
      [s.call('PUT', '/api/stock/settings', { distributor: { name: 'Gupta', phone: '12345' } }), 400, 'bad_phone'],
      [s.call('DELETE', '/api/stock', {}), 400, 'confirm_required'],
      [s.call('POST', '/api/stock/movements', null, { raw: '{oops' }), 400, 'bad_request'],
      [s.call('POST', '/api/stock/movements', null, { raw: '[]' }), 400, 'bad_request'],
      [s.call('POST', '/api/stock/movements', null, { raw: 'x'.repeat(20000) }), 413, 'too_large'],
      [s.call('GET', '/api/stock/nothing'), 404, 'not_found']
    ];
    for (const [p, status, error] of cases) {
      const r2 = await p;
      assert.deepStrictEqual([r2.status, r2.json && r2.json.error], [status, error], r2.text);
      assert.ok(r2.json.message_hi && r2.json.message_en, 'friendly message in both languages');
    }
    r = await s.call('PUT', '/api/stock/settings', { distributor: { name: 'Gupta Traders', phone: '+91 98765 43210' } });
    assert.deepStrictEqual(r.json.settings.distributor, { name: 'Gupta Traders', phone: '+919876543210' });
  } finally { await s.close(); }
});

test('pause: movements refused while paused, ledger-side nothing; resume gives a recount card, no back-fill', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight', opening_qty: 10, opening_unit: 'kg' })).json.item;
    let r = await s.call('PUT', '/api/stock/settings', { paused: true });
    assert.strictEqual(r.json.paused, true);
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'cash_sale', qty: 1, unit: 'kg' });
    assert.deepStrictEqual([r.status, r.json.error], [409, 'stock_paused']);
    r = await s.call('PUT', '/api/stock/settings', { paused: false });
    assert.deepStrictEqual([r.json.paused, r.json.resume_card], [false, true]);
    assert.strictEqual(r.json.items[0].on_hand_base, 10000);
    // turning off keeps the data; turning on again = resume (recount card), not a fresh start
    r = await s.call('PUT', '/api/stock/settings', { enabled: false });
    assert.strictEqual(r.json.enabled, false);
    r = await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'cash_sale', qty: 1, unit: 'kg' });
    assert.strictEqual(r.json.error, 'stock_off');
    r = await s.call('PUT', '/api/stock/settings', { enabled: true });
    assert.deepStrictEqual([r.json.resume_card, r.json.items[0].on_hand_base], [true, 10000]);
  } finally { await s.close(); }
});

test('privacy: one khata never sees another khata\'s stock; the shared default khata has no stock', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' });
    const other = await s.call('GET', '/api/stock', undefined, { khata: K2 });
    assert.deepStrictEqual([other.json.enabled, other.json.items.length], [false, 0]);
    const def = await s.call('GET', '/api/stock', undefined, { khata: null });
    assert.deepStrictEqual([def.status, def.json.error], [400, 'khata_required']);
  } finally { await s.close(); }
});

test('Plus gating: the server decides the plan; free gets 402 with one preview insight', async () => {
  // PLUS_GATE=on: the Plus path (off by default for the finale, see test/stock-demo.test.js)
  const s = await start({ env: { PLUS_DEMO_KHATAS: 'someoneelse000000001', PLUS_GATE: 'on' } });
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight', opening_qty: 3, opening_unit: 'kg', buy_price: 42, sell_price: 45 })).json.item;
    await s.call('POST', '/api/stock/movements', { client_id: cid(), item_id: it.id, kind: 'cash_sale', qty: 2, unit: 'kg' });
    // a client claiming Plus is ignored
    const r = await s.call('GET', '/api/stock/insights?plan=plus');
    assert.strictEqual(r.status, 402);
    assert.strictEqual(r.json.error, 'plus_required');
    assert.ok(r.json.preview && r.json.preview.text_hi, 'one live insight as a preview');
    assert.ok(r.json.total >= 1);
  } finally { await s.close(); }
  const p = await start({ env: { PLUS_DEMO_KHATAS: `abc, ${K}`, PLUS_GATE: 'on' } });
  try {
    await p.call('PUT', '/api/stock/settings', { enabled: true });
    const r = await p.call('GET', '/api/stock/insights');
    assert.deepStrictEqual([r.status, r.json.plan, Array.isArray(r.json.insights)], [200, 'plus', true]);
    assert.strictEqual((await p.call('GET', '/api/stock')).json.plan, 'plus');
  } finally { await p.close(); }
});

test('STOCK_FEATURE=off: every stock route is 404, other paths are not handled', async () => {
  const s = await start({ env: { STOCK_FEATURE: 'off' } });
  try {
    for (const [m, p] of [['GET', '/api/stock'], ['PUT', '/api/stock/settings'], ['GET', '/api/stock/insights']]) {
      assert.strictEqual((await s.call(m, p, m === 'PUT' ? { enabled: true } : undefined)).status, 404, p);
    }
  } finally { await s.close(); }
  const handle = createStockRoutes({ store: jsonStockStore({ dataDir: tmp() }), env: {} });
  assert.strictEqual(await handle({}, {}, new URL('http://x/api/stockpile'), { khataId: K }), false);
  assert.strictEqual(await handle({}, {}, new URL('http://x/api/state'), { khataId: K }), false);
});

test('a failing stock store answers 503 stock_unavailable on stock routes only', async () => {
  const down = { name: 'down', needsKhataRow: false, async load() { throw new StorageError('unavailable', 'down'); }, async save() { throw new StorageError('unavailable', 'down'); }, async remove() {} };
  const s = await start({ store: down });
  try {
    const before = fs.readFileSync(s.ledgerFile);
    for (const [m, p, b] of [['GET', '/api/stock'], ['PUT', '/api/stock/settings', { enabled: true }]]) {
      const r = await s.call(m, p, b);
      assert.deepStrictEqual([r.status, r.json.error, r.json.retry], [503, 'stock_unavailable', true]);
    }
    assert.ok(fs.readFileSync(s.ledgerFile).equals(before));
  } finally { await s.close(); }
});

test('CSV export: Excel-friendly, formula injection neutralised', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    await s.call('POST', '/api/stock/items', { name: '=HYPERLINK("x")', unit_kind: 'count', opening_qty: 12, opening_unit: 'piece', min_qty: 2, min_unit: 'pc' });
    const r = await s.call('GET', '/api/stock/export.csv');
    assert.match(r.type, /text\/csv/);
    assert.ok(r.text.startsWith('\uFEFFitem,on hand,unit,min,buy,sell,last in,last sale'));
    assert.ok(r.text.includes('"\'=HYPERLINK(""x"")",12,pc,2 pc'), r.text);
  } finally { await s.close(); }
});

test('import preview: CSV and typed lines are read, matched, and never saved', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' });
    const file = path.join(s.dir, 'stock', K + '.json');
    const before = fs.readFileSync(file);
    let r = await s.call('POST', '/api/stock/import/preview', null, { type: 'text/csv', raw: 'Item,Qty,Unit,Rate\nshakkar,10,kg,42\nSabun,5,pc,30\n' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.source, 'csv');
    assert.deepStrictEqual(r.json.rows.map((x) => [x.name_as_written, !!x.item_ref, x.qty, x.unit]), [['shakkar', true, 10, 'kg'], ['Sabun', false, 5, 'pc']]);
    r = await s.call('POST', '/api/stock/import/preview', null, { type: 'text/plain', raw: 'चीनी 5 किलो\nTel 2 litre' });
    assert.deepStrictEqual(r.json.rows.map((x) => x.qty), [5, 2]);
    assert.ok(fs.readFileSync(file).equals(before), 'preview never saves');
    r = await s.call('POST', '/api/stock/import/preview', null, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', raw: 'PK..' });
    assert.deepStrictEqual([r.status, r.json.error], [415, 'unsupported_type']);
    r = await s.call('POST', '/api/stock/import/preview', null, { type: 'text/csv', raw: 'a,1\n'.repeat(60000) });
    assert.deepStrictEqual([r.status, r.json.error], [413, 'too_large']);
    // photo reading is off unless STOCK_PHOTO=sarvam + key + Plus
    r = await s.call('POST', '/api/stock/import/preview', null, { type: 'image/jpeg', raw: Buffer.from([0xff, 0xd8, 0xff, 0]) });
    assert.deepStrictEqual([r.status, r.json.error], [501, 'photo_off']);
  } finally { await s.close(); }
});

test('batch: all-or-nothing with the bad row index; duplicates skipped', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    const it = (await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' })).json.item;
    let r = await s.call('POST', '/api/stock/movements/batch', { movements: [
      { client_id: 'b1', item_id: it.id, kind: 'stock_in', qty: 10, unit: 'kg', source: 'csv' },
      { client_id: 'b2', item_id: it.id, kind: 'stock_in', qty: 2, unit: 'litre', source: 'csv' }
    ] });
    assert.deepStrictEqual([r.status, r.json.error, r.json.row], [400, 'unit_mismatch', 1]);
    assert.strictEqual((await s.call('GET', '/api/stock')).json.items[0].on_hand_base, 0, 'nothing saved');
    r = await s.call('POST', '/api/stock/movements/batch', { movements: [{ client_id: 'b1', item_id: it.id, kind: 'stock_in', qty: 10, unit: 'kg' }] });
    assert.deepStrictEqual([r.status, r.json.saved], [201, 1]);
    r = await s.call('POST', '/api/stock/movements/batch', { movements: [{ client_id: 'b1', item_id: it.id, kind: 'stock_in', qty: 10, unit: 'kg' }] });
    assert.deepStrictEqual([r.status, r.json.saved, r.json.duplicates], [200, 0, 1]);
    r = await s.call('POST', '/api/stock/movements/batch', { movements: Array.from({ length: 201 }, (_, i) => ({ client_id: 'x' + i })) });
    assert.strictEqual(r.json.error, 'bad_row');
  } finally { await s.close(); }
});

test('photo (Sarvam Document AI, mocked): job -> upload -> poll -> text -> rows; failure is a friendly 502', async () => {
  const calls = [];
  const mkFetch = (finalState) => async (url, opts = {}) => {
    calls.push([opts.method || 'GET', String(url).replace(/^https?:\/\/[^/]+/, '')]);
    assert.ok(!String(url).includes('test-sarvam-key'), 'key never in a URL');
    const ok = (j) => new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/doc-digitization/job/v1')) return ok({ job_id: 'job_1' });
    if (url.endsWith('/upload-files')) return ok({ upload_urls: { 'list.jpg': { file_url: 'https://blob.example/up' } } });
    if (url === 'https://blob.example/up') return new Response('', { status: 201 });
    if (url.endsWith('/start')) return ok({});
    if (url.endsWith('/status')) return ok({ job_state: finalState });
    if (url.endsWith('/download-files')) return ok({ download_urls: { 'out.md': { file_url: 'https://blob.example/out.md' } } });
    if (url === 'https://blob.example/out.md') return new Response('| Cheeni | 10 kg | 42 |\n| Tel | 5 L |', { status: 200 });
    return new Response('', { status: 404 });
  };
  const env = { STOCK_PHOTO: 'sarvam', SARVAM_API_KEY: 'test-sarvam-key', PLUS_DEMO_KHATAS: K, SARVAM_DOC_BASE: 'https://sarvam.example' };
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
  let s = await start({ env, fetch: mkFetch('Completed') });
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    await s.call('POST', '/api/stock/items', { name: 'Cheeni', unit_kind: 'weight' });
    let r = await s.call('POST', '/api/stock/import/preview', null, { type: 'image/jpeg', raw: jpg });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.source, 'photo');
    assert.deepStrictEqual(r.json.rows.map((x) => [x.name_as_written, x.qty, x.unit, x.price]), [['Cheeni', 10, 'kg', 42], ['Tel', 5, 'l', null]]);
    assert.ok(r.json.rows[0].confidence < 1, 'photo rows are never fully trusted');
    r = await s.call('POST', '/api/stock/import/preview', null, { type: 'image/jpeg', raw: Buffer.from('not a jpeg at all') });
    assert.deepStrictEqual([r.status, r.json.error], [415, 'unsupported_type']);
  } finally { await s.close(); }
  s = await start({ env, fetch: mkFetch('Failed') });
  try {
    const r = await s.call('POST', '/api/stock/import/preview', null, { type: 'image/jpeg', raw: jpg });
    assert.deepStrictEqual([r.status, r.json.error], [502, 'ocr_failed']);
    assert.ok(r.json.message_hi && r.json.message_en);
  } finally { await s.close(); }
});

test('supabase stock store: own table, version-checked, on-hand refused (fake PostgREST)', async () => {
  const fake = createFakeSupabase({ table: 'khata_stock' });
  const url = await fake.listen();
  try {
    const st = supabaseStockStore({ url, key: fake.key });
    assert.strictEqual(await st.load(K), null);
    const d = { schema: 1, settings: { enabled: true }, items: [], movements: [] };
    assert.deepStrictEqual(await st.save(K, d, { version: 0 }), { version: 1 });
    assert.deepStrictEqual((await st.load(K)).data, d);
    assert.deepStrictEqual(await st.save(K, d, { version: 1 }), { version: 2 });
    await assert.rejects(st.save(K, d, { version: 1 }), (e) => e.code === 'conflict');
    await assert.rejects(st.save(K, { ...d, items: [{ id: 's', on_hand: 3 }] }, { version: 2 }), (e) => e.code === 'rejected');
    assert.ok(fake.calls.every((c) => c.path === '/rest/v1/khata_stock'), 'never touches the khata table');
    await st.remove(K);
    assert.strictEqual(await st.load(K), null);
    fake.setFailing(true);
    await assert.rejects(st.load(K), (e) => e.code === 'unavailable' && !/test-secret-key/.test(e.message));
  } finally { await fake.close(); }
});

test('supabase: the khata row is created before the first stock write (foreign key)', async () => {
  const order = [];
  const store = { name: 'fk', needsKhataRow: true, data: null,
    async load() { return this.data ? { data: this.data, version: 1 } : null; },
    async save(id, d) { order.push('stock'); this.data = d; return { version: 1 }; }, async remove() {} };
  const handle = createStockRoutes({ store, env: {} });
  const server = http.createServer((req, res) => handle(req, res, new URL(req.url, 'http://x'), { khataId: K, ledger: ledgerDoc(), ensureKhata: async () => order.push('khata') }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/stock/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"enabled":true}' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(order, ['khata', 'stock']);
  } finally { server.closeAllConnections(); server.close(); }
});

// Once server.js mounts the routes (createApp({ storage, stockStore })), this proves a broken stock
// store never blocks a ledger save. Skipped until then.
test('server.js: failing stock storage -> POST /api/entries still 201', async (t) => {
  const { createApp } = require('../server.js');
  const dir = tmp();
  const down = { name: 'down', needsKhataRow: false, async load() { throw new StorageError('unavailable', 'down'); }, async save() { throw new StorageError('unavailable', 'down'); }, async remove() {} };
  const app = createApp({ storage: createStorage({ driver: 'json', dataDir: dir }), stockStore: down });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = (m, p, b) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Khata': K }, body: b && JSON.stringify(b) });
  try {
    const probe = await call('GET', '/api/stock');
    if (probe.status === 404) { t.skip('stock routes not mounted in server.js yet'); return; }
    assert.strictEqual(probe.status, 503);
    const st = await (await call('GET', '/api/state')).json();
    const cust = st.customers[0];
    const r = await call('POST', '/api/entries', { customer_id: cust.id, intent: 'credit', amount: 50, client_id: cid() });
    assert.strictEqual(r.status, 201);
  } finally { await app.close(); }
});
