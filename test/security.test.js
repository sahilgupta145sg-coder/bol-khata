// P0-3 (cost and abuse protection) + P0-6 (security hardening): audit C1, H1, H2, M2, M3, M4, M5,
// M6, L1, L2, L3. In-process servers with low limits and a fake Sarvam, so nothing leaves the machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createApp } = require('../server.js');
const { StorageError } = require('../storage.js');
const { createLimiter, createBudget, clientIp, ipKey, limitsFromEnv, estimateCost } = require('../server/limits.js');
const { createAuth } = require('../auth.js');
const { sniff, wavSeconds, createAudioStore } = require('../server/audio.js');
const V = require('../server/validate.js');

const K1 = 'sectest0000000000001';
const K2 = 'sectest0000000000002';
const K3 = 'sectest0000000000003';

function memStorage() {
  const rows = new Map();
  const s = {
    name: 'mem', rows, saves: 0,
    async loadKhata(id) { const r = rows.get(id); return r ? { data: structuredClone(r.data), version: r.version } : null; },
    async saveKhata(id, data, { version = 0 } = {}) {
      const cur = rows.get(id);
      if ((cur ? cur.version : 0) !== version) throw new StorageError('conflict', 'version changed');
      s.saves++;
      rows.set(id, { data: structuredClone(data), version: version + 1 });
      return { version: version + 1 };
    },
    async health() { return { ok: true, driver: 'mem', ms: 1 }; },
    async listKhataIds() { return [...rows.keys()].sort(); },
    async deleteKhata(id) { rows.delete(id); }
  };
  return s;
}

// A fake Sarvam: records every request body, answers like the real API.
async function fakeSarvam(opts = {}) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      calls.push({ path: req.url, body, key: req.headers['api-subscription-key'] });
      if (opts.fail) { res.writeHead(500); return res.end('upstream exploded for 9876543210 Verma ji owes 1270'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url.startsWith('/v1/chat/completions')) return res.end(JSON.stringify({ choices: [{ message: { content: opts.content || '{"intent":"unknown","entries":[]}' } }] }));
      if (req.url.startsWith('/text-to-speech')) return res.end(JSON.stringify({ audios: [Buffer.from('RIFFxxxxWAVE').toString('base64')] }));
      if (req.url.startsWith('/speech-to-text')) return res.end(JSON.stringify({ transcript: 'Pinky 50 udhaar' }));
      res.end('{}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { calls, base: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}

async function start(opts = {}) {
  const audioDir = opts.audioDir || fs.mkdtempSync(path.join(os.tmpdir(), 'bk-sec-audio-'));
  const storage = opts.storage || memStorage();
  const app = createApp(Object.assign({ storage, audioDir }, opts, { storage, audioDir }));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body, khata = K1, headers = {}) => {
    const h = Object.assign({ 'Content-Type': 'application/json' }, khata ? { 'X-Khata': khata } : {}, headers);
    const raw = Buffer.isBuffer(body) || typeof body === 'string';
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* not json */ }
    return { status: r.status, json, buf, text: buf.toString('utf8'), headers: r.headers };
  };
  // paid routes need a saved (set-up) khata (audit N1): save these khatas first
  const ready = async (...ks) => { for (const k of ks.length ? ks : [K1]) await call('POST', '/api/shop', { name: 'Test Dukaan' }, k); };
  return { app, base, call, ready, storage, audioDir, close: async () => { await app.close(); fs.rmSync(audioDir, { recursive: true, force: true }); } };
}

// a valid 16 kHz mono 16-bit WAV of `seconds`
function wav(seconds) {
  const data = Math.round(16000 * 2 * seconds);
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1'); b.writeUInt32LE(data, 40);
  return b;
}
const webm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2000, 1)]);
const bilingual = (j) => assert.ok(j && j.message_hi && j.message_en, 'hi + en message: ' + JSON.stringify(j));
const entry = (over = {}) => ({ customer_id: 'c_pinky', intent: 'credit', amount: 70, client_id: 'cl_' + Math.random().toString(36).slice(2), ...over });

// ---------------------------------------------------------------------------------------------
// H1: no shared "default" khata outside tests; JSON-only writes
// ---------------------------------------------------------------------------------------------
test('H1: without X-Khata the API answers 401 (hi+en); with allowDefault (NODE_ENV=test) it still works', async () => {
  const s = await start();
  try {
    for (const [m, p, b] of [['GET', '/api/state'], ['POST', '/api/shop', { upi_id: 'attacker@upi' }], ['POST', '/api/reset', { confirm: 'yes' }]]) {
      const r = await s.call(m, p, b, null);
      assert.strictEqual(r.status, 401, m + ' ' + p);
      assert.strictEqual(r.json.error, 'no_khata');
      bilingual(r.json);
    }
    const bad = await s.call('GET', '/api/state', undefined, 'NOT-A-VALID-ID');
    assert.strictEqual(bad.status, 401);
    assert.strictEqual(s.storage.saves, 0);
    // open routes need no khata
    assert.strictEqual((await s.call('GET', '/api/health', undefined, null)).status, 200);
    assert.strictEqual((await s.call('GET', '/api/config', undefined, null)).status, 200);
  } finally { await s.close(); }
  const t = await start({ allowDefault: true });
  try { assert.strictEqual((await t.call('GET', '/api/state', undefined, null)).status, 200); } finally { await t.close(); }
});

