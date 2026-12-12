// Sign in with Google + guest mode (ADR docs/decisions/004-auth.md, BACKLOG P0-2). Zero dependencies.
//
// The browser signs in with Supabase Auth (Google, PKCE) on its own (public/auth.js) and then sends
// `Authorization: Bearer <access_token>`. This module only checks that stamp: the token's signature
// against the project's public keys (JWKS, or the legacy HS256 secret), then the claims. It never
// calls Google and never stores tokens. A request without a Bearer is a guest (X-Khata), as before.
//
// Exports:
//   createAuth(opts) / authFromEnv(env) -> { enabled, config(), verify(token), resolveIdentity(req), keyCount() }
//   chooseKhata({ storage, identity, allowDefault })   which khata a request may open (§3.2)
//   signInSession({ storage, userId, guestKhataId, consent })   POST /api/session logic (§3.3)
//   adoptGuest(owner, guest)   pure guest -> account merge; hasRealData, isSetupDone, cleanConsent
//   AuthError, AUTH_MESSAGES (hi + en for every code)
//
// Never logged: tokens, emails, khata contents. AuthError messages carry the code only.
'use strict';
const crypto = require('crypto');
const { StorageError } = require('./storage.js');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KHATA_ID_RE = /^[a-z0-9]{16,40}$/;
const MAX_TOKEN = 8 * 1024;
const DEFAULT_SHOP_NAME = 'Meri Dukaan';
const CONSENT_MAX = 20;

// [hi, en]: merged into server.js MSG by the wiring step
const AUTH_MESSAGES = {
  auth_required: ['पहले Google से लॉगिन करें।', 'Please sign in with Google first.'],
  auth_invalid: ['लॉगिन सही नहीं है। दोबारा लॉगिन करें।', 'This sign-in is not valid. Please sign in again.'],
  auth_expired: ['लॉगिन का समय खत्म हो गया। दोबारा जोड़ रहे हैं।', 'Your sign-in expired. Reconnecting.'],
  auth_unavailable: ['लॉगिन अभी जाँच नहीं पाए। एंट्री फ़ोन पर रखी है, थोड़ी देर में भेज देंगे।', 'Could not check your sign-in right now. The entry is kept on this phone and will be sent shortly.'],
  auth_off: ['Google लॉगिन अभी बंद है। बिना लॉगिन के चलाएँ।', 'Google sign-in is switched off. Please continue without signing in.'],
  sign_in_required: ['यह खाता Google लॉगिन से जुड़ा है। दोबारा लॉगिन करें।', 'This khata belongs to a Google account. Please sign in again.'],
  no_khata: ['इस फ़ोन का खाता नहीं मिला। ऐप दोबारा खोलें।', 'This phone\'s khata was not found. Please reopen the app.'],
  no_account_khata: ['आपके अकाउंट का खाता अभी बना नहीं। ऐप दोबारा खोलें।', 'Your account\'s khata is not set up yet. Please reopen the app.'],
  khata_reset: ['यह एंट्री पुराने खाते की थी, इसलिए नहीं जुड़ी।', 'This entry was made for the old khata, so it was not added.']
};

const STATUS = { auth_unavailable: 503, no_account_khata: 409, khata_reset: 409, bad_request: 400 };
class AuthError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
    this.status = STATUS[code] || 401;
    // 503: the phone keeps the entry queued and tries again
    this.retry = code === 'auth_unavailable';
  }
}

