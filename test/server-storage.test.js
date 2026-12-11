// Server wiring for durable storage (ADR 001 §6.5) + audit fixes H3, M1, H2 (lazy create).
// In-process tests inject a storage into createApp(); process tests start `node server.js` for real,
// with the json driver and with the supabase driver against a fake PostgREST, and restart it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createApp, mergeDocs } = require('../server.js');
const { StorageError } = require('../storage.js');
const { createFakeSupabase } = require('../e2e/fixtures/fake-supabase.js');

const ROOT = path.join(__dirname, '..');
const K1 = 'srvtest0000000000001';
const K2 = 'srvtest0000000000002';

// in-memory storage with the same contract as storage.js; `fail` makes every call throw 'unavailable'
function memStorage() {
  const rows = new Map();
  const s = {
    name: 'mem', rows, saves: 0, loads: 0, fail: false,
    async loadKhata(id) {
      s.loads++;
      if (s.fail) throw new StorageError('unavailable', 'down');
      const r = rows.get(id);
      return r ? { data: structuredClone(r.data), version: r.version } : null;
    },
    async saveKhata(id, data, { version = 0 } = {}) {
      if (s.fail) throw new StorageError('unavailable', 'down');
      const cur = rows.get(id);
      if ((cur ? cur.version : 0) !== version) throw new StorageError('conflict', 'version changed');
      s.saves++;
      rows.set(id, { data: structuredClone(data), version: version + 1 });
      return { version: version + 1 };
    },
    async health() { return { ok: !s.fail, driver: 'mem', ms: 1 }; },
    async listKhataIds() { return [...rows.keys()].sort(); },
    async deleteKhata(id) { rows.delete(id); }
  };
  return s;
}

async function start(storage) {
  const app = createApp({ storage });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body, khata = K1) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', 'X-Khata': khata },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(4000)
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* html */ }
    return { status: r.status, json, text, type: r.headers.get('content-type') };
  };
  return { app, base, call, close: () => app.close() };
}

const entry = (over = {}) => ({ customer_id: 'c_pinky', intent: 'credit', amount: 70, client_id: 'cl_' + Math.random().toString(36).slice(2), ...over });
const pinky = (state) => state.customers.find((c) => c.id === 'c_pinky').balance;

test('lazy create: health, config and reads never create a khata', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    assert.strictEqual((await s.call('GET', '/api/health')).status, 200);
    assert.strictEqual((await s.call('GET', '/api/config')).status, 200);
    const r = await s.call('GET', '/api/state');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.customers.length > 0, 'a new visitor still sees the demo shop');
    assert.strictEqual(st.saves, 0);
    assert.strictEqual(st.rows.size, 0);
    assert.strictEqual(st.loads, 1, 'health/config do not even load a khata');
  } finally { await s.close(); }
});

test('an entry is saved before 201 and survives a restart (same storage, new app)', async () => {
  const st = memStorage();
  let s = await start(st);
  let before;
  try {
    before = pinky((await s.call('GET', '/api/state')).json);
    const r = await s.call('POST', '/api/entries', entry({ amount: 123 }));
    assert.strictEqual(r.status, 201);
    assert.ok(st.rows.has(K1), 'written to storage before the reply');
  } finally { await s.close(); }
  s = await start(st);
  try {
    assert.strictEqual(pinky((await s.call('GET', '/api/state')).json), before + 123);
  } finally { await s.close(); }
});

test('storage down: 503 storage_unavailable (hi+en), nothing kept; replay after recovery saves once', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    const before = pinky((await s.call('GET', '/api/state')).json);
    await s.call('POST', '/api/entries', entry({ amount: 5 }));        // khata now exists
    st.fail = true;
    const e = entry({ amount: 400 });
    const r = await s.call('POST', '/api/entries', e);
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.json.error, 'storage_unavailable');
    assert.strictEqual(r.json.retry, true);
    assert.ok(r.json.message_hi && r.json.message_en && r.json.message, 'friendly hi + en message');
    assert.doesNotMatch(JSON.stringify(r.json), /down|version|stack/i, 'no internals leak');
    // a khata that is not in memory any more cannot be read while the DB is down
    assert.strictEqual((await s.call('GET', '/api/state')).status, 503);
    st.fail = false;
    assert.strictEqual(pinky((await s.call('GET', '/api/state')).json), before + 5, 'the failed entry was not kept');
    assert.strictEqual((await s.call('POST', '/api/entries', e)).status, 201);
    const again = await s.call('POST', '/api/entries', e);
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.json.duplicate, true);
    assert.strictEqual(pinky((await s.call('GET', '/api/state')).json), before + 405);
  } finally { await s.close(); }
});