test('H1: a write that is not JSON gets 415 and changes nothing', async () => {
  const s = await start();
  try {
    const r = await s.call('POST', '/api/shop', '{"upi_id":"attacker@upi"}', K1, { 'Content-Type': 'text/plain' });
    assert.strictEqual(r.status, 415);
    bilingual(r.json);
    const st = await s.call('GET', '/api/state');
    assert.notStrictEqual(st.json.shop.upi_id, 'attacker@upi');
    // DELETE carries no body and is still allowed
    const e = await s.call('POST', '/api/entries', entry());
    assert.strictEqual((await s.call('DELETE', '/api/entries/' + e.json.entry.id, undefined, K1, { 'Content-Type': '' })).status, 200);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// C1: rate limits on the paid / heavy routes
// ---------------------------------------------------------------------------------------------
test('C1: per-khata limit -> 429 with Retry-After and a hi+en message; another khata is unaffected', async () => {
  const s = await start({ limits: { perMin: 3, perDay: 100, ipPerMin: 100, ipPerDay: 1000 } });
  try {
    await s.ready(K1, K2);
    for (let i = 0; i < 3; i++) assert.strictEqual((await s.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' })).status, 201);
    const r = await s.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' });
    assert.strictEqual(r.status, 429);
    assert.strictEqual(r.json.error, 'rate_limited');
    assert.strictEqual(r.json.fallback, 'browser');
    assert.ok(r.json.retry_after >= 1 && r.json.retry_after <= 60);
    assert.strictEqual(r.headers.get('retry-after'), String(r.json.retry_after));
    bilingual(r.json);
    assert.strictEqual((await s.call('POST', '/api/audio', webm(), K2, { 'Content-Type': 'audio/webm' })).status, 201);
    // entries are never rate limited: the ledger keeps working
    assert.strictEqual((await s.call('POST', '/api/entries', entry())).status, 201);
  } finally { await s.close(); }
});

test('C1: per-IP limit across many khatas; per-day limit', async () => {
  const s = await start({ limits: { perMin: 100, perDay: 100, ipPerMin: 4, ipPerDay: 1000 } });
  try {
    const ks = ['sectestip00000000001', 'sectestip00000000002', 'sectestip00000000003', 'sectestip00000000004', 'sectestip00000000005'];
    await s.ready(...ks);
    const codes = [];
    for (const k of ks) codes.push((await s.call('POST', '/api/audio', webm(), k, { 'Content-Type': 'audio/webm' })).status);
    assert.deepStrictEqual(codes, [201, 201, 201, 201, 429]);
  } finally { await s.close(); }
  const d = await start({ limits: { perMin: 100, perDay: 2, ipPerMin: 100, ipPerDay: 1000 } });
  try {
    await d.ready(K1);
    await d.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' });
    await d.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' });
    const r = await d.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' });
    assert.strictEqual(r.status, 429);
    assert.ok(r.json.retry_after > 60, 'day limit waits until midnight IST');
  } finally { await d.close(); }
});

test('C1: /api/parse, /api/ask, /api/tts, /api/stt are limited too (with a key set)', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { perMin: 1, perDay: 100, ipPerMin: 100, ipPerDay: 1000 } });
  try {
    await s.ready(K1, K2);
    const routes = [['/api/parse', { text: 'Pinky 50 udhaar' }], ['/api/ask', { text: 'kitna baaki' }], ['/api/tts', { text: 'namaste' }], ['/api/stt', wav(1)]];
    for (const [p, b] of routes) {
      const hdr = Buffer.isBuffer(b) ? { 'Content-Type': 'audio/wav' } : {};
      assert.strictEqual((await s.call('POST', p, b, K1, hdr)).status, 200, p + ' first call');
      const r = await s.call('POST', p, b, K1, hdr);
      assert.strictEqual(r.status, 429, p + ' second call');
      bilingual(r.json);
    }
  } finally { await s.close(); await fake.close(); }
});

test('limiter: counts only allowed calls, resets each minute', () => {
  let t = Date.parse('2026-12-11T10:00:05Z');
  const l = createLimiter({ perMin: 2, perDay: 3, now: () => t });
  assert.ok(l.check(['a']).ok); assert.ok(l.check(['a']).ok);
  assert.strictEqual(l.check(['a']).ok, false);
  t += 60000;
  assert.ok(l.check(['a']).ok);
  const r = l.check(['a']);
  assert.strictEqual(r.scope, 'day');
  // a refused combined check does not use up the other key
  const l2 = createLimiter({ perMin: 1, perDay: 10, now: () => t });
  l2.check(['x']);
  assert.strictEqual(l2.check(['x', 'y']).ok, false);
  assert.ok(l2.check(['y']).ok);
});

test('limits from env: low in production, huge under NODE_ENV=test, env overrides win', () => {
  const prod = limitsFromEnv({});
  assert.strictEqual(prod.perMin, 30); assert.strictEqual(prod.perDay, 600);
  assert.ok(limitsFromEnv({ NODE_ENV: 'test' }).perMin >= 10000);
  assert.strictEqual(limitsFromEnv({ NODE_ENV: 'test', RATE_LIMIT_PER_MIN: '5' }).perMin, 5);
  assert.strictEqual(limitsFromEnv({ AI_DAILY_BUDGET_INR: '200' }).budgetInr, 200);
  assert.strictEqual(limitsFromEnv({ RENDER: 'true' }).trustProxyHops, 1);
});

test('clientIp: trusts only the address the proxy appended', () => {
  const req = (xff) => ({ socket: { remoteAddress: '10.0.0.1' }, headers: xff ? { 'x-forwarded-for': xff } : {} });
  assert.strictEqual(clientIp(req('1.1.1.1, 2.2.2.2'), 0), '10.0.0.1');
  assert.strictEqual(clientIp(req('6.6.6.6, 2.2.2.2'), 1), '2.2.2.2');
  assert.strictEqual(clientIp(req(''), 1), '10.0.0.1');
});

// ---------------------------------------------------------------------------------------------
// C1: global daily AI budget -> keyless mode
// ---------------------------------------------------------------------------------------------
test('C1: over AI_DAILY_BUDGET_INR -> AI routes answer ai_budget_exceeded and /api/config reports keyless mode', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { budgetInr: 0.15, aiIpShare: 1 } });
  try {
    await s.ready(K1, K2);
    const before = (await s.call('GET', '/api/config')).json;
    assert.strictEqual(before.llm, true);
    assert.strictEqual(before.budget.over, false);
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'Pinky 50 udhaar' })).status, 200);   // ₹0.10
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'Pinky 60 udhaar' })).status, 200);   // ₹0.20 now: over
    const n = fake.calls.length;
    const r = await s.call('POST', '/api/parse', { text: 'Pinky 70 udhaar' });
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.json.error, 'ai_budget_exceeded');
    assert.strictEqual(r.json.keyless, true);
    bilingual(r.json);
    assert.strictEqual(fake.calls.length, n, 'no paid call once over budget');
    for (const p of ['/api/ask', '/api/tts']) assert.strictEqual((await s.call('POST', p, { text: 'x' })).json.error, 'ai_budget_exceeded');
    const cfg = (await s.call('GET', '/api/config')).json;
    assert.deepStrictEqual([cfg.stt, cfg.tts, cfg.llm, cfg.ai], ['browser', 'browser', false, null]);
    assert.strictEqual(cfg.budget.over, true);
    bilingual(cfg.budget);
    assert.strictEqual(cfg.keys.sarvam, false, 'regional languages are switched off with the paid engine');
    // the ledger itself keeps working
    assert.strictEqual((await s.call('POST', '/api/entries', entry())).status, 201);
  } finally { await s.close(); await fake.close(); }
});

