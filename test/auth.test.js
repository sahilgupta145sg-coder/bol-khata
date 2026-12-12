// Sign in with Google + guest mode (ADR 004, BACKLOG P0-2): the server-side token checks, the
// guest -> account migration, and the browser PKCE helper. No network: keys are made here and the
// JWKS is served through an injected fetch.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const {
  createAuth, AuthError, adoptGuest, signInSession, chooseKhata, isSetupDone, hasRealData, AUTH_MESSAGES
} = require('../auth.js');

const URL_ = 'https://abcd.supabase.co';
const ISS = URL_ + '/auth/v1';
const SUB = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const NOW = 1765440000;   // seconds

const b64u = (b) => Buffer.from(b).toString('base64url');
function makeKey(kind, kid) {
  const pair = kind === 'ES256'
    ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = Object.assign(pair.publicKey.export({ format: 'jwk' }), { kid, alg: kind, use: 'sig' });
  return { kind, kid, privateKey: pair.privateKey, jwk };
}
function sign(key, claims, headerExtra) {
  const header = Object.assign({ alg: key.kind, typ: 'JWT', kid: key.kid }, headerExtra);
  const data = b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(claims));
  let sig;
  if (header.alg === 'ES256') sig = crypto.sign('sha256', Buffer.from(data), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  else if (header.alg === 'RS256') sig = crypto.sign('sha256', Buffer.from(data), key.privateKey);
  else if (header.alg === 'HS256') sig = crypto.createHmac('sha256', key.secret).update(data).digest();
  else sig = Buffer.alloc(0);
  return data + '.' + b64u(sig);
}
const claims = (over) => Object.assign({
  iss: ISS, aud: 'authenticated', role: 'authenticated', sub: SUB, email: 'dukaan@gmail.com',
  exp: NOW + 3600, iat: NOW - 10, is_anonymous: false, app_metadata: { provider: 'google', providers: ['google'] },
  user_metadata: { full_name: 'Ramesh Gupta' }
}, over);

// a JWKS endpoint we control: keys can rotate, go down, and we count the fetches
function fakeJwks(keys) {
  const state = { keys: keys.map((k) => k.jwk), calls: 0, down: false };
  state.fetch = async (url, opts) => {
    state.calls++;
    assert.strictEqual(url, ISS + '/.well-known/jwks.json');
    assert.ok(opts && opts.signal, 'JWKS fetch must have a timeout');
    if (state.down) throw new TypeError('fetch failed');
    return { status: 200, ok: true, json: async () => ({ keys: state.keys }) };
  };
  return state;
}
function mkAuth(jwks, extra) {
  let t = NOW * 1000;
  const a = createAuth(Object.assign({ url: URL_, publishableKey: 'sb_publishable_x', google: 'on', fetch: jwks.fetch, now: () => t, retryDelayMs: 1 }, extra));
  a.advance = (ms) => { t += ms; };
  return a;
}
async function refused(p, code) {
  await assert.rejects(p, (e) => { assert.ok(e instanceof AuthError, 'AuthError expected, got ' + e); assert.strictEqual(e.code, code); return true; });
}

// ---------------------------------------------------------------------------------------------
// createAuth: on/off
// ---------------------------------------------------------------------------------------------
test('auth is off without URL + publishable key + AUTH_GOOGLE=on; config() is null then', () => {
  assert.strictEqual(createAuth({}).enabled, false);
  assert.strictEqual(createAuth({ url: URL_, publishableKey: 'sb_publishable_x' }).enabled, false);
  assert.strictEqual(createAuth({ url: URL_, google: 'on' }).enabled, false);
  assert.strictEqual(createAuth({ url: 'ftp://x', publishableKey: 'k', google: 'on' }).enabled, false);
  assert.strictEqual(createAuth({}).config(), null);
  const a = createAuth({ url: URL_ + '/', publishableKey: 'sb_publishable_x', google: 'on' });
  assert.strictEqual(a.enabled, true);
  assert.deepStrictEqual(a.config(), { google: true, url: URL_, publishable_key: 'sb_publishable_x' });
});