const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
// https only, except a local test double
const urlOk = (u) => /^https:\/\/[^\s/?#]+$/i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(u);
const b64uDecode = (s) => Buffer.from(s, 'base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Token verification
// ---------------------------------------------------------------------------------------------
function createAuth(opts = {}) {
  const url = cleanUrl(opts.url);
  const publishableKey = typeof opts.publishableKey === 'string' ? opts.publishableKey.trim() : '';
  const jwtSecret = typeof opts.jwtSecret === 'string' && opts.jwtSecret ? opts.jwtSecret : '';
  const googleOn = opts.google === true || String(opts.google || '').toLowerCase() === 'on';
  const enabled = !!(url && urlOk(url) && publishableKey && googleOn);
  const issuer = url + '/auth/v1';
  const jwksUrl = issuer + '/.well-known/jwks.json';
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const now = opts.now || Date.now;
  const timeoutMs = opts.timeoutMs || 3000;
  const retryDelayMs = opts.retryDelayMs === undefined ? 300 : opts.retryDelayMs;
  const ttlMs = opts.jwksTtlMs || 10 * 60 * 1000;          // Supabase's edge caches it 10 min too
  const refetchMinMs = opts.refetchMinMs || 30 * 1000;      // unknown kid: refetch at most this often
  const leeway = opts.leewaySec === undefined ? 30 : opts.leewaySec;
  const providers = opts.providers || ['google'];

  let keys = new Map();          // kid -> { alg, key: KeyObject }
  let fetchedAt = 0;             // last successful JWKS fetch
  let attemptAt = -Infinity;     // last attempt, successful or not
  let inflight = null;

  function importJwks(body) {
    if (!body || !Array.isArray(body.keys)) throw new AuthError('auth_unavailable');
    const next = new Map();
    for (const jwk of body.keys.slice(0, 20)) {
      if (!jwk || typeof jwk.kid !== 'string' || !jwk.kid || jwk.kid.length > 200) continue;
      if (jwk.use && jwk.use !== 'sig') continue;
      let alg = null;
      if (jwk.kty === 'EC' && jwk.crv === 'P-256') alg = 'ES256';
      else if (jwk.kty === 'RSA') alg = 'RS256';
      if (!alg || (jwk.alg && jwk.alg !== alg)) continue;   // never an HMAC ('oct') key from a JWKS
      try {
        const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, n: jwk.n, e: jwk.e };
        next.set(jwk.kid, { alg, key: crypto.createPublicKey({ key: pub, format: 'jwk' }) });
      } catch (e) { /* a broken key is skipped */ }
    }
    return next;
  }

  // One fetch with a 3 s timeout, one retry after a fast network error or 5xx (not after a timeout).
  async function fetchJwks() {
    attemptAt = now();
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= 1;
      let res;
      try {
        res = await doFetch(jwksUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
        if (!last && !timedOut) { await sleep(retryDelayMs); continue; }
        throw new AuthError('auth_unavailable');
      }
      if (res.status >= 500 && !last) { await sleep(retryDelayMs); continue; }
      if (res.status !== 200) throw new AuthError('auth_unavailable');
      let body;
      try { body = await res.json(); } catch (e) { throw new AuthError('auth_unavailable'); }
      keys = importJwks(body);
      fetchedAt = now();
      return keys;
    }
  }
  function refresh() {
    if (!inflight) inflight = fetchJwks().finally(() => { inflight = null; });
    return inflight;
  }

  async function keyFor(kid, alg) {
    const t = now();
    const have = fetchedAt > 0;
    if (!have || t - fetchedAt >= ttlMs) {
      // never fetched, or stale: refresh. While the JWKS is down, keep using the last good keys,
      // and only knock again every 30 s.
      if (!have || t - attemptAt >= refetchMinMs) {
        try { await refresh(); } catch (e) { if (!have) throw e; }
      }
    }
    let k = keys.get(kid);
    if (!k && now() - attemptAt >= refetchMinMs) {   // key rotation: one refetch, rate limited
      try { await refresh(); } catch (e) { if (!keys.size) throw e; }
      k = keys.get(kid);
    }
    if (!k || k.alg !== alg) throw new AuthError('auth_invalid');
    return k.key;
  }

  async function verify(token) {
    if (!enabled) throw new AuthError('auth_off');
    if (typeof token !== 'string' || token.length > MAX_TOKEN) throw new AuthError('auth_invalid');
    const parts = token.split('.');
    if (parts.length !== 3 || !/^[\w-]+$/.test(parts[0]) || !/^[\w-]+$/.test(parts[1]) || !/^[\w-]*$/.test(parts[2])) throw new AuthError('auth_invalid');
    let header, claims;
    try {
      header = JSON.parse(b64uDecode(parts[0]).toString('utf8'));
      claims = JSON.parse(b64uDecode(parts[1]).toString('utf8'));
    } catch (e) { throw new AuthError('auth_invalid'); }
    if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) throw new AuthError('auth_invalid');
    const data = Buffer.from(parts[0] + '.' + parts[1]);
    const sig = b64uDecode(parts[2]);
    let ok = false;
    if (header.alg === 'ES256' || header.alg === 'RS256') {
      if (typeof header.kid !== 'string' || !header.kid) throw new AuthError('auth_invalid');
      const key = await keyFor(header.kid, header.alg);
      try {
        ok = header.alg === 'ES256'
          ? sig.length === 64 && crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)
          : crypto.verify('sha256', data, key, sig);
      } catch (e) { ok = false; }
    } else if (header.alg === 'HS256' && jwtSecret) {
      // the shared secret only: HS256 is never checked against a public key (alg confusion)
      const want = crypto.createHmac('sha256', jwtSecret).update(data).digest();
      ok = sig.length === want.length && crypto.timingSafeEqual(sig, want);
    }
    if (!ok) throw new AuthError('auth_invalid');
    return checkClaims(claims);
  }

  function checkClaims(c) {
    const t = Math.floor(now() / 1000);
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    const meta = c.app_metadata && typeof c.app_metadata === 'object' ? c.app_metadata : {};
    if (c.iss !== issuer) throw new AuthError('auth_invalid');
    if (!aud.includes('authenticated')) throw new AuthError('auth_invalid');
    if (c.role !== 'authenticated') throw new AuthError('auth_invalid');
    if (typeof c.sub !== 'string' || !UUID_RE.test(c.sub)) throw new AuthError('auth_invalid');
    if (c.is_anonymous === true) throw new AuthError('auth_invalid');
    if (!providers.includes(meta.provider)) throw new AuthError('auth_invalid');   // Google only, no email/password
    if (typeof c.exp !== 'number' || !Number.isFinite(c.exp)) throw new AuthError('auth_invalid');
    if (c.nbf !== undefined && (typeof c.nbf !== 'number' || c.nbf > t + leeway)) throw new AuthError('auth_invalid');
    if (c.exp <= t - leeway) throw new AuthError('auth_expired');
    const um = c.user_metadata && typeof c.user_metadata === 'object' ? c.user_metadata : {};
    const name = [um.full_name, um.name].find((v) => typeof v === 'string' && v.trim());
    return {
      sub: c.sub.toLowerCase(),
      email: typeof c.email === 'string' && c.email.length <= 320 ? c.email : null,
      name: name ? name.trim().slice(0, 100) : null
    };
  }

  // -> { kind: 'user', userId, email, name } | { kind: 'guest', khataId } | null. Throws AuthError
  // for a Bearer that is present but not good: a bad stamp never silently falls back to a guest.
  async function resolveIdentity(req) {
    const h = req && req.headers ? req.headers : {};
    const raw = h.authorization;
    if (raw !== undefined && String(raw).trim() !== '') {
      if (!enabled) throw new AuthError('auth_off');
      const m = /^Bearer\s+(\S+)$/i.exec(String(raw).trim());
      if (!m) throw new AuthError('auth_invalid');
      const u = await verify(m[1]);
      return { kind: 'user', userId: u.sub, email: u.email, name: u.name };
    }
    const k = String(h['x-khata'] || '');
    if (KHATA_ID_RE.test(k)) return { kind: 'guest', khataId: k };
    return null;
  }

  return {
    enabled,
    issuer,
    // what GET /api/config hands to the browser (all browser-safe); null = guest-only
    config: () => (enabled ? { google: true, url, publishable_key: publishableKey } : null),
    verify,
    resolveIdentity,
    keyCount: () => keys.size,
    mode: () => (enabled ? (jwtSecret ? 'jwks+hs256' : 'jwks') : 'off')
  };
}

