// Pre-commit review fixes: backup rows are never openable as a khata (HMAC ids on a server secret,
// refused by every route and by sign-in), stock photo reads pay into the AI budget, no raw khata id
// in stock logs, eviction during a load cannot bring back a stale owner, merged guest audio still
// plays, AI reads book every paid call, and every Hindi server message is in Devanagari.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp, MSG, backupIdsFor } = require('../server.js');
const { createStorage, StorageError } = require('../storage.js');
const { createAuth, AUTH_MESSAGES } = require('../auth.js');
const Stock = require('../stock.js');
const AI = require('../server/ai.js');
const { createFakeSupabaseAuth } = require('../e2e/fixtures/fake-supabase-auth.js');

const G1 = 'reviewguest000000001';
const G2 = 'reviewguest000000002';
const SECRET = 'test-backup-secret-0123456789abcdef';

async function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-rev-'));
  const storage = opts.storage || createStorage({ driver: 'json', dataDir: dir });
  const app = createApp(Object.assign({ audioDir: path.join(dir, 'audio'), backupSecret: SECRET }, opts, { storage }));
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
const webm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2000, 1)]);

test('BLOCKER: backup ids are an HMAC on the server secret, and a backup row can never be opened or claimed', async () => {
  const a = backupIdsFor(G1, 'secret-a'), b = backupIdsFor(G1, 'secret-b');
  assert.strictEqual(a.length, 3);
  assert.ok(a.every((id) => /^[a-z0-9]{16,40}$/.test(id)));
  assert.notDeepStrictEqual(a, b, 'without the secret the ids cannot be computed');
  const crypto = require('crypto');
  assert.ok(!a.includes(crypto.createHash('sha256').update('bk-backup:' + G1 + ':0').digest('hex').slice(0, 32)), 'old guessable scheme gone');

  const fake = createFakeSupabaseAuth({ publishableKey: 'sb_publishable_test' });
  const url = await fake.listen(0);
  const s = await start({ auth: createAuth({ url, publishableKey: 'sb_publishable_test', google: 'on' }), supabaseUrl: url });
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Pehli' }, { khata: G1 });
    await s.call('POST', '/api/customers', { display_name: 'Pinky' }, { khata: G1 });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Doosri' }, { khata: G1 });
    const ids = backupIdsFor(G1, SECRET);
    const row = (await Promise.all(ids.map((id) => s.storage.loadKhata(id)))).find(Boolean);
    assert.ok(row && row.data.backup, 'a backup was written under the HMAC id');
    const bid = ids.find((id, i) => i === 0);
    for (const [m, p, body] of [['GET', '/api/state'], ['POST', '/api/shop', { name: 'hacked' }], ['GET', '/api/stock'], ['POST', '/api/entries', { customer_id: 'x', intent: 'credit', amount: 5 }]]) {
      const r = await s.call(m, p, body, { khata: bid });
      assert.strictEqual(r.status, 404, m + ' ' + p + ' on a backup id');
    }
    assert.strictEqual((await s.storage.loadKhata(bid)).data.shop.name, 'Pehli', 'backup untouched');
    const tok = fake.mint('thief@gmail.com').access_token;
    const sess = await s.call('POST', '/api/session', { guest_khata: bid }, { token: tok });
    assert.strictEqual(sess.status, 401);
    assert.strictEqual(sess.json.error, 'sign_in_required');
    assert.ok(!(await s.storage.loadKhata(bid)).owner, 'backup not claimed');
  } finally { await s.close(); await fake.close(); }
});

test('BLOCKER: a signed-in khata\'s backups record the owner inside the backup', async () => {
  const fake = createFakeSupabaseAuth({ publishableKey: 'sb_publishable_test' });
  const url = await fake.listen(0);
  const s = await start({ auth: createAuth({ url, publishableKey: 'sb_publishable_test', google: 'on' }), supabaseUrl: url });
  try {
    const m = fake.mint('owner@gmail.com');
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Mine' }, { khata: G1 });
    await s.call('POST', '/api/customers', { display_name: 'Ramu' }, { khata: G1 });
    await s.call('POST', '/api/session', { guest_khata: G1 }, { token: m.access_token });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Fresh' }, { token: m.access_token });
    const rows = (await Promise.all(backupIdsFor(G1, SECRET).map((id) => s.storage.loadKhata(id)))).filter(Boolean);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].data.backup.owner_user_id, m.user.id);
  } finally { await s.close(); await fake.close(); }
});