test('conflict: someone else wrote the row -> reload, merge, retry; nothing lost or doubled', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: 10 }))).status, 201);
    // another writer adds entry A behind our back and bumps the version
    const row = st.rows.get(K1);
    const doc = structuredClone(row.data);
    doc.entries.push({ id: 'e_remoteA', client_id: null, customer_id: 'c_pinky', intent: 'credit', amount: 1000, items: [], status: 'saved', created_at: new Date().toISOString() });
    st.rows.set(K1, { data: doc, version: row.version + 1 });
    const r = await s.call('POST', '/api/entries', entry({ amount: 20 }));
    assert.strictEqual(r.status, 201);
    const saved = st.rows.get(K1).data;
    assert.ok(saved.entries.some((x) => x.id === 'e_remoteA'), 'remote entry kept');
    assert.ok(saved.entries.some((x) => x.id === r.json.entry.id), 'local entry kept');
    const ids = saved.entries.map((x) => x.id);
    assert.strictEqual(new Set(ids).size, ids.length, 'no duplicates');
    assert.ok((await s.call('GET', '/api/state')).json.entries.some((x) => x.id === 'e_remoteA'), 'memory has the merged doc');
  } finally { await s.close(); }
});

test('mergeDocs: union by id, local wins, shop from local', () => {
  const remote = { shop: { name: 'R' }, customers: [{ id: 'c1', display_name: 'old' }, { id: 'c2' }], entries: [{ id: 'eA', amount: 1 }, { id: 'eC', amount: 3 }] };
  const local = { shop: { name: 'L' }, customers: [{ id: 'c1', display_name: 'new' }], entries: [{ id: 'eB', amount: 2 }, { id: 'eC', amount: 30 }] };
  const m = mergeDocs(remote, local);
  assert.strictEqual(m.shop.name, 'L');
  assert.deepStrictEqual(m.customers.map((c) => c.id).sort(), ['c1', 'c2']);
  assert.strictEqual(m.customers.find((c) => c.id === 'c1').display_name, 'new');
  assert.deepStrictEqual(m.entries.map((e) => e.id).sort(), ['eA', 'eB', 'eC']);
  assert.strictEqual(m.entries.find((e) => e.id === 'eC').amount, 30);
});