function authFromEnv(env = process.env, extra = {}) {
  return createAuth(Object.assign({
    url: env.SUPABASE_URL,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    jwtSecret: env.SUPABASE_JWT_SECRET,
    google: env.AUTH_GOOGLE
  }, extra));
}

// ---------------------------------------------------------------------------------------------
// Which khata may this request open (ADR §3.2)
// ---------------------------------------------------------------------------------------------
// ownerOf(id) is optional: the server can answer from its in-memory slot instead of a storage read.
async function chooseKhata({ storage, identity, allowDefault = false, ownerOf } = {}) {
  if (identity && identity.kind === 'user') {
    const row = await storage.findKhataByOwner(identity.userId);
    if (!row) throw new AuthError('no_account_khata');
    return row.id;
  }
  if (identity && identity.kind === 'guest') {
    const owner = ownerOf ? await ownerOf(identity.khataId) : ((await storage.loadKhata(identity.khataId)) || {}).owner;
    // an old guest id is never a back door into a signed-in khata
    if (owner) throw new AuthError('sign_in_required');
    return identity.khataId;
  }
  if (allowDefault) return 'default';
  throw new AuthError('no_khata');
}

// ---------------------------------------------------------------------------------------------
// Guest -> account (ADR §3.3)
// ---------------------------------------------------------------------------------------------
const last10 = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; };
const isConflict = (e) => e instanceof StorageError ? e.code === 'conflict' : !!(e && e.code === 'conflict');

