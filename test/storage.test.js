// Storage drivers (ADR 001): the json driver must behave like today's DATA_DIR files, and the
// supabase driver must talk PostgREST safely: version-checked saves, typed errors, no key leaks.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStorage, StorageError, configFromEnv } = require('../storage.js');
const { backup, restore } = require('../scripts/backup.js');

const ID = 'abcdefghij0123456789';          // a valid browser khata id (20 chars)
const ID2 = 'zzzzzzzzzzzzzzzz1111';
const doc = (n = 1) => ({
  shop: { name: 'Sharma Store', language: 'hi', upi_id: '' },
  customers: [{ id: 'c_1', name: 'Verma ji', phone: '9876543210' }],
  entries: Array.from({ length: n }, (_, i) => ({ id: 'e_' + i, customer_id: 'c_1', type: 'credit', amount: 100 + i }))
});
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bk-storage-'));

// ---------------------------------------------------------------------------------------------
// json driver
// ---------------------------------------------------------------------------------------------
test('json: round trip uses the same files as today (db.json for default, khata/<id>.json)', async () => {
  const dir = tmpDir();
  const s = createStorage({ driver: 'json', dataDir: dir });
  assert.strictEqual(s.name, 'json');
  assert.strictEqual(await s.loadKhata(ID), null);
  const r = await s.saveKhata(ID, doc(), { version: 0 });
  assert.strictEqual(r.version, 1);
  const file = path.join(dir, 'khata', ID + '.json');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), doc());
  assert.strictEqual(fs.readFileSync(file, 'utf8'), JSON.stringify(doc(), null, 1), 'same file format as writeSlot');
  const back = await s.loadKhata(ID);
  assert.deepStrictEqual(back.data, doc());
  assert.ok(back.version >= 1);
  const r2 = await s.saveKhata(ID, doc(2), { version: back.version });
  assert.strictEqual(r2.version, back.version + 1);
  assert.strictEqual((await s.loadKhata(ID)).data.entries.length, 2);

  await s.saveKhata('default', doc(), { version: 0 });
  assert.ok(fs.existsSync(path.join(dir, 'db.json')));
  assert.deepStrictEqual(await s.listKhataIds(), ['abcdefghij0123456789', 'default'].sort());
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'khata')), [ID + '.json'], 'no tmp files left behind');
});

test('json: reads files written by the current server and treats unreadable/shop-less files as new', async () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'khata'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'khata', ID + '.json'), JSON.stringify(doc(3), null, 1));
  fs.writeFileSync(path.join(dir, 'khata', ID2 + '.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ customers: [] }));
  const s = createStorage({ driver: 'json', dataDir: dir });
  assert.deepStrictEqual((await s.loadKhata(ID)).data, doc(3));
  assert.deepStrictEqual(await s.loadKhata(ID), { data: doc(3), version: 1, owner: null });   // ADR 004: owner too
  assert.strictEqual(await s.loadKhata(ID2), null);
  assert.strictEqual(await s.loadKhata('default'), null);
});