test('authFromEnv reads SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, AUTH_GOOGLE, SUPABASE_JWT_SECRET', () => {
  const { authFromEnv } = require('../auth.js');
  assert.strictEqual(authFromEnv({}).enabled, false);
  assert.strictEqual(authFromEnv({ SUPABASE_URL: URL_, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', AUTH_GOOGLE: 'off' }).enabled, false);
  assert.strictEqual(authFromEnv({ SUPABASE_URL: URL_, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', AUTH_GOOGLE: 'on' }).enabled, true);
});

test('every auth error code has a hi + en message', () => {
  for (const code of ['auth_required', 'auth_invalid', 'auth_expired', 'auth_unavailable', 'auth_off', 'sign_in_required', 'no_khata', 'no_account_khata', 'khata_reset']) {
    assert.ok(Array.isArray(AUTH_MESSAGES[code]) && AUTH_MESSAGES[code].length === 2 && AUTH_MESSAGES[code].every((s) => s.length > 5), code);
  }
  assert.strictEqual(new AuthError('auth_unavailable').status, 503);
  assert.strictEqual(new AuthError('auth_unavailable').retry, true);
  assert.strictEqual(new AuthError('no_account_khata').status, 409);
  assert.strictEqual(new AuthError('auth_expired').status, 401);
});

// ---------------------------------------------------------------------------------------------
// verify(): signatures and claims
// ---------------------------------------------------------------------------------------------
test('a valid ES256 token passes and gives { sub, email, name }', async () => {
  const k = makeKey('ES256', 'k1');
  const a = mkAuth(fakeJwks([k]));
  const u = await a.verify(sign(k, claims()));
  assert.deepStrictEqual(u, { sub: SUB, email: 'dukaan@gmail.com', name: 'Ramesh Gupta' });
});

test('a valid RS256 token passes', async () => {
  const k = makeKey('RS256', 'r1');
  const a = mkAuth(fakeJwks([k]));
  assert.strictEqual((await a.verify(sign(k, claims({ aud: ['authenticated', 'x'] })))).sub, SUB);
});

test('expired token -> auth_expired (30 s leeway); future nbf -> auth_invalid', async () => {
  const k = makeKey('ES256', 'k1');
  const a = mkAuth(fakeJwks([k]));
  await refused(a.verify(sign(k, claims({ exp: NOW - 31 }))), 'auth_expired');
  assert.ok(await a.verify(sign(k, claims({ exp: NOW - 20 }))), 'inside the 30 s leeway');
  await refused(a.verify(sign(k, claims({ nbf: NOW + 120 }))), 'auth_invalid');
  assert.ok(await a.verify(sign(k, claims({ nbf: NOW + 10 }))), 'small clock skew is fine');
});

test('wrong aud, iss, role, provider, anonymous, bad sub -> auth_invalid', async () => {
  const k = makeKey('ES256', 'k1');
  const a = mkAuth(fakeJwks([k]));
  for (const bad of [
    { aud: 'anon' }, { aud: ['x', 'y'] }, { aud: undefined },
    { iss: 'https://evil.supabase.co/auth/v1' }, { iss: URL_ },
    { role: 'anon' }, { role: 'service_role' },
    { app_metadata: { provider: 'email' } }, { app_metadata: undefined },
    { is_anonymous: true },
    { sub: 'not-a-uuid' }, { sub: undefined },
    { exp: undefined }, { exp: 'soon' }
  ]) {
    await refused(a.verify(sign(k, claims(bad))), 'auth_invalid');
  }
});

test('bad signature, tampered payload, alg none, malformed and huge tokens -> auth_invalid', async () => {
  const k = makeKey('ES256', 'k1');
  const other = makeKey('ES256', 'k1');   // same kid, different private key
  const a = mkAuth(fakeJwks([k]));
  await refused(a.verify(sign(other, claims())), 'auth_invalid');
  const good = sign(k, claims()).split('.');
  const tampered = [good[0], b64u(JSON.stringify(claims({ sub: '11111111-2222-4333-8444-555555555555' }))), good[2]].join('.');
  await refused(a.verify(tampered), 'auth_invalid');
  await refused(a.verify(sign({ kind: 'none', kid: 'k1' }, claims(), { alg: 'none' })), 'auth_invalid');
  await refused(a.verify(good[0] + '.' + good[1] + '.'), 'auth_invalid');
  for (const junk of ['', 'abc', 'a.b', 'a.b.c.d', null, 42, 'x'.repeat(9000)]) await refused(a.verify(junk), 'auth_invalid');
});

test('HS256 is refused without a secret, and HS256 signed with the public key never passes (alg confusion)', async () => {
  const k = makeKey('RS256', 'r1');
  const a = mkAuth(fakeJwks([k]));
  await refused(a.verify(sign({ kind: 'HS256', kid: 'r1', secret: 'whatever' }, claims())), 'auth_invalid');
  const pem = k.privateKey.asymmetricKeyType && crypto.createPublicKey(k.privateKey).export({ type: 'spki', format: 'pem' });
  await refused(a.verify(sign({ kind: 'HS256', kid: 'r1', secret: pem }, claims())), 'auth_invalid');
  // even when a secret IS set, a token HMAC'd with the public key is wrong
  const b = mkAuth(fakeJwks([k]), { jwtSecret: 'the-real-secret-the-real-secret-32' });
  await refused(b.verify(sign({ kind: 'HS256', kid: 'r1', secret: pem }, claims())), 'auth_invalid');
});

test('HS256 passes when SUPABASE_JWT_SECRET is set (legacy projects), and never fetches the JWKS', async () => {
  const jwks = fakeJwks([]);
  const secret = 'super-secret-jwt-token-with-at-least-32-characters';
  const a = mkAuth(jwks, { jwtSecret: secret });
  assert.strictEqual((await a.verify(sign({ kind: 'HS256', secret }, claims(), { kid: undefined }))).sub, SUB);
  await refused(a.verify(sign({ kind: 'HS256', secret: secret + 'x' }, claims(), { kid: undefined })), 'auth_invalid');
  assert.strictEqual(jwks.calls, 0);
});

test('ES256 token with an RSA key of the same kid is refused (key type must match alg)', async () => {
  const ec = makeKey('ES256', 'k1');
  const rsa = makeKey('RS256', 'k1');
  const a = mkAuth(fakeJwks([rsa]));
  await refused(a.verify(sign(ec, claims())), 'auth_invalid');
});

// ---------------------------------------------------------------------------------------------
// JWKS cache and rotation
// ---------------------------------------------------------------------------------------------
test('JWKS is cached for 10 minutes, then fetched again', async () => {
  const k = makeKey('ES256', 'k1');
  const jwks = fakeJwks([k]);
  const a = mkAuth(jwks);
  await a.verify(sign(k, claims()));
  await a.verify(sign(k, claims()));
  assert.strictEqual(jwks.calls, 1);
  a.advance(11 * 60 * 1000);
  await a.verify(sign(k, claims({ exp: NOW + 7200 })));
  assert.strictEqual(jwks.calls, 2);
  assert.strictEqual(a.keyCount(), 1);
});

test('key rotation: an unknown kid refetches once (at most every 30 s), so no restart is needed', async () => {
  const k1 = makeKey('ES256', 'k1');
  const k2 = makeKey('ES256', 'k2');
  const jwks = fakeJwks([k1]);
  const a = mkAuth(jwks);
  await a.verify(sign(k1, claims()));
  assert.strictEqual(jwks.calls, 1);
  a.advance(31 * 1000);
  jwks.keys = [k1.jwk, k2.jwk];             // Supabase rotated: the new key signs from now on
  assert.strictEqual((await a.verify(sign(k2, claims()))).sub, SUB);
  assert.strictEqual(jwks.calls, 2);
  // a flood of tokens with a made-up kid does not hammer the JWKS endpoint
  const k3 = makeKey('ES256', 'k3');
  for (let i = 0; i < 5; i++) await refused(a.verify(sign(k3, claims())), 'auth_invalid');
  assert.strictEqual(jwks.calls, 2);
});

test('JWKS down: auth_unavailable (retry) with no cached key; a cached key keeps working', async () => {
  const k = makeKey('ES256', 'k1');
  const jwks = fakeJwks([k]);
  jwks.down = true;
  const a = mkAuth(jwks);
  await assert.rejects(a.verify(sign(k, claims())), (e) => e.code === 'auth_unavailable' && e.status === 503 && e.retry === true);
  assert.ok(jwks.calls <= 2, 'one retry at most');
  jwks.down = false;
  a.advance(31 * 1000);
  await a.verify(sign(k, claims()));
  jwks.down = true;
  a.advance(11 * 60 * 1000);                // cache is stale and the refresh fails: keep the old keys
  assert.strictEqual((await a.verify(sign(k, claims({ exp: NOW + 7200 })))).sub, SUB);
});

test('JWKS answering garbage or 500 -> auth_unavailable, no crash', async () => {
  const k = makeKey('ES256', 'k1');
  for (const res of [{ status: 500, ok: false, json: async () => ({}) }, { status: 200, ok: true, json: async () => { throw new SyntaxError('x'); } }, { status: 200, ok: true, json: async () => ({ keys: 'no' }) }]) {
    const a = createAuth({ url: URL_, publishableKey: 'k', google: 'on', fetch: async () => res, now: () => NOW * 1000, retryDelayMs: 1 });
    await refused(a.verify(sign(k, claims())), 'auth_unavailable');
  }
});

test('verify on a server with auth off -> auth_off', async () => {
  await refused(createAuth({}).verify('a.b.c'), 'auth_off');
});

// ---------------------------------------------------------------------------------------------
// resolveIdentity(req)
// ---------------------------------------------------------------------------------------------
test('resolveIdentity: Bearer -> user, X-Khata -> guest, nothing -> null, bad Bearer -> throws', async () => {
  const k = makeKey('ES256', 'k1');
  const a = mkAuth(fakeJwks([k]));
  const req = (h) => ({ headers: h });
  const tok = sign(k, claims());
  assert.deepStrictEqual(await a.resolveIdentity(req({ authorization: 'Bearer ' + tok, 'x-khata': 'abcdefghij0123456789' })), { kind: 'user', userId: SUB, email: 'dukaan@gmail.com', name: 'Ramesh Gupta' });
  assert.deepStrictEqual(await a.resolveIdentity(req({ 'x-khata': 'abcdefghij0123456789' })), { kind: 'guest', khataId: 'abcdefghij0123456789' });
  assert.strictEqual(await a.resolveIdentity(req({})), null);
  assert.strictEqual(await a.resolveIdentity(req({ 'x-khata': '../etc/passwd' })), null);
  assert.strictEqual(await a.resolveIdentity(req({ 'x-khata': 'default' })), null, 'default is never a guest id');
  await refused(a.resolveIdentity(req({ authorization: 'Bearer junk' })), 'auth_invalid');
  await refused(a.resolveIdentity(req({ authorization: 'Basic abc' })), 'auth_invalid');
  await refused(createAuth({}).resolveIdentity(req({ authorization: 'Bearer ' + tok })), 'auth_off');
});

// ---------------------------------------------------------------------------------------------
// In-memory storage with the ADR 004 owner interface (both real drivers implement the same)
// ---------------------------------------------------------------------------------------------
function memStorage() {
  const rows = new Map();   // id -> { data, version, owner }
  const s = {
    rows,
    async loadKhata(id) { const r = rows.get(id); return r ? { data: structuredClone(r.data), version: r.version, owner: r.owner } : null; },
    async saveKhata(id, data, { version = 0 } = {}) {
      const r = rows.get(id);
      if (version === 0 ? !!r : (!r || r.version !== version)) { const { StorageError } = require('../storage.js'); throw new StorageError('conflict'); }
      rows.set(id, { data: structuredClone(data), version: version + 1, owner: r ? r.owner : null });
      return { version: version + 1 };
    },
    async deleteKhata(id) { rows.delete(id); },
    async findKhataByOwner(userId) {
      for (const [id, r] of rows) if (r.owner === userId) return { id, data: structuredClone(r.data), version: r.version };
      return null;
    },
    async claimKhata(id, userId, { data } = {}) {
      const { StorageError } = require('../storage.js');
      await new Promise((r) => setImmediate(r));   // let racing callers interleave
      for (const r of rows.values()) if (r.owner === userId) throw new StorageError('conflict');
      const r = rows.get(id);
      if (r) { if (r.owner) throw new StorageError('conflict'); r.owner = userId; return { version: r.version }; }
      rows.set(id, { data: structuredClone(data), version: 1, owner: userId });
      return { version: 1 };
    }
  };
  return s;
}
const G1 = 'guest0000000000000001', G2 = 'guest0000000000000002';
const OTHER = '99999999-8888-4777-8666-555555555555';
const shop = (name) => ({ name, language: 'hi', upi_id: '' });
const cust = (id, name, phone, extra) => Object.assign({ id, display_name: name, aliases: [], phone: phone || null }, extra);
const ent = (id, cid, amount, extra) => Object.assign({ id, client_id: null, customer_id: cid, intent: 'credit', amount, status: 'saved', created_at: '2026-12-10T10:00:00.000Z' }, extra);
const demoDoc = () => require('../seed.js').seedDemo(Date.parse('2026-12-10T10:00:00Z'));

// ---------------------------------------------------------------------------------------------
// adoptGuest(owner, guest): pure merge
// ---------------------------------------------------------------------------------------------
test('adoptGuest: same phone = same customer (entries move, aliases unioned); amounts byte-identical', () => {
  const owner = { gen: 5, shop: shop('Sharma Store'), customers: [cust('c_o1', 'Verma ji', '9876543210', { aliases: ['Anil'] })], entries: [ent('e_o1', 'c_o1', 100)] };
  const guest = { gen: 9, shop: shop('Meri Dukaan'), customers: [cust('c_g1', 'Verma', '+91 98765 43210', { aliases: ['Verma uncle'] })], entries: [ent('e_g1', 'c_g1', 250.5, { client_id: 'k1' })] };
  const before = JSON.stringify(guest);
  const { doc, merged } = adoptGuest(owner, guest);
  assert.strictEqual(JSON.stringify(guest), before, 'guest is not mutated');
  assert.strictEqual(doc.gen, 5, "owner's gen kept");
  assert.strictEqual(doc.shop.name, 'Sharma Store');
  assert.strictEqual(doc.customers.length, 1);
  assert.deepStrictEqual(doc.customers[0].aliases.sort(), ['Anil', 'Verma', 'Verma uncle'].sort());
  const moved = doc.entries.find((e) => e.id === 'e_g1');
  assert.strictEqual(moved.customer_id, 'c_o1');
  assert.strictEqual(moved.amount, 250.5);
  assert.strictEqual(moved.client_id, 'k1');
  assert.strictEqual(moved.created_at, '2026-12-10T10:00:00.000Z');
  assert.strictEqual(moved.merged_from_guest, true);
  assert.deepStrictEqual(merged, { customers: 0, entries: 1 });
});

test('adoptGuest: same name without a phone is NOT the same customer (two Pinkys, two balances)', () => {
  const owner = { shop: shop('A'), customers: [cust('c_o1', 'Pinky', null)], entries: [ent('e_o1', 'c_o1', 100)] };
  const guest = { shop: shop('B'), customers: [cust('c_g1', 'Pinky', null), cust('c_g2', 'Pinky', '9000000001')], entries: [ent('e_g1', 'c_g1', 50), ent('e_g2', 'c_g2', 70)] };
  const { doc, merged } = adoptGuest(owner, guest);
  assert.strictEqual(doc.customers.length, 3);
  assert.strictEqual(doc.entries.find((e) => e.id === 'e_o1').customer_id, 'c_o1');
  assert.notStrictEqual(doc.entries.find((e) => e.id === 'e_g1').customer_id, 'c_o1');
  assert.deepStrictEqual(merged, { customers: 2, entries: 2 });
  const sum = (cid) => doc.entries.filter((e) => e.customer_id === cid).reduce((a, e) => a + e.amount, 0);
  assert.strictEqual(sum('c_o1'), 100, "owner's Pinky balance unchanged");
});

test('adoptGuest: duplicate entries (same id or client_id) are not added twice; deleted stay deleted', () => {
  const owner = { shop: shop('A'), customers: [cust('c_1', 'Ram', '9000000002')], entries: [ent('e_1', 'c_1', 10, { client_id: 'q1' })] };
  const guest = { shop: shop('B'), customers: [cust('c_g', 'Ram', '9000000002')], entries: [ent('e_1', 'c_g', 10), ent('e_x', 'c_g', 10, { client_id: 'q1' }), ent('e_del', 'c_g', 30, { status: 'deleted' })] };
  const { doc, merged } = adoptGuest(owner, guest);
  assert.strictEqual(merged.entries, 1);
  assert.strictEqual(doc.entries.length, 2);
  assert.strictEqual(doc.entries.find((e) => e.id === 'e_del').status, 'deleted');
});

test('adoptGuest: tombstones unioned; guest entries of a merged-away customer follow it; shop gaps filled; consent capped at 20', () => {
  const owner = { shop: { name: 'Sharma Store', language: 'hi', upi_id: '' }, customers: [], entries: [], deleted_customer_ids: ['c_old'], merged_into: { c_old: 'c_x' }, consent: Array.from({ length: 15 }, (_, i) => ({ v: 'o' + i })) };
  const guest = {
    shop: { name: 'Guest Shop', language: 'en', upi_id: 'g@upi', demo: false }, customers: [cust('c_keep', 'Keep', null)],
    entries: [ent('e_a', 'c_gone', 40)], deleted_customer_ids: ['c_gone'], merged_into: { c_gone: 'c_keep' },
    consent: Array.from({ length: 10 }, (_, i) => ({ v: 'g' + i }))
  };
  const { doc } = adoptGuest(owner, guest);
  assert.strictEqual(doc.shop.name, 'Sharma Store');
  assert.strictEqual(doc.shop.upi_id, 'g@upi', 'empty owner field filled from guest');
  assert.strictEqual(doc.shop.language, 'hi');
  assert.ok(doc.deleted_customer_ids.includes('c_old') && doc.deleted_customer_ids.includes('c_gone'));
  assert.strictEqual(doc.entries[0].customer_id, 'c_keep');
  assert.strictEqual(doc.consent.length, 20);
  assert.strictEqual(doc.consent[19].v, 'g9');
});

test('adoptGuest: the demo shop is never copied; an empty guest adds nothing', () => {
  const owner = { shop: shop('A'), customers: [], entries: [] };
  assert.deepStrictEqual(adoptGuest(owner, demoDoc()).merged, { customers: 0, entries: 0 });
  assert.strictEqual(adoptGuest(owner, demoDoc()).doc.customers.length, 0);
  assert.strictEqual(hasRealData(demoDoc()), false);
  assert.strictEqual(hasRealData({ shop: shop('x'), customers: [], entries: [] }), false);
  assert.strictEqual(hasRealData({ shop: shop('x'), customers: [cust('c', 'a')], entries: [] }), true);
});

test('adoptGuest twice gives the same document (idempotent)', () => {
  const owner = { shop: shop('A'), customers: [cust('c_o', 'Verma', '9876543210')], entries: [] };
  const guest = { shop: shop('B'), customers: [cust('c_g1', 'Verma', '9876543210'), cust('c_g2', 'Pinky', null)], entries: [ent('e_1', 'c_g1', 10), ent('e_2', 'c_g2', 20)] };
  const once = adoptGuest(owner, guest).doc;
  const twice = adoptGuest(once, guest);
  assert.deepStrictEqual(twice.doc, once);
  assert.deepStrictEqual(twice.merged, { customers: 0, entries: 0 });
});

test('isSetupDone: demo or default-named empty shop is not set up', () => {
  assert.strictEqual(isSetupDone(demoDoc()), false);
  assert.strictEqual(isSetupDone({ shop: shop('Meri Dukaan'), customers: [], entries: [] }), false);
  assert.strictEqual(isSetupDone({ shop: shop('Sharma Store'), customers: [], entries: [] }), true);
  assert.strictEqual(isSetupDone({ shop: shop('Meri Dukaan'), customers: [], entries: [ent('e', 'c', 1)] }), true);
});

// ---------------------------------------------------------------------------------------------
// signInSession: the §3.3 table
// ---------------------------------------------------------------------------------------------
test('session: no account + unowned guest -> claimed (same id, same data, nothing copied)', async () => {
  const st = memStorage();
  const g = { shop: shop('Pinky Store'), customers: [cust('c_1', 'Pinky', null)], entries: [ent('e_1', 'c_1', 50)] };
  await st.saveKhata(G1, g, { version: 0 });
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G1 });
  assert.strictEqual(r.outcome, 'claimed');
  assert.strictEqual(r.khata_id, G1);
  assert.strictEqual(st.rows.get(G1).owner, SUB);
  assert.deepStrictEqual(st.rows.get(G1).data, g);
  assert.strictEqual(r.setup_done, true);
});

test('session: no account + never-saved guest -> claimed with an EMPTY shop (not the demo)', async () => {
  const st = memStorage();
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G1 });
  assert.strictEqual(r.outcome, 'claimed');
  const row = st.rows.get(G1);
  assert.strictEqual(row.owner, SUB);
  assert.deepStrictEqual(row.data.customers, []);
  assert.ok(!row.data.shop.demo);
  assert.strictEqual(r.setup_done, false);
});

test('session: no guest id and no account -> created (a new random khata)', async () => {
  const st = memStorage();
  const r = await signInSession({ storage: st, userId: SUB });
  assert.strictEqual(r.outcome, 'created');
  assert.match(r.khata_id, /^[a-z0-9]{16,40}$/);
  assert.strictEqual(st.rows.get(r.khata_id).owner, SUB);
});

test('session: account exists + demo or empty guest -> existing, guest left alone', async () => {
  const st = memStorage();
  await st.claimKhata(G1, SUB, { data: { shop: shop('Mine'), customers: [], entries: [ent('e_1', 'c', 5)] } });
  await st.saveKhata(G2, demoDoc(), { version: 0 });
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G2 });
  assert.strictEqual(r.outcome, 'existing');
  assert.strictEqual(r.khata_id, G1);
  assert.ok(st.rows.has(G2), 'demo guest untouched');
  assert.strictEqual(st.rows.get(G1).data.entries.length, 1, 'no demo entries copied');
});

