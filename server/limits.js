// Cost and abuse protection (BACKLOG P0-3, audit C1/H2). Zero dependencies, in memory.
// One Render instance today, so in-memory counters are enough. Everything here (rate counters AND the
// daily AI budget) lives in memory only: a restart or deploy resets them, so on a day with restarts the
// spend can exceed AI_DAILY_BUDGET_INR by up to one budget per restart. Move to the database if that matters.
'use strict';

const IST_MS = 330 * 60000;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);

// Fixed-window counter per key: this minute and this (IST) day. check() counts only when every
// key passes, so a refused call never eats into tomorrow's or the next minute's allowance.
function createLimiter({ perMin, perDay, maxKeys = 100000, now = Date.now } = {}) {
  const hits = new Map();   // key -> { m, mc, d, dc }
  const cur = (key, t) => {
    const minute = Math.floor(t / 60000), day = istDay(t);
    let h = hits.get(key);
    if (!h) h = { m: minute, mc: 0, d: day, dc: 0 };
    if (h.m !== minute) { h.m = minute; h.mc = 0; }
    if (h.d !== day) { h.d = day; h.dc = 0; }
    return h;
  };
  function prune(t) {
    const day = istDay(t);
    for (const [k, h] of hits) if (h.d !== day) hits.delete(k);
    // still full (a flood of fresh khata ids today): forget per-khata counters first, oldest first;
    // the per-IP counters are what hold a flood back, so they go last
    for (const k of hits.keys()) { if (hits.size < maxKeys) break; if (k.includes(':k:')) hits.delete(k); }
    for (const k of hits.keys()) { if (hits.size < maxKeys) break; hits.delete(k); }
  }
  // keys: [{ key, perMin, perDay }] or strings (use the limiter's defaults)
  function check(keys) {
    const t = now();
    const list = keys.map((k) => (typeof k === 'string' ? { key: k, perMin, perDay } : k));
    let retryAfter = 0, scope = null;
    for (const k of list) {
      const h = cur(k.key, t);
      if (k.perDay != null && h.dc >= k.perDay) {
        const nextDay = Date.parse(istDay(t) + 'T00:00:00Z') - IST_MS + 86400000;
        retryAfter = Math.max(retryAfter, Math.ceil((nextDay - t) / 1000)); scope = 'day';
      } else if (k.perMin != null && h.mc >= k.perMin) {
        if (scope !== 'day') { retryAfter = Math.max(retryAfter, Math.ceil((60000 - (t % 60000)) / 1000)); scope = 'minute'; }
      }
    }
    if (scope) return { ok: false, retryAfter: Math.max(1, retryAfter), scope };
    if (hits.size >= maxKeys) prune(t);
    for (const k of list) { const h = cur(k.key, t); h.mc++; h.dc++; hits.set(k.key, h); }
    return { ok: true };
  }
  // calls counted today for a key (for "23 of 60 used" answers)
  const used = (key) => { const h = hits.get(key); return h && h.d === istDay(now()) ? h.dc : 0; };
  return { check, used, size: () => hits.size };
}

// Rough cost of one paid call in rupees. Deliberately on the high side so the budget trips early
// rather than late. Prices checked Dec 2026 (Sarvam: STT ~₹30/hour, TTS ~₹30 per 10k chars; LLM
// calls are short prompts, estimated flat).
const COST = {
  sttPerSecond: 30 / 3600,
  ttsPerChar: 30 / 10000,
  parse: 0.10,
  ask: 0.20,
  assistant: 0.30   // one reasoning call over the shop snapshot (corrected from `usage` when it comes back)
};
function estimateCost(kind, { seconds = 0, chars = 0 } = {}) {
  if (kind === 'stt') return Math.max(1, seconds) * COST.sttPerSecond;
  if (kind === 'tts') return Math.max(1, chars) * COST.ttsPerChar;
  if (kind === 'parse') return COST.parse;
  if (kind === 'ask') return COST.ask;
  if (kind === 'assistant') return COST.assistant;
  return 0;
}