test('backup secret: BACKUP_ID_SECRET, else one kept in DATA_DIR (same after a restart)', async () => {
  const { backupSecretFrom } = require('../server.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-sec-'));
  try {
    assert.strictEqual(backupSecretFrom({ BACKUP_ID_SECRET: 'x'.repeat(32) }, dir), 'x'.repeat(32));
    const one = backupSecretFrom({}, dir);
    assert.ok(one.length >= 32);
    assert.strictEqual(backupSecretFrom({}, dir), one, 'persisted, not random per boot');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('MAJOR: stock photo reading checks the AI budget and books its cost (per network too)', async () => {
  let calls = 0;
  const stockFetch = async () => { calls++; throw new Error('network'); };
  const env = { STOCK_PHOTO: 'sarvam', SARVAM_API_KEY: 'fake', PLUS_DEMO_KHATAS: G1 };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7), Buffer.from([0xff, 0xd9])]);
  const s = await start({ stockEnv: env, stockFetch, limits: { budgetInr: 100, aiIpShare: 1 } });
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Photo', demo: true }, { khata: G1 });
    await s.call('PUT', '/api/stock/settings', { enabled: true }, { khata: G1 });
    const r = await s.call('POST', '/api/stock/import/preview', undefined, { khata: G1, type: 'image/jpeg', raw: jpeg });
    assert.strictEqual(r.status, 502, r.text);
    assert.ok(calls > 0);
    assert.ok(s.app.budget.status().spent_inr > 0, 'the photo read was booked');
  } finally { await s.close(); }
  calls = 0;
  const o = await start({ stockEnv: env, stockFetch, limits: { budgetInr: 0, aiIpShare: 1 } });
  try {
    await o.call('POST', '/api/reset', { confirm: 'yes', name: 'Photo', demo: true }, { khata: G1 });
    await o.call('PUT', '/api/stock/settings', { enabled: true }, { khata: G1 });
    const r = await o.call('POST', '/api/stock/import/preview', undefined, { khata: G1, type: 'image/jpeg', raw: jpeg });
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.json.error, 'ai_budget_exceeded');
    assert.strictEqual(calls, 0, 'no paid call over budget');
  } finally { await o.close(); }
});

test('MINOR: stock storage errors are logged with a khata hash, never the id', async () => {
  const store = { async load() { throw new StorageError('unavailable', 'stock ' + G1 + ': HTTP 500'); }, async save() {}, async remove() {} };
  const s = await start({ stockStore: store });
  const logs = [], orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'S' }, { khata: G1 });
    const r = await s.call('GET', '/api/stock', undefined, { khata: G1 });
    assert.strictEqual(r.status, 503);
    assert.ok(logs.length > 0);
    assert.doesNotMatch(logs.join('\n'), new RegExp(G1));
  } finally { console.error = orig; await s.close(); }
});