test('/api/health touches the DB: db ok / db down, always HTTP 200, cached', async () => {
  const st = memStorage();
  let n = 0;
  const h = st.health; st.health = async () => { n++; return h(); };
  let s = await start(st);
  try {
    const r = await s.call('GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.db, 'ok');
    assert.strictEqual(r.json.storage, 'mem');
    assert.strictEqual(typeof r.json.ms, 'number');
    await s.call('GET', '/api/health');
    assert.strictEqual(n, 1, 'second call within 20 s served from cache');
  } finally { await s.close(); }
  st.fail = true;
  s = await start(st);
  try {
    const r = await s.call('GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.db, 'down');
  } finally { await s.close(); }
});

test('H3: unknown paths answer (app shell) instead of hanging; missing files are 404', async () => {
  const s = await start(memStorage());
  try {
    const r = await s.call('GET', '/some/deep/link');
    assert.strictEqual(r.status, 200);
    assert.match(r.type, /text\/html/);
    assert.match(r.text, /<html/i);
    const js = await s.call('GET', '/nope-missing.js');
    assert.strictEqual(js.status, 404);
    const api = await s.call('GET', '/api/nope');
    assert.strictEqual(api.status, 404);
    assert.ok(api.json.message_hi && api.json.message_en);
  } finally { await s.close(); }
});

test('M1: PATCH /api/entries checks the amount like POST does', async () => {
  const s = await start(memStorage());
  try {
    const r = await s.call('POST', '/api/entries', entry({ amount: 50 }));
    const eid = r.json.entry.id;
    for (const bad of [9e300, -5, 0, 'abc', 10000001]) {
      const p = await s.call('PATCH', '/api/entries/' + eid, { amount: bad });
      assert.strictEqual(p.status, 400, 'amount ' + bad);
      assert.ok(p.json.message_hi && p.json.message_en);
    }
    // 1e999 in raw JSON parses to Infinity
    const inf = await fetch(s.base + '/api/entries/' + eid, { method: 'PATCH', headers: { 'X-Khata': K1, 'Content-Type': 'application/json' }, body: '{"amount":1e999}' });
    assert.strictEqual(inf.status, 400);
    const ok = await s.call('PATCH', '/api/entries/' + eid, { amount: 75.555 });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.json.entry.amount, 75.56);
  } finally { await s.close(); }
});

test('two khatas stay separate', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    await s.call('POST', '/api/entries', entry({ amount: 999 }), K1);
    const a = pinky((await s.call('GET', '/api/state', undefined, K1)).json);
    const b = pinky((await s.call('GET', '/api/state', undefined, K2)).json);
    assert.strictEqual(a - b, 999);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Real process: `node server.js`, killed and started again
// ---------------------------------------------------------------------------------------------
function runServer(env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, PORT: String(port), NODE_ENV: 'test', SEED_DEMO: 'true', WISPR_API_KEY: '', SARVAM_API_KEY: '', LLM_API_KEY: '', ANTHROPIC_API_KEY: '', ...env }
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const base = `http://127.0.0.1:${port}`;
  const ready = (async () => {
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) return; } catch (e) { /* not yet */ }
      if (child.exitCode !== null) throw new Error('server exited: ' + out);
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('server did not start: ' + out);
  })();
  ready.catch(() => {});   // start-up refusal tests never await it
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Khata': K1 }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  return { child, ready, exited, call, output: () => out, stop: () => { child.kill(); return exited; } };
}

async function restartProves(env) {
  let srv = runServer(env);
  await srv.ready;
  const before = pinky((await srv.call('GET', '/api/state')).json);
  const r = await srv.call('POST', '/api/entries', entry({ amount: 321 }));
  assert.strictEqual(r.status, 201);
  await srv.stop();
  srv = runServer(env);
  try {
    await srv.ready;
    assert.strictEqual(pinky((await srv.call('GET', '/api/state')).json), before + 321, 'entry survived the restart');
    return srv;
  } finally { await srv.stop(); }
}

