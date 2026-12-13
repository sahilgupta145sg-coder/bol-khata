// Finale: demo stock (POST /api/stock/demo) and the stock report (GET /api/stock/insights -> report),
// through the real server with json storage. Stock never touches the ledger.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server.js');
const { createStorage } = require('../storage.js');
const Stock = require('../stock.js');

const K = 'stockdemo00000000001';

async function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-sdemo-'));
  const storage = createStorage({ driver: 'json', dataDir: dir });
  const app = createApp(Object.assign({ storage, audioDir: path.join(dir, 'audio'), stockStore: Stock.jsonStockStore({ dataDir: dir }) }, opts));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Khata': K }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* */ }
    return { status: r.status, json, text };
  };
  await call('POST', '/api/reset', { confirm: 'yes', name: 'Demo', demo: true });
  return { app, call, dir, close: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const devanagari = /[ऀ-ॿ]/;

test('demo stock: 15 kirana items, 21 days of dated deliveries and sales; the ledger is untouched', async () => {
  const s = await start();
  try {
    const ledger = JSON.stringify((await s.call('GET', '/api/state')).json.customers);
    assert.strictEqual((await s.call('POST', '/api/stock/demo', {})).status, 400, 'needs confirm');
    const r = await s.call('POST', '/api/stock/demo', { confirm: 'yes' });
    assert.strictEqual(r.status, 201, r.text);
    const st = r.json.stock;
    assert.strictEqual(st.enabled, true);
    assert.strictEqual(st.items.length, 15);
    for (const n of ['cheeni', 'atta', 'chawal', 'toor dal', 'tel', 'chai patti', 'maggi', 'parle-g', 'namak', 'sabun', 'doodh', 'besan', 'haldi', 'ande', 'bread']) {
      assert.ok(st.items.some((i) => i.name.toLowerCase().startsWith(n)), n);
    }
    assert.ok(st.items.every((i) => i.buy_price > 0 && i.sell_price > i.buy_price), 'buy and sell prices');
    const low = st.items.filter((i) => i.low).map((i) => i.name.toLowerCase());
    assert.ok(low.some((n) => n.startsWith('tel')) && low.some((n) => n.startsWith('chai patti')), 'two below threshold: ' + low);
    assert.strictEqual(JSON.stringify((await s.call('GET', '/api/state')).json.customers), ledger, 'ledger untouched');
    // again: same demo, nothing doubled
    const again = await s.call('POST', '/api/stock/demo', { confirm: 'yes' });
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.json.duplicate, true);
    assert.strictEqual(again.json.stock.items.length, 15);
  } finally { await s.close(); }
});

test('demo stock refuses to overwrite a real stock list (409) unless replace:true', async () => {
  const s = await start();
  try {
    await s.call('PUT', '/api/stock/settings', { enabled: true });
    await s.call('POST', '/api/stock/items', { client_id: 'mine_1', name: 'Rasgulla', unit_kind: 'count', opening_qty: 5 });
    const r = await s.call('POST', '/api/stock/demo', { confirm: 'yes' });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.error, 'stock_exists');
    assert.ok(devanagari.test(r.json.message_hi) && r.json.message_en);
    const rep = await s.call('POST', '/api/stock/demo', { confirm: 'yes', replace: true });
    assert.strictEqual(rep.status, 201);
    assert.ok(!rep.json.stock.items.some((i) => i.name === 'Rasgulla'));
    assert.strictEqual(rep.json.stock.items.length, 15);
  } finally { await s.close(); }
});

test('stock report for every khata (PLUS_GATE off): top sellers, dead stock value, run-out days, reorder, margins, value, summary hi+en', async () => {
  const s = await start();
  try {
    await s.call('POST', '/api/stock/demo', { confirm: 'yes' });
    const r = await s.call('GET', '/api/stock/insights');
    assert.strictEqual(r.status, 200, r.text);
    const rep = r.json.report;
    const nm = (x) => x.name.toLowerCase();
    const top7 = rep.top_7d.slice(0, 3).map(nm);
    for (const f of ['doodh', 'ande', 'maggi']) assert.ok(top7.some((n) => n.startsWith(f)), 'fast mover ' + f + ' in ' + top7);
    assert.ok(rep.top_21d.length >= 3);
    const dead = rep.dead.map(nm);
    assert.ok(dead.some((n) => n.startsWith('haldi')), 'dead: ' + dead);
    assert.ok(rep.dead.every((d) => d.value_locked > 0));
    assert.ok(rep.slow.map(nm).some((n) => n.startsWith('besan')), 'slow: ' + rep.slow.map(nm));
    const bread = rep.cover.find((c) => nm(c).startsWith('bread'));
    assert.ok(bread.runs_out_days >= 1 && bread.runs_out_days <= 3, 'bread runs out in ~2 days: ' + bread.runs_out_days);
    const order = rep.reorder.find((x) => nm(x).startsWith('bread'));
    assert.ok(order && order.qty_base > 0 && order.qty_display);
    assert.ok(rep.margins.length >= 10 && rep.margins.every((m) => m.margin_pct > 0));
    assert.ok(rep.total_value > 0);
    assert.ok(devanagari.test(rep.summary_hi) && rep.summary_en);
    assert.ok(rep.lines.length >= 3 && rep.lines.every((l) => devanagari.test(l.hi) && l.en));
    assert.strictEqual(r.json.plan, 'free', 'no Plus needed for the finale');
    assert.ok(Array.isArray(r.json.insights));
  } finally { await s.close(); }
  const g = await start({ stockEnv: { PLUS_GATE: 'on' } });
  try {
    await g.call('POST', '/api/stock/demo', { confirm: 'yes' });
    assert.strictEqual((await g.call('GET', '/api/stock/insights')).status, 402, 'PLUS_GATE=on keeps the Plus path');
  } finally { await g.close(); }
});

test('the assistant snapshot carries 3 stock insight lines once stock has data', async () => {
  let seen = null;
  const fake = async (url, init) => {
    const body = JSON.parse(init.body);
    const last = body.messages[body.messages.length - 1].content;
    seen = JSON.parse(last.match(/SHOP SNAPSHOT: (\{[\s\S]*\})\n\nUTTERANCE/)[1]);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ say: 'ok', ask: null, actions: [] }) } }] }), { status: 200 });
  };
  const s = await start({ keys: { sarvam: 'k' }, assistantFetch: fake, limits: { aiIpShare: 1 } });
  try {
    await s.call('POST', '/api/stock/demo', { confirm: 'yes' });
    await s.call('POST', '/api/assistant', { text: 'stock ka hisaab batao' });
    assert.ok(seen && seen.facts && Array.isArray(seen.facts.stock_insights), JSON.stringify(seen && seen.facts));
    assert.strictEqual(seen.facts.stock_insights.length, 3);
    assert.ok(Buffer.byteLength(JSON.stringify(seen)) <= 6000);
  } finally { await s.close(); }
});