test('budget: rolls over at midnight IST; cost estimates are positive', () => {
  let t = Date.parse('2026-12-11T18:20:00Z');           // 23:50 IST
  const b = createBudget({ dailyInr: 1, now: () => t });
  b.spend(2);
  assert.ok(b.over());
  t += 20 * 60000;                                       // 00:10 IST next day
  assert.strictEqual(b.over(), false);
  for (const k of ['stt', 'tts', 'parse', 'ask']) assert.ok(estimateCost(k, { seconds: 10, chars: 100 }) > 0);
});

// ---------------------------------------------------------------------------------------------
// C1: payload caps to paid providers
// ---------------------------------------------------------------------------------------------
test('C1: TTS text ≤300 chars, ask/parse prompts ≤8 KB even with huge khatas and aliases', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base });
  try {
    await s.ready(K1, K2);
    for (let i = 0; i < 120; i++) {
      await s.call('POST', '/api/customers', { display_name: 'Grahak number ' + i + ' ' + 'x'.repeat(50), aliases: Array.from({ length: 10 }, (_, j) => 'alias' + j + 'y'.repeat(40)) });
    }
    await s.call('POST', '/api/tts', { text: 'a'.repeat(2000) });
    const tts = JSON.parse(fake.calls.find((c) => c.path.startsWith('/text-to-speech')).body);
    assert.ok(tts.text.length <= 300, 'tts text ' + tts.text.length);
    await s.call('POST', '/api/ask', { text: 'kiska sabse zyada baaki' });
    await s.call('POST', '/api/parse', { text: 'Pinky 50 udhaar' });
    for (const c of fake.calls.filter((x) => x.path.startsWith('/v1/chat'))) {
      const user = JSON.parse(c.body).messages.find((m) => m.role === 'user').content;
      assert.ok(Buffer.byteLength(user) <= 8192, 'prompt ' + Buffer.byteLength(user) + ' bytes');
    }
  } finally { await s.close(); await fake.close(); }
});