test('session: account exists + guest with real data -> merged, guest row deleted, phone join only', async () => {
  const st = memStorage();
  await st.claimKhata(G1, SUB, { data: { shop: shop('Mine'), customers: [cust('c_o', 'Verma ji', '9876543210'), cust('c_p', 'Pinky', null)], entries: [ent('e_o', 'c_o', 100)] } });
  await st.saveKhata(G2, { shop: shop('Meri Dukaan'), customers: [cust('c_g', 'Verma', '9876543210'), cust('c_q', 'Pinky', null)], entries: [ent('e_g', 'c_g', 200), ent('e_q', 'c_q', 30)] }, { version: 0 });
  const evicted = [];
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G2, evict: (id) => evicted.push(id) });
  assert.strictEqual(r.outcome, 'merged');
  assert.strictEqual(r.khata_id, G1);
  assert.deepStrictEqual(r.merged, { customers: 1, entries: 2 });
  assert.ok(!st.rows.has(G2), 'guest row removed after the save');
  const d = st.rows.get(G1).data;
  assert.strictEqual(d.entries.find((e) => e.id === 'e_g').customer_id, 'c_o');
  assert.notStrictEqual(d.entries.find((e) => e.id === 'e_q').customer_id, 'c_p', 'no join on the name Pinky');
  assert.ok(evicted.includes(G1) && evicted.includes(G2), 'server is told to drop both from memory');
  // repeat: no-op
  const again = await signInSession({ storage: st, userId: SUB, guestKhataId: G2 });
  assert.strictEqual(again.outcome, 'existing');
  assert.deepStrictEqual(st.rows.get(G1).data, d);
});

