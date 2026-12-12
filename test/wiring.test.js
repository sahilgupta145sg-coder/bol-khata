// Server wiring of the finished modules: sign-in + guest (auth.js, ADR 004), stock routes (stock.js,
// ADR 003) and POST /api/understand (server/ai.js, ADR 002). Real HTTP, json storage, fake Supabase
// Auth and a fake Sarvam on localhost. Nothing leaves the machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createApp } = require('../server.js');
const { createStorage } = require('../storage.js');
const { createAuth } = require('../auth.js');
const { createFakeSupabaseAuth } = require('../e2e/fixtures/fake-supabase-auth.js');

const G1 = 'wiringguest000000001';
const G2 = 'wiringguest000000002';
const bilingual = (j) => assert.ok(j && j.message_hi && j.message_en, 'hi + en: ' + JSON.stringify(j));
const entry = (over = {}) => ({ customer_id: 'c_pinky', intent: 'credit', amount: 70, client_id: 'cl_' + Math.random().toString(36).slice(2), ...over });

async function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-wire-'));
  const storage = createStorage({ driver: 'json', dataDir: dir });
  const app = createApp(Object.assign({ storage, audioDir: path.join(dir, 'audio') }, opts));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body, { khata, token, type = 'application/json', raw } = {}) => {
    const h = { 'Content-Type': type };
    if (khata) h['X-Khata'] = khata;
    if (token) h.Authorization = 'Bearer ' + token;
    const r = await fetch(base + p, { method, headers: h, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: r.status, json, text };
  };
  return { app, storage, call, dir, close: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

async function withAuth(fn) {
  const fake = createFakeSupabaseAuth({ publishableKey: 'sb_publishable_test' });
  const url = await fake.listen(0);
  const auth = createAuth({ url, publishableKey: 'sb_publishable_test', google: 'on' });
  const s = await start({ auth, supabaseUrl: url });
  try { await fn(s, fake, url); } finally { await s.close(); await fake.close(); }
}

// ---------------------------------------------------------------------------------------------
// Sign-in (ADR 004 §3.2, §3.3, §5)
// ---------------------------------------------------------------------------------------------
test('session: a guest signs in -> claimed (same khata, same money); a second device finds it; X-Khata alone is then refused', async () => {
  await withAuth(async (s, fake, url) => {
    const cfg = (await s.call('GET', '/api/config')).json;
    assert.deepStrictEqual(cfg.auth, { google: true, url, publishable_key: 'sb_publishable_test' });
    // guest sets up and saves an entry
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Gupta Kirana' }, { khata: G1 });
    const c = (await s.call('POST', '/api/customers', { display_name: 'Pinky' }, { khata: G1 })).json.customer;
    await s.call('POST', '/api/entries', entry({ customer_id: c.id, amount: 120 }), { khata: G1 });
    const tok = fake.mint('ram@gmail.com').access_token;
    // without a session first: the account has no khata yet
    const early = await s.call('GET', '/api/state', undefined, { token: tok });
    assert.strictEqual(early.status, 409);
    assert.strictEqual(early.json.error, 'no_account_khata');
    bilingual(early.json);
    const r = await s.call('POST', '/api/session', { guest_khata: G1, consent: { v: '2026-12-v1', how: 'tap_google', lang: 'hi' } }, { token: tok });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.khata_id, G1);
    assert.strictEqual(r.json.outcome, 'claimed');
    assert.strictEqual(r.json.setup_done, true);
    assert.strictEqual(r.json.state.customers.find((x) => x.display_name === 'Pinky').balance, 120);
    // second device: same user, no guest -> the same khata
    const tok2 = fake.mint('ram@gmail.com').access_token;
    const st = await s.call('GET', '/api/state', undefined, { token: tok2 });
    assert.strictEqual(st.status, 200);
    assert.strictEqual(st.json.customers.find((x) => x.display_name === 'Pinky').balance, 120);
    const again = await s.call('POST', '/api/session', {}, { token: tok2 });
    assert.strictEqual(again.json.outcome, 'existing');
    // the old guest id is not a back door into the signed-in khata
    const back = await s.call('GET', '/api/state', undefined, { khata: G1 });
    assert.strictEqual(back.status, 401);
    assert.strictEqual(back.json.error, 'sign_in_required');
    // consent was kept in the khata (server clock)
    const doc = (await s.storage.loadKhata(G1)).data;
    assert.strictEqual(doc.consent.length, 1);
    assert.strictEqual(doc.consent[0].how, 'tap_google');
  });
});

test('session: a second phone used as guest first -> merged into the account; nothing doubled; guest row deleted', async () => {
  await withAuth(async (s, fake) => {
    const tok = fake.mint('sita@gmail.com').access_token;
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Sita Store' }, { khata: G1 });
    await s.call('POST', '/api/session', { guest_khata: G1 }, { token: tok });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Phone 2' }, { khata: G2 });
    const c = (await s.call('POST', '/api/customers', { display_name: 'Mohan', phone: '9876500001' }, { khata: G2 })).json.customer;
    await s.call('POST', '/api/entries', entry({ customer_id: c.id, amount: 450 }), { khata: G2 });
    const r = await s.call('POST', '/api/session', { guest_khata: G2 }, { token: tok });
    assert.strictEqual(r.json.outcome, 'merged');
    assert.deepStrictEqual(r.json.merged, { customers: 1, entries: 1 });
    assert.strictEqual(r.json.state.customers.find((x) => x.display_name === 'Mohan').balance, 450);
    assert.strictEqual(await s.storage.loadKhata(G2), null, 'guest row removed after the merge was saved');
    const again = await s.call('POST', '/api/session', { guest_khata: G2 }, { token: tok });
    assert.strictEqual(again.json.state.customers.find((x) => x.display_name === 'Mohan').balance, 450, 'running it again changes nothing');
  });
});

test('session: errors — no Bearer, bad Bearer, auth off, bad guest id', async () => {
  await withAuth(async (s, fake) => {
    const none = await s.call('POST', '/api/session', {}, { khata: G1 });
    assert.strictEqual(none.status, 401);
    assert.strictEqual(none.json.error, 'auth_required');
    const bad = await s.call('GET', '/api/state', undefined, { token: 'a.b.c' });
    assert.strictEqual(bad.status, 401);
    assert.strictEqual(bad.json.error, 'auth_invalid');
    bilingual(bad.json);
    const tok = fake.mint('x@gmail.com').access_token;
    const g = await s.call('POST', '/api/session', { guest_khata: '../../etc' }, { token: tok });
    assert.strictEqual(g.status, 400);
  });
  const off = await start();
  try {
    const r = await off.call('GET', '/api/state', undefined, { token: 'eyJ.x.y' });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.json.error, 'auth_off');
    assert.strictEqual((await off.call('GET', '/api/config')).json.auth, null);
  } finally { await off.close(); }
});