// ---------------------------------------------------------------------------------------------
// H2 / M5: audio
// ---------------------------------------------------------------------------------------------
test('audio: magic bytes checked, ≤1 MB, WAV ≤20 s, stored per khata, served only to that khata', async () => {
  const s = await start();
  try {
    await s.ready(K1, K2);
    const ok = await s.call('POST', '/api/audio', wav(5), K1, { 'Content-Type': 'audio/wav' });
    assert.strictEqual(ok.status, 201);
    assert.match(ok.json.audio_id, /^a_[a-f0-9]{10}\.wav$/);
    assert.ok(fs.existsSync(path.join(s.audioDir, K1, ok.json.audio_id)), 'stored under audio/<khata>/');
    const wb = await s.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'audio/webm' });
    assert.match(wb.json.audio_id, /\.webm$/);

    const fakeAudio = await s.call('POST', '/api/audio', Buffer.from('<html><script>alert(1)</script></html>'.repeat(10)), K1, { 'Content-Type': 'audio/wav' });
    assert.strictEqual(fakeAudio.status, 415);
    bilingual(fakeAudio.json);
    const long = await s.call('POST', '/api/audio', wav(25), K1, { 'Content-Type': 'audio/wav' });
    assert.strictEqual(long.status, 413);
    assert.strictEqual(long.json.error, 'audio_too_long');
    const big = await s.call('POST', '/api/audio', Buffer.concat([webm(), Buffer.alloc(1.1e6)]), K1, { 'Content-Type': 'audio/webm' });
    assert.strictEqual(big.status, 413);
    const notAudio = await s.call('POST', '/api/audio', webm(), K1, { 'Content-Type': 'text/plain' });
    assert.strictEqual(notAudio.status, 415);

    const mine = await s.call('GET', '/api/audio/' + ok.json.audio_id, undefined, K1);
    assert.strictEqual(mine.status, 200);
    assert.strictEqual(mine.headers.get('content-type'), 'audio/wav');
    assert.strictEqual(mine.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(mine.buf.length, wav(5).length);
    assert.strictEqual((await s.call('GET', '/api/audio/' + ok.json.audio_id, undefined, K2)).status, 404, 'another khata cannot play it');
    assert.strictEqual((await s.call('GET', '/api/audio/' + ok.json.audio_id, undefined, null)).status, 401);
    assert.strictEqual((await s.call('GET', '/audio/' + ok.json.audio_id, undefined, null)).status, 404, 'old open URL is gone');
    assert.strictEqual((await s.call('GET', '/api/audio/..%2f..%2fdb.json', undefined, K1)).status, 404);
  } finally { await s.close(); }
});

test('audio: "start afresh" deletes the khata\'s clips; clips older than 7 days are swept', async () => {
  const s = await start();
  try {
    await s.ready(K1, K2);
    const a = await s.call('POST', '/api/audio', wav(2), K1, { 'Content-Type': 'audio/wav' });
    const b = await s.call('POST', '/api/audio', wav(2), K2, { 'Content-Type': 'audio/wav' });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Nayi Dukaan' });
    assert.ok(!fs.existsSync(path.join(s.audioDir, K1)), 'K1 clips gone after reset');
    assert.ok(fs.existsSync(path.join(s.audioDir, K2, b.json.audio_id)), 'other khata untouched');
    assert.strictEqual((await s.call('GET', '/api/audio/' + a.json.audio_id)).status, 404);
    const old = (Date.now() - 8 * 86400000) / 1000;
    fs.utimesSync(path.join(s.audioDir, K2, b.json.audio_id), old, old);
    assert.strictEqual(createAudioStore(s.audioDir).sweep(), 1);
    assert.ok(!fs.existsSync(path.join(s.audioDir, K2)));
  } finally { await s.close(); }
});

test('audio helpers: sniff and WAV length', () => {
  assert.strictEqual(sniff(wav(1)), 'wav');
  assert.strictEqual(sniff(webm()), 'webm');
  assert.strictEqual(sniff(Buffer.from('OggS' + 'x'.repeat(20))), 'ogg');
  assert.strictEqual(sniff(Buffer.from('xxxxftypM4A ' + 'x'.repeat(20))), 'm4a');
  assert.strictEqual(sniff(Buffer.from('{"a":1}xxxxxxxxxx')), null);
  assert.ok(Math.abs(wavSeconds(wav(3)) - 3) < 0.01);
});

test('STT: only real WAV ≤30 s and ≤1 MB is sent to the paid engine', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base });
  try {
    await s.ready(K1, K2);
    assert.strictEqual((await s.call('POST', '/api/stt?lang=hi', Buffer.from('not audio at all, just text'), K1, { 'Content-Type': 'audio/wav' })).status, 415);
    assert.strictEqual((await s.call('POST', '/api/stt?lang=hi', Buffer.alloc(2e6), K1, { 'Content-Type': 'audio/wav' })).status, 413);
    assert.strictEqual(fake.calls.length, 0);
    const r = await s.call('POST', '/api/stt?lang=hi', wav(3), K1, { 'Content-Type': 'audio/wav' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.transcript, 'Pinky 50 udhaar');
  } finally { await s.close(); await fake.close(); }
});