test('json: bad ids throw before any file is touched', async () => {
  const dir = tmpDir();
  const s = createStorage({ driver: 'json', dataDir: dir });
  for (const bad of ['../etc/passwd', 'ABCDEFGHIJ0123456789', 'short', '', 'a'.repeat(41), null, 42, 'default/../x']) {
    await assert.rejects(() => s.loadKhata(bad), (e) => e instanceof StorageError && e.code === 'bad_id');
    await assert.rejects(() => s.saveKhata(bad, doc(), { version: 0 }), StorageError);
    await assert.rejects(() => s.deleteKhata(bad), StorageError);
  }
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('json: delete is idempotent, list ignores stray files, health reports ok/down', async () => {
  const dir = tmpDir();
  const s = createStorage({ driver: 'json', dataDir: dir });
  await s.deleteKhata(ID);
  await s.saveKhata(ID, doc(), { version: 0 });
  fs.writeFileSync(path.join(dir, 'khata', 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'khata', ID2 + '.json.tmp'), 'x');
  assert.deepStrictEqual(await s.listKhataIds(), [ID]);
  await s.deleteKhata(ID);
  await s.deleteKhata(ID);
  assert.strictEqual(await s.loadKhata(ID), null);
  assert.deepStrictEqual(await s.listKhataIds(), []);
  const h = await s.health();
  assert.strictEqual(h.ok, true);
  assert.strictEqual(h.driver, 'json');
  assert.strictEqual(typeof h.ms, 'number');
  const gone = createStorage({ driver: 'json', dataDir: path.join(dir, 'missing', 'deeper') });
  assert.strictEqual((await gone.health()).ok, false);
});

test('json: invariant 1 - a document carrying a stored balance is refused', async () => {
  const s = createStorage({ driver: 'json', dataDir: tmpDir() });
  const bad = doc();
  bad.customers[0].balance = 500;
  await assert.rejects(() => s.saveKhata(ID, bad, { version: 0 }), (e) => e.code === 'rejected');
  await assert.rejects(() => s.saveKhata(ID, { shop: {} }, { version: 0 }), (e) => e.code === 'rejected');
  assert.strictEqual(await s.loadKhata(ID), null);
});

test('json: exportAll streams every khata', async () => {
  const s = createStorage({ driver: 'json', dataDir: tmpDir() });
  await s.saveKhata(ID, doc(1), { version: 0 });
  await s.saveKhata(ID2, doc(2), { version: 0 });
  const rows = [];
  const n = await s.exportAll((r) => rows.push(r));
  assert.strictEqual(n, 2);
  assert.deepStrictEqual(rows.map((r) => r.id), [ID, ID2]);
  assert.strictEqual(rows[1].data.entries.length, 2);
  assert.ok(rows[0].updated_at && rows[0].version >= 1);
});

// ---------------------------------------------------------------------------------------------
// supabase driver (fake fetch: records every call, returns canned responses)
// ---------------------------------------------------------------------------------------------
const URL_ = 'https://proj.supabase.co';
const SB_KEY = 'sb_secret_TESTKEY_never_shown_123';
const JWT_KEY = 'eyJhbGciOiJIUzI1NiJ9.TESTJWT.sig';
const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body, signal: init.signal });
    const next = responses.shift();
    if (!next) throw new Error('unexpected call ' + url);
    return typeof next === 'function' ? next(url, init) : next;
  };
  fn.calls = calls;
  return fn;
}
const sb = (fetch, extra = {}) => createStorage({ driver: 'supabase', url: URL_, key: SB_KEY, fetch, retryDelayMs: 1, log: () => {}, ...extra });

test('supabase: config errors are bad_config and never echo the key', () => {
  assert.throws(() => createStorage({ driver: 'supabase', url: '', key: SB_KEY }), (e) => e.code === 'bad_config' && !e.message.includes(SB_KEY));
  assert.throws(() => createStorage({ driver: 'supabase', url: URL_, key: '' }), (e) => e.code === 'bad_config');
  assert.throws(() => createStorage({ driver: 'supabase', url: 'ftp://x', key: SB_KEY }), (e) => e.code === 'bad_config' && !e.message.includes(SB_KEY));
  assert.throws(() => createStorage({ driver: 'supabase', url: URL_, key: SB_KEY, table: 'khata; drop' }), (e) => e.code === 'bad_config');
  assert.throws(() => createStorage({ driver: 'mongo' }), (e) => e.code === 'bad_config');
});

test('supabase: loadKhata sends a GET with apikey header, key never in URL', async () => {
  const f = fakeFetch([json(200, [{ data: doc(), version: 7 }]), json(200, [])]);
  const s = sb(f);
  assert.strictEqual(s.name, 'supabase');
  assert.deepStrictEqual(await s.loadKhata(ID), { data: doc(), version: 7, owner: null });   // ADR 004: owner too
  assert.strictEqual(await s.loadKhata(ID2), null);
  const c = f.calls[0];
  assert.strictEqual(c.method, 'GET');
  assert.strictEqual(c.url, `${URL_}/rest/v1/khata?id=eq.${ID}&select=data,version,owner_user_id`);
  assert.strictEqual(c.headers.apikey, SB_KEY);
  assert.strictEqual(c.headers.Authorization, undefined, 'sb_secret keys go in apikey only');
  assert.ok(!c.url.includes(SB_KEY));
  assert.ok(c.signal, 'every call has a timeout signal');
});

