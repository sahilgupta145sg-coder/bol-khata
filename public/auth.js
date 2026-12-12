// Bol-Khata browser sign-in (ADR docs/decisions/004-auth.md). UMD like parser.js, zero dependencies.
// Google sign-in through Supabase Auth with PKCE, using plain fetch to the GoTrue REST endpoints:
//   GET  {url}/auth/v1/authorize?provider=google&redirect_to=&code_challenge=&code_challenge_method=s256
//   POST {url}/auth/v1/token?grant_type=pkce           { auth_code, code_verifier }
//   POST {url}/auth/v1/token?grant_type=refresh_token  { refresh_token }
//   POST {url}/auth/v1/logout?scope=local              Authorization: Bearer <access_token>
// `cfg` is what GET /api/config returns as `auth`: { google, url, publishable_key }.
//
// Browser storage (every key starts with bk_ so sign-out can sweep them all):
//   bk_session  { access_token, refresh_token, expires_at (s), user: { id, email, name } }
//   bk_pkce     { verifier, at (ms), guest }  lives at most 10 minutes, removed once used
// Auth never touches bk_queue: unsent entries survive an expired or dead session.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BolAuth = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SESSION = 'bk_session';
  const PKCE = 'bk_pkce';
  const PKCE_MAX_MS = 10 * 60 * 1000;
  const REFRESH_EARLY_S = 60;
  const TOKEN_TIMEOUT_MS = 10000;
  const LOGOUT_TIMEOUT_MS = 3000;

  function b64url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const cryptoObj = () => globalThis.crypto;

  // RFC 7636: challenge = BASE64URL(SHA256(ASCII(verifier)))
  async function challengeFor(verifier) {
    const digest = await cryptoObj().subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return b64url(new Uint8Array(digest));
  }
  async function pkcePair() {
    const verifier = b64url(cryptoObj().getRandomValues(new Uint8Array(32)));   // 43 chars
    return { verifier, challenge: await challengeFor(verifier) };
  }

  const timeout = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);
  const authError = (code, status) => Object.assign(new Error(code), { code, status });

  function create(env) {
    env = env || {};
    const g = typeof window !== 'undefined' ? window : {};
    const pick = (name) => { if (env[name]) return env[name]; try { return g[name]; } catch (e) { return undefined; } };
    const local = pick('localStorage');
    const sessionStore = pick('sessionStorage');
    const loc = env.location || g.location;
    const hist = env.history || g.history;
    const fetchFn = env.fetch || ((...a) => globalThis.fetch(...a));
    const now = env.now || Date.now;
    const cachesApi = env.caches || (typeof caches !== 'undefined' ? caches : null);
    let refreshing = null;

    const get = (k) => { try { return local ? local.getItem(k) : null; } catch (e) { return null; } };
    const set = (k, v) => { try { if (local) local.setItem(k, v); } catch (e) { /* storage full or blocked */ } };
    const del = (k) => { try { if (local) local.removeItem(k); } catch (e) { /* ignore */ } };
    const readJson = (k) => { try { return JSON.parse(get(k) || 'null'); } catch (e) { return null; } };
    const base = (cfg) => String((cfg && cfg.url) || '').replace(/\/+$/, '');
    const headers = (cfg, extra) => Object.assign({ apikey: (cfg && cfg.publishable_key) || '', 'Content-Type': 'application/json' }, extra);

    function readSession() {
      const s = readJson(SESSION);
      if (!s || typeof s.access_token !== 'string' || typeof s.refresh_token !== 'string' || !s.user || typeof s.user.id !== 'string') return null;
      return s;
    }
    function saveSession(body) {
      if (!body || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string' || !body.user || typeof body.user.id !== 'string') {
        throw authError('bad_session');
      }
      const meta = body.user.user_metadata || {};
      const s = {
        access_token: body.access_token,
        refresh_token: body.refresh_token,
        expires_at: Number(body.expires_at) || Math.floor(now() / 1000) + (Number(body.expires_in) || 3600),
        user: { id: body.user.id, email: body.user.email || null, name: meta.full_name || meta.name || null }
      };
      set(SESSION, JSON.stringify(s));
      return s;
    }

    // Step 1: remember the verifier (and the guest khata id, to keep its data) and go to Google.
    async function startGoogle(cfg, guestId) {
      const { verifier, challenge } = await pkcePair();
      set(PKCE, JSON.stringify({ verifier, at: now(), guest: guestId || null }));
      const q = new URLSearchParams({
        provider: 'google', redirect_to: loc.origin + '/', code_challenge: challenge, code_challenge_method: 's256'
      });
      loc.assign(base(cfg) + '/auth/v1/authorize?' + q.toString());
    }

    // Step 2, on boot: handle ?code= / ?error=. Strips them from the address bar first (they must not
    // stay in history or any cache). -> null (nothing to do) | { ok: true, guest, user } | { ok: false, error }
    async function finishFromUrl(cfg) {
      const params = new URLSearchParams((loc && loc.search) || '');
      const code = params.get('code');
      const err = params.get('error');
      if (!code && !err) return null;
      try { if (hist && hist.replaceState) hist.replaceState(null, '', ((loc && loc.pathname) || '/') + ((loc && loc.hash) || '')); } catch (e) { /* ignore */ }
      const pkce = readJson(PKCE);
      del(PKCE);   // single use, whatever happens next
      if (err) return { ok: false, error: /^[a-z_]{1,40}$/.test(err) ? err : 'auth_error' };
      if (!pkce || typeof pkce.verifier !== 'string') return { ok: false, error: 'pkce_missing' };
      const age = now() - Number(pkce.at);
      if (!(age >= 0 && age <= PKCE_MAX_MS)) return { ok: false, error: 'pkce_stale' };
      if (!/^[A-Za-z0-9._~-]{1,512}$/.test(code)) return { ok: false, error: 'bad_code' };
      let res;
      try {
        res = await fetchFn(base(cfg) + '/auth/v1/token?grant_type=pkce', {
          method: 'POST', headers: headers(cfg), body: JSON.stringify({ auth_code: code, code_verifier: pkce.verifier }), signal: timeout(TOKEN_TIMEOUT_MS)
        });
      } catch (e) { return { ok: false, error: 'offline' }; }
      if (res.status !== 200) return { ok: false, error: 'exchange_failed', status: res.status };
      try {
        const s = saveSession(await res.json());
        return { ok: true, guest: typeof pkce.guest === 'string' ? pkce.guest : null, user: s.user };
      } catch (e) { return { ok: false, error: 'exchange_failed' }; }
    }

    // One refresh at a time. 400/401/403 -> the session is dead (removed; queue untouched):
    // throws { code: 'session_dead' }. Network/5xx -> throws { code: 'offline' } and keeps the session.
    function refresh(cfg) {
      if (refreshing) return refreshing;
      refreshing = (async () => {
        const s = readSession();
        if (!s) throw authError('session_dead');
        let res;
        try {
          res = await fetchFn(base(cfg) + '/auth/v1/token?grant_type=refresh_token', {
            method: 'POST', headers: headers(cfg), body: JSON.stringify({ refresh_token: s.refresh_token }), signal: timeout(TOKEN_TIMEOUT_MS)
          });
        } catch (e) { throw authError('offline'); }
        if (res.status === 400 || res.status === 401 || res.status === 403) { del(SESSION); throw authError('session_dead', res.status); }
        if (res.status !== 200) throw authError('offline', res.status);
        let body;
        try { body = await res.json(); } catch (e) { throw authError('offline'); }
        return saveSession(body).access_token;
      })().finally(() => { refreshing = null; });
      return refreshing;
    }

    // Access token, refreshed 60 s before it runs out. null = not signed in. Offline: the old token
    // is returned and the server's 401 auth_expired keeps the entry in the queue.
    async function getToken(cfg) {
      const s = readSession();
      if (!s) return null;
      if (Number(s.expires_at) - REFRESH_EARLY_S > now() / 1000) return s.access_token;
      try { return await refresh(cfg); } catch (e) {
        if (e.code === 'offline') return s.access_token;
        throw e;
      }
    }
    async function getAuthHeader(cfg) {
      const tok = await getToken(cfg);
      return tok ? { Authorization: 'Bearer ' + tok } : {};
    }

    // Remove every bk_* key (local + session storage). Other sites' keys are left alone.
    function clearLocal() {
      for (const store of [local, sessionStore]) {
        if (!store) continue;
        try {
          const keys = [];
          for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.indexOf('bk_') === 0) keys.push(k); }
          for (const k of keys) store.removeItem(k);
        } catch (e) { /* ignore */ }
      }
      refreshing = null;
    }
    // Cache Storage keeps only the app shell (so the app opens offline after sign-out), but anything
    // with a query string or an /api/ path is dropped, just in case.
    async function purgeCaches() {
      if (!cachesApi) return;
      try {
        for (const name of await cachesApi.keys()) {
          const c = await cachesApi.open(name);
          for (const req of await c.keys()) if (/\?|\/api\//.test(req.url)) await c.delete(req);
        }
      } catch (e) { /* ignore */ }
    }

    // The app warns about a non-empty queue BEFORE calling this (ADR §3.5).
    async function signOut(cfg, opts) {
      const s = readSession();
      if (s && cfg && cfg.url) {
        try {
          await fetchFn(base(cfg) + '/auth/v1/logout?scope=local', {
            method: 'POST', headers: headers(cfg, { Authorization: 'Bearer ' + s.access_token }), signal: timeout(LOGOUT_TIMEOUT_MS)
          });
        } catch (e) { /* best effort: the local sign-out still happens */ }
      }
      clearLocal();
      await purgeCaches();
      if (!(opts && opts.noRedirect) && loc && loc.replace) loc.replace('/');
    }

    return {
      startGoogle, finishFromUrl, refresh, getToken, getAuthHeader, signOut, clearLocal,
      isSignedIn: () => !!readSession(),
      getUser: () => { const s = readSession(); return s ? s.user : null; }
    };
  }

  const api = { challengeFor, pkcePair, create };
  // in the page: BolAuth.startGoogle(...), BolAuth.getAuthHeader(cfg), ... on the real window
  if (typeof window !== 'undefined') Object.assign(api, create());
  return api;
});
