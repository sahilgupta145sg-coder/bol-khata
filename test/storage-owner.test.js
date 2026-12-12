// ADR 004 B2: khata owners in storage.js, json driver and supabase driver (against the fake PostgREST).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStorage, StorageError } = require('../storage.js');
const { createFakeSupabase } = require('../e2e/fixtures/fake-supabase.js');

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const KA = 'ownertest00000000001';
const KB = 'ownertest00000000002';
const doc = (name) => ({ shop: { name, language: 'hi', upi_id: '' }, customers: [], entries: [] });
const isConflict = (e) => e instanceof StorageError && e.code === 'conflict';

async function ownerContract(st) {
  // unsaved guest khata: claim inserts it with the owner
  assert.strictEqual(await st.findKhataByOwner(U1), null);
  const c1 = await st.claimKhata(KA, U1, { data: doc('Pehli') });
  assert.strictEqual(c1.version, 1);
  const row = await st.loadKhata(KA);
  assert.strictEqual(row.owner, U1);
  assert.strictEqual(row.data.shop.name, 'Pehli');
  const found = await st.findKhataByOwner(U1);
  assert.strictEqual(found.id, KA);
  assert.strictEqual(found.data.shop.name, 'Pehli');
  // claiming the same again is fine (idempotent); another user cannot; the user cannot own a second
  await st.claimKhata(KA, U1, { data: doc('x') });
  await assert.rejects(st.claimKhata(KA, U2, { data: doc('x') }), isConflict);
  await assert.rejects(st.claimKhata(KB, U1, { data: doc('x') }), isConflict);
  // an existing unowned (guest) row keeps its data and version when claimed
  await st.saveKhata(KB, doc('Guest'), { version: 0 });
  const before = await st.loadKhata(KB);
  assert.strictEqual(before.owner, null);
  const c2 = await st.claimKhata(KB, U2, {});
  assert.strictEqual(c2.version, before.version);
  assert.strictEqual((await st.loadKhata(KB)).data.shop.name, 'Guest');
  assert.strictEqual((await st.findKhataByOwner(U2)).id, KB);
  // saving an owned khata keeps its owner
  const r = await st.loadKhata(KB);
  await st.saveKhata(KB, doc('Guest 2'), { version: r.version });
  assert.strictEqual((await st.loadKhata(KB)).owner, U2);
  // bad user ids never reach a query
  await assert.rejects(st.findKhataByOwner('x&owner_user_id=not.is.null'), (e) => e.code === 'bad_id');
  await assert.rejects(st.claimKhata(KA, 'nope', {}), (e) => e.code === 'bad_id');
  // deleting the khata frees the user
  await st.deleteKhata(KB);
  assert.strictEqual(await st.findKhataByOwner(U2), null);
}

test('json driver: owners, claim rules, owners.json survives a new driver', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-owner-'));
  try {
    await ownerContract(createStorage({ driver: 'json', dataDir: dir }));
    const again = createStorage({ driver: 'json', dataDir: dir });
    assert.strictEqual((await again.findKhataByOwner(U1)).id, KA, 'owner map read back from disk');
    assert.strictEqual((await again.loadKhata(KA)).owner, U1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('json driver: two parallel claims for one user -> exactly one wins', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-owner-'));
  try {
    const st = createStorage({ driver: 'json', dataDir: dir });
    const res = await Promise.allSettled([st.claimKhata(KA, U1, { data: doc('a') }), st.claimKhata(KB, U1, { data: doc('b') })]);
    assert.deepStrictEqual(res.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('supabase driver: owners via PostgREST (is.null claim, insert fallback, unique owner -> conflict)', async () => {
  const fake = createFakeSupabase({ key: 'sb_secret_owner' });
  const url = await fake.listen(0);
  try {
    await ownerContract(createStorage({ driver: 'supabase', url, key: fake.key }));
    assert.ok(fake.calls.some((c) => c.method === 'PATCH'), 'claim used a conditional PATCH');
  } finally { await fake.close(); }
});
