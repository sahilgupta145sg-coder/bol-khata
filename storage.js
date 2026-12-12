// Bol-Khata storage (ADR docs/decisions/001-storage.md). Zero dependencies.
// One whole document per khata: { shop, customers, entries }. Balances are never stored
// (invariant 1): both drivers refuse a customer carrying a `balance` field.
//
// Drivers:
//   json      default; same files as the original server (DATA_DIR/db.json, DATA_DIR/khata/<id>.json)
//   supabase  Postgres in Mumbai via PostgREST over fetch; version-checked saves
//
// Owners (ADR 004, Google sign-in): loadKhata also returns `owner` (user uuid or null);
// findKhataByOwner(userId) -> { id, data, version } | null; claimKhata(id, userId, { data }) sets the owner
// of an unowned row (or inserts it) and throws 'conflict' if the row has another owner or the user
// already owns a different khata. One khata per user.
//
// Errors are StorageError with .code: 'bad_id' | 'bad_config' | 'conflict' | 'unavailable' | 'rejected'.
// Messages carry the khata id and an HTTP status at most: never the key, a URL with query, or contents.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class StorageError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'StorageError';
    this.code = code;
    // what the server should answer: client mistakes are 400, a refused document is a server bug (500),
    // everything else means "try again later" and the browser keeps the entry in its queue
    this.status = code === 'bad_id' ? 400 : code === 'rejected' ? 500 : 503;
  }
}