test('session: repeat call with the account khata as guest id -> existing, nothing changes', async () => {
  const st = memStorage();
  await signInSession({ storage: st, userId: SUB, guestKhataId: G1 });
  const snap = structuredClone(st.rows.get(G1));
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G1 });
  assert.strictEqual(r.outcome, 'existing');
  assert.deepStrictEqual(st.rows.get(G1), snap);
});

test("session: guest khata owned by someone else (shared phone) is ignored", async () => {
  const st = memStorage();
  await st.claimKhata(G1, OTHER, { data: { shop: shop('Theirs'), customers: [cust('c', 'X', null)], entries: [ent('e', 'c', 9)] } });
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G1 });
  assert.strictEqual(r.outcome, 'created');
  assert.notStrictEqual(r.khata_id, G1);
  assert.strictEqual(st.rows.get(G1).owner, OTHER);
  assert.strictEqual(st.rows.get(r.khata_id).data.entries.length, 0, 'nothing of theirs copied');
});

test('session: two devices sign in at once -> one khata, both guests\' entries present', async () => {
  const st = memStorage();
  await st.saveKhata(G1, { shop: shop('A'), customers: [cust('c1', 'A', null)], entries: [ent('e1', 'c1', 11)] }, { version: 0 });
  await st.saveKhata(G2, { shop: shop('B'), customers: [cust('c2', 'B', null)], entries: [ent('e2', 'c2', 22)] }, { version: 0 });
  const [a, b] = await Promise.all([
    signInSession({ storage: st, userId: SUB, guestKhataId: G1 }),
    signInSession({ storage: st, userId: SUB, guestKhataId: G2 })
  ]);
  assert.strictEqual(a.khata_id, b.khata_id);
  const owned = [...st.rows.values()].filter((r) => r.owner === SUB);
  assert.strictEqual(owned.length, 1);
  assert.deepStrictEqual(owned[0].data.entries.map((e) => e.id).sort(), ['e1', 'e2']);
  assert.deepStrictEqual([a.outcome, b.outcome].sort(), ['claimed', 'merged']);
});