test('supabase: legacy JWT keys also get a Bearer header', async () => {
  const f = fakeFetch([json(200, [])]);
  await sb(f, { key: JWT_KEY }).loadKhata(ID);
  assert.strictEqual(f.calls[0].headers.Authorization, 'Bearer ' + JWT_KEY);
  assert.strictEqual(f.calls[0].headers.apikey, JWT_KEY);
});

test('supabase: save of a new khata POSTs version 1; existing khata PATCHes with a version check', async () => {
  const f = fakeFetch([json(201), json(200, [{ version: 2 }])]);
  const s = sb(f);
  assert.deepStrictEqual(await s.saveKhata(ID, doc(), { version: 0 }), { version: 1 });
  const post = f.calls[0];
  assert.strictEqual(post.method, 'POST');
  assert.strictEqual(post.url, `${URL_}/rest/v1/khata`);
  assert.strictEqual(post.headers.Prefer, 'return=minimal');
  assert.deepStrictEqual(JSON.parse(post.body), { id: ID, data: doc(), version: 1 });

  assert.deepStrictEqual(await s.saveKhata(ID, doc(2), { version: 1 }), { version: 2 });
  const patch = f.calls[1];
  assert.strictEqual(patch.method, 'PATCH');
  assert.strictEqual(patch.url, `${URL_}/rest/v1/khata?id=eq.${ID}&version=eq.1&select=version`);
  assert.strictEqual(patch.headers.Prefer, 'return=representation');
  assert.deepStrictEqual(JSON.parse(patch.body), { data: doc(2), version: 2 });
});

test('supabase: version clash is a typed conflict (PATCH matched nothing, or POST 409)', async () => {
  const s = sb(fakeFetch([json(200, []), json(409, { code: '23505', message: 'duplicate key' })]));
  await assert.rejects(() => s.saveKhata(ID, doc(), { version: 3 }), (e) => e instanceof StorageError && e.code === 'conflict' && e.status === 503);
  await assert.rejects(() => s.saveKhata(ID, doc(), { version: 0 }), (e) => e.code === 'conflict');
});

test('supabase: one retry on 5xx for GET/PATCH, then unavailable', async () => {
  const ok = fakeFetch([json(503, {}), json(200, [{ data: doc(), version: 4 }])]);
  assert.strictEqual((await sb(ok).loadKhata(ID)).version, 4);
  assert.strictEqual(ok.calls.length, 2);

  const down = fakeFetch([json(500, {}), json(502, {})]);
  await assert.rejects(() => sb(down).saveKhata(ID, doc(), { version: 2 }), (e) => e.code === 'unavailable' && e.status === 503);
  assert.strictEqual(down.calls.length, 2, 'at most one retry');

  const postDown = fakeFetch([json(500, {})]);
  await assert.rejects(() => sb(postDown).saveKhata(ID, doc(), { version: 0 }), (e) => e.code === 'unavailable');
  assert.strictEqual(postDown.calls.length, 1, 'POST is not retried');
});

test('supabase: network error and bad key are unavailable; bad key logged once without the key', async () => {
  const net = fakeFetch([() => { throw new TypeError('fetch failed'); }, () => { throw new TypeError('fetch failed'); }]);
  await assert.rejects(() => sb(net).loadKhata(ID), (e) => e.code === 'unavailable');
  assert.strictEqual(net.calls.length, 2);

  const logs = [];
  const s = sb(fakeFetch([json(401, { message: 'Invalid API key' }), json(403, {})]), { log: (...a) => logs.push(a.join(' ')) });
  await assert.rejects(() => s.loadKhata(ID), (e) => e.code === 'unavailable');
  await assert.rejects(() => s.loadKhata(ID), (e) => e.code === 'unavailable');
  assert.strictEqual(logs.filter((l) => l.includes('SUPABASE_SERVICE_KEY')).length, 1);
  assert.ok(logs.every((l) => !l.includes(SB_KEY)));
});