test('MINOR: evicting a khata while it is still loading never leaves a stale copy (owner re-read)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-rev-'));
  const real = createStorage({ driver: 'json', dataDir: dir });
  await real.saveKhata(G1, { shop: { name: 'G', language: 'hi', upi_id: '' }, customers: [], entries: [] }, { version: 0 });
  let hold = null;
  const storage = Object.assign({}, real, {
    async loadKhata(id) {
      const row = await real.loadKhata(id);
      if (hold && id === G1) { const h = hold; hold = null; await h; }
      return row;
    }
  });
  let release;
  hold = new Promise((r) => { release = r; });
  const s = await start({ storage });
  try {
    const pending = s.call('GET', '/api/state', undefined, { khata: G1 });   // load starts, waits on `hold`
    await new Promise((r) => setTimeout(r, 50));
    await real.claimKhata(G1, '33333333-3333-4333-8333-333333333333', {});
    s.app.evict(G1);                                                          // what sign-in does
    release();
    await pending;
    const after = await s.call('GET', '/api/state', undefined, { khata: G1 });
    assert.strictEqual(after.status, 401, 'the owner set during the load is seen');
    assert.strictEqual(after.json.error, 'sign_in_required');
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('MINOR: after a guest merge, the guest\'s voice clips play from the account\'s khata', async () => {
  const fake = createFakeSupabaseAuth({ publishableKey: 'sb_publishable_test' });
  const url = await fake.listen(0);
  const s = await start({ auth: createAuth({ url, publishableKey: 'sb_publishable_test', google: 'on' }), supabaseUrl: url });
  try {
    const tok = fake.mint('clips@gmail.com').access_token;
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'A' }, { khata: G1 });
    await s.call('POST', '/api/session', { guest_khata: G1 }, { token: tok });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Phone 2' }, { khata: G2 });
    const c = (await s.call('POST', '/api/customers', { display_name: 'Mohan' }, { khata: G2 })).json.customer;
    const clip = (await s.call('POST', '/api/audio', undefined, { khata: G2, type: 'audio/webm', raw: webm() })).json.audio_id;
    await s.call('POST', '/api/entries', { customer_id: c.id, intent: 'credit', amount: 40, audio_id: clip }, { khata: G2 });
    const m = await s.call('POST', '/api/session', { guest_khata: G2 }, { token: tok });
    assert.strictEqual(m.json.outcome, 'merged');
    assert.strictEqual((await s.call('GET', '/api/audio/' + clip, undefined, { token: tok })).status, 200);
  } finally { await s.close(); await fake.close(); }
});

test('MINOR: readText books every paid call it makes (json_schema -> json_object -> plain)', async () => {
  let n = 0, booked = 0;
  const f = async () => { n++; if (n < 3) return new Response('{}', { status: 400 }); return new Response(JSON.stringify({ choices: [{ message: { content: '{"intent":"unknown","entries":[]}' } }] }), { status: 200 }); };
  await AI.readText('Pinky 50', {}, { fetch: f, key: 'k', spendCall: () => { booked++; } });
  assert.strictEqual(n, 3);
  assert.strictEqual(booked, 3);
  let spent = 0; n = 0;
  await AI.understand({ text: 'Pinky 50 udhaar' }, {}, { fetch: f, key: 'k', spend: (kind) => { if (kind === 'llm') spent++; } });
  assert.strictEqual(spent, 3, 'understand books each of the three calls');
});

test('every Hindi server message is written in Devanagari', () => {
  const lists = { server: MSG, auth: AUTH_MESSAGES, stock: Stock.MSG };
  for (const [where, m] of Object.entries(lists)) {
    for (const [code, pair] of Object.entries(m)) {
      assert.match(pair[0], /[ऀ-ॿ]/, `${where}.${code} hi: ${pair[0]}`);
      // only a few Roman words allowed (AI, UPI, CSV, Excel, Google, Plus, Settings, JPG/PNG, Bol-Khata)
      const roman = (pair[0].match(/[A-Za-z]{3,}/g) || []).filter((w) => !/^(AI|UPI|CSV|Excel|Google|Plus|Bol|Khata|JPG|PNG|Save|as|Settings|Stock|OTP)$/i.test(w));
      assert.deepStrictEqual(roman, [], `${where}.${code} has Roman words: ${pair[0]}`);
    }
  }
});

test('privacy notice: /privacy and /privacy.html answer 200 with Hindi (Devanagari) first, then English, no script', async () => {
  const s = await start();
  try {
    const base = `http://127.0.0.1:${s.app.server.address().port}`;
    for (const p of ['/privacy', '/privacy.html', '/privacy/']) {
      const r = await fetch(base + p);
      const html = await r.text();
      assert.strictEqual(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /text\/html/);
      assert.match(html, /गोपनीयता/, p);
      assert.ok(html.search(/[ऀ-ॿ]/) < html.search(/Privacy notice/), 'Hindi comes first');
      assert.doesNotMatch(html, /<script/i);
      for (const must of ['Supabase', 'Mumbai', 'Sarvam', 'Google', '7', '30', '12 Dec 2026']) assert.ok(html.includes(must), must);
      assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    }
  } finally { await s.close(); }
});