test('session: the race is safe across servers too (claim conflict -> re-read -> merge)', async () => {
  const st = memStorage();
  await st.saveKhata(G2, { shop: shop('B'), customers: [cust('c2', 'B', null)], entries: [ent('e2', 'c2', 22)] }, { version: 0 });
  // another server claimed a khata for this user between our "find" and our "claim"
  const realFind = st.findKhataByOwner;
  let first = true;
  st.findKhataByOwner = async (u) => {
    if (first) { first = false; await st.claimKhata(G1, SUB, { data: { shop: shop('A'), customers: [], entries: [ent('e1', 'c', 1)] } }); return null; }
    return realFind(u);
  };
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G2 });
  assert.strictEqual(r.outcome, 'merged');
  assert.strictEqual(r.khata_id, G1);
  assert.deepStrictEqual(st.rows.get(G1).data.entries.map((e) => e.id).sort(), ['e1', 'e2']);
});

test('session: consent goes into the khata, server clock, capped; bad input refused', async () => {
  const st = memStorage();
  const r = await signInSession({ storage: st, userId: SUB, guestKhataId: G1, consent: { v: '2026-12-v1', at: '2026-12-12T10:00:00.000Z', lang: 'hi', how: 'tap_google' }, now: () => Date.parse('2026-12-12T10:00:05Z') });
  const c = st.rows.get(r.khata_id).data.consent;
  assert.strictEqual(c.length, 1);
  assert.deepStrictEqual(c[0], { v: '2026-12-v1', at: '2026-12-12T10:00:05.000Z', client_at: '2026-12-12T10:00:00.000Z', lang: 'hi', how: 'tap_google' });
  await assert.rejects(signInSession({ storage: st, userId: 'nope', guestKhataId: G1 }), (e) => e.code === 'bad_request');
  await assert.rejects(signInSession({ storage: st, userId: SUB, guestKhataId: '../x' }), (e) => e.code === 'bad_request');
  await assert.rejects(signInSession({ storage: st, userId: SUB, consent: { v: 'x'.repeat(100), how: 'tap_google' } }), (e) => e.code === 'bad_request');
});

