// Stock logic (ADR 003): units, item names, on-hand computation, alerts, reorder text, insights,
// CSV / text-line import, stock document shape check. Pure functions, no server.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../stock.js');

const W = { unit_kind: 'weight', display_unit: 'kg' };
const item = (over = {}) => ({ id: 's_1', name: 'Cheeni', names: ['Cheeni'], group: 'cheeni', unit_kind: 'weight', display_unit: 'kg', pack_base: null, packs: {}, min_base: 5000, archived: false, created_at: '2026-12-01T00:00:00.000Z', ...over });
const mv = (kind, qty, at, over = {}) => ({ id: 'm_' + Math.random().toString(36).slice(2), client_id: null, item_id: 's_1', kind, qty_base: qty, entry_id: null, at, ...over });
const doc = (items, movements, settings = {}) => ({ schema: 1, settings: { enabled: true, paused_at: null, pauses: [], ...settings }, items, movements });
const ledger = (entries = []) => ({ shop: { name: 'Sharma Store' }, customers: [], entries });

test('units: kg/g/pao/litre/ml/dozen/packet in Roman and Devanagari convert to base units', () => {
  const cases = [
    [2, 'kilo', W, 2000], [1, 'kg', W, 1000], [1, 'किलो', W, 1000], [1.5, 'kilo', W, 1500], [250, 'gram', W, 250],
    [500, 'ग्राम', W, 500], [1, 'pao', W, 250], [2, 'पाव', W, 500],
    [1, 'litre', { unit_kind: 'volume' }, 1000], [2, 'लीटर', { unit_kind: 'volume' }, 2000], [500, 'ml', { unit_kind: 'volume' }, 500],
    [1, 'darjan', { unit_kind: 'count' }, 12], [3, 'piece', { unit_kind: 'count' }, 3], [4, 'पैकेट', { unit_kind: 'count' }, 4],
    [2, 'packet', { unit_kind: 'weight', pack_base: 500 }, 1000], [1, 'bori', { unit_kind: 'weight', packs: { bori: 50000 } }, 50000],
    [1, 'peti', { unit_kind: 'count', packs: { peti: 48 } }, 48]
  ];
  for (const [q, u, it, base] of cases) assert.strictEqual(S.toBase(q, u, it).base, base, `${q} ${u}`);
});

test('units: wrong unit for the item is refused, never converted silently', () => {
  assert.strictEqual(S.toBase(2, 'litre', W).error, 'unit_mismatch');      // litres of cheeni
  assert.strictEqual(S.toBase(2, 'kilo', { unit_kind: 'count' }).error, 'unit_mismatch');
  assert.strictEqual(S.toBase(2, 'packet', W).error, 'pack_size_needed');  // pack size never guessed
  assert.strictEqual(S.toBase(1, 'bori', { unit_kind: 'count' }).error, 'pack_size_needed');
  assert.strictEqual(S.toBase(2, 'bucket', W).error, 'bad_unit');
  assert.strictEqual(S.toBase(-1, 'kg', W).error, 'bad_qty');
  assert.strictEqual(S.toBase(NaN, 'kg', W).error, 'bad_qty');
  assert.strictEqual(S.toBase(2e6, 'kg', W).error, 'bad_qty');
});

test('display: ≈ quantities in en and hi, small amounts in g/ml, never negative', () => {
  assert.strictEqual(S.displayQty(3000, item(), 'en'), '3 kg');
  assert.strictEqual(S.displayQty(3000, item(), 'hi'), '3 kilo');
  assert.strictEqual(S.displayQty(750, item(), 'en'), '750 g');
  assert.strictEqual(S.displayQty(2500, { unit_kind: 'volume', display_unit: 'l' }, 'en'), '2.5 L');
  assert.strictEqual(S.displayQty(12, { unit_kind: 'count', display_unit: 'pc' }, 'hi'), '12 piece');
  assert.strictEqual(S.displayQty(-500, item(), 'en'), '0 g');
});