test('supabase: a hung request times out as unavailable', async () => {
  const hang = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  const f = fakeFetch([hang, hang]);
  const t0 = Date.now();
  await assert.rejects(() => sb(f, { timeoutMs: 40 }).loadKhata(ID), (e) => e.code === 'unavailable');
  assert.ok(Date.now() - t0 < 1500);
  assert.strictEqual(f.calls.length, 1, 'a timeout is not retried (would double the wait)');
});

test('supabase: a rejected document (check constraint, 400) is not retried and is typed rejected', async () => {
  const f = fakeFetch([json(400, { code: '23514', message: 'violates check constraint' })]);
  await assert.rejects(() => sb(f).saveKhata(ID, doc(), { version: 1 }), (e) => e.code === 'rejected');
  assert.strictEqual(f.calls.length, 1);
});

test('supabase: errors and logs never contain the key, the query string or khata contents', async () => {
  const logs = [];
  const orig = { error: console.error, log: console.log, warn: console.warn };
  console.error = console.log = console.warn = (...a) => logs.push(a.map(String).join(' '));
  try {
    const s = createStorage({ driver: 'supabase', url: URL_, key: SB_KEY, retryDelayMs: 1,
      fetch: fakeFetch([json(500, { message: 'boom Verma ji 9876543210' }), json(500, {}), json(401, {}), () => { throw new Error('connect to ' + URL_ + '?apikey=' + SB_KEY); }]) });
    const errs = [];
    for (const op of [() => s.saveKhata(ID, doc(), { version: 5 }), () => s.loadKhata(ID), () => s.deleteKhata(ID)]) {
      try { await op(); } catch (e) { errs.push(e); }
    }
    assert.strictEqual(errs.length, 3);
    const text = errs.map((e) => e.message + ' ' + e.stack + ' ' + JSON.stringify(e)).join('\n') + logs.join('\n');
    for (const secret of [SB_KEY, 'Verma', '9876543210', 'Sharma', 'version=eq', 'apikey=']) {
      assert.ok(!text.includes(secret), 'leaked: ' + secret);
    }
  } finally { Object.assign(console, orig); }
});

test('supabase: falls back to the global fetch when none is passed', async () => {
  const orig = globalThis.fetch;
  const f = fakeFetch([json(200, [{ data: doc(), version: 2 }])]);
  globalThis.fetch = f;
  try {
    const s = createStorage({ driver: 'supabase', url: URL_ + '/', key: SB_KEY, log: () => {} });
    assert.strictEqual((await s.loadKhata(ID)).version, 2);
    assert.ok(f.calls[0].url.startsWith(URL_ + '/rest/v1/khata?'), 'trailing slash in URL is trimmed');
  } finally { globalThis.fetch = orig; }
});

test('supabase: list, export page through results; delete and health', async () => {
  const ids = Array.from({ length: 1000 }, (_, i) => ({ id: 'k' + String(i).padStart(19, '0') }));
  const f = fakeFetch([json(200, ids), json(200, [{ id: 'default' }])]);
  const list = await sb(f).listKhataIds();
  assert.strictEqual(list.length, 1001);
  assert.strictEqual(f.calls[0].url, `${URL_}/rest/v1/khata?select=id&order=id&limit=1000&offset=0`);
  assert.strictEqual(f.calls[1].url, `${URL_}/rest/v1/khata?select=id&order=id&limit=1000&offset=1000`);

  const page = Array.from({ length: 500 }, (_, i) => ({ id: 'x' + i, data: doc(), version: 1, updated_at: 't' }));
  const g = fakeFetch([json(200, page), json(200, page.slice(0, 3))]);
  const rows = [];
  assert.strictEqual(await sb(g).exportAll((r) => rows.push(r)), 503);
  assert.strictEqual(rows.length, 503);
  assert.strictEqual(g.calls[1].url, `${URL_}/rest/v1/khata?select=id,data,version,updated_at&order=id&limit=500&offset=500`);

  const d = fakeFetch([json(204), json(200, [{ id: ID }]), json(500, {})]);
  const s = sb(d);
  await s.deleteKhata(ID);
  assert.strictEqual(d.calls[0].method, 'DELETE');
  assert.strictEqual(d.calls[0].url, `${URL_}/rest/v1/khata?id=eq.${ID}`);
  const h = await s.health();
  assert.strictEqual(h.ok, true);
  assert.strictEqual(h.driver, 'supabase');
  assert.strictEqual(d.calls[1].url, `${URL_}/rest/v1/khata?select=id&limit=1`);
  assert.strictEqual((await s.health()).ok, false, 'health never throws');
});