// ---------------------------------------------------------------------------------------------
// chooseKhata: which khata a request may open (§3.2)
// ---------------------------------------------------------------------------------------------
test('chooseKhata: user -> own khata or 409; guest of an owned khata -> 401 sign_in_required; nothing -> 401 unless default allowed', async () => {
  const st = memStorage();
  await refused(chooseKhata({ storage: st, identity: { kind: 'user', userId: SUB } }), 'no_account_khata');
  await st.claimKhata(G1, SUB, { data: { shop: shop('A'), customers: [], entries: [] } });
  assert.strictEqual(await chooseKhata({ storage: st, identity: { kind: 'user', userId: SUB } }), G1);
  await refused(chooseKhata({ storage: st, identity: { kind: 'guest', khataId: G1 } }), 'sign_in_required');
  assert.strictEqual(await chooseKhata({ storage: st, identity: { kind: 'guest', khataId: G2 } }), G2, 'unsaved guest is fine');
  await refused(chooseKhata({ storage: st, identity: null }), 'no_khata');
  assert.strictEqual(await chooseKhata({ storage: st, identity: null, allowDefault: true }), 'default');
});

// ---------------------------------------------------------------------------------------------
// public/auth.js (browser client) in Node: PKCE vector, sign-out sweep, stale verifier
// ---------------------------------------------------------------------------------------------
function memLocal(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, map: m };
}
const BolAuth = require('../public/auth.js');

