// A tiny in-memory imitation of Supabase's PostgREST for the `khata` table (ADR 001 step 6).
// Enough for storage.js: GET/POST/PATCH/DELETE on /rest/v1/<table> with `eq.` filters,
// select/order/limit/offset, the version check (PATCH with version=eq.N returns [] on mismatch),
// 409 on a duplicate insert, 401 without the right apikey.
// Used by test/server-storage.test.js; can also run alone: `node e2e/fixtures/fake-supabase.js 54321`.
'use strict';
const http = require('http');

function createFakeSupabase({ key = 'test-secret-key', table = 'khata' } = {}) {
  const rows = new Map();          // id -> { id, data, version, updated_at }
  const calls = [];                // { method, path } for assertions (no bodies kept)
  let failing = false;             // true -> every call answers 503 (database down)

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    calls.push({ method: req.method, path: url.pathname, apikey: req.headers.apikey === key });
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (failing) return json(503, { message: 'down' });
    if (req.headers.apikey !== key) return json(401, { message: 'bad key' });
    if (url.pathname !== `/rest/v1/${table}`) return json(404, { message: 'no table' });

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return json(400, { message: 'bad json' }); } }
      const q = url.searchParams;
      const eq = (name) => { const v = q.get(name); return v && v.startsWith('eq.') ? v.slice(3) : null; };
      const pick = (r) => {
        const sel = (q.get('select') || '*').split(',');
        if (sel[0] === '*') return { ...r };
        const o = {}; for (const k of sel) o[k] = r[k]; return o;
      };
      const match = (r) => (eq('id') === null || r.id === eq('id')) && (eq('version') === null || String(r.version) === eq('version'));

      if (req.method === 'GET') {
        let list = [...rows.values()].filter(match).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const off = Number(q.get('offset') || 0), lim = q.has('limit') ? Number(q.get('limit')) : Infinity;
        list = list.slice(off, off + lim);
        return json(200, list.map((r) => JSON.parse(JSON.stringify(pick(r)))));
      }
      if (req.method === 'POST') {
        if (!body || !body.id) return json(400, { message: 'id required' });
        if (rows.has(body.id)) return json(409, { message: 'duplicate key' });
        rows.set(body.id, { id: body.id, data: body.data, version: body.version || 1, updated_at: new Date().toISOString() });
        return json(201);
      }
      if (req.method === 'PATCH') {
        const hit = [...rows.values()].filter(match);
        for (const r of hit) Object.assign(r, body, { updated_at: new Date().toISOString() });
        return json(200, hit.map(pick));
      }
      if (req.method === 'DELETE') {
        for (const r of [...rows.values()].filter(match)) rows.delete(r.id);
        return json(204);
      }
      return json(405, { message: 'method' });
    });
  });

  return {
    server, rows, calls, key,
    setFailing(v) { failing = !!v; },
    listen(port = 0) {
      return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
    },
    close() { return new Promise((resolve) => { server.closeAllConnections && server.closeAllConnections(); server.close(() => resolve()); }); }
  };
}

if (require.main === module) {
  const fake = createFakeSupabase();
  fake.listen(Number(process.argv[2] || 54321)).then((u) => console.log('fake supabase on ' + u));
}

module.exports = { createFakeSupabase };