test('process restart, json driver: data survives', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-srv-'));
  try { await restartProves({ STORAGE: 'json', DATA_DIR: dir }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('process restart, supabase driver against a fake PostgREST: data survives, key never printed', async () => {
  const fake = createFakeSupabase({ key: 'sb_secret_fakefakefake123' });
  const url = await fake.listen(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-srv-'));
  try {
    const srv = await restartProves({ STORAGE: 'supabase', SUPABASE_URL: url, SUPABASE_SERVICE_KEY: fake.key, DATA_DIR: dir });
    assert.ok(fake.rows.has(K1), 'row is in the fake database');
    assert.strictEqual(fs.existsSync(path.join(dir, 'khata', K1 + '.json')), false, 'nothing written to local disk');
    assert.match(srv.output(), /storage: supabase/);
    assert.doesNotMatch(srv.output(), /sb_secret_fakefakefake123/);
    assert.ok(fake.calls.every((c) => c.apikey), 'every call carried the key header');
  } finally { await fake.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('start-up refuses STORAGE=supabase without SUPABASE_URL / SUPABASE_SERVICE_KEY', async () => {
  for (const env of [{ STORAGE: 'supabase', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: 'sb_secret_shouldnotprint' }, { STORAGE: 'supabase', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: '' }, { STORAGE: 'mongo' }]) {
    const srv = runServer(env);
    const code = await Promise.race([srv.exited, new Promise((r) => setTimeout(() => r('still running'), 5000))]);
    if (code === 'still running') srv.child.kill();
    assert.strictEqual(code, 1, JSON.stringify(Object.keys(env)));
    assert.match(srv.output(), /SUPABASE|STORAGE/);
    assert.doesNotMatch(srv.output(), /sb_secret_shouldnotprint/);
  }
});

// ---------------------------------------------------------------------------------------------
// Review fixes: merge must never resurrect data; eviction must never drop a khata mid-request
// ---------------------------------------------------------------------------------------------
// someone else writes the row behind our back: apply fn to the stored doc and bump the version
function remoteWrite(st, key, fn) {
  const row = st.rows.get(key);
  const doc = structuredClone(row.data);
  fn(doc);
  st.rows.set(key, { data: doc, version: row.version + 1 });
}
const anEntry = (id, cid, amount, status = 'saved') => ({ id, client_id: null, customer_id: cid, intent: 'credit', amount, items: [], status, created_at: new Date().toISOString() });

test('merge (a): a reset here is not undone by the stale database copy', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: 10 }))).status, 201);
    remoteWrite(st, K1, (d) => d.entries.push(anEntry('e_remoteA', 'c_pinky', 1000)));
    const r = await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Naya Store' });
    assert.strictEqual(r.status, 200);
    const saved = st.rows.get(K1).data;
    assert.strictEqual(saved.shop.name, 'Naya Store');
    assert.deepStrictEqual(saved.customers, []);
    assert.deepStrictEqual(saved.entries, [], 'old entries did not come back');
    assert.deepStrictEqual((await s.call('GET', '/api/state')).json.customers, []);
  } finally { await s.close(); }
});

test('merge (a2): a reset elsewhere wins over this stale copy; the stale write is refused (503), never merged in', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: 10 }))).status, 201);
    remoteWrite(st, K1, (d) => { d.gen = Date.now() + 1000; d.customers = []; d.entries = []; d.shop.name = 'Reset Elsewhere'; });
    const e = entry({ amount: 500 });
    assert.strictEqual((await s.call('POST', '/api/entries', e)).status, 503);
    assert.deepStrictEqual(st.rows.get(K1).data.entries, [], 'no money came back into the reset khata');
    const again = await s.call('POST', '/api/entries', e);     // the phone's retry
    assert.strictEqual(again.status, 400, 'customer is gone after the reset');
    assert.strictEqual((await s.call('GET', '/api/state')).json.shop.name, 'Reset Elsewhere');
  } finally { await s.close(); }
});

test('merge (b): a customer merged away stays gone; a remote-only entry for it moves to the kept customer', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: 10 }))).status, 201);
    remoteWrite(st, K1, (d) => d.entries.push(anEntry('e_mohanRemote', 'c_mohan', 77)));
    const r = await s.call('POST', '/api/customers/c_rakesh/merge', { from_id: 'c_mohan' });
    assert.strictEqual(r.status, 200);
    const saved = st.rows.get(K1).data;
    assert.ok(!saved.customers.some((c) => c.id === 'c_mohan'), 'merged-away customer not resurrected');
    assert.strictEqual(saved.entries.find((x) => x.id === 'e_mohanRemote').customer_id, 'c_rakesh');
    assert.ok(saved.entries.every((x) => saved.customers.some((c) => c.id === x.customer_id)), 'no orphan entries');
  } finally { await s.close(); }
});

test('merge (c): an entry deleted elsewhere stays deleted even if this copy still has it saved', async () => {
  const st = memStorage();
  const s = await start(st);
  try {
    const first = await s.call('POST', '/api/entries', entry({ amount: 600 }));
    const eid = first.json.entry.id;
    remoteWrite(st, K1, (d) => { d.entries.find((x) => x.id === eid).status = 'deleted'; });
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: 1 }))).status, 201);
    assert.strictEqual(st.rows.get(K1).data.entries.find((x) => x.id === eid).status, 'deleted');
    assert.ok(!(await s.call('GET', '/api/state')).json.entries.some((x) => x.id === eid));
  } finally { await s.close(); }
});