// ---------------------------------------------------------------------------------------------
// H2: cap new khatas per IP per day
// ---------------------------------------------------------------------------------------------
test('H2: new khatas per IP per day are capped; existing khatas keep saving; reads never count', async () => {
  const s = await start({ limits: { newKhataPerIpPerDay: 2 } });
  try {
    for (let i = 0; i < 5; i++) await s.call('GET', '/api/state', undefined, 'sectestread' + String(i).padStart(9, '0'));
    assert.strictEqual((await s.call('POST', '/api/entries', entry(), K1)).status, 201);
    assert.strictEqual((await s.call('POST', '/api/entries', entry(), K2)).status, 201);
    const r = await s.call('POST', '/api/entries', entry(), K3);
    assert.strictEqual(r.status, 429);
    assert.strictEqual(r.json.error, 'too_many_new_khatas');
    bilingual(r.json);
    assert.ok(!s.storage.rows.has(K3));
    assert.strictEqual((await s.call('POST', '/api/entries', entry(), K1)).status, 201, 'existing khata still saves');
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// M3: security headers
// ---------------------------------------------------------------------------------------------
test('M3: security headers on pages and API; HSTS only in production', async () => {
  const s = await start();
  try {
    for (const p of ['/', '/app.js', '/api/state', '/api/nope']) {
      const r = await s.call('GET', p);
      const csp = r.headers.get('content-security-policy') || '';
      assert.match(csp, /default-src 'self'/, p);
      assert.match(csp, /frame-ancestors 'none'/, p);
      assert.match(csp, /base-uri 'none'/, p);
      assert.match(csp, /script-src 'self'(;|$)/, p);
      assert.match(csp, /fonts\.googleapis\.com/, p);
      assert.match(csp, /font-src[^;]*fonts\.gstatic\.com/, p);
      assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff', p);
      assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer', p);
      assert.strictEqual(r.headers.get('x-frame-options'), 'DENY', p);
      assert.match(r.headers.get('permissions-policy') || '', /microphone=\(self\)/, p);
      assert.strictEqual(r.headers.get('strict-transport-security'), null, p);
    }
  } finally { await s.close(); }
  const prod = await start({ production: true });
  try { assert.match((await prod.call('GET', '/')).headers.get('strict-transport-security') || '', /max-age=\d{7,}/); }
  finally { await prod.close(); }
});

// ---------------------------------------------------------------------------------------------
// M6: per-route body limits (Content-Length checked first)
// ---------------------------------------------------------------------------------------------
test('M6: 16 KB on data routes, 4 KB on AI routes', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base });
  try {
    await s.ready(K1, K2);
    const shop = await s.call('POST', '/api/shop', { name: 'x'.repeat(17000) });
    assert.strictEqual(shop.status, 413);
    bilingual(shop.json);
    assert.strictEqual((await s.call('POST', '/api/shop', { name: 'Gupta Store', pad: 'x'.repeat(10000) })).status, 200);
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'x'.repeat(5000) })).status, 413);
    assert.strictEqual(fake.calls.length, 0, 'nothing paid for an oversized body');
  } finally { await s.close(); await fake.close(); }
});

// ---------------------------------------------------------------------------------------------
// M2: entry and customer fields
// ---------------------------------------------------------------------------------------------
test('M2: entry fields are cleaned (items, audio_id, created_at, client_id, confidence)', async () => {
  const s = await start();
  try {
    const r = await s.call('POST', '/api/entries', entry({
      items: [null, 'cheeni', { name: 'cheeni', qty: 2, unit: 'kilo' }, { name: 'x'.repeat(100), qty: 'lots', unit: 'u'.repeat(30) }, { qty: 1 }],
      audio_id: '../api/state', created_at: '1990-01-01T00:00:00Z', confidence: 99, client_id: { $ne: 1 }
    }));
    assert.strictEqual(r.status, 201);
    const e = r.json.entry;
    assert.deepStrictEqual(e.items, [{ name: 'cheeni', qty: 2, unit: 'kilo' }, { name: 'x'.repeat(40), qty: null, unit: 'u'.repeat(10) }]);
    assert.strictEqual(e.audio_id, null);
    assert.ok(Date.now() - Date.parse(e.created_at) < 60000, 'a 1990 date becomes now');
    assert.strictEqual(e.confidence, 1);
    assert.strictEqual(e.client_id, null);
    const good = await s.call('POST', '/api/entries', entry({ audio_id: 'a_0123456789.webm', created_at: new Date(Date.now() - 3 * 86400000).toISOString() }));
    assert.strictEqual(good.json.entry.audio_id, 'a_0123456789.webm');
    assert.ok(Date.now() - Date.parse(good.json.entry.created_at) > 2 * 86400000, 'a recent offline date is kept');
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ amount: true }))).status, 400);
    assert.strictEqual((await s.call('POST', '/api/entries', entry({ customer_id: { x: 1 } }))).status, 400);
  } finally { await s.close(); }
});

