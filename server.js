// Bol-Khata server: zero dependencies, plain Node.js.
// Starts and works with NO API keys (browser speech + built-in parser).
// Optional keys upgrade speech: WISPR_API_KEY, SARVAM_API_KEY, LLM_API_KEY / ANTHROPIC_API_KEY.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Parser = require('./public/parser.js');
const { seedDemo } = require('./seed.js');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const PUBLIC_DIR = path.join(__dirname, 'public');
const KEYS = {
  wispr: process.env.WISPR_API_KEY || '',
  sarvam: process.env.SARVAM_API_KEY || '',
  llm: process.env.LLM_API_KEY || '',
  anthropic: process.env.ANTHROPIC_API_KEY || ''
};
const LLM_BASE_URL = process.env.LLM_BASE_URL || 'https://api.openai.com/v1';
const LLM_MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5';
const SARVAM_STT_MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v4';
const SARVAM_TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';

fs.mkdirSync(AUDIO_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Storage: one JSON file, written atomically (tmp file + rename)
// ---------------------------------------------------------------------------
// One khata per browser: each visitor's app sends its own random id (X-Khata header) and gets a
// private copy of the shop, so on a shared live link nobody can see or wipe anyone else's data.
// Requests without the header use the single default khata (db.json).
const { AsyncLocalStorage } = require('node:async_hooks');
const KHATA_DIR = path.join(DATA_DIR, 'khata');
const MAX_IN_MEMORY = 300;
const als = new AsyncLocalStorage();
const slots = new Map();
const freshDb = () => process.env.SEED_DEMO === 'false'
  ? { shop: { name: 'Meri Dukaan', language: 'hi', upi_id: '' }, customers: [], entries: [] }
  : seedDemo();
function openSlot(key) {
  let s = slots.get(key);
  if (s) { slots.delete(key); slots.set(key, s); return s; }   // keep most recent last
  const file = key === 'default' ? DB_FILE : path.join(KHATA_DIR, key + '.json');
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { data = null; }
  s = { key, file, db: data && data.shop ? data : freshDb(), timer: null };
  slots.set(key, s);
  if (!data || !data.shop) writeSlot(s);
  while (slots.size > MAX_IN_MEMORY) {                           // drop the least recently used (already on disk)
    const [oldKey, old] = slots.entries().next().value;
    if (old.timer) { clearTimeout(old.timer); writeSlot(old); }
    slots.delete(oldKey);
  }
  return s;
}
function writeSlot(s) {
  s.timer = null;
  fs.mkdirSync(path.dirname(s.file), { recursive: true });
  const tmp = s.file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s.db, null, 1));
  fs.renameSync(tmp, s.file);
}
const S = () => als.getStore() || openSlot('default');
function loadDb() { slots.delete('default'); openSlot('default'); }
function saveDb() {
  const s = S();
  clearTimeout(s.timer);
  s.timer = setTimeout(() => writeSlot(s), 50);
}
const id = (p) => p + '_' + crypto.randomBytes(5).toString('hex');
// Indian shops close their day in IST, whatever timezone the server runs in
const IST_MS = 330 * 60000;
const dayKey = (iso) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(0, 10);
const today = () => dayKey(new Date().toISOString());

// balances are always computed from entries, so they can never drift
function customerView(c) {
  const mine = S().db.entries.filter((e) => e.customer_id === c.id && e.status !== 'deleted');
  let balance = 0, credits = 0, creditSum = 0, oldestOpen = null, lastAt = null;
  for (const e of mine.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (e.intent === 'credit') { balance += e.amount; credits++; creditSum += e.amount; if (!oldestOpen) oldestOpen = e.created_at; }
    if (e.intent === 'payment') { balance -= e.amount; if (balance <= 0) oldestOpen = null; }
    lastAt = e.created_at;
  }
  const ageDays = oldestOpen ? Math.floor((Date.now() - Date.parse(oldestOpen)) / 86400000) : 0;
  return {
    ...c, balance: Math.round(balance * 100) / 100, avg_credit: credits ? Math.round(creditSum / credits) : 0,
    credit_count: credits, overdue: balance > 0 && ageDays > 15, due_days: balance > 0 ? ageDays : 0, last_at: lastAt
  };
}
function stateView() {
  const customers = S().db.customers.map(customerView).sort((a, b) => b.balance - a.balance);
  const t = today();
  const todays = S().db.entries.filter((e) => e.status !== 'deleted' && dayKey(e.created_at) === t);
  const sum = (arr) => arr.reduce((s, e) => s + e.amount, 0);
  return {
    shop: S().db.shop,
    customers,
    entries: S().db.entries.filter((e) => e.status !== 'deleted').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60),
    today: {
      credit: sum(todays.filter((e) => e.intent === 'credit')),
      payment: sum(todays.filter((e) => e.intent === 'payment')),
      count: todays.length
    },
    total_due: customers.reduce((s, c) => s + Math.max(0, c.balance), 0)
  };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function send(res, status, body, headers) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, Object.assign({ 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(isBuf ? body : JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > (limit || 2e6)) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw Object.assign(new Error('bad json'), { status: 400 }); }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };
function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) {
      // single page app: unknown paths get the app shell
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => e2 ? send(res, 404, { error: 'not found' }) : res.writeHead(200, { 'Content-Type': MIME['.html'] }) || res.end(html));
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// ---------------------------------------------------------------------------
// Optional speech + AI providers (each one falls back cleanly)
// ---------------------------------------------------------------------------
const LANG_BCP = { hi: 'hi-IN', en: 'en-IN', mr: 'mr-IN', ta: 'ta-IN', bn: 'bn-IN', gu: 'gu-IN' };

async function sttWispr(wav, lang, names) {
  const body = {
    audio: wav.toString('base64'),
    language: lang === 'en' ? ['en'] : [lang, 'en'],
    context: { app: { name: 'Bol-Khata', type: 'other' }, dictionary_context: names.slice(0, 200) }
  };
  const r = await fetch('https://platform-api.wisprflow.ai/api/v1/dash/api', {
    method: 'POST', headers: { Authorization: 'Bearer ' + KEYS.wispr, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('wispr ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return { transcript: j.text || '', language: j.detected_language || lang, provider: 'wispr' };
}

async function sttSarvam(wav, lang, names) {
  // Hindi/English: keep the words as spoken. Other languages: translate to English
  // so the same ledger logic works for Tamil, Bengali, Marathi, Gujarati.
  const mode = lang === 'hi' || lang === 'en' ? 'transcribe' : 'translate';
  const attempt = async (withTerms) => {
    const fd = new FormData();
    fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    fd.append('model', SARVAM_STT_MODEL);
    fd.append('mode', mode);
    if (LANG_BCP[lang]) fd.append('language_code', LANG_BCP[lang]);
    if (withTerms && names.length) fd.append('keyterms', JSON.stringify(names.slice(0, 50).map((n) => n.slice(0, 60))));
    return fetch('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': KEYS.sarvam }, body: fd });
  };
  let r = await attempt(true);
  if (r.status === 400 || r.status === 422) r = await attempt(false);   // keyterms not accepted: retry plain
  if (!r.ok) throw new Error('sarvam ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return { transcript: j.transcript || '', language: j.language_code || lang, provider: 'sarvam', mode };
}

async function ttsSarvam(text, lang) {
  const r = await fetch('https://api.sarvam.ai/text-to-speech', {
    method: 'POST', headers: { 'api-subscription-key': KEYS.sarvam, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 2400), language_code: LANG_BCP[lang] || 'hi-IN', model: SARVAM_TTS_MODEL, pace: 1.05 })
  });
  if (!r.ok) throw new Error('sarvam tts ' + r.status);
  const j = await r.json();
  if (!j.audios || !j.audios[0]) throw new Error('sarvam tts: empty');
  return Buffer.from(j.audios[0], 'base64');
}

const LLM_INSTRUCTIONS = `You read one sentence spoken by an Indian kirana shop owner (Hindi, Hinglish, English or a translation) and return ONLY JSON:
{"intent":"credit|payment|balance_query|today_total|top_dues|reminder|add_phone|undo|summary|unknown","customer_name":string|null,"amount":number|null,"items":[{"name":string,"qty":number,"unit":string}],"phone":string|null}
Rules: "udhaar/likho/credit" = credit; "diye/jama/paid" = payment. Convert Indian number words: dedh sau=150, dhai sau=250, saadhe teen sau=350, paune paanch sau=475, sava do hazaar=2250. Quantities of goods are items, not the amount. "likh do" means "write it", not 2. Phone numbers are 10 digits; drop +91.`;

async function llmParse(text, customers) {
  const names = customers.map((c) => c.display_name + (c.aliases && c.aliases.length ? ' (' + c.aliases.join(', ') + ')' : '')).join('; ');
  const user = `Known customers: ${names || 'none'}\nSentence: ${text}`;
  let raw;
  if (KEYS.anthropic) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': KEYS.anthropic, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 300, system: LLM_INSTRUCTIONS, messages: [{ role: 'user', content: user }] })
    });
    if (!r.ok) throw new Error('anthropic ' + r.status);
    const j = await r.json();
    raw = (j.content || []).map((b) => b.text || '').join('');
  } else {
    const r = await fetch(LLM_BASE_URL.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + KEYS.llm, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LLM_MODEL, temperature: 0, messages: [{ role: 'system', content: LLM_INSTRUCTIONS }, { role: 'user', content: user }] })
    });
    if (!r.ok) throw new Error('llm ' + r.status);
    const j = await r.json();
    raw = j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
  }
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('llm: no json');
  return JSON.parse(m[0]);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