// Global daily AI budget (all shops together). Over budget = keyless mode until midnight IST.
// One network (IP) may use at most ipShare of it (audit N1), so one sender cannot drain it for everyone.
function createBudget({ dailyInr, ipShare = 1, now = Date.now, maxIps = 50000 } = {}) {
  let day = istDay(now()), spent = 0;
  let byIp = new Map();
  const roll = () => { const d = istDay(now()); if (d !== day) { day = d; spent = 0; byIp = new Map(); } };
  const limited = isFinite(dailyInr);
  return {
    // over(ip): the whole budget, or this network's share of it, is used up
    over(ip) {
      roll();
      if (limited && spent >= dailyInr) return true;
      return !!(ip && limited && ipShare < 1 && (byIp.get(ip) || 0) >= dailyInr * ipShare);
    },
    spend(inr, ip) {
      roll();
      const v = Math.max(0, Number(inr) || 0);
      spent += v;
      if (ip) { if (byIp.size >= maxIps && !byIp.has(ip)) byIp.clear(); byIp.set(ip, (byIp.get(ip) || 0) + v); }
    },
    status() { roll(); return { day, spent_inr: Math.round(spent * 100) / 100, limit_inr: dailyInr, over: limited && spent >= dailyInr }; }
  };
}

// The caller's IP. Behind Render's proxy the real client is the last address the proxy appended
// to X-Forwarded-For (hops = how many trusted proxies sit in front); entries further left are
// whatever the client claimed and are never trusted.
function clientIp(req, hops) {
  const sock = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (!hops) return ipKey(sock);
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return ipKey(xff.length >= hops ? xff[xff.length - hops] : sock);
}
// The key limits count by (audit N5): IPv4 as is (IPv4-mapped IPv6 unwrapped); IPv6 by its /64,
// because one phone or home gets a whole /64 and can pick a new address for every request.
function ipKey(ip) {
  let s = String(ip || 'unknown').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!s.includes(':')) return s;
  const [head, tail = ''] = s.split('::');
  const h = head ? head.split(':') : [], t = s.includes('::') && tail ? tail.split(':') : [];
  const groups = s.includes('::') ? h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill('0'), t) : h;
  return groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

const num = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && isFinite(n) && n >= 0 ? n : d; };
// Limits from the environment. Under NODE_ENV=test the defaults are huge so the browser suite
// (many tests, one IP) never trips them; dedicated tests pass low limits to createApp directly.
function limitsFromEnv(env = process.env) {
  const t = env.NODE_ENV === 'test' ? 1000 : 1;
  return {
    perMin: num(env.RATE_LIMIT_PER_MIN, 30 * t),
    perDay: num(env.RATE_LIMIT_PER_DAY, 600 * t),
    // one IP can be a whole market on mobile carrier NAT or a room of judges on one Wi-Fi
    ipPerMin: num(env.RATE_LIMIT_IP_PER_MIN, 120 * t),
    ipPerDay: num(env.RATE_LIMIT_IP_PER_DAY, 3000 * t),
    // high on purpose: a hall of judges or a market on one Wi-Fi / carrier NAT shares one address
    newKhataPerIpPerDay: num(env.NEW_KHATA_PER_IP_PER_DAY, 500 * t),
    // AI reads per khata per IST day through /api/understand (ADR 002 §4.7)
    aiPerDay: num(env.AI_UTTERANCES_PER_DAY, 60 * t),
    // voice clips kept with entries (≤1 MB each, 7 days): a busy shop makes ~100 entries a day
    audioPerDay: num(env.AUDIO_PER_DAY, 200 * t),
    budgetInr: num(env.AI_DAILY_BUDGET_INR, 500),
    // one network's share of the daily AI budget (0.1 = 10 %); test runs: no cap
    aiIpShare: num(env.AI_BUDGET_IP_SHARE, env.NODE_ENV === 'test' ? 1 : 0.1),
    // voice clips per network per day (audit N2)
    audioIpPerDay: num(env.AUDIO_PER_IP_PER_DAY, 1000 * t),
    // saves per khata per minute (audit N3); entries per khata (a busy shop makes ~100 a day)
    writePerMin: num(env.WRITE_PER_MIN, 60 * t),
    maxEntries: num(env.MAX_ENTRIES, 20000),
    trustProxyHops: num(env.TRUST_PROXY_HOPS, env.RENDER ? 1 : 0)
  };
}

module.exports = { createLimiter, createBudget, estimateCost, clientIp, ipKey, limitsFromEnv, istDay, COST };