test('configFromEnv picks the driver from STORAGE and defaults to json', () => {
  assert.strictEqual(configFromEnv({}).driver, 'json');
  const c = configFromEnv({ STORAGE: 'supabase', SUPABASE_URL: URL_, SUPABASE_SERVICE_KEY: SB_KEY, DATA_DIR: '/x' });
  assert.deepStrictEqual([c.driver, c.url, c.key, c.table, c.dataDir], ['supabase', URL_, SB_KEY, 'khata', '/x']);
  assert.strictEqual(configFromEnv({ SUPABASE_TABLE: 'khata_test' }).table, 'khata_test');
});

// ---------------------------------------------------------------------------------------------
// scripts/backup.js
// ---------------------------------------------------------------------------------------------
test('backup: exports every khata to a dated file; restore into an empty store gives identical docs', async () => {
  const src = createStorage({ driver: 'json', dataDir: tmpDir() });
  await src.saveKhata(ID, doc(1), { version: 0 });
  await src.saveKhata(ID2, doc(4), { version: 0 });
  await src.saveKhata('default', doc(2), { version: 0 });
  const outDir = tmpDir();
  const out = [];
  const r = await backup({ storage: src, outDir, print: (m) => out.push(m) });
  assert.strictEqual(r.count, 3);
  assert.match(path.basename(r.file), /^bolkhata-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const file = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.strictEqual(file.count, 3);
  assert.strictEqual(file.driver, 'json');
  assert.deepStrictEqual(file.khatas.map((k) => k.id).sort(), [ID, ID2, 'default'].sort());
  assert.ok(fs.existsSync(path.join(outDir, '.gitignore')), 'backups folder keeps itself out of git');
  assert.ok(out.join(' ').includes('3 khatas'));
  assert.ok(!out.join(' ').includes('Verma'), 'prints no contents');

  const dst = createStorage({ driver: 'json', dataDir: tmpDir() });
  const rr = await restore({ storage: dst, file: r.file, confirm: async () => true, print: () => {} });
  assert.strictEqual(rr.count, 3);
  for (const id of [ID, ID2, 'default']) assert.deepStrictEqual((await dst.loadKhata(id)).data, (await src.loadKhata(id)).data);

  // --only, and overwrite needs a yes
  let asked = 0;
  const no = await restore({ storage: dst, file: r.file, only: ID, confirm: async () => { asked++; return false; }, print: () => {} });
  assert.strictEqual(asked, 1);
  assert.strictEqual(no.count, 0);
  await assert.rejects(() => restore({ storage: dst, file: r.file, only: 'BAD', confirm: async () => true, print: () => {} }));
});

test('supabase: SUPABASE_URL must be https (plain http only for localhost test doubles)', () => {
  const mk = (url) => () => createStorage({ driver: 'supabase', url, key: 'sb_secret_x', fetch: async () => {} });
  assert.throws(mk('http://abcd.supabase.co'), (e) => e instanceof StorageError && e.code === 'bad_config');
  assert.throws(mk('http://10.0.0.5:8000'), (e) => e.code === 'bad_config');
  for (const ok of ['https://abcd.supabase.co', 'http://localhost:54321', 'http://127.0.0.1:5000', 'http://[::1]:5000']) assert.doesNotThrow(mk(ok), ok);
});