test('mergeDocs: deleted wins both ways; tombstones filter customers; higher gen wins outright', () => {
  const base = { shop: { name: 'S' }, customers: [{ id: 'c1' }, { id: 'c2' }], entries: [] };
  const r = { ...base, entries: [{ id: 'e1', customer_id: 'c1', status: 'saved', amount: 5 }] };
  const l = { ...base, entries: [{ id: 'e1', customer_id: 'c1', status: 'deleted', amount: 5 }] };
  assert.strictEqual(mergeDocs(r, l).entries[0].status, 'deleted');
  assert.strictEqual(mergeDocs(l, r).entries[0].status, 'deleted');
  const tomb = mergeDocs(base, { ...base, customers: [{ id: 'c1' }], deleted_customer_ids: ['c2'], merged_into: { c2: 'c1' } });
  assert.deepStrictEqual(tomb.customers.map((c) => c.id), ['c1']);
  const newer = { shop: { name: 'N' }, customers: [], entries: [], gen: 5 };
  assert.strictEqual(mergeDocs({ ...base, gen: 1 }, newer), newer);
});

test('eviction never drops a khata while a request on it is still running', async () => {
  const st = memStorage();
  const app = createApp({ storage: st, maxSlots: 1 });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const get = (k) => fetch(base + '/api/state', { headers: { 'X-Khata': k } }).then((r) => r.json());
  try {
    const before = pinky(await get(K1));
    // start a slow POST on K1: headers sent, body still coming
    const http = require('http');
    const body = JSON.stringify(entry({ amount: 250 }));
    const done = new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/entries', method: 'POST', headers: { 'X-Khata': K1, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
        let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) }));
      });
      req.on('error', reject);
      req.write(body.slice(0, 10));
      setTimeout(() => req.end(body.slice(10)), 300);
    });
    await new Promise((r) => setTimeout(r, 100));
    await get(K2);                                  // would push K1 out of a 1-slot cache
    assert.ok(app.slots.has(K1), 'K1 kept while its request is in flight');
    const r = await done;
    assert.strictEqual(r.status, 201);
    await get(K2);                                  // now K1 is idle and may go
    assert.ok(!app.slots.has(K1), 'idle khata is evicted once the cap is passed');
    assert.strictEqual(pinky(await get(K1)), before + 250);
  } finally { await app.close(); }
});

test('POST /api/customers with the same client_id twice creates one customer', async () => {
  const s = await start(memStorage());
  try {
    const b = { display_name: 'Ramu Kaka', client_id: 'cc_retry_1' };
    const a = await s.call('POST', '/api/customers', b);
    assert.strictEqual(a.status, 201);
    const again = await s.call('POST', '/api/customers', b);
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.json.duplicate, true);
    assert.strictEqual(again.json.customer.id, a.json.customer.id);
    assert.strictEqual((await s.call('GET', '/api/state')).json.customers.filter((c) => c.display_name === 'Ramu Kaka').length, 1);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Security audit follow-ups
// ---------------------------------------------------------------------------------------------
test('a body over the limit gets a 413 JSON answer (not a dropped connection)', async () => {
  const s = await start(memStorage());
  try {
    const big = JSON.stringify({ name: 'x'.repeat(2.1e6) });
    const r = await fetch(s.base + '/api/shop', { method: 'POST', headers: { 'X-Khata': K1, 'Content-Type': 'application/json' }, body: big, signal: AbortSignal.timeout(4000) });
    assert.strictEqual(r.status, 413);
    const j = await r.json();
    assert.strictEqual(j.error, 'too_large');
    assert.ok(j.message_hi && j.message_en);
  } finally { await s.close(); }
});

test('concurrent /api/health calls at cache expiry share one database check', async () => {
  const st = memStorage();
  let n = 0;
  st.health = async () => { n++; await new Promise((r) => setTimeout(r, 50)); return { ok: true, driver: 'mem', ms: 50 }; };
  const s = await start(st);
  try {
    const all = await Promise.all(Array.from({ length: 8 }, () => s.call('GET', '/api/health')));
    assert.ok(all.every((r) => r.status === 200 && r.json.db === 'ok'));
    assert.strictEqual(n, 1);
  } finally { await s.close(); }
});