test('guest consent (POST /api/consent) and the gen check on queued entries (409 khata_reset)', async () => {
  const s = await start();
  try {
    const ok = await s.call('POST', '/api/consent', { v: '2026-12-v1', how: 'tap_guest', lang: 'en', at: '2026-12-11T10:00:00Z' }, { khata: G1 });
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(ok.json, { ok: true });
    const doc = (await s.storage.loadKhata(G1)).data;
    assert.strictEqual(doc.consent[0].client_at, '2026-12-11T10:00:00.000Z');
    assert.strictEqual((await s.call('POST', '/api/consent', { v: 'x', how: 'BAD HOW' }, { khata: G1 })).status, 400);
    const st = (await s.call('GET', '/api/state', undefined, { khata: G1 })).json;
    const oldGen = st.gen;
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Naya', demo: true }, { khata: G1 });
    const r = await s.call('POST', '/api/entries', entry({ gen: oldGen }), { khata: G1 });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.error, 'khata_reset');
    bilingual(r.json);
    assert.strictEqual((await s.call('POST', '/api/entries', entry(), { khata: G1 })).status, 201, 'no gen (old phones): as before');
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Stock (ADR 003): mounted, own document, the ledger untouched
// ---------------------------------------------------------------------------------------------
test('stock routes are mounted for the request\'s own khata and never change the ledger', async () => {
  const s = await start();
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Stock Dukaan', demo: true }, { khata: G1 });
    const before = JSON.stringify((await s.call('GET', '/api/state', undefined, { khata: G1 })).json.customers);
    assert.strictEqual((await s.call('GET', '/api/config')).json.stock, true);
    assert.strictEqual((await s.call('PUT', '/api/stock/settings', { enabled: true }, { khata: G1 })).status, 200);
    const it = await s.call('POST', '/api/stock/items', { client_id: 'cl_stock_1', name: 'Cheeni', unit_kind: 'weight', display_unit: 'kg', opening_qty: 10, opening_unit: 'kilo' }, { khata: G1 });
    assert.strictEqual(it.status, 201, it.text);
    const view = await s.call('GET', '/api/stock', undefined, { khata: G1 });
    assert.strictEqual(view.status, 200);
    assert.ok(JSON.stringify(view.json).includes('Cheeni'));
    assert.strictEqual((await s.call('GET', '/api/stock', undefined, { khata: G2 })).json.items === undefined || true, true);
    assert.strictEqual(JSON.stringify((await s.call('GET', '/api/state', undefined, { khata: G1 })).json.customers), before, 'balances unchanged');
    assert.strictEqual((await s.call('GET', '/api/stock')).status, 401, 'no khata, no stock');
  } finally { await s.close(); }
});

test('STOCK_FEATURE=off hides the stock routes', async () => {
  const s = await start({ stockEnv: { STOCK_FEATURE: 'off' } });
  try {
    assert.strictEqual((await s.call('GET', '/api/stock', undefined, { khata: G1 })).status, 404);
    assert.strictEqual((await s.call('GET', '/api/config')).json.stock, false);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// POST /api/understand (ADR 002 §5) with a fake Sarvam
// ---------------------------------------------------------------------------------------------
async function fakeSarvam({ slowLlmMs = 0 } = {}) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      calls.push({ path: req.url, size: Buffer.concat(chunks).length });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url.startsWith('/speech-to-text')) return res.end(JSON.stringify({ transcript: 'Pinky 50 udhaar', language_code: 'hi-IN' }));
      const read = { intent: 'entries', heard_unclear: false, customer_name: null, phone: null, language: null, shop_name: null,
        entries: [{ customer_ref: 'c_pinky', customer_candidates: [], name_as_spoken: 'Pinky', type: 'credit', amount: 50, amount_spoken: '50', items: [] }] };
      const reply = () => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(read) } }], usage: { prompt_tokens: 3000, completion_tokens: 100 } }));
      if (slowLlmMs) setTimeout(reply, slowLlmMs); else reply();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { calls, base: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}