test('item names: cheeni / shakkar / चीनी / sugar all find the same item; spelling slips tolerated', () => {
  const items = [item(), item({ id: 's_2', name: 'Toor dal', names: ['Toor dal'], group: 'toor_dal' }), item({ id: 's_3', name: 'Pyaaz', names: ['Pyaaz'], group: 'pyaaz' })];
  for (const w of ['cheeni', 'Chini', 'shakkar', 'चीनी', 'शक्कर', 'sugar', 'cheenee']) assert.strictEqual(S.matchItem(w, items).item.id, 's_1', w);
  for (const w of ['arhar', 'तुअर', 'tur dal']) assert.strictEqual(S.matchItem(w, items).item.id, 's_2', w);
  for (const w of ['kanda', 'प्याज', 'onion']) assert.strictEqual(S.matchItem(w, items).item.id, 's_3', w);
  assert.strictEqual(S.matchItem('sabun', items), null, 'unknown item -> null, card asks');
  assert.strictEqual(S.matchItem('', items), null);
  assert.strictEqual(S.matchItem('cheeni', [item({ archived: true })]), null, 'archived items never match');
  // the owner's own word for an item works even without a synonym group
  assert.strictEqual(S.matchItem('meetha', [item({ group: null, names: ['Cheeni', 'meetha'] })]).item.id, 's_1');
});

test('on hand: opening + stock in - sales - cash sales ± adjust; recount resets', () => {
  const d = doc([item()], [
    mv('opening', 10000, '2026-12-10T01:00:00Z'),
    mv('stock_in', 5000, '2026-12-10T02:00:00Z'),
    mv('cash_sale', 2000, '2026-12-10T03:00:00Z'),
    mv('sale', 1000, '2026-12-10T04:00:00Z', { entry_id: 'e_1' }),
    mv('adjust', 500, '2026-12-10T05:00:00Z', { adjust_sign: -1 })
  ]);
  const led = ledger([{ id: 'e_1', status: 'saved' }]);
  assert.strictEqual(S.computeItems(d, led)[0].on_hand_base, 11500);
  d.movements.push(mv('recount', 8000, '2026-12-10T06:00:00Z'), mv('cash_sale', 1000, '2026-12-10T07:00:00Z'));
  assert.strictEqual(S.computeItems(d, led)[0].on_hand_base, 7000, 'recount is an absolute count');
  // a movement recorded earlier but arriving later (offline) is placed by time, before the recount
  d.movements.push(mv('cash_sale', 3000, '2026-12-10T05:30:00Z'));
  assert.strictEqual(S.computeItems(d, led)[0].on_hand_base, 7000);
});

test('on hand: a deleted (undone) ledger entry stops counting its linked sale', () => {
  const d = doc([item()], [mv('opening', 10000, '2026-12-10T01:00:00Z'), mv('sale', 2000, '2026-12-10T02:00:00Z', { entry_id: 'e_1' })]);
  assert.strictEqual(S.computeItems(d, ledger([{ id: 'e_1', status: 'saved' }]))[0].on_hand_base, 8000);
  assert.strictEqual(S.computeItems(d, ledger([{ id: 'e_1', status: 'deleted' }]))[0].on_hand_base, 10000);
  assert.strictEqual(S.computeItems(d, ledger([]))[0].on_hand_base, 10000);
});

test('on hand: sale without a spoken quantity is counted as "quantity not given", not guessed', () => {
  const d = doc([item()], [mv('opening', 10000, '2026-12-10T01:00:00Z'), mv('sale', null, '2026-12-10T02:00:00Z', { entry_id: 'e_1' })]);
  const it = S.computeItems(d, ledger([{ id: 'e_1' }]))[0];
  assert.strictEqual(it.on_hand_base, 10000);
  assert.strictEqual(it.unknown_qty_sales, 1);
});

