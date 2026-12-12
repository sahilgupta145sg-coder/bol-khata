// A pretend Supabase Auth (GoTrue) for browser tests (ADR 004 step B3). Localhost only, no real Google.
//   GET  /auth/v1/.well-known/jwks.json   one ES256 key made at start (more after /__test/rotate)
//   GET  /auth/v1/authorize               "account chooser" page: email box + #fake-google-continue
//                                         (#fake-google-cancel comes back with ?error=access_denied)
//   GET  /auth/v1/__choose                the chooser's form target: 302 -> redirect_to?code=...
//   POST /auth/v1/token?grant_type=pkce   checks apikey, S256(verifier) == challenge, single use, 5 min
//   POST /auth/v1/token?grant_type=refresh_token   rotating refresh tokens
//   POST /auth/v1/logout                  ends that session's refresh token
//   POST /__test/revoke {email}           kills every refresh token of that user ("session dead")
//   POST /__test/rotate {drop?}           new signing key (drop: old one leaves the JWKS)
//   GET  /__test/health
// sub = a uuid made from sha256(email), so the same email on a second browser = the same user.
// An email containing "+short" gets 5-second access tokens (tests the silent refresh).
// Run alone: `node e2e/fixtures/fake-supabase-auth.js 3112`
'use strict';
const http = require('http');
const crypto = require('crypto');

const b64u = (b) => Buffer.from(b).toString('base64url');
const LOCAL_REDIRECT = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;