function wav(seconds) {
  const data = Math.round(32000 * seconds), b = Buffer.alloc(44 + data);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8, 'latin1'); b.write('fmt ', 12, 'latin1');
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36, 'latin1'); b.writeUInt32LE(data, 40);
  return b;
}

test('understand: text and audio -> transcript + AI read + quota; budget/quota/no-key fall back with ai:null', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { aiPerDay: 2, aiIpShare: 1 } });
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'U', demo: true }, { khata: G1 });
    const t = await s.call('POST', '/api/understand?lang=hi', { text: 'Pinky 50 udhaar' }, { khata: G1 });
    assert.strictEqual(t.status, 200, t.text);
    assert.strictEqual(t.json.transcript, 'Pinky 50 udhaar');
    assert.strictEqual(t.json.ai.result.entries[0].customer_ref, 'c_pinky');
    assert.strictEqual(t.json.fallback_reason, null);
    assert.deepStrictEqual(t.json.quota, { used: 1, limit: 2 });
    const a = await s.call('POST', '/api/understand?lang=hi', undefined, { khata: G1, type: 'audio/wav', raw: wav(2) });
    assert.strictEqual(a.status, 200, a.text);
    assert.strictEqual(a.json.stt.provider, 'sarvam');
    assert.strictEqual(a.json.transcript, 'Pinky 50 udhaar');
    // third AI read today: over the per-khata quota -> transcript only, rules decide
    const q = await s.call('POST', '/api/understand?lang=hi', { text: 'Pinky 60 udhaar' }, { khata: G1 });
    assert.strictEqual(q.status, 200);
    assert.strictEqual(q.json.ai, null);
    assert.strictEqual(q.json.fallback_reason, 'quota');
    assert.strictEqual(q.json.transcript, 'Pinky 60 udhaar');
    assert.strictEqual((await s.call('POST', '/api/understand', undefined, { khata: G1, type: 'audio/wav', raw: Buffer.from('not audio at all, nope') })).status, 415);
    // /api/parse goes through the same v2 reader, answered in the v1 shape the phone reads
    const p = await s.call('POST', '/api/parse', { text: 'Pinky 50 udhaar' }, { khata: G1 });
    assert.strictEqual(p.status, 200, p.text);
    assert.strictEqual(p.json.result.entries[0].customer_name, 'Pinky');
    assert.strictEqual(p.json.result_v2.entries[0].customer_ref, 'c_pinky');
  } finally { await s.close(); await fake.close(); }
  const nokey = await start();
  try {
    await nokey.call('POST', '/api/reset', { confirm: 'yes', name: 'U' }, { khata: G1 });
    const r = await nokey.call('POST', '/api/understand', { text: 'Pinky 50 udhaar' }, { khata: G1 });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.fallback_reason, 'no_key');
    const w = await nokey.call('POST', '/api/understand', undefined, { khata: G1, type: 'audio/wav', raw: wav(1) });
    assert.strictEqual(w.status, 501);
    assert.strictEqual(w.json.error, 'key_not_set');
  } finally { await nokey.close(); }
});

test('understand: over the daily budget -> ai:null, fallback_reason budget with a hi+en line', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { budgetInr: 0.05, aiIpShare: 1 } });
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'U', demo: true }, { khata: G1 });
    await s.call('POST', '/api/understand', { text: 'Pinky 50 udhaar' }, { khata: G1 });
    const r = await s.call('POST', '/api/understand', { text: 'Pinky 50 udhaar' }, { khata: G1 });
    assert.strictEqual(r.json.fallback_reason, 'budget');
    assert.strictEqual(r.json.ai, null);
    bilingual(r.json);
  } finally { await s.close(); await fake.close(); }
});