function findCustomer(cid) { return S().db.customers.find((c) => c.id === cid); }

async function handleApi(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (p === '/api/health') return send(res, 200, { ok: true });

  if (p === '/api/config' && m === 'GET') {
    return send(res, 200, {
      stt: KEYS.wispr ? 'wispr' : KEYS.sarvam ? 'sarvam' : 'browser',
      tts: KEYS.sarvam ? 'sarvam' : 'browser',
      llm: !!(KEYS.llm || KEYS.anthropic),
      keys: { wispr: !!KEYS.wispr, sarvam: !!KEYS.sarvam, llm: !!(KEYS.llm || KEYS.anthropic) }
    });
  }

  if (p === '/api/state' && m === 'GET') return send(res, 200, stateView());

  if (p === '/api/shop' && m === 'POST') {
    const b = await readJson(req);
    for (const k of ['name', 'language', 'upi_id', 'owner_name']) if (typeof b[k] === 'string') S().db.shop[k] = b[k].trim().slice(0, 80);
    saveDb();
    return send(res, 200, stateView());
  }

  // first-run setup / "start afresh": an empty khata, or the demo shop
  if (p === '/api/reset' && m === 'POST') {
    const b = await readJson(req);
    if (b.confirm !== 'yes') return send(res, 400, { error: 'confirm required' });
    const shop = { name: String(b.name || '').trim().slice(0, 80) || 'Meri Dukaan', language: String(b.language || 'hi').slice(0, 5), upi_id: String(b.upi_id || '').trim().slice(0, 80), owner_name: '' };
    S().db = b.demo ? seedDemo() : { shop, customers: [], entries: [] };
    if (b.demo) { S().db.shop.language = shop.language; }
    saveDb();
    return send(res, 200, stateView());
  }

  if (p === '/api/customers' && m === 'POST') {
    const b = await readJson(req);
    const name = String(b.display_name || '').trim();
    if (!name) return send(res, 400, { error: 'name required' });
    let phone = null;
    if (b.phone) {
      const v = Parser.validatePhone(b.phone);
      if (!v.ok) return send(res, 400, { error: 'bad phone', message: v.message });
      phone = v.phone;
    }
    const c = {
      id: id('c'), display_name: name.slice(0, 60), english_name: String(b.english_name || Parser.transliterate(name)).slice(0, 60),
      aliases: Array.isArray(b.aliases) ? b.aliases.slice(0, 10) : [], phone, phone_source: phone ? (b.phone_source || 'keypad') : null,
      language: b.language || S().db.shop.language || 'hi', receipts_on: false, created_at: new Date().toISOString()
    };
    S().db.customers.push(c); saveDb();
    return send(res, 201, { customer: customerView(c), state: stateView() });
  }

  let mm = p.match(/^\/api\/customers\/([\w-]+)$/);
  if (mm && m === 'GET') {
    // the full khata of one customer: every entry, oldest first, with running balance
    const c = findCustomer(mm[1]);
    if (!c) return send(res, 404, { error: 'customer not found' });
    const list = S().db.entries.filter((e) => e.customer_id === c.id && e.status !== 'deleted').sort((a, b) => a.created_at.localeCompare(b.created_at));
    let bal = 0, credit = 0, paid = 0;
    const rows = list.map((e) => {
      if (e.intent === 'credit') { bal += e.amount; credit += e.amount; } else { bal -= e.amount; paid += e.amount; }
      return Object.assign({}, e, { balance_after: Math.round(bal * 100) / 100 });
    });
    return send(res, 200, { customer: customerView(c), entries: rows, totals: { credit, paid, balance: Math.round(bal * 100) / 100 } });
  }
  if (mm && m === 'PATCH') {
    const c = findCustomer(mm[1]);
    if (!c) return send(res, 404, { error: 'customer not found' });
    const b = await readJson(req);
    if (b.phone !== undefined) {
      if (b.phone === null || b.phone === '') { c.phone = null; c.phone_source = null; }
      else {
        const v = Parser.validatePhone(b.phone);
        if (!v.ok) return send(res, 400, { error: 'bad phone', message: v.message });
        const dupe = S().db.customers.find((o) => o.id !== c.id && o.phone === v.phone);
        if (dupe && !b.force) return send(res, 409, { error: 'duplicate phone', duplicate: { id: dupe.id, name: dupe.display_name } });
        c.phone = v.phone; c.phone_source = b.phone_source || 'keypad';
      }
    }
    if (typeof b.add_alias === 'string' && b.add_alias.trim()) {
      const a = b.add_alias.trim().slice(0, 40);
      if (!c.aliases.some((x) => Parser.canonical(x) === Parser.canonical(a))) c.aliases.push(a);
    }
    for (const k of ['display_name', 'language']) if (typeof b[k] === 'string' && b[k].trim()) c[k] = b[k].trim().slice(0, 60);
    if (typeof b.receipts_on === 'boolean') c.receipts_on = b.receipts_on;
    saveDb();
    return send(res, 200, { customer: customerView(c), state: stateView() });
  }

  // merge: move all entries of `from` into `into` (same person saved twice)
  mm = p.match(/^\/api\/customers\/([\w-]+)\/merge$/);
  if (mm && m === 'POST') {
    const into = findCustomer(mm[1]);
    const b = await readJson(req);
    const from = findCustomer(b.from_id);
    if (!into || !from || into.id === from.id) return send(res, 400, { error: 'bad merge' });
    for (const e of S().db.entries) if (e.customer_id === from.id) e.customer_id = into.id;
    into.aliases = Array.from(new Set(into.aliases.concat(from.aliases, [from.display_name])));
    if (!into.phone && from.phone) { into.phone = from.phone; into.phone_source = from.phone_source; }
    S().db.customers = S().db.customers.filter((c) => c.id !== from.id);
    saveDb();
    return send(res, 200, { customer: customerView(into), state: stateView() });
  }

  if (p === '/api/entries' && m === 'POST') {
    const b = await readJson(req);
    // offline replays send the same client_id again: never double-count
    if (b.client_id) {
      const existing = S().db.entries.find((e) => e.client_id === b.client_id);
      if (existing) return send(res, 200, { entry: existing, state: stateView(), duplicate: true });
    }
    const c = findCustomer(b.customer_id);
    if (!c) return send(res, 400, { error: 'customer not found' });
    if (!['credit', 'payment'].includes(b.intent)) return send(res, 400, { error: 'intent must be credit or payment' });
    const amount = Number(b.amount);
    if (!isFinite(amount) || amount <= 0 || amount > 10000000) return send(res, 400, { error: 'bad amount' });
    const e = {
      id: id('e'), client_id: b.client_id || null, customer_id: c.id, intent: b.intent, amount: Math.round(amount * 100) / 100,
      items: Array.isArray(b.items) ? b.items.slice(0, 20) : [], transcript: String(b.transcript || '').slice(0, 500), note: String(b.note || '').slice(0, 200),
      audio_id: b.audio_id || null, confidence: Number(b.confidence) || null, status: b.status === 'needs_check' ? 'needs_check' : 'saved',
      created_at: b.created_at && !isNaN(Date.parse(b.created_at)) ? new Date(b.created_at).toISOString() : new Date().toISOString()
    };
    S().db.entries.push(e); saveDb();
    return send(res, 201, { entry: e, customer: customerView(c), state: stateView() });
  }

  mm = p.match(/^\/api\/entries\/([\w-]+)$/);
  if (mm && (m === 'DELETE' || m === 'PATCH')) {
    const e = S().db.entries.find((x) => x.id === mm[1]);
    if (!e) return send(res, 404, { error: 'entry not found' });
    if (m === 'DELETE') e.status = 'deleted';
    else {
      const b = await readJson(req);
      if (b.amount !== undefined) { const a = Number(b.amount); if (a > 0) e.amount = a; }
      if (b.status === 'saved') e.status = 'saved';
    }
    saveDb();
    return send(res, 200, { entry: e, state: stateView() });
  }

  if (p === '/api/audio' && m === 'POST') {
    const buf = await readBody(req, 5e6);
    if (!buf.length) return send(res, 400, { error: 'empty audio' });
    const aid = id('a');
    const ext = (req.headers['content-type'] || '').includes('wav') ? '.wav' : '.webm';
    fs.writeFileSync(path.join(AUDIO_DIR, aid + ext), buf);
    return send(res, 201, { audio_id: aid + ext });
  }

  if (p === '/api/stt' && m === 'POST') {
    if (!KEYS.wispr && !KEYS.sarvam) return send(res, 501, { error: 'key not set', message: 'No WISPR_API_KEY or SARVAM_API_KEY: the app uses the browser speech engine instead.' });
    const wav = await readBody(req, 8e6);
    const lang = (url.searchParams.get('lang') || S().db.shop.language || 'hi').slice(0, 2);
    const names = S().db.customers.flatMap((c) => [c.display_name, c.english_name].concat(c.aliases || [])).filter(Boolean);
    const providers = [];
    if (KEYS.wispr && (lang === 'hi' || lang === 'en')) providers.push(sttWispr);
    if (KEYS.sarvam) providers.push(sttSarvam);
    if (KEYS.wispr && !providers.includes(sttWispr)) providers.push(sttWispr);
    let lastErr;
    for (const fn of providers) {
      try { return send(res, 200, await fn(wav, lang, names)); }
      catch (err) { lastErr = err; console.warn('[stt]', err.message); }
    }
    return send(res, 502, { error: 'stt failed', message: lastErr ? lastErr.message : 'unknown' });
  }

  if (p === '/api/tts' && m === 'POST') {
    if (!KEYS.sarvam) return send(res, 501, { error: 'key not set' });
    const b = await readJson(req);
    try {
      const audio = await ttsSarvam(String(b.text || ''), (b.lang || S().db.shop.language || 'hi').slice(0, 2));
      return send(res, 200, audio, { 'Content-Type': 'audio/wav' });
    } catch (err) { console.warn('[tts]', err.message); return send(res, 502, { error: 'tts failed' }); }
  }

  if (p === '/api/parse' && m === 'POST') {
    if (!KEYS.llm && !KEYS.anthropic) return send(res, 501, { error: 'key not set' });
    const b = await readJson(req);
    try { return send(res, 200, { result: await llmParse(String(b.text || ''), S().db.customers) }); }
    catch (err) { console.warn('[llm]', err.message); return send(res, 502, { error: 'llm failed' }); }
  }

  return send(res, 404, { error: 'unknown api route' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const k = String(req.headers['x-khata'] || '');
      const slot = /^[a-z0-9]{16,40}$/.test(k) ? openSlot(k) : openSlot('default');
      return await als.run(slot, () => handleApi(req, res, url));
    }
    const am = url.pathname.match(/^\/audio\/(a_[a-f0-9]+\.(webm|wav))$/);
    if (am) {
      const f = path.join(AUDIO_DIR, am[1]);
      if (!fs.existsSync(f)) return send(res, 404, { error: 'no audio' });
      res.writeHead(200, { 'Content-Type': am[2] === 'wav' ? 'audio/wav' : 'audio/webm' });
      return fs.createReadStream(f).pipe(res);
    }
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.message || 'server error' });
  }
});

if (require.main === module) {
  loadDb();
  server.listen(PORT, () => {
    const mode = KEYS.wispr ? 'Wispr Flow API' : KEYS.sarvam ? 'Sarvam AI' : 'browser speech (no keys needed)';
    console.log(`Bol-Khata running on http://localhost:${PORT}  |  speech: ${mode}  |  AI parser: ${KEYS.llm || KEYS.anthropic ? 'on' : 'built-in rules'}`);
  });
}
module.exports = { server, loadDb, _db: () => S().db };