// A guest khata worth keeping: not the demo, and something was written in it.
function hasRealData(doc) {
  return !!(doc && doc.shop && !doc.shop.demo
    && ((Array.isArray(doc.customers) && doc.customers.length > 0) || (Array.isArray(doc.entries) && doc.entries.length > 0)));
}
// The browser can skip the first-run setup sheet.
function isSetupDone(doc) {
  if (!doc || !doc.shop || doc.shop.demo) return false;
  if (Array.isArray(doc.entries) && doc.entries.length) return true;
  return !!(doc.shop.name && doc.shop.name !== DEFAULT_SHOP_NAME);
}

// Validated consent record: server clock in `at`, the phone's time kept as `client_at`.
// No personal data in it. Returns null for "none sent"; throws bad_request when malformed.
function cleanConsent(c, now = Date.now) {
  if (c === undefined || c === null) return null;
  const bad = () => new AuthError('bad_request');
  if (typeof c !== 'object' || Array.isArray(c)) throw bad();
  if (typeof c.v !== 'string' || !/^[\w.-]{1,40}$/.test(c.v)) throw bad();
  if (typeof c.how !== 'string' || !/^[a-z_]{1,30}$/.test(c.how)) throw bad();
  if (c.lang !== undefined && (typeof c.lang !== 'string' || !/^[a-z]{2}$/.test(c.lang))) throw bad();
  if (c.at !== undefined && (typeof c.at !== 'string' || c.at.length > 40 || Number.isNaN(Date.parse(c.at)))) throw bad();
  const out = { v: c.v, at: new Date(now()).toISOString() };
  if (c.at !== undefined) out.client_at = new Date(Date.parse(c.at)).toISOString();
  if (c.lang !== undefined) out.lang = c.lang;
  out.how = c.how;
  return out;
}
function addConsent(doc, rec) {
  if (!rec) return doc;
  doc.consent = (Array.isArray(doc.consent) ? doc.consent : []).concat(rec).slice(-CONSENT_MAX);
  return doc;
}