test('browser: PKCE challenge matches RFC 7636 Appendix B; verifier is 43+ safe chars', async () => {
  assert.strictEqual(await BolAuth.challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const p = await BolAuth.pkcePair();
  assert.match(p.verifier, /^[A-Za-z0-9\-._~]{43,128}$/);
  assert.strictEqual(p.challenge, await BolAuth.challengeFor(p.verifier));
});

test('browser: clearLocal removes only bk_* keys (local + session storage)', () => {
  const local = memLocal({ bk_khata: 'x', bk_state_x: '{}', bk_queue: '[]', bk_session: '{}', other: 'keep', bk_pkce: '{}' });
  const session = memLocal({ bk_tmp: '1', foo: '2' });
  const a = BolAuth.create({ localStorage: local, sessionStorage: session });
  a.clearLocal();
  assert.deepStrictEqual([...local.map.keys()], ['other']);
  assert.deepStrictEqual([...session.map.keys()], ['foo']);
});

test('browser: finishFromUrl exchanges ?code= once, strips it from the address bar, refuses a stale verifier', async () => {
  const cfg = { url: URL_, publishable_key: 'sb_publishable_x' };
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { status: 200, ok: true, json: async () => ({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, expires_at: 2000000000, user: { id: SUB, email: 'a@gmail.com', user_metadata: { full_name: 'A' } } }) };
  };
  const replaced = [];
  const mk = (local, search) => BolAuth.create({
    localStorage: local, sessionStorage: memLocal(), fetch: fetchFn, now: () => 1765436400000 + 60000,
    location: { origin: 'http://localhost:3000', pathname: '/', search, hash: '' },
    history: { replaceState: (a, b, u) => replaced.push(u) }
  });
  const local = memLocal({ bk_pkce: JSON.stringify({ verifier: 'v'.repeat(43), at: 1765436400000, guest: G1 }) });
  const r = await mk(local, '?code=abc123').finishFromUrl(cfg);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.guest, G1);
  assert.deepStrictEqual(replaced, ['/']);
  assert.strictEqual(calls[0].url, URL_ + '/auth/v1/token?grant_type=pkce');
  assert.strictEqual(calls[0].opts.headers.apikey, 'sb_publishable_x');
  assert.deepStrictEqual(JSON.parse(calls[0].opts.body), { auth_code: 'abc123', code_verifier: 'v'.repeat(43) });
  assert.strictEqual(local.getItem('bk_pkce'), null);
  assert.strictEqual(JSON.parse(local.getItem('bk_session')).user.id, SUB);
  // stale (> 10 min) verifier
  const old = memLocal({ bk_pkce: JSON.stringify({ verifier: 'v'.repeat(43), at: 1765436400000 - 11 * 60000, guest: G1 }) });
  const r2 = await mk(old, '?code=abc123').finishFromUrl(cfg);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.error, 'pkce_stale');
  // ?error= from Supabase
  const r3 = await mk(memLocal(), '?error=access_denied&error_description=x').finishFromUrl(cfg);
  assert.strictEqual(r3.error, 'access_denied');
  // nothing in the URL
  assert.strictEqual(await mk(memLocal(), '').finishFromUrl(cfg), null);
});

test('browser: getToken refreshes 60 s before expiry, once for parallel callers; refresh 400 -> session_dead, queue kept', async () => {
  const cfg = { url: URL_, publishable_key: 'sb_publishable_x' };
  let t = 1765436400000, n = 0, answer = 200;
  const fetchFn = async (url) => {
    n++;
    assert.strictEqual(url, URL_ + '/auth/v1/token?grant_type=refresh_token');
    await new Promise((r) => setImmediate(r));
    return { status: answer, ok: answer === 200, json: async () => ({ access_token: 'at' + n, refresh_token: 'rt' + n, expires_at: Math.floor(t / 1000) + 3600, user: { id: SUB, email: 'a@gmail.com' } }) };
  };
  const local = memLocal({ bk_queue: '[1]', bk_session: JSON.stringify({ access_token: 'at0', refresh_token: 'rt0', expires_at: Math.floor(t / 1000) + 3600, user: { id: SUB } }) });
  const a = BolAuth.create({ localStorage: local, sessionStorage: memLocal(), fetch: fetchFn, now: () => t });
  assert.strictEqual(await a.getToken(cfg), 'at0');
  assert.deepStrictEqual(await a.getAuthHeader(cfg), { Authorization: 'Bearer at0' });
  t += 3550 * 1000;
  const [x, y] = await Promise.all([a.getToken(cfg), a.getToken(cfg)]);
  assert.strictEqual(x, 'at1'); assert.strictEqual(y, 'at1'); assert.strictEqual(n, 1);
  answer = 400;
  await assert.rejects(a.refresh(cfg), (e) => e.code === 'session_dead');
  assert.strictEqual(local.getItem('bk_queue'), '[1]', 'unsent entries are never dropped by auth');
  assert.strictEqual(a.isSignedIn(), false);
  assert.deepStrictEqual(await a.getAuthHeader(cfg), {});
});