test('low stock: at or under the threshold -> low + alert; reorder = 3 x min - on hand, rounded up', () => {
  const d = doc([item(), item({ id: 's_2', name: 'Tel', names: ['Tel'], group: 'tel', unit_kind: 'volume', display_unit: 'l', min_base: 2000 })], [
    mv('opening', 4200, '2026-12-10T01:00:00Z'),
    mv('opening', 9000, '2026-12-10T01:00:00Z', { item_id: 's_2' })
  ]);
  const v = S.stockView(d, ledger(), 'free');
  assert.deepStrictEqual(v.alerts.map((a) => a.item_id), ['s_1']);
  assert.strictEqual(v.alerts[0].on_hand_display, '≈ 4.2 kg');
  assert.strictEqual(v.alerts[0].on_hand_display_hi, '≈ 4.2 kilo');
  assert.strictEqual(v.reorder[0].qty_base, 11000, '15 kg - 4.2 kg = 10.8 kg -> 11 kg');
  assert.strictEqual(v.reorder_text.hi, '*Sharma Store - Mangwana hai*\n1. Cheeni - 11 kilo');
  assert.strictEqual(v.reorder_text.en, '*Sharma Store - To order*\n1. Cheeni - 11 kg');
  assert.ok(!Object.keys(v.items[0]).includes('balance'));
});

test('reorder rounds up to a whole pack when the item has a pack size', () => {
  const d = doc([item({ pack_base: 5000, min_base: 5000 })], [mv('opening', 1000, '2026-12-10T01:00:00Z')]);
  assert.strictEqual(S.stockView(d, ledger(), 'free').reorder[0].qty_base, 15000);
});

test('never turned on: view is empty and disabled', () => {
  const v = S.stockView(null, ledger(), 'free');
  assert.strictEqual(v.enabled, false);
  assert.deepStrictEqual(v.items, []);
});

test('stock document check refuses a stored on-hand (computed, never stored)', () => {
  assert.doesNotThrow(() => S.checkStockDoc('x', doc([item()], [])));
  assert.throws(() => S.checkStockDoc('x', doc([item({ on_hand: 5 })], [])), /on-hand/);
  assert.throws(() => S.checkStockDoc('x', doc([item({ on_hand_base: 5 })], [])), /on-hand/);
  assert.throws(() => S.checkStockDoc('x', { settings: {}, items: [] }), /shape/);
});

// --- insights -------------------------------------------------------------------------------
const NOW = Date.parse('2026-12-13T06:00:00Z');   // finale morning
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();

test('insights: days left and reorder qty from 14-day velocity; every number is in `numbers`', () => {
  const moves = [mv('opening', 20000, daysAgo(14))];
  for (let i = 1; i <= 7; i++) moves.push(mv('cash_sale', 2000, daysAgo(i)));   // 14 kg in the window
  const d = doc([item({ created_at: daysAgo(20) })], moves);
  const ins = S.computeInsights(d, ledger(), NOW);
  const r = ins.find((x) => x.type === 'reorder');
  assert.ok(r, JSON.stringify(ins));
  assert.strictEqual(r.numbers.per_day_base, 1000);
  assert.strictEqual(r.numbers.days_left, 6);
  assert.strictEqual(r.numbers.order_base, 3000, '1 kg/day x 9 days - 6 kg = 3 kg');
  for (const x of ins) {
    for (const txt of [x.text_hi, x.text_en]) {
      const nums = (txt.match(/\d+(\.\d+)?/g) || []).map(Number);
      const allowed = new Set(Object.values(x.numbers).flatMap((n) => [n, n / 1000]).concat([0]));
      for (const n of nums) assert.ok(allowed.has(n), `${x.type}: ${n} in "${txt}" not in numbers`);
    }
  }
});

test('insights: paused days do not count as days without sales', () => {
  const moves = [mv('opening', 50000, daysAgo(14)), mv('cash_sale', 7000, daysAgo(1))];
  const plain = S.computeInsights(doc([item({ created_at: daysAgo(20) })], moves), ledger(), NOW).find((x) => x.type === 'fast');
  const paused = S.computeInsights(doc([item({ created_at: daysAgo(20) })], moves, { pauses: [{ from: daysAgo(14), to: daysAgo(7) }] }), ledger(), NOW).find((x) => x.type === 'fast');
  assert.strictEqual(plain.numbers.per_day_base, 500);
  assert.strictEqual(paused.numbers.per_day_base, 1000);
});