test('C1/M2: aliases are strings, ≤40 chars, ≤10; language and phone_source are enums', async () => {
  const s = await start();
  try {
    const r = await s.call('POST', '/api/customers', { display_name: 'Ramu', aliases: ['r'.repeat(3000), { evil: 1 }, 'Ramu bhai', 'ramu bhai', ...Array.from({ length: 20 }, (_, i) => 'a' + i)], language: 'x'.repeat(2000), phone: '9876543210', phone_source: 'z'.repeat(500) });
    assert.strictEqual(r.status, 201);
    const c = r.json.customer;
    assert.strictEqual(c.aliases.length, 10);
    assert.ok(c.aliases.every((a) => typeof a === 'string' && a.length <= 40));
    assert.strictEqual(c.aliases.filter((a) => /ramu bhai/i.test(a)).length, 1);
    assert.ok(['hi', 'en', 'mr', 'ta', 'bn', 'gu'].includes(c.language));
    assert.strictEqual(c.phone_source, 'keypad');
    const p = await s.call('PATCH', '/api/customers/' + c.id, { add_alias: 'one more', language: 'klingon', phone_source: 'voice', phone: '9876543211' });
    assert.strictEqual(p.json.customer.aliases.length, 10, 'no 11th alias');
    assert.ok(['hi', 'en', 'mr', 'ta', 'bn', 'gu'].includes(p.json.customer.language));
    assert.strictEqual(p.json.customer.phone_source, 'voice');
    const shop = await s.call('POST', '/api/shop', { language: 'zz-evil' });
    assert.ok(['hi', 'en', 'mr', 'ta', 'bn', 'gu'].includes(shop.json.shop.language));
  } finally { await s.close(); }
});

test('validate helpers', () => {
  assert.strictEqual(V.amount('120.555'), 120.56);
  assert.strictEqual(V.amount(1e999), null);
  assert.strictEqual(V.audioId('a_0123456789.wav'), 'a_0123456789.wav');
  assert.strictEqual(V.audioId('a_0123456789.wav/../x'), null);
  assert.deepStrictEqual(V.aliases(['A', 'a', '', 5]), ['A']);
});