function subFor(email) {
  const h = crypto.createHash('sha256').update('bk-fake:' + String(email).toLowerCase()).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function createFakeSupabaseAuth({ publishableKey = 'sb_publishable_test', ttlSec = 3600, shortTtlSec = 5, redirectAllow = LOCAL_REDIRECT } = {}) {
  let base = '';
  const keys = [];                 // newest last; the newest signs
  const codes = new Map();         // code -> { email, challenge, at, redirect }
  const refreshTokens = new Map(); // token -> { email, sid }
  const calls = [];                // { method, path } for assertions (no bodies, no tokens)

  function newKey() {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const kid = 'fake-' + crypto.randomBytes(4).toString('hex');
    keys.push({ kid, privateKey: pair.privateKey, jwk: Object.assign(pair.publicKey.export({ format: 'jwk' }), { kid, alg: 'ES256', use: 'sig' }) });
  }
  newKey();

  function signJwt(claims) {
    const k = keys[keys.length - 1];
    const data = b64u(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: k.kid })) + '.' + b64u(JSON.stringify(claims));
    return data + '.' + b64u(crypto.sign('sha256', Buffer.from(data), { key: k.privateKey, dsaEncoding: 'ieee-p1363' }));
  }

  function issue(email, sid) {
    sid = sid || crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const ttl = email.includes('+short') ? shortTtlSec : ttlSec;
    const name = email.split('@')[0].replace(/[^a-z0-9]+/gi, ' ').trim() || 'Dukaan';
    const user = {
      id: subFor(email), aud: 'authenticated', role: 'authenticated', email,
      app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: { full_name: name, name, email }
    };
    const access = signJwt({
      iss: base + '/auth/v1', aud: 'authenticated', role: 'authenticated', sub: user.id, email,
      exp: now + ttl, iat: now, is_anonymous: false, session_id: sid, aal: 'aal1',
      app_metadata: user.app_metadata, user_metadata: user.user_metadata
    });
    const refresh = crypto.randomBytes(16).toString('hex');
    refreshTokens.set(refresh, { email, sid });
    return { access_token: access, token_type: 'bearer', expires_in: ttl, expires_at: now + ttl, refresh_token: refresh, user };
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    calls.push({ method: req.method, path: url.pathname });
    const origin = req.headers.origin;
    const cors = origin && LOCAL_REDIRECT.test(origin + '/') ? {
      'Access-Control-Allow-Origin': origin, Vary: 'Origin',
      'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    } : {};
    const json = (status, body) => {
      res.writeHead(status, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, cors));
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const redirect = (to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }

    const chunks = [];
    req.on('data', (c) => { if (chunks.length < 64) chunks.push(c); });
    req.on('end', () => {
      let body = {};
      if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) || {}; } catch (e) { return json(400, { error: 'bad_json' }); } }
      const p = url.pathname, q = url.searchParams;

      if (p === '/__test/health') return json(200, { ok: true });
      if (p === '/auth/v1/.well-known/jwks.json' && req.method === 'GET') return json(200, { keys: keys.map((k) => k.jwk) });

      if (p === '/auth/v1/authorize' && req.method === 'GET') {
        const redirectTo = q.get('redirect_to') || '';
        if (q.get('provider') !== 'google' || q.get('code_challenge_method') !== 's256' || !q.get('code_challenge') || !redirectAllow.test(redirectTo)) {
          return json(400, { error: 'bad_authorize' });
        }
        const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Choose an account</title></head>
<body style="font-family:sans-serif;padding:24px"><h1>Choose an account</h1><p>to continue to fake Supabase (test only)</p>
<form method="get" action="/auth/v1/__choose">
<input type="hidden" name="redirect_to" value="${esc(redirectTo)}"><input type="hidden" name="code_challenge" value="${esc(q.get('code_challenge'))}">
<input id="fake-google-email" name="email" type="email" value="dukaan@gmail.com" style="font-size:18px;width:100%">
<button id="fake-google-continue" type="submit" style="font-size:18px;margin-top:12px">Continue</button>
<button id="fake-google-cancel" type="submit" name="cancel" value="1" style="font-size:18px;margin-top:12px">Cancel</button>
</form></body></html>`);
      }

      if (p === '/auth/v1/__choose' && req.method === 'GET') {
        const redirectTo = q.get('redirect_to') || '';
        if (!redirectAllow.test(redirectTo)) return json(400, { error: 'redirect_not_allowed' });
        const target = new URL(redirectTo);
        if (q.get('cancel')) {
          target.searchParams.set('error', 'access_denied');
          target.searchParams.set('error_description', 'The user cancelled');
          return redirect(target.toString());
        }
        const email = String(q.get('email') || '').trim().toLowerCase();
        if (!/^[^\s@]{1,64}@[^\s@]{1,100}$/.test(email) || !q.get('code_challenge')) return json(400, { error: 'bad_email' });
        const code = crypto.randomUUID();
        codes.set(code, { email, challenge: q.get('code_challenge'), at: Date.now() });
        target.searchParams.set('code', code);
        return redirect(target.toString());
      }

      if (p === '/auth/v1/token' && req.method === 'POST') {
        if (req.headers.apikey !== publishableKey) return json(401, { message: 'Invalid API key' });
        const grant = q.get('grant_type');
        if (grant === 'pkce') {
          const c = codes.get(body.auth_code);
          if (!c || Date.now() - c.at > 5 * 60 * 1000) { codes.delete(body.auth_code); return json(400, { error: 'invalid_grant', error_description: 'code expired or used' }); }
          const want = b64u(crypto.createHash('sha256').update(String(body.code_verifier || '')).digest());
          if (want !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'code challenge does not match' });
          codes.delete(body.auth_code);
          return json(200, issue(c.email));
        }
        if (grant === 'refresh_token') {
          const r = refreshTokens.get(body.refresh_token);
          if (!r) return json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
          refreshTokens.delete(body.refresh_token);   // rotation: each refresh token works once
          return json(200, issue(r.email, r.sid));
        }
        return json(400, { error: 'unsupported_grant_type' });
      }

      if (p === '/auth/v1/logout' && req.method === 'POST') {
        const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        let sid = null;
        try { sid = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8')).session_id; } catch (e) { sid = null; }
        for (const [t, r] of refreshTokens) if (sid && r.sid === sid) refreshTokens.delete(t);
        return json(204);
      }

      if (p === '/__test/revoke' && req.method === 'POST') {
        const email = String(body.email || '').toLowerCase();
        let n = 0;
        for (const [t, r] of refreshTokens) if (r.email === email) { refreshTokens.delete(t); n++; }
        return json(200, { revoked: n });
      }
      if (p === '/__test/rotate' && req.method === 'POST') {
        newKey();
        if (body.drop) keys.splice(0, keys.length - 1);
        return json(200, { keys: keys.length });
      }
      return json(404, { error: 'not_found' });
    });
  });

  return {
    server, calls, subFor,
    get url() { return base; },
    // base URL must equal the app's SUPABASE_URL (the token's iss is base + '/auth/v1')
    listen(port = 0, publicBase) {
      return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
        base = publicBase || `http://localhost:${server.address().port}`;
        resolve(base);
      }));
    },
    mint(email) { return issue(String(email).toLowerCase()); },
    close() { return new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }); }
  };
}

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 3112);
  const fake = createFakeSupabaseAuth({ publishableKey: process.env.FAKE_PUBLISHABLE_KEY || 'sb_publishable_test' });
  fake.listen(port).then((u) => console.log('fake supabase auth on ' + u));
}

module.exports = { createFakeSupabaseAuth, subFor };