const ID_RE = /^[a-z0-9]{16,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function checkUser(userId) {
  if (typeof userId === 'string' && UUID_RE.test(userId)) return userId.toLowerCase();
  throw new StorageError('bad_id', 'invalid user id');
}
function checkId(id) {
  if (id === 'default' || (typeof id === 'string' && ID_RE.test(id))) return id;
  throw new StorageError('bad_id', 'invalid khata id');
}

// Shape check shared by both drivers (the Supabase table has the same check in SQL).
function checkDoc(id, data) {
  const ok = data && typeof data === 'object' && !Array.isArray(data)
    && data.shop && typeof data.shop === 'object'
    && Array.isArray(data.customers) && Array.isArray(data.entries);
  if (!ok) throw new StorageError('rejected', `khata ${id}: document shape refused`);
  if (data.customers.some((c) => c && typeof c === 'object' && Object.prototype.hasOwnProperty.call(c, 'balance'))) {
    throw new StorageError('rejected', `khata ${id}: stored balance refused (balances are computed from entries)`);
  }
}

function configFromEnv(env = process.env) {
  return {
    driver: env.STORAGE || 'json',
    dataDir: env.DATA_DIR || path.join(__dirname, 'data'),
    url: env.SUPABASE_URL || '',
    key: env.SUPABASE_SERVICE_KEY || '',
    table: env.SUPABASE_TABLE || 'khata'
  };
}

function createStorage(opts = {}) {
  const driver = opts.driver || 'json';
  if (driver === 'json') return jsonDriver(opts);
  if (driver === 'supabase') return supabaseDriver(opts);
  throw new StorageError('bad_config', 'STORAGE must be "json" or "supabase"');
}

// ---------------------------------------------------------------------------------------------
// json driver: behaves like the original openSlot/writeSlot (tmp file + rename, 1-space JSON)
// ---------------------------------------------------------------------------------------------
function jsonDriver({ dataDir } = {}) {
  if (!dataDir) throw new StorageError('bad_config', 'json storage needs dataDir');
  const fsp = fs.promises;
  const khataDir = path.join(dataDir, 'khata');
  const fileOf = (id) => (id === 'default' ? path.join(dataDir, 'db.json') : path.join(khataDir, id + '.json'));
  const versions = new Map();   // json has no other writers, so versions live in memory only
  // owners: DATA_DIR/owners.json = { "<user uuid>": "<khata id>" }; the reverse map lives in memory
  const ownersFile = path.join(dataDir, 'owners.json');
  let owners = null;             // Map userId -> khataId (loaded on first use)
  let ownerOfKhata = null;       // Map khataId -> userId
  let ownersChain = Promise.resolve();
  async function loadOwners() {
    if (owners) return;
    let obj = {};
    try { obj = JSON.parse(await fsp.readFile(ownersFile, 'utf8')) || {}; } catch (e) { obj = {}; }
    owners = new Map(); ownerOfKhata = new Map();
    for (const [u, k] of Object.entries(obj)) if (UUID_RE.test(u) && typeof k === 'string') { owners.set(u, k); ownerOfKhata.set(k, u); }
  }
  async function writeOwners() {
    await fsp.mkdir(dataDir, { recursive: true });
    const tmp = `${ownersFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fsp.writeFile(tmp, JSON.stringify(Object.fromEntries(owners), null, 1));
      await fsp.rename(tmp, ownersFile);
    } catch (e) {
      fsp.unlink(tmp).catch(() => {});
      throw new StorageError('unavailable', 'owners: disk write failed');
    }
  }

  async function loadKhata(id) {
    checkId(id);
    let data = null;
    try { data = JSON.parse(await fsp.readFile(fileOf(id), 'utf8')); } catch (e) { data = null; }
    // as before: a missing, unreadable or shop-less file counts as "never saved"
    if (!data || !data.shop) return null;
    await loadOwners();
    return { data, version: versions.get(id) || 1, owner: ownerOfKhata.get(id) || null };
  }

  async function findKhataByOwner(userId) {
    const u = checkUser(userId);
    await loadOwners();
    const id = owners.get(u);
    if (!id) return null;
    const row = await loadKhata(id);
    return row ? { id, data: row.data, version: row.version } : null;
  }

  // serialised in this process: two claims for one user can never both win
  async function claimKhata(id, userId, { data } = {}) {
    checkId(id);
    const u = checkUser(userId);
    const run = ownersChain.then(async () => {
      await loadOwners();
      const mine = owners.get(u);
      if (mine && mine !== id) throw new StorageError('conflict', `claim khata ${id}: user already owns a khata`);
      const other = ownerOfKhata.get(id);
      if (other && other !== u) throw new StorageError('conflict', `claim khata ${id}: owned by someone else`);
      const row = await loadKhata(id);
      let version = row ? row.version : 0;
      if (!row) {
        if (!data) throw new StorageError('rejected', `claim khata ${id}: no data for a new row`);
        version = (await saveKhata(id, data, { version: 0 })).version;
      }
      owners.set(u, id); ownerOfKhata.set(id, u);
      try { await writeOwners(); } catch (e) { owners.delete(u); ownerOfKhata.delete(id); throw e; }
      return { version };
    });
    ownersChain = run.catch(() => {});
    return run;
  }

  async function saveKhata(id, data, { version = 0 } = {}) {
    checkId(id);
    checkDoc(id, data);
    const file = fileOf(id);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fsp.writeFile(tmp, JSON.stringify(data, null, 1));
      await fsp.rename(tmp, file);
    } catch (e) {
      fsp.unlink(tmp).catch(() => {});
      throw new StorageError('unavailable', `khata ${id}: disk write failed (${e.code || 'error'})`);
    }
    const next = (Number(version) || 0) + 1;
    versions.set(id, next);
    return { version: next };
  }

  async function listKhataIds() {
    const ids = [];
    try {
      for (const f of await fsp.readdir(khataDir)) {
        const m = f.match(/^([a-z0-9]{16,40})\.json$/);
        if (m) ids.push(m[1]);
      }
    } catch (e) { if (e.code !== 'ENOENT') throw new StorageError('unavailable', 'cannot list khatas'); }
    try { await fsp.access(fileOf('default')); ids.push('default'); } catch (e) { /* no default khata */ }
    return ids.sort();
  }

  async function deleteKhata(id) {
    checkId(id);
    try { await fsp.unlink(fileOf(id)); } catch (e) { if (e.code !== 'ENOENT') throw new StorageError('unavailable', `khata ${id}: delete failed`); }
    versions.delete(id);
    await loadOwners();
    const u = ownerOfKhata.get(id);
    if (u) { owners.delete(u); ownerOfKhata.delete(id); await writeOwners(); }
  }

  async function health() {
    const t0 = Date.now();
    let ok = true;
    try { await fsp.access(dataDir, fs.constants.W_OK); } catch (e) { ok = false; }
    return { ok, driver: 'json', ms: Date.now() - t0 };
  }

  async function exportAll(onRow) {
    let n = 0;
    for (const id of await listKhataIds()) {
      const row = await loadKhata(id);
      if (!row) continue;
      let updated = null;
      try { updated = (await fsp.stat(fileOf(id))).mtime.toISOString(); } catch (e) { /* removed meanwhile */ }
      await onRow({ id, data: row.data, version: row.version, updated_at: updated });
      n++;
    }
    return n;
  }

  return { name: 'json', loadKhata, saveKhata, listKhataIds, deleteKhata, health, exportAll, findKhataByOwner, claimKhata };
}

// ---------------------------------------------------------------------------------------------
// supabase driver: PostgREST (https://<ref>.supabase.co/rest/v1/<table>) with the secret key
// ---------------------------------------------------------------------------------------------
function supabaseDriver(opts) {
  const { key, table = 'khata', timeoutMs = 5000, retryDelayMs = 300 } = opts;
  const url = String(opts.url || '').replace(/\/+$/, '');
  if (!url || !/^https?:\/\/[^\s/?#]+$/i.test(url)) throw new StorageError('bad_config', 'SUPABASE_URL is missing or not like https://<project>.supabase.co');
  // the secret key travels in a header: plain http only to a local test double, never over a network
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url)) throw new StorageError('bad_config', 'SUPABASE_URL must start with https://');
  if (!key || typeof key !== 'string') throw new StorageError('bad_config', 'SUPABASE_SERVICE_KEY is missing');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(table)) throw new StorageError('bad_config', 'SUPABASE_TABLE must be a plain table name');
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const log = opts.log || ((...a) => console.error(...a));
  const base = `${url}/rest/v1/${table}`;
  const headers = { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;   // legacy JWT keys only
  let warnedKey = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // One HTTP call with timeout. `retry`: one more try after retryDelayMs on a fast network error or 5xx
  // (not on a timeout: that would double an already long wait). Returns { status, body }.
  async function call(op, id, method, query, { body, prefer, retry = false } = {}) {
    const what = id ? `${op} khata ${id}` : op;
    for (let attempt = 0; ; attempt++) {
      const last = !retry || attempt >= 1;
      let res;
      try {
        const h = prefer ? { ...headers, Prefer: prefer } : headers;
        res = await doFetch(base + query, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
        if (!last && !timedOut) { await sleep(retryDelayMs); continue; }
        // the original error text may hold the URL or key: keep only its kind
        throw new StorageError('unavailable', `storage ${what}: ${timedOut ? 'timeout' : 'network error'}`);
      }
      const status = res.status;
      if (status >= 500 && !last) { await sleep(retryDelayMs); continue; }
      if (status === 401 || status === 403) {
        if (!warnedKey) { warnedKey = true; log(`storage: Supabase refused the key (HTTP ${status}) - check SUPABASE_SERVICE_KEY`); }
        throw new StorageError('unavailable', `storage ${what}: HTTP ${status}`);
      }
      if (status >= 500) throw new StorageError('unavailable', `storage ${what}: HTTP ${status}`);
      let parsed = null;
      const text = await res.text().catch(() => '');
      if (text) { try { parsed = JSON.parse(text); } catch (e) { parsed = null; } }
      return { status, body: parsed };
    }
  }

  function expectRows(op, id, r) {
    if (r.status !== 200 || !Array.isArray(r.body)) throw new StorageError(r.status >= 400 && r.status < 500 ? 'rejected' : 'unavailable', `storage ${op}${id ? ' khata ' + id : ''}: HTTP ${r.status}`);
    return r.body;
  }

  async function loadKhata(id) {
    checkId(id);
    const rows = expectRows('load', id, await call('load', id, 'GET', `?id=eq.${id}&select=data,version,owner_user_id`, { retry: true }));
    if (!rows.length) return null;
    return { data: rows[0].data, version: rows[0].version, owner: rows[0].owner_user_id || null };
  }

  async function findKhataByOwner(userId) {
    const u = checkUser(userId);
    const rows = expectRows('find owner', null, await call('find owner', null, 'GET', `?owner_user_id=eq.${u}&select=id,data,version`, { retry: true }));
    return rows.length ? { id: rows[0].id, data: rows[0].data, version: rows[0].version } : null;
  }

  // set the owner of an unowned row; insert the row if it does not exist. unique(owner_user_id) in
  // the table makes "one khata per user" hold across server instances (409 -> conflict).
  async function claimKhata(id, userId, { data } = {}) {
    checkId(id);
    const u = checkUser(userId);
    const r = await call('claim', id, 'PATCH', `?id=eq.${id}&owner_user_id=is.null&select=id,version`,
      { body: { owner_user_id: u }, prefer: 'return=representation' });
    if (r.status === 409) throw new StorageError('conflict', `storage claim khata ${id}: conflict`);
    const rows = expectRows('claim', id, r);
    if (rows.length) return { version: rows[0].version };
    const cur = await loadKhata(id);
    if (cur) {
      if (cur.owner && String(cur.owner).toLowerCase() === u) return { version: cur.version };
      throw new StorageError('conflict', `storage claim khata ${id}: owned by someone else`);
    }
    if (!data) throw new StorageError('rejected', `claim khata ${id}: no data for a new row`);
    checkDoc(id, data);
    const ins = await call('claim insert', id, 'POST', '', { body: { id, data, version: 1, owner_user_id: u }, prefer: 'return=minimal' });
    if (ins.status === 201 || ins.status === 200 || ins.status === 204) return { version: 1 };
    if (ins.status === 409) throw new StorageError('conflict', `storage claim insert khata ${id}: conflict`);
    throw new StorageError('rejected', `storage claim insert khata ${id}: HTTP ${ins.status}`);
  }

  async function saveKhata(id, data, { version = 0 } = {}) {
    checkId(id);
    checkDoc(id, data);
    const v = Number(version) || 0;
    if (!Number.isInteger(v) || v < 0) throw new StorageError('rejected', `khata ${id}: bad version`);
    if (v === 0) {
      const r = await call('insert', id, 'POST', '', { body: { id, data, version: 1 }, prefer: 'return=minimal' });
      if (r.status === 201 || r.status === 200 || r.status === 204) return { version: 1 };
      if (r.status === 409) throw new StorageError('conflict', `storage insert khata ${id}: already exists`);
      throw new StorageError('rejected', `storage insert khata ${id}: HTTP ${r.status}`);
    }
    // conditional update: only lands if nobody else wrote since we loaded version v
    const r = await call('update', id, 'PATCH', `?id=eq.${id}&version=eq.${v}&select=version`,
      { body: { data, version: v + 1 }, prefer: 'return=representation', retry: true });
    if (r.status === 409) throw new StorageError('conflict', `storage update khata ${id}: conflict`);
    const rows = expectRows('update', id, r);
    if (!rows.length) throw new StorageError('conflict', `storage update khata ${id}: version changed`);
    return { version: rows[0].version };
  }

  async function pages(op, select, size, onRows) {
    for (let offset = 0; ; offset += size) {
      const rows = expectRows(op, null, await call(op, null, 'GET', `?select=${select}&order=id&limit=${size}&offset=${offset}`, { retry: true }));
      await onRows(rows);
      if (rows.length < size) return;
    }
  }

  async function listKhataIds() {
    const ids = [];
    await pages('list', 'id', 1000, (rows) => { for (const r of rows) ids.push(r.id); });
    return ids.sort();
  }

  async function exportAll(onRow) {
    let n = 0;
    await pages('export', 'id,data,version,updated_at', 500, async (rows) => {
      for (const r of rows) { await onRow({ id: r.id, data: r.data, version: r.version, updated_at: r.updated_at }); n++; }
    });
    return n;
  }

  async function deleteKhata(id) {
    checkId(id);
    const r = await call('delete', id, 'DELETE', `?id=eq.${id}`);
    if (r.status >= 300) throw new StorageError('unavailable', `storage delete khata ${id}: HTTP ${r.status}`);
  }

  async function health() {
    const t0 = Date.now();
    let ok = false;
    try { ok = (await call('health', null, 'GET', '?select=id&limit=1')).status === 200; } catch (e) { ok = false; }
    return { ok, driver: 'supabase', ms: Date.now() - t0 };
  }

  return { name: 'supabase', loadKhata, saveKhata, listKhataIds, deleteKhata, health, exportAll, findKhataByOwner, claimKhata };
}

module.exports = { createStorage, StorageError, configFromEnv, checkId };