// ---------------------------------------------------------------------------------------------
// M4: three backups before "start afresh"
// ---------------------------------------------------------------------------------------------
test('M4: "start afresh" keeps the last 3 saved khatas as backups', async () => {
  const s = await start();
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Pehli' });       // nothing saved yet: no backup
    assert.strictEqual(s.storage.rows.size, 1);
    for (const name of ['Doosri', 'Teesri', 'Chauthi', 'Paanchvi']) {
      await s.call('POST', '/api/customers', { display_name: 'Grahak of ' + name });
      await s.call('POST', '/api/reset', { confirm: 'yes', name });
    }
    const backups = [...s.storage.rows.entries()].filter(([id]) => id !== K1).map(([, r]) => r.data);
    assert.strictEqual(backups.length, 3);
    assert.ok(backups.every((b) => b.backup && b.backup.at));
    const shops = backups.map((b) => b.shop.name).sort();
    assert.deepStrictEqual(shops, ['Chauthi', 'Doosri', 'Teesri'], 'the 3 most recent khatas before each reset');
    // backups are never reachable as anyone's live khata through the API without knowing the id
    assert.ok([...s.storage.rows.keys()].every((id) => /^[a-z0-9]{16,40}$/.test(id)));
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// L1 / L2 / L3: generic errors, no leaks in bodies or logs
// ---------------------------------------------------------------------------------------------
test('L1: odd paths get generic 400/404 without server paths', async () => {
  const s = await start();
  try {
    for (const p of ['/index.html%00.js', '/%E0%A4%A', '/..%2f..%2fetc/passwd']) {
      const r = await s.call('GET', p);
      assert.ok([400, 403, 404].includes(r.status), p + ' ' + r.status);
      assert.doesNotMatch(r.text, /\/Users\/|\/app\/|node_modules|Error:/, p);
    }
  } finally { await s.close(); }
});

test('L1/L3: provider failures give a generic body and log no phone, key or khata contents', async () => {
  const fake = await fakeSarvam({ fail: true });
  const s = await start({ keys: { sarvam: 'fake-key-SECRET' }, sarvamBase: fake.base });
  const logs = [];
  const orig = { warn: console.warn, error: console.error, log: console.log };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try {
    await s.ready(K1, K2);
    const r = await s.call('POST', '/api/parse', { text: 'Verma ji 9876543210' });
    assert.strictEqual(r.status, 502);
    assert.strictEqual(r.json.detail, undefined);
    bilingual(r.json);
    const st = await s.call('POST', '/api/stt?lang=hi', wav(1), K1, { 'Content-Type': 'audio/wav' });
    assert.strictEqual(st.status, 502);
    assert.doesNotMatch(st.text, /exploded|9876543210/);
    await s.call('POST', '/api/ask', { text: 'kitna' });
    await s.call('POST', '/api/tts', { text: 'namaste' });
    const all = logs.join('\n');
    assert.ok(logs.length > 0, 'failures are logged');
    assert.doesNotMatch(all, /9876543210|SECRET|Verma|exploded|1270/);
    assert.doesNotMatch(all, new RegExp(K1), 'khata id not logged in full');
  } finally { Object.assign(console, orig); await s.close(); await fake.close(); }
});

// ---------------------------------------------------------------------------------------------
// P0-5 support: /api/state carries every live entry (week/month answers on the phone)
// ---------------------------------------------------------------------------------------------
test('/api/state: last 90 days (newest 60 full, older slim); saves answer the newest 60 (entries_partial); older months by ?month=', async () => {
  const s = await start({ limits: { writePerMin: 1000 } });
  try {
    const base = (await s.call('GET', '/api/state')).json.entries.length;
    let deleted;
    for (let i = 0; i < 80; i++) {
      const r = await s.call('POST', '/api/entries', entry({ amount: i + 1, transcript: 'Pinky ' + (i + 1), created_at: new Date(Date.now() - (200 - i) * 3600000).toISOString() }));
      if (i === 5) deleted = r.json.entry.id;
      if (i === 79) {
        assert.strictEqual(r.json.state.entries_partial, true, 'a save answers the short state');
        assert.strictEqual(r.json.state.entries.length, 60);
      }
    }
    await s.call('DELETE', '/api/entries/' + deleted);
    const old = new Date(Date.now() - 120 * 86400000);
    await s.call('POST', '/api/entries', entry({ amount: 333, created_at: old.toISOString() }));
    const st = (await s.call('GET', '/api/state')).json;
    assert.strictEqual(st.entries.length, base + 79, 'all live entries of the last 90 days, none cut at 60');
    assert.ok(!st.entries.some((e) => e.id === deleted));
    assert.ok(!st.entries.some((e) => e.amount === 333), '120-day-old entry is not in /api/state');
    assert.strictEqual(st.has_older, true);
    assert.match(st.entries_from, /^\d{4}-\d{2}-\d{2}$/);
    for (let i = 1; i < st.entries.length; i++) assert.ok(st.entries[i - 1].created_at >= st.entries[i].created_at, 'newest first');
    assert.ok(st.entries.slice(0, 60).every((e) => 'transcript' in e), 'recent list unchanged');
    assert.strictEqual(st.entries[st.entries.length - 1].transcript, undefined, 'older ones slim');
    // invariant 1 still: balances computed from all entries, including the old one
    const pinkyEntries = st.entries.filter((e) => e.customer_id === 'c_pinky').reduce((a, e) => a + (e.intent === 'credit' ? e.amount : -e.amount), 0);
    assert.strictEqual(st.customers.find((c) => c.id === 'c_pinky').balance, pinkyEntries + 333);
    const month = new Date(old.getTime() + 330 * 60000).toISOString().slice(0, 7);
    const mo = await s.call('GET', '/api/entries?month=' + month);
    assert.strictEqual(mo.status, 200);
    assert.ok(mo.json.entries.some((e) => e.amount === 333));
    assert.strictEqual((await s.call('GET', '/api/entries?month=2026-13')).status, 400);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------------------------------------
// Re-audit N1-N5, L4 and review fixes A1-A3
// ---------------------------------------------------------------------------------------------
test('N1/N2: paid routes and audio refuse a never-saved khata (403 khata_not_saved, fallback browser)', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base });
  try {
    for (const [p, b, h] of [['/api/parse', { text: 'Pinky 50' }], ['/api/ask', { text: 'x' }], ['/api/tts', { text: 'x' }], ['/api/stt', wav(1), { 'Content-Type': 'audio/wav' }], ['/api/audio', webm(), { 'Content-Type': 'audio/webm' }], ['/api/understand', { text: 'Pinky 50 udhaar' }]]) {
      const r = await s.call('POST', p, b, K3, h);
      assert.strictEqual(r.status, 403, p);
      assert.strictEqual(r.json.error, 'khata_not_saved');
      bilingual(r.json);
    }
    assert.strictEqual(fake.calls.length, 0, 'nothing paid for');
  } finally { await s.close(); await fake.close(); }
});

test('N1: one network gets at most its share of the daily AI budget; others keep AI', async () => {
  let t = Date.parse('2026-12-11T06:00:00Z');
  const b = createBudget({ dailyInr: 10, ipShare: 0.1, now: () => t });
  b.spend(0.6, '1.1.1.1'); b.spend(0.5, '1.1.1.1');
  assert.strictEqual(b.over('1.1.1.1'), true);
  assert.strictEqual(b.over('2.2.2.2'), false);
  assert.strictEqual(b.over(), false, 'global budget not used up');
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { budgetInr: 1, aiIpShare: 0.15 } });
  try {
    await s.ready(K1);
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'Pinky 50' })).status, 200);
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'Pinky 60' })).status, 200);
    assert.strictEqual((await s.call('POST', '/api/parse', { text: 'Pinky 70' })).json.error, 'ai_budget_exceeded');
    assert.strictEqual((await s.call('GET', '/api/config')).json.budget.over, true, 'this network sees keyless mode');
  } finally { await s.close(); await fake.close(); }
});