test('insights: dead stock, margin and festival hint (Christmas 12 days after the finale)', () => {
  const d = doc([
    item({ created_at: daysAgo(60), buy_price: 42, sell_price: 45 }),
    item({ id: 's_2', name: 'Maida', names: ['Maida'], group: 'maida', created_at: daysAgo(60) })
  ], [mv('opening', 10000, daysAgo(60)), mv('opening', 5000, daysAgo(60), { item_id: 's_2' }), mv('cash_sale', 1000, daysAgo(2))]);
  const ins = S.computeInsights(d, ledger(), NOW);
  const dead = ins.find((x) => x.type === 'dead');
  assert.strictEqual(dead.item_id, 's_2');
  assert.strictEqual(dead.numbers.days_since_sale, 60);
  assert.strictEqual(ins.find((x) => x.type === 'margin').numbers.margin_pct, 7);
  const fest = ins.find((x) => x.type === 'festival');
  assert.ok(fest && /Christmas 12 din/.test(fest.text_hi) && /Cheeni, Maida/.test(fest.text_en), JSON.stringify(fest));
});

// --- import ---------------------------------------------------------------------------------
test('text lines: name, qty, unit, price in Roman and Devanagari; numbers only when written', () => {
  const cases = [
    ['Cheeni 10 kg 42', { name_as_written: 'Cheeni', qty: 10, unit: 'kg', price: 42 }],
    ['10 kilo cheeni @42', { name_as_written: 'cheeni', qty: 10, unit: 'kg', price: 42 }],
    ['चीनी 5 किलो ₹45', { name_as_written: 'चीनी', qty: 5, unit: 'kg', price: 45 }],
    ['Maggi 24 packet', { name_as_written: 'Maggi', qty: 24, unit: 'packet', price: null }],
    ['Tel 5ltr rs 140', { name_as_written: 'Tel', qty: 5, unit: 'l', price: 140 }],
    ['aadha kilo jeera', { name_as_written: 'jeera', qty: 0.5, unit: 'kg', price: null }],
    ['Namak', { name_as_written: 'Namak', qty: null, unit: null, price: null }]
  ];
  for (const [line, want] of cases) assert.deepStrictEqual(S.parseLine(line), want, line);
});

test('CSV: header columns in any order, quoted commas, semicolons, Excel BOM; no header -> line parse', () => {
  assert.deepStrictEqual(S.rowsFromCsv('\uFEFFRate,Item,Qty,Unit\r\n42,Cheeni,10,kg\r\n120,"Toor, dal",5 kg,\r\n'), [
    { name_as_written: 'Cheeni', qty: 10, unit: 'kg', price: 42, sell_price: null },
    { name_as_written: 'Toor, dal', qty: 5, unit: 'kg', price: 120, sell_price: null }
  ]);
  assert.strictEqual(S.rowsFromCsv('naam;matra;ikai\nTel;2;litre\n')[0].unit, 'l');
  assert.deepStrictEqual(S.rowsFromCsv('Cheeni,10,kg\n')[0], { name_as_written: 'Cheeni', qty: 10, unit: 'kg', price: null });
  assert.ok(S.rowsFromCsv(Array.from({ length: 900 }, () => 'a,1').join('\n')).length <= 501, 'row cap');
});

test('preview rows: matched item, unit check and confidence; unknown items flagged, nothing saved', () => {
  const rows = S.previewRows([
    { name_as_written: 'shakkar', qty: 10, unit: 'kg', price: 42 },
    { name_as_written: 'shakkar', qty: 2, unit: 'litre', price: null },
    { name_as_written: 'Sabun', qty: 5, unit: 'pc', price: 30 }
  ], [item()], 'csv');
  assert.strictEqual(rows[0].item_ref, 's_1');
  assert.strictEqual(rows[0].confidence, 1);
  assert.strictEqual(rows[1].unit_ok, false);
  assert.ok(rows[1].confidence < 0.8);
  assert.strictEqual(rows[2].item_ref, null);
  assert.strictEqual(rows[2].group, 'sabun');
});

test('photo text (markdown table from Document AI) becomes lines', () => {
  const md = '# Stock list\n| Item | Qty |\n|---|---|\n| Cheeni | 10 kg |\n| Tel | 5 L |\n';
  const rows = S.linesOfText(md).map(S.parseLine).filter((r) => r.qty != null);
  assert.deepStrictEqual(rows.map((r) => [r.name_as_written, r.qty, r.unit]), [['Cheeni', 10, 'kg'], ['Tel', 5, 'l']]);
});