test('browser: signOut calls logout (best effort), clears bk_* and goes to /', async () => {
  const cfg = { url: URL_, publishable_key: 'sb_publishable_x' };
  const calls = [];
  const local = memLocal({ bk_session: JSON.stringify({ access_token: 'at0', refresh_token: 'rt0', expires_at: 2e9, user: { id: SUB } }), bk_khata: 'x', keep: '1' });
  const went = [];
  const a = BolAuth.create({
    localStorage: local, sessionStorage: memLocal(), now: () => 1765436400000,
    fetch: async (url, opts) => { calls.push({ url, opts }); throw new TypeError('offline'); },
    location: { origin: 'http://localhost:3000', pathname: '/', search: '', replace: (u) => went.push(u) }
  });
  await a.signOut(cfg);
  assert.strictEqual(calls[0].url, URL_ + '/auth/v1/logout?scope=local');
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer at0');
  assert.deepStrictEqual([...local.map.keys()], ['keep']);
  assert.deepStrictEqual(went, ['/']);
});

test('browser: startGoogle stores the verifier + guest id and goes to /authorize with an S256 challenge', async () => {
  const local = memLocal();
  const went = [];
  const a = BolAuth.create({ localStorage: local, sessionStorage: memLocal(), now: () => 1765436400000,
    location: { origin: 'http://localhost:3000', pathname: '/', search: '', assign: (u) => went.push(u) } });
  await a.startGoogle({ url: URL_, publishable_key: 'k' }, G1);
  const u = new URL(went[0]);
  assert.strictEqual(u.origin + u.pathname, URL_ + '/auth/v1/authorize');
  assert.strictEqual(u.searchParams.get('provider'), 'google');
  assert.strictEqual(u.searchParams.get('redirect_to'), 'http://localhost:3000/');
  assert.strictEqual(u.searchParams.get('code_challenge_method'), 's256');
  const p = JSON.parse(local.getItem('bk_pkce'));
  assert.strictEqual(p.guest, G1);
  assert.strictEqual(u.searchParams.get('code_challenge'), await BolAuth.challengeFor(p.verifier));
});

// ---------------------------------------------------------------------------------------------
// The e2e fake Supabase and the server verifier agree (real HTTP, localhost only)
// ---------------------------------------------------------------------------------------------
test('fake Supabase auth: PKCE round trip gives a token createAuth accepts; refresh rotates; revoke kills refresh', async () => {
  const { createFakeSupabaseAuth } = require('../e2e/fixtures/fake-supabase-auth.js');
  const fake = createFakeSupabaseAuth({ publishableKey: 'sb_publishable_test' });
  const base = await fake.listen(0);
  try {
    const auth = createAuth({ url: base, publishableKey: 'sb_publishable_test', google: 'on' });
    const { verifier, challenge } = await BolAuth.pkcePair();
    // the pretend Google account chooser
    const page = await fetch(`${base}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent('http://localhost:3113/')}&code_challenge=${challenge}&code_challenge_method=s256`);
    assert.strictEqual(page.status, 200);
    assert.match(await page.text(), /fake-google-continue/);
    const pick = await fetch(`${base}/auth/v1/__choose?email=${encodeURIComponent('ram@gmail.com')}&redirect_to=${encodeURIComponent('http://localhost:3113/')}&code_challenge=${challenge}`, { redirect: 'manual' });
    assert.strictEqual(pick.status, 302);
    const code = new URL(pick.headers.get('location')).searchParams.get('code');
    assert.ok(code);
    const tokenReq = (body, grant, key = 'sb_publishable_test') => fetch(`${base}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.strictEqual((await tokenReq({ auth_code: code, code_verifier: 'x'.repeat(43) }, 'pkce')).status, 400, 'wrong verifier refused');
    assert.strictEqual((await tokenReq({ auth_code: code, code_verifier: verifier }, 'pkce', 'wrong')).status, 401);
    const s = await (await tokenReq({ auth_code: code, code_verifier: verifier }, 'pkce')).json();
    assert.strictEqual((await tokenReq({ auth_code: code, code_verifier: verifier }, 'pkce')).status, 400, 'code is single use');
    const u = await auth.verify(s.access_token);
    assert.strictEqual(u.sub, s.user.id);
    assert.strictEqual(u.email, 'ram@gmail.com');
    assert.strictEqual(fake.subFor('ram@gmail.com'), u.sub, 'sub is stable per email (second device = same user)');
    const s2 = await (await tokenReq({ refresh_token: s.refresh_token }, 'refresh_token')).json();
    assert.ok(s2.access_token && s2.refresh_token !== s.refresh_token);
    assert.strictEqual((await tokenReq({ refresh_token: s.refresh_token }, 'refresh_token')).status, 400, 'old refresh token rotated out');
    await fetch(`${base}/__test/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ram@gmail.com' }) });
    assert.strictEqual((await tokenReq({ refresh_token: s2.refresh_token }, 'refresh_token')).status, 400);
    // a redirect to a site not on the allow-list is refused, like Supabase does
    const evil = await fetch(`${base}/auth/v1/__choose?email=a%40b.c&redirect_to=${encodeURIComponent('https://evil.example/')}&code_challenge=${challenge}`, { redirect: 'manual' });
    assert.strictEqual(evil.status, 400);
  } finally { await fake.close(); }
});