test('N2: voice clips per network per day are capped', async () => {
  const s = await start({ limits: { audioIpPerDay: 2 } });
  try {
    await s.ready(K1, K2);
    const codes = [];
    for (const k of [K1, K2, K1]) codes.push((await s.call('POST', '/api/audio', webm(), k, { 'Content-Type': 'audio/webm' })).status);
    assert.deepStrictEqual(codes, [201, 201, 429]);
  } finally { await s.close(); }
});

test('N3: saves per khata per minute and entries per khata are capped; reads still work', async () => {
  const s = await start({ limits: { writePerMin: 3, maxEntries: 1000 } });
  try {
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await s.call('POST', '/api/entries', entry())).status);
    assert.deepStrictEqual(codes, [201, 201, 201, 429]);
    assert.strictEqual((await s.call('GET', '/api/state')).status, 200);
  } finally { await s.close(); }
  const c = await start({ limits: { maxEntries: 1 } });
  try {
    const r = await c.call('POST', '/api/entries', entry());
    assert.strictEqual(r.status, 409, 'demo khata already has more than 1 entry');
    assert.strictEqual(r.json.error, 'khata_full');
    bilingual(r.json);
  } finally { await c.close(); }
});

test('N4: STT cost comes from the clip size, not what its header claims', async () => {
  const fake = await fakeSarvam();
  const s = await start({ keys: { sarvam: 'fake-key' }, sarvamBase: fake.base, limits: { budgetInr: 0.05, aiIpShare: 1 } });
  try {
    await s.ready(K1);
    const lying = wav(20);
    lying.writeUInt32LE(32000 * 1000, 28);          // header claims a huge byte rate -> 0.02 s
    assert.strictEqual((await s.call('POST', '/api/stt?lang=hi', lying, K1, { 'Content-Type': 'audio/wav' })).status, 200);
    // 20 s of audio ≈ ₹0.17 > ₹0.05: now over budget
    assert.strictEqual((await s.call('POST', '/api/stt?lang=hi', wav(1), K1, { 'Content-Type': 'audio/wav' })).json.error, 'ai_budget_exceeded');
  } finally { await s.close(); await fake.close(); }
});

test('N5: IPv6 counted per /64; IPv4-mapped unwrapped', () => {
  assert.strictEqual(ipKey('2401:4900:1c2a:5b3e:aaaa:1:2:3'), ipKey('2401:4900:1c2a:5b3e::9'));
  assert.notStrictEqual(ipKey('2401:4900:1c2a:5b3e::9'), ipKey('2401:4900:1c2a:5b3f::9'));
  assert.strictEqual(ipKey('::ffff:10.0.0.1'), '10.0.0.1');
});

test('A3/N5: /api/debug/ip only with DEBUG_IP; hop count logged once, no addresses', async () => {
  const s = await start();
  try { assert.strictEqual((await s.call('GET', '/api/debug/ip', undefined, null)).status, 401); } finally { await s.close(); }
  const logs = [];
  const orig = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  const d = await start({ debugIp: true });
  try {
    const r = await d.call('GET', '/api/debug/ip', undefined, null, { 'X-Forwarded-For': '9.9.9.9, 8.8.8.8' });
    await d.call('GET', '/api/health', undefined, null);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(Object.keys(r.json).sort(), ['hops', 'ip']);
    const hop = logs.filter((l) => l.includes('[debug-ip]'));
    assert.strictEqual(hop.length, 1);
    assert.match(hop[0], /entries: 2$/);
    assert.doesNotMatch(logs.join('\n'), /9\.9\.9\.9|8\.8\.8\.8/);
  } finally { console.log = orig; await d.close(); }
});

test('A3: NEW_KHATA_PER_IP_PER_DAY defaults to 500', () => {
  assert.strictEqual(limitsFromEnv({}).newKhataPerIpPerDay, 500);
});

test('A1: CSP lets the service worker fetch Google Fonts and the browser reach Supabase Auth', async () => {
  const s = await start({ auth: createAuth({ url: 'https://abc.supabase.co', publishableKey: 'sb_publishable_x', google: 'on' }), supabaseUrl: 'https://abc.supabase.co' });
  try {
    const csp = (await s.call('GET', '/')).headers.get('content-security-policy');
    const connect = csp.split('; ').find((d) => d.startsWith('connect-src'));
    for (const o of ["'self'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://abc.supabase.co']) assert.ok(connect.includes(o), o);
  } finally { await s.close(); }
});

test('L4: /api/config has capability flags (caps) that name no provider', async () => {
  const s = await start({ keys: { sarvam: 'fake-key' } });
  try {
    const c = (await s.call('GET', '/api/config')).json;
    assert.deepStrictEqual(c.caps, { server_stt: true, server_tts: true, ai: true, regional_languages: true });
    assert.doesNotMatch(JSON.stringify(c.caps), /sarvam|wispr|anthropic/i);
    assert.strictEqual(c.ai_mode, 'assist');
    assert.strictEqual(c.ai_status, 'live');
    assert.strictEqual(c.auth, null, 'no sign-in configured');
  } finally { await s.close(); }
});