// Pure: returns { doc, merged: { customers, entries } }; neither input is changed.
// Rules (ADR §3.3): owner's gen and shop win (guest fills empty shop fields); customers join ONLY on
// the same phone (last 10 digits), never on a name; entries are added unchanged (amounts, status,
// created_at) unless their id or client_id is already there; tombstones unioned; consent logs
// concatenated. The demo shop and an empty guest add nothing. Running it twice changes nothing.
function adoptGuest(owner, guest) {
  const out = structuredClone(owner);
  out.customers = Array.isArray(out.customers) ? out.customers : [];
  out.entries = Array.isArray(out.entries) ? out.entries : [];
  const merged = { customers: 0, entries: 0 };
  if (!hasRealData(guest)) return { doc: out, merged };

  const gone = new Set(out.deleted_customer_ids || []);
  const into = Object.assign({}, out.merged_into);
  const chase = (map, cid) => { let c = cid; for (let i = 0; i < 20 && map[c]; i++) c = map[c]; return c; };
  const byId = new Map(out.customers.map((c) => [c.id, c]));
  const byPhone = new Map();
  for (const c of out.customers) { const k = last10(c.phone); if (k && !byPhone.has(k)) byPhone.set(k, c); }
  const tomb = (from, to) => {
    if (!gone.has(from)) gone.add(from);
    into[from] = to;
  };

  const map = new Map();   // guest customer id -> owner customer id
  for (const gc of guest.customers || []) {
    if (!gc || typeof gc.id !== 'string') continue;
    // already adopted earlier (same id kept, or tombstoned into an owner customer), else same phone
    let target = byId.get(gc.id) || (into[gc.id] ? byId.get(chase(into, gc.id)) : null);
    if (!target) { const k = last10(gc.phone); if (k) target = byPhone.get(k) || null; }
    if (target) {
      const extra = [].concat(gc.aliases || [], gc.display_name && gc.display_name !== target.display_name ? [gc.display_name] : []);
      target.aliases = Array.from(new Set((target.aliases || []).concat(extra.filter((a) => typeof a === 'string' && a))));
      if (gc.id !== target.id) tomb(gc.id, target.id);
      map.set(gc.id, target.id);
      continue;
    }
    const copy = structuredClone(gc);
    // an id the owner once deleted is not brought back under the same id
    if (gone.has(copy.id)) copy.id = 'c_' + crypto.randomBytes(5).toString('hex');
    out.customers.push(copy);
    byId.set(copy.id, copy);
    const k = last10(copy.phone); if (k && !byPhone.has(k)) byPhone.set(k, copy);
    map.set(gc.id, copy.id);
    merged.customers++;
  }

  const ids = new Set(out.entries.map((e) => e && e.id));
  const clientIds = new Set(out.entries.map((e) => e && e.client_id).filter(Boolean));
  const gInto = guest.merged_into || {};
  for (const ge of guest.entries || []) {
    if (!ge || typeof ge.id !== 'string') continue;
    if (ids.has(ge.id) || (ge.client_id && clientIds.has(ge.client_id))) continue;
    const gcid = chase(gInto, ge.customer_id);
    out.entries.push(Object.assign(structuredClone(ge), { customer_id: map.get(gcid) || gcid, merged_from_guest: true }));
    ids.add(ge.id);
    if (ge.client_id) clientIds.add(ge.client_id);
    merged.entries++;
  }

  for (const cid of guest.deleted_customer_ids || []) if (!gone.has(cid)) gone.add(cid);
  for (const [from, to] of Object.entries(gInto)) if (!(from in into)) into[from] = map.get(to) || to;
  if (gone.size) { out.deleted_customer_ids = [...gone].slice(-2000); out.merged_into = into; }

  const gshop = guest.shop || {};
  out.shop = Object.assign({}, out.shop);
  for (const k of Object.keys(gshop)) {
    if (k === 'demo') continue;
    const v = out.shop[k];
    if ((v === undefined || v === null || v === '') && gshop[k] !== undefined) out.shop[k] = structuredClone(gshop[k]);
  }

  if (Array.isArray(guest.consent) && guest.consent.length) {
    const seen = new Set((out.consent || []).map((c) => JSON.stringify(c)));
    const add = guest.consent.filter((c) => !seen.has(JSON.stringify(c)));
    if (add.length) out.consent = (out.consent || []).concat(add).slice(-CONSENT_MAX);
  }
  return { doc: out, merged };
}

function emptyDoc(now, lang) {
  return { gen: now(), shop: { name: DEFAULT_SHOP_NAME, language: lang || 'hi', upi_id: '' }, customers: [], entries: [] };
}

// One sign-in at a time per user in this process (two tabs/devices racing); the storage's
// unique(owner_user_id) covers several server instances.
const sessionChains = new Map();

// POST /api/session (§3.3). Needs storage with loadKhata (-> owner), saveKhata, deleteKhata,
// findKhataByOwner, claimKhata. Optional hooks for the server's in-memory khatas:
//   settle(id): await pending writes of a khata before it is read here
//   evict(id):  forget the in-memory copy after this function wrote/claimed/deleted it
// -> { khata_id, outcome: 'claimed'|'created'|'existing'|'merged', merged, setup_done, data, version }
async function signInSession(opts) {
  const { userId, guestKhataId } = opts || {};
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) throw new AuthError('bad_request');
  if (guestKhataId !== undefined && guestKhataId !== null && guestKhataId !== '' && !(typeof guestKhataId === 'string' && KHATA_ID_RE.test(guestKhataId))) throw new AuthError('bad_request');
  const consent = cleanConsent(opts.consent, opts.now || Date.now);
  const prev = sessionChains.get(userId) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => sessionOnce(Object.assign({}, opts, { consent, guestKhataId: guestKhataId || null })));
  sessionChains.set(userId, run);
  try { return await run; } finally { if (sessionChains.get(userId) === run) sessionChains.delete(userId); }
}

async function sessionOnce({ storage, userId, guestKhataId, consent, now = Date.now, settle, evict, newId, onMerged }) {
  // a backup copy (server.js keeps 3 before each reset) is never claimed or merged as a guest khata
  const loadGuest = async (id) => {
    const g = await storage.loadKhata(id);
    if (g && g.data && g.data.backup) throw new AuthError('sign_in_required');
    return g;
  };
  const touch = async (id) => { if (settle) await settle(id); };
  const forget = (id) => { if (evict && id) evict(id); };
  const result = (khataId, outcome, data, version, merged) =>
    ({ khata_id: khataId, outcome, merged: merged || { customers: 0, entries: 0 }, setup_done: isSetupDone(data), data, version });

  // consent is logged in the khata the user ends up with
  async function withConsent(id, data, version) {
    if (!consent) return { data, version };
    const doc = addConsent(structuredClone(data), consent);
    const r = await storage.saveKhata(id, doc, { version });
    forget(id);
    return { data: doc, version: r.version };
  }

  let owned = await storage.findKhataByOwner(userId);

  if (!owned) {
    // 1) claim the guest khata as it is: same id, same data, nothing copied
    if (guestKhataId) {
      await touch(guestKhataId);
      const g = await loadGuest(guestKhataId);
      if (!g || !g.owner) {
        const data = g ? g.data : emptyDoc(now, consent && consent.lang);
        try {
          const r = await storage.claimKhata(guestKhataId, userId, { data });
          forget(guestKhataId);
          const c = await withConsent(guestKhataId, data, r.version);
          return result(guestKhataId, 'claimed', c.data, c.version);
        } catch (e) {
          if (!isConflict(e)) throw e;
          owned = await storage.findKhataByOwner(userId);   // another device/server won the race
        }
      }
    }
    // 2) nothing to claim (no guest, or it belongs to someone else): a new empty khata
    if (!owned) {
      const id = newId ? newId() : crypto.randomBytes(12).toString('hex');
      const data = emptyDoc(now, consent && consent.lang);
      try {
        const r = await storage.claimKhata(id, userId, { data });
        const c = await withConsent(id, data, r.version);
        return result(id, 'created', c.data, c.version);
      } catch (e) {
        if (!isConflict(e)) throw e;
        owned = await storage.findKhataByOwner(userId);
        if (!owned) throw new StorageError('unavailable', 'session: claim conflict without an owner row');
      }
    }
  }

  // 3) the user already has a khata: bring in a guest khata with real data, else just use it
  await touch(owned.id);
  if (guestKhataId && guestKhataId !== owned.id) {
    await touch(guestKhataId);
    const g = await loadGuest(guestKhataId);
    if (g && !g.owner && hasRealData(g.data)) {
      let base = owned;
      for (let attempt = 0; ; attempt++) {
        const { doc, merged } = adoptGuest(base.data, g.data);
        addConsent(doc, consent);
        try {
          const r = await storage.saveKhata(base.id, doc, { version: base.version });
          forget(base.id);
          if (onMerged) await onMerged(guestKhataId, base.id);
          // only after the merged khata is safely saved
          await storage.deleteKhata(guestKhataId);
          forget(guestKhataId);
          return result(base.id, 'merged', doc, r.version, merged);
        } catch (e) {
          if (!isConflict(e) || attempt >= 1) throw e;
          base = await storage.findKhataByOwner(userId);   // someone wrote meanwhile: merge into the fresh copy
          if (!base) throw new StorageError('unavailable', 'session: owner row vanished');
        }
      }
    }
  }
  const c = await withConsent(owned.id, owned.data, owned.version);
  return result(owned.id, 'existing', c.data, c.version);
}

module.exports = {
  createAuth, authFromEnv, AuthError, AUTH_MESSAGES,
  chooseKhata, signInSession, adoptGuest, hasRealData, isSetupDone, cleanConsent,
  UUID_RE, KHATA_ID_RE
};
