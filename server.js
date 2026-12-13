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
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const PUBLIC_DIR = path.join(__dirname, 'public');
// a fingerprint of the app's files: open pages compare it and reload themselves after a deploy
const BUILD = crypto.createHash('sha1').update(['index.html', 'app.js', 'parser.js', 'styles.css', 'sw.js'].map((f) => { try { return fs.readFileSync(path.join(PUBLIC_DIR, f)); } catch (e) { return ''; } }).join('|')).digest('hex').slice(0, 12);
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
const SARVAM_BASE = 'https://api.sarvam.ai';
const { createLimiter, createBudget, estimateCost, clientIp, limitsFromEnv } = require('./server/limits.js');
const Audio = require('./server/audio.js');
const V = require('./server/validate.js');
const AI = require('./server/ai.js');
const Auth = require('./auth.js');
const Stock = require('./stock.js');
const Assistant = require('./server/assistant.js');
const Tools = require('./server/assistant-tools.js');
const { Readable } = require('stream');
const aiProviderOf = (k) => (k.anthropic ? 'anthropic' : k.llm ? 'llm' : k.sarvam ? 'sarvam' : null);

// ---------------------------------------------------------------------------
// Storage (ADR docs/decisions/001-storage.md): one document per khata, kept by storage.js
// (json files by default, Supabase Postgres in Mumbai with STORAGE=supabase).
// ---------------------------------------------------------------------------
// One khata per browser: each visitor's app sends its own random id (X-Khata header) and gets a
// private copy of the shop, so on a shared live link nobody can see or wipe anyone else's data.
// Requests without the header use the single default khata.
// A khata is created only on its first save: visitors who only look (or bots) never create one.
// Every change is awaited (commit) before the route answers, so "saved" means "in the database".
const { AsyncLocalStorage } = require('node:async_hooks');
const { createStorage, StorageError, configFromEnv } = require('./storage.js');
const MAX_IN_MEMORY = 300;
const HEALTH_CACHE_MS = 20000;
const HEALTH_WAIT_MS = 2500;   // Docker's healthcheck gives up after 3 s
const als = new AsyncLocalStorage();
const freshDb = () => process.env.SEED_DEMO === 'false'
  ? { shop: { name: 'Meri Dukaan', language: 'hi', upi_id: '' }, customers: [], entries: [] }
  : seedDemo();
const S = () => als.getStore();

// Conflict merge (ADR §3): union of customers and entries by id, local copy wins; shop from local.
// It must never bring back what someone removed (money reappearing breaks invariant 2):
// - `gen` changes on every reset ("start afresh"): different gens are different khatas, the newer
//   one wins outright, no union (the caller refuses a stale write against a newer remote gen);
// - customers merged away are tombstoned (`deleted_customer_ids`, `merged_into`) and stay gone,
//   their entries follow them to the customer they were merged into;
// - an entry deleted (undone) on either side stays deleted.
const TOMBSTONES_MAX = 2000;
function mergeDocs(remote, local) {
  const gr = Number(remote.gen) || 0, gl = Number(local.gen) || 0;
  if (gr !== gl) return gr > gl ? remote : local;
  const gone = new Set([].concat(remote.deleted_customer_ids || [], local.deleted_customer_ids || []));
  const mergedInto = Object.assign({}, remote.merged_into, local.merged_into);
  const target = (cid) => { let c = cid; for (let i = 0; i < 20 && mergedInto[c]; i++) c = mergedInto[c]; return c; };
  const remoteEntries = new Map((remote.entries || []).map((e) => [e.id, e]));
  const localIds = new Set(local.entries.map((e) => e.id));
  const entries = local.entries.map((e) => {
    const r = remoteEntries.get(e.id);
    return r && r.status === 'deleted' && e.status !== 'deleted' ? Object.assign({}, e, { status: 'deleted' }) : e;
  }).concat((remote.entries || []).filter((e) => !localIds.has(e.id)))
    .map((e) => (gone.has(e.customer_id) && target(e.customer_id) !== e.customer_id ? Object.assign({}, e, { customer_id: target(e.customer_id) }) : e));
  const localCust = new Set(local.customers.map((c) => c.id));
  const customers = local.customers.concat((remote.customers || []).filter((c) => !localCust.has(c.id))).filter((c) => !gone.has(c.id));
  const out = Object.assign({}, remote, local, { shop: local.shop, customers, entries });
  if (gone.size) { out.deleted_customer_ids = [...gone].slice(-TOMBSTONES_MAX); out.merged_into = mergedInto; }
  return out;
}

// Serialised per khata through slot.chain. On failure the slot is dropped from memory so the
// half-applied change is forgotten and the next request re-reads the truth from storage.
function commitSlot(slot) {
  const { storage, slots } = slot.app;
  slot.pending++;
  const run = slot.chain.then(async () => {
    if (slot.dead) throw new StorageError('unavailable', `khata ${slot.key}: dropped after a failed save`);
    try {
      let r;
      try {
        r = await storage.saveKhata(slot.key, structuredClone(slot.db), { version: slot.version });
      } catch (e) {
        if (!(e instanceof StorageError && e.code === 'conflict')) throw e;
        const remote = await storage.loadKhata(slot.key);
        // khata was reset elsewhere after this copy was loaded: this write belongs to the old khata.
        // Refuse it (503 -> the phone retries against the fresh khata) instead of merging old money in.
        if (remote && (Number(remote.data.gen) || 0) > (Number(slot.db.gen) || 0)) {
          throw new StorageError('unavailable', `khata ${slot.key}: reset elsewhere, write refused`);
        }
        if (remote) slot.db = mergeDocs(remote.data, slot.db);
        r = await storage.saveKhata(slot.key, structuredClone(slot.db), { version: remote ? remote.version : 0 });
      }
      slot.version = r.version;
    } catch (e) {
      slot.dead = true;
      if (slots.get(slot.key) === slot) slots.delete(slot.key);
      if (e instanceof StorageError) throw e;
      throw new StorageError('unavailable', `khata ${slot.key}: save failed`);
    }
  });
  slot.chain = run.catch(() => {});
  return run.finally(() => { slot.pending--; });
}
const commit = () => commitSlot(S());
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
const FULL_ENTRIES = 60;      // newest entries sent with every field (the home list, cards, undo)
const STATE_DAYS = 90;        // GET /api/state carries this much history; older months via /api/entries?month=
const slimEntry = (e) => ({ id: e.id, customer_id: e.customer_id, intent: e.intent, amount: e.amount, items: e.items || [], audio_id: e.audio_id || null, status: e.status, created_at: e.created_at });
const liveEntries = () => S().db.entries.filter((e) => e.status !== 'deleted').sort((a, b) => b.created_at.localeCompare(a.created_at));
// full: GET /api/state and sign-in -> the last 90 days (newest 60 in full, older slim).
// otherwise (the answer to every save) -> the newest 60 only, marked entries_partial: the phone keeps
// the older entries it already has. Keeps each save's answer small however old the khata is.
function stateView(opts) {
  const full = !!(opts && opts.full);
  const customers = S().db.customers.map(customerView).sort((a, b) => b.balance - a.balance);
  const t = today();
  const live = liveEntries();
  const todays = live.filter((e) => dayKey(e.created_at) === t);
  const sum = (arr) => arr.reduce((s, e) => s + e.amount, 0);
  const out = {
    shop: S().db.shop,
    customers,
    entries: null,
    today: {
      credit: sum(todays.filter((e) => e.intent === 'credit')),
      payment: sum(todays.filter((e) => e.intent === 'payment')),
      count: todays.length
    },
    total_due: customers.reduce((s, c) => s + Math.max(0, c.balance), 0),
    gen: Number(S().db.gen) || 0
  };
  if (full) {
    const from = dayKey(new Date(Date.now() - STATE_DAYS * 86400000).toISOString());
    const recent = live.filter((e) => dayKey(e.created_at) >= from);
    out.entries = recent.map((e, i) => (i < FULL_ENTRIES ? e : slimEntry(e)));
    out.entries_from = from;
    out.has_older = recent.length < live.length;
  } else {
    out.entries = live.slice(0, FULL_ENTRIES);
    out.entries_partial = true;
  }
  return out;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function send(res, status, body, headers) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, Object.assign({ 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(isBuf ? body : JSON.stringify(body));
}
// JSON error with a friendly message in both languages (message = both, for older clients' toasts)
const MSG = {
  storage_unavailable: ['खाता अभी सेव नहीं हो पाया। एंट्री फ़ोन पर रखी है, थोड़ी देर में अपने आप भेज देंगे।', 'Could not save right now. The entry is kept on this phone and will be sent again shortly.'],
  bad_amount: ['रकम सही नहीं है। 1 से 1,00,00,000 के बीच लिखें।', 'That amount is not valid. Use 1 to 1,00,00,000.'],
  not_found: ['यह चीज़ नहीं मिली।', 'Not found.'],
  too_large: ['भेजा गया डेटा बहुत बड़ा है।', 'The data sent is too large.'],
  bad_request: ['यह बात समझ नहीं आई।', 'That request could not be understood.'],
  khata_required: ['इस फ़ोन का खाता नहीं मिला। ऐप दोबारा खोलें।', 'This phone\'s khata was not found. Please reopen the app.'],
  not_json: ['डेटा गलत रूप में आया। ऐप दोबारा खोलें।', 'The data came in the wrong format. Please reopen the app.'],
  rate_limited: ['अभी बहुत सारी आवाज़ भेजी गई। थोड़ी देर फ़ोन की अपनी आवाज़-पहचान चलेगी, खाता चलता रहेगा।', 'Too many voice requests just now. The phone\'s own speech recognition will be used for a little while; the khata keeps working.'],
  too_many_new_khatas: ['आज इस नेटवर्क से बहुत नए खाते बने। कल दोबारा कोशिश करें।', 'Too many new khatas from this network today. Please try again tomorrow.'],
  ai_budget_exceeded: ['आज की AI सीमा पूरी हो गई। अभी फ़ोन की अपनी आवाज़-पहचान और ऐप के नियम चल रहे हैं, खाता पूरा चलता है।', 'Today\'s AI limit is used up. The phone\'s own speech and the app\'s built-in rules are in use; the khata works fully.'],
  key_not_set: ['यह सुविधा अभी चालू नहीं है। फ़ोन की अपनी आवाज़-पहचान चलेगी।', 'This feature is not switched on. The phone\'s own speech will be used.'],
  ai_failed: ['AI से जवाब नहीं आया। ऐप के अपने नियम से समझा गया।', 'The AI did not answer. The app\'s built-in rules were used.'],
  bad_audio: ['यह आवाज़ की फ़ाइल नहीं लगती।', 'That does not look like an audio recording.'],
  audio_too_long: ['रिकॉर्डिंग बहुत लंबी है। छोटा बोलें।', 'The recording is too long. Please speak a shorter sentence.'],
  disk_full: ['आवाज़ अभी सेव नहीं हो सकती। एंट्री फिर भी सेव होगी।', 'The voice clip cannot be kept right now. The entry is still saved.'],
  khata_not_saved: ['पहले दुकान शुरू करें (नाम सेव करें)। तब तक फ़ोन की अपनी आवाज़-पहचान चलेगी।', 'Please set up the shop first (save its name). Until then the phone\'s own speech recognition is used.'],
  khata_full: ['इस खाते में बहुत ज़्यादा एंट्री हो गई हैं। मदद के लिए हमसे संपर्क करें।', 'This khata has too many entries. Please contact us for help.'],
  stt_failed: ['आवाज़ समझ नहीं आई। दोबारा बोलिए।', 'Could not hear that. Please say it again.'],
  empty_audio: ['कोई आवाज़ नहीं मिली। दोबारा बोलिए।', 'No sound was recorded. Please say it again.'],
  server_error: ['कुछ गड़बड़ हो गई। दोबारा कोशिश करें।', 'Something went wrong. Please try again.']
};
for (const [k, v] of Object.entries(Auth.AUTH_MESSAGES)) if (!MSG[k]) MSG[k] = v;
function fail(res, status, error, extra, headers) {
  const [hi, en] = MSG[error] || MSG.server_error;
  send(res, status, Object.assign({ error, message: hi + ' / ' + en, message_hi: hi, message_en: en }, extra || {}), headers);
}
// Body size per route (audit M6): small for data and AI routes; audio has its own cap.
const BODY = { data: 16 * 1024, ai: 4 * 1024, audio: Audio.MAX_BYTES };
function readBody(req, limit) {
  limit = limit || BODY.data;
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error('too large'), { status: 413, code: 'too_large' });
    // an honest sender says the size up front: refuse before reading anything
    // (the rest is read and thrown away so the sender sees the answer, not a reset connection)
    if (Number(req.headers['content-length']) > limit) { req.resume(); return reject(tooLarge()); }
    const chunks = []; let size = 0, over = false;
    // over the limit: stop keeping the bytes and let the caller answer 413; the connection is closed
    // only after that answer is sent (destroying here would drop the answer too)
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; reject(tooLarge()); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let j;
  try { j = JSON.parse(buf.toString('utf8')); } catch (e) { throw Object.assign(new Error('bad json'), { status: 400, code: 'bad_request' }); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw Object.assign(new Error('bad json'), { status: 400, code: 'bad_request' });
  return j;
}
const isJson = (req) => /^application\/json\b/i.test(String(req.headers['content-type'] || ''));

// Security headers on every answer (audit M3). Fonts come from Google for now (L8: self-host later);
// every speech/AI provider is called by the server, so the page itself only talks to 'self'.
// connect-src: the service worker fetches the Google Fonts CSS/files for its cache; Supabase Auth
// (sign-in, token refresh) is called by the browser when SUPABASE_URL is set.
function cspFor(supabaseUrl) {
  let sb = '';
  try { if (supabaseUrl) sb = ' ' + new URL(supabaseUrl).origin; } catch (e) { sb = ''; }
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob:", "media-src 'self' blob: data:",
    "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com" + sb, "worker-src 'self'", "manifest-src 'self'", "object-src 'none'",
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"
  ].join('; ');
}
function securityHeaders(res, production, csp) {
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };
function serveStatic(req, res, rawPath) {
  let urlPath;
  try { urlPath = decodeURIComponent(rawPath); } catch (e) { return fail(res, 400, 'bad_request'); }
  if (urlPath.includes('\0')) return fail(res, 400, 'bad_request');
  // the privacy notice has its own page (Google's consent screen links to /privacy)
  const rel = urlPath === '/' ? '/index.html' : /^\/privacy\/?$/.test(urlPath) ? '/privacy.html' : urlPath;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, 'not_found');
  fs.readFile(file, (err, data) => {
    if (err) {
      // a missing file (has an extension) is a 404; any other path is a page of the app: send the shell
      if (path.extname(file)) return fail(res, 404, 'not_found');
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) return fail(res, 404, 'not_found');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(html);
      });
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// Logs carry the route, a status or error name and a short hash of the khata: never keys, phone
// numbers, provider error bodies or khata contents (audit L3).
const khataTag = (k) => (k ? crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 8) : '-');
function logFail(route, err) {
  const slot = S();
  console.warn(`[${route}]`, (err && (err.status || err.code || err.name)) || 'error', 'khata=' + khataTag(slot && slot.key));
}
// a provider error that says only which provider and the HTTP status
const providerError = (name, status) => Object.assign(new Error(name + ' ' + status), { status });

// ---------------------------------------------------------------------------
// Optional speech + AI providers (each one falls back cleanly)
// ---------------------------------------------------------------------------
const LANG_BCP = { hi: 'hi-IN', en: 'en-IN', mr: 'mr-IN', ta: 'ta-IN', bn: 'bn-IN', gu: 'gu-IN' };
// keys, AI provider and Sarvam address of the app serving this request (tests inject fakes)
const A = () => S().app;
const PROVIDER_MS = 12000;

async function sttWispr(wav, lang, names) {
  const body = {
    audio: wav.toString('base64'),
    language: lang === 'en' ? ['en'] : [lang, 'en'],
    context: { app: { name: 'Bol-Khata', type: 'other' }, dictionary_context: names.slice(0, 100).map((n) => n.slice(0, 40)) }
  };
  const r = await fetch('https://platform-api.wisprflow.ai/api/v1/dash/api', {
    method: 'POST', headers: { Authorization: 'Bearer ' + A().keys.wispr, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(PROVIDER_MS)
  });
  if (!r.ok) throw providerError('wispr', r.status);
  const j = await r.json();
  return { transcript: j.text || '', language: j.detected_language || lang, provider: 'wispr' };
}

// Sarvam Saaras v4 through server/ai.js: the shop's own customer names go along as keyterms
async function sttSarvam(wav, lang) {
  const db = S().db;
  return AI.transcribe(wav, { lang, customers: db.customers, entries: db.entries }, { key: A().keys.sarvam, base: A().sarvamBase, sttMs: PROVIDER_MS });
}

const TTS_MAX_CHARS = 300;   // a spoken confirmation is one or two short sentences (audit C1)
async function ttsSarvam(text, lang) {
  const r = await fetch(A().sarvamBase + '/text-to-speech', {
    method: 'POST', headers: { 'api-subscription-key': A().keys.sarvam, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, TTS_MAX_CHARS), language_code: LANG_BCP[lang] || 'hi-IN', model: SARVAM_TTS_MODEL, pace: 1.05 }),
    signal: AbortSignal.timeout(PROVIDER_MS)
  });
  if (!r.ok) throw providerError('sarvam tts', r.status);
  const j = await r.json();
  if (!j.audios || !j.audios[0]) throw new Error('sarvam tts: empty');
  return Buffer.from(j.audios[0], 'base64');
}

// The AI reads the whole sentence (any Indian language) and lists every money movement in it.
// The app checks its answer against what was actually said before anything is saved.
const SARVAM_LLM_MODEL = process.env.SARVAM_LLM_MODEL || 'sarvam-105b';
const AI_PROVIDER = aiProviderOf(KEYS);
const LLM_INSTRUCTIONS = `You turn ONE sentence spoken by an Indian kirana (grocery) shop owner into JSON for his credit ledger (khata).
The sentence can be Hindi, Hinglish, English, Marathi, Tamil, Bengali or Gujarati, in any script, and is a speech transcript that may contain small errors.
Return ONLY this JSON, nothing else:
{"intent":"entries|balance_query|today_total|top_dues|reminder|add_phone|undo|summary|set_language|set_shop_name|help|question|unknown","customer_name":string|null,"entries":[{"customer_name":string|null,"type":"credit|payment|cash_for_goods","amount":number,"items":[{"name":string,"qty":number|null,"unit":string|null}]}],"phone":string|null,"language":"hi|en|mr|ta|bn|gu"|null,"shop_name":string|null}

Entry types:
- credit: the customer now owes this much MORE (udhaar, "likh do", "khate mein", owes, on credit, the unpaid rest of a purchase).
- payment: money the customer paid back towards what he already owed (diye, jama, wapas, paid, gave, returned, cleared).
- cash_for_goods: cash paid on the spot for goods bought in this same sentence. It does not touch the ledger.

Rules:
1. Goods bought and partly paid: total 800, paid 300 -> cash_for_goods 300 + credit 500 (the rest). If the sentence says the remaining / rest / "more" / "udhaar hue" / "baaki rahe" is owed, the paid part is cash_for_goods.
2. "X ne 200 diye aur 200 udhaar" in one sentence means one purchase of 400: cash_for_goods 200 + credit 200. Only when the money is said to be for OLD dues ("purane hisaab ke", "jama kiye", "chukaye", "wapas kiye") or a separate later step ("uske baad", "phir") is it payment + credit.
3. Amounts are rupees. Quantities of goods (2 kilo, 1 packet, 200 gram) are items, never amounts. "likh do" means "write it down", not 2.
4. Indian number words: dedh sau 150, dhai sau 250, saadhe teen sau 350, paune paanch sau 475, sava do hazaar 2250.
5. If the person is in the known customers list, copy that name exactly. Otherwise write the name as spoken. Pronouns (usne, unhone, jiske, he, she, her) mean the person already named. Never invent a name; use null if nobody is named.
6. Never invent an amount. The only amount you may calculate is the unpaid rest of a purchase (total minus paid).
7. Use "entries" only when money or goods on credit change hands. "kitna baaki" / balance question -> balance_query; "yaad dilao" / remind -> reminder; aaj ka hisaab -> today_total; sabse zyada baaki -> top_dues.
8. Asking the app to speak another language -> set_language with its code. Renaming the shop -> set_shop_name with shop_name. "madad" / how to use -> help. Any other question about the khata (this week, yesterday, last payment, who has not paid for long, a phone number...) -> question.

Examples:
"Khushi paid me 500 rupees and owes 500 more" -> {"intent":"entries","customer_name":"Khushi","entries":[{"customer_name":"Khushi","type":"cash_for_goods","amount":500,"items":[]},{"customer_name":"Khushi","type":"credit","amount":500,"items":[]}],"phone":null}
"राकेश शर्मा ने 300 दिए, 500 उधार" -> cash_for_goods 300 + credit 500
"Verma ji ne purane hisaab ke 500 diye aur 200 udhaar" -> payment 500 + credit 200
"Pinky ne 2 kilo cheeni li, 90 rupaye udhaar" -> credit 90 with items [{"name":"cheeni","qty":2,"unit":"kilo"}]
"Verma ji ne poora hisaab clear kar diya" -> {"intent":"entries","entries":[],"customer_name":"Verma ji"} (full payment without an amount: leave entries empty)`;

async function postJson(url, headers, body, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 9000);
  try {
    const r = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body), signal: ctrl.signal });
    const text = await r.text();
    if (!r.ok) throw providerError('ai', r.status);
    try { return JSON.parse(text); } catch (e) { throw providerError('ai', 'bad_json'); }
  } finally { clearTimeout(timer); }
}

async function aiChat(system, user, opts) {
  opts = opts || {};
  const keys = A().keys, provider = A().aiProvider;
  if (provider === 'anthropic') {
    const j = await postJson('https://api.anthropic.com/v1/messages', { 'x-api-key': keys.anthropic, 'anthropic-version': '2023-06-01' },
      { model: ANTHROPIC_MODEL, max_tokens: opts.maxTokens || 500, system, messages: [{ role: 'user', content: user }] });
    return (j.content || []).map((b) => b.text || '').join('');
  }
  if (provider === 'llm') {
    const j = await postJson(LLM_BASE_URL.replace(/\/$/, '') + '/chat/completions', { Authorization: 'Bearer ' + keys.llm },
      { model: LLM_MODEL, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
    return j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
  }
  const body = { model: SARVAM_LLM_MODEL, temperature: 0, max_tokens: opts.maxTokens || 600, reasoning_effort: null,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  if (opts.json) body.response_format = { type: 'json_object' };
  let j;
  const url = A().sarvamBase + '/v1/chat/completions';
  try { j = await postJson(url, { 'api-subscription-key': keys.sarvam }, body); }
  catch (e) {
    if (!(opts.json && (e.status === 400 || e.status === 422))) throw e;
    delete body.response_format;
    j = await postJson(url, { 'api-subscription-key': keys.sarvam }, body);
  }
  return String(j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content || '' : '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

// "Ask your khata": the owner's question is answered from the shop's own numbers, nothing else
const ASK_INSTRUCTIONS = `You answer a kirana shop owner's question about his own credit ledger (khata).
Use ONLY the JSON data you are given. Never invent a number, a name or a date. If the data cannot answer the question, say so in one short sentence and suggest something he can ask instead.
Reply in at most two short sentences, spoken style, no lists, no markdown, no follow-up questions. Write amounts like ₹1,270 and dates like 19 Nov (or today / yesterday). "balance" is what the customer still owes; a negative balance is an advance.
Reply language: LANG.`;
function khataFacts() {
  const db = S().db;
  const live = db.entries.filter((e) => e.status !== 'deleted');
  const now = Date.now(), dayMs = 86400000, todayKey = today();
  const sum = (list, intent) => list.filter((e) => e.intent === intent).reduce((a, e) => a + e.amount, 0);
  const since = (days) => live.filter((e) => now - Date.parse(e.created_at) < days * dayMs);
  const yKey = dayKey(new Date(now - dayMs).toISOString());
  const period = (list) => ({ credit_given: sum(list, 'credit'), payments_received: sum(list, 'payment'), entries: list.length });
  const customers = db.customers.slice(0, 200).map((c) => {
    const mine = live.filter((e) => e.customer_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
    // a cash sale (paid on the spot) never changes what is owed
    const bal = mine.reduce((a, e) => a + (e.intent === 'payment' ? -e.amount : e.intent === 'credit' ? e.amount : 0), 0);
    const lastPay = mine.filter((e) => e.intent === 'payment').pop(), lastCredit = mine.filter((e) => e.intent === 'credit').pop();
    return { name: String(c.display_name).slice(0, 40), also_called: (c.aliases || []).slice(0, 3), balance: bal, has_phone: !!c.phone,
      last_payment: lastPay ? { date: dayKey(lastPay.created_at), amount: lastPay.amount } : null,
      last_credit: lastCredit ? { date: dayKey(lastCredit.created_at), amount: lastCredit.amount } : null,
      days_since_last_payment: lastPay ? Math.floor((now - Date.parse(lastPay.created_at)) / dayMs) : null };
  });
  const facts = {
    shop: db.shop.name, today: todayKey,
    today_totals: period(live.filter((e) => dayKey(e.created_at) === todayKey)),
    yesterday_totals: period(live.filter((e) => dayKey(e.created_at) === yKey)),
    last_7_days: period(since(7)), last_30_days: period(since(30)),
    total_due: customers.reduce((a, c) => a + Math.max(0, c.balance), 0),
    customer_count: db.customers.length, customers
  };
  // the prompt stays small (audit C1: ≤8 KB): keep the customers who owe the most, drop the rest
  facts.customers.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
  while (facts.customers.length && Buffer.byteLength(JSON.stringify(facts)) > FACTS_MAX_BYTES) {
    facts.customers.length = Math.floor(facts.customers.length * 0.8);
  }
  facts.customers_listed = facts.customers.length;
  return facts;
}
const FACTS_MAX_BYTES = 7400;   // + the question (≤300 chars) stays under 8 KB

// names for the AI, ≤6 KB in all; with the sentence (≤500 chars) the prompt stays under 8 KB (audit C1)
function namesForAi(customers, maxBytes = 6000) {
  const out = []; let size = 0;
  for (const c of customers) {
    const al = (c.aliases || []).filter((a) => typeof a === 'string').slice(0, 10);
    const s = String(c.display_name).slice(0, 60) + (al.length ? ' (also called ' + al.join(', ') + ')' : '');
    size += Buffer.byteLength(s) + 2;
    if (size > maxBytes) break;
    out.push(s);
  }
  return out.join('; ');
}
// AI read v2 (customer_ref / name_as_spoken) -> the v1 shape (customer_name) the phone's fromAi() reads.
function v1FromV2(r, customers) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.entries)) return r;
  const byId = new Map((customers || []).map((c) => [c.id, c.display_name]));
  const nameOf = (e) => (e && typeof e.customer_ref === 'string' && byId.get(e.customer_ref)) || (e && e.name_as_spoken) || (e && e.customer_name) || null;
  const entries = r.entries.filter((e) => e && typeof e === 'object').map((e) => ({
    customer_name: nameOf(e), type: e.type, amount: e.amount,
    items: (Array.isArray(e.items) ? e.items : []).filter(Boolean).map((it) => ({ name: it.name_as_spoken || it.name || '', qty: it.qty == null ? null : it.qty, unit: it.unit || null }))
  }));
  return Object.assign({}, r, { customer_name: r.customer_name || (entries[0] && entries[0].customer_name) || null, entries });
}
async function llmParse(text, customers, ip) {
  if (A().aiProvider === 'sarvam') {
    const db = S().db;
    const budget = A().budget;
    const read = await AI.readText(text, { lang: V.lang(db.shop.language, 'hi'), customers, entries: db.entries },
      { key: A().keys.sarvam, base: A().sarvamBase, ms: 9000, spendCall: () => budget.spend(estimateCost('parse'), ip) });
    if (read.usage) A().budget.spend(Math.max(0, AI.costInr({ usage: read.usage }, A().rates) - estimateCost('parse')), ip);
    return { result: v1FromV2(read.result, customers), v2: read.result };
  }
  const names = namesForAi(customers);
  const user = `Known customers: ${names || 'none'}\nSentence: ${text}`;
  const raw = await aiChat(LLM_INSTRUCTIONS, user, { json: true });
  const m = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('ai: no json');
  return { result: JSON.parse(m[0]), v2: null };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
function findCustomer(cid) { return S().db.customers.find((c) => c.id === cid); }

// Routes that never touch a khata (answered before any khata is loaded)
async function handleOpenApi(app, req, res, url) {
  const p = url.pathname;
  // Always 200 so the host never restart-loops during a database blip; pingers watch "db":"ok".
  if (p === '/api/health') {
    const h = await app.health();
    send(res, 200, { ok: true, storage: app.storage.name, db: h.ok ? 'ok' : 'down', ms: h.ms });
    return true;
  }
  if (p === '/api/config' && req.method === 'GET') {
    // over the daily AI budget the app runs keyless (browser speech + rules) until midnight IST
    const over = app.budget.over(req.clientIp);
    const k = over ? {} : app.keys;
    const [hi, en] = MSG.ai_budget_exceeded;
    send(res, 200, {
      stt: k.wispr ? 'wispr' : k.sarvam ? 'sarvam' : 'browser',
      tts: k.sarvam ? 'sarvam' : 'browser',
      llm: !over && !!app.aiProvider,
      ai: over ? null : app.aiProvider,
      build: BUILD,
      keys: { wispr: !!k.wispr, sarvam: !!k.sarvam, llm: !!(k.llm || k.anthropic) },
      budget: over ? { over: true, message_hi: hi, message_en: en } : { over: false },
      ai_mode: app.aiMode,
      ai_status: !app.keys.sarvam ? 'no_key' : over ? 'paused_budget' : 'live',
      auth: app.auth.config(),
      stock: app.stockOn,
      // what the phone can do, without naming which paid keys are set (audit L4). The fields above
      // (stt/tts/ai/keys) stay until the phone reads these instead, then they are removed.
      caps: { server_stt: !!(k.wispr || k.sarvam), server_tts: !!k.sarvam, ai: !over && !!app.aiProvider, regional_languages: !!k.sarvam }
    });
    return true;
  }
  // DEBUG_IP=1 only: which address the limits see for this caller (to check TRUST_PROXY_HOPS on Render)
  if (p === '/api/debug/ip' && req.method === 'GET' && app.debugIp) {
    send(res, 200, { ip: req.clientIp, hops: app.limits.trustProxyHops });
    return true;
  }
  return false;
}

// Paid / heavy routes: per-khata and per-IP limits (audit C1). Answers 429 and returns false when hit.
// Only a khata that has been saved (set up) may use them (audit N1/N2): otherwise a fresh random id per
// call would get a fresh per-khata allowance every time. A signed-in user's khata is always saved.
function allowCall(req, res, route) {
  const app = A(), L = app.limits, k = S().key;
  if (!S().version) {
    fail(res, 403, 'khata_not_saved', { fallback: 'browser' });
    return false;
  }
  const audio = route === 'audio';
  const r = app.limiter.check([
    { key: route + ':k:' + k, perMin: L.perMin, perDay: audio ? Math.min(L.perDay, L.audioPerDay) : L.perDay },
    { key: route + ':ip:' + req.clientIp, perMin: L.ipPerMin, perDay: audio ? Math.min(L.ipPerDay, L.audioIpPerDay) : L.ipPerDay }
  ]);
  if (r.ok) return true;
  console.warn('[limit]', route, r.scope, 'khata=' + khataTag(k));
  fail(res, 429, 'rate_limited', { retry_after: r.retryAfter, fallback: 'browser' }, { 'Retry-After': String(r.retryAfter) });
  return false;
}
// Global daily AI budget: refuse before spending; the estimate is booked before the call goes out.
function overBudget(req, res) {
  if (!A().budget.over(req.clientIp)) return false;
  fail(res, 503, 'ai_budget_exceeded', { keyless: true, fallback: 'browser' });
  return true;
}
const spend = (req, kind, size) => A().budget.spend(estimateCost(kind, size), req.clientIp);

// Backups before "start afresh" (audit M4): the last 3 saved khatas, as rows whose ids are derived
// from this khata's id (so only someone holding the id can find them). Oldest is overwritten.
const BACKUPS = 3;
const BACKUP_KEEP_MS = 30 * 86400000;
// Backup ids are an HMAC of the khata id on a server secret: knowing a khata id is not enough to find
// its backups. Every route and sign-in also refuses a document marked `backup`, whatever its id.
const backupIdsFor = (key, secret) => Array.from({ length: BACKUPS }, (_, n) => crypto.createHmac('sha256', secret).update('bk-backup:' + key + ':' + n).digest('hex').slice(0, 32));
// BACKUP_ID_SECRET from the environment, else one made once and kept in DATA_DIR/backup-id-secret
// (never random per boot: the backups must stay findable after a restart).
function backupSecretFrom(env, dataDir) {
  const v = String(env.BACKUP_ID_SECRET || '');
  if (v.length >= 16) return v;
  const file = path.join(dataDir, 'backup-id-secret');
  try { const s = fs.readFileSync(file, 'utf8').trim(); if (s.length >= 32) return s; } catch (e) { /* first run */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  try { fs.writeFileSync(file, s, { mode: 0o600, flag: 'wx' }); return s; }
  catch (e) { return fs.readFileSync(file, 'utf8').trim(); }   // another process wrote it first
}
async function backupBeforeReset(slot) {
  const db = slot.db;
  if (!slot.version || (!db.customers.length && !db.entries.length)) return;   // nothing saved to lose
  const storage = slot.app.storage;
  const app = slot.app;
  if (!app.backupSecret) app.backupSecret = backupSecretFrom(process.env, DATA_DIR);
  let rows = await Promise.all(backupIdsFor(slot.key, app.backupSecret).map(async (bid) => ({ bid, row: await storage.loadKhata(bid) })));
  // backups older than 30 days are deleted (checked at each reset: no reset, nothing new to keep)
  const old = Date.now() - BACKUP_KEEP_MS;
  for (const r of rows) {
    if (r.row && !(Date.parse(r.row.data.backup && r.row.data.backup.at) > old)) { await storage.deleteKhata(r.bid); r.row = null; }
  }
  const free = rows.find((r) => !r.row) || rows.sort((a, b) => String(a.row.data.backup && a.row.data.backup.at).localeCompare(String(b.row.data.backup && b.row.data.backup.at)))[0];
  // the owner goes inside the backup (the owner column is one khata per user, so it cannot be copied)
  const backup = { at: new Date().toISOString() };
  if (slot.owner) backup.owner_user_id = slot.owner;
  const copy = Object.assign(structuredClone(db), { backup });
  await storage.saveKhata(free.bid, copy, { version: free.row ? free.row.version : 0 });
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (p === '/api/state' && m === 'GET') return send(res, 200, stateView({ full: true }));

  // a short greeting for the home screen: time of day (IST), the owner's name, one useful fact. No AI.
  if (p === '/api/greeting' && m === 'GET') {
    const custs = S().db.customers.map(customerView);
    const owing = custs.filter((c) => c.balance > 0);
    const facts = { owing: owing.length, due: owing.reduce((a, c) => a + c.balance, 0) };
    const ql = String(url.searchParams.get('lang') || '').slice(0, 2);
    return send(res, 200, greetingFor({ owner: S().db.shop.owner_name || '', facts, lang: V.LANGS.includes(ql) ? ql : V.lang(S().db.shop.language, 'hi') }));
  }

  // older history, one IST month at a time: GET /api/entries?month=YYYY-MM -> slim entries, newest first
  if (p === '/api/entries' && m === 'GET') {
    const month = String(url.searchParams.get('month') || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(res, 400, 'bad_request');
    const list = liveEntries().filter((e) => dayKey(e.created_at).slice(0, 7) === month);
    const older = liveEntries().some((e) => dayKey(e.created_at).slice(0, 7) < month);
    return send(res, 200, { month, entries: list.map(slimEntry), has_older: older });
  }

  // DPDP consent (ADR 004 §3.7): { v, at, lang, how } -> kept in the khata with the server's clock
  if (p === '/api/consent' && m === 'POST') {
    const rec = Auth.cleanConsent(await readJson(req));
    if (!rec) return fail(res, 400, 'bad_request');
    S().db.consent = (Array.isArray(S().db.consent) ? S().db.consent : []).concat(rec).slice(-20);
    await commit();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/shop' && m === 'POST') {
    const b = await readJson(req);
    for (const k of ['name', 'upi_id']) if (typeof b[k] === 'string') S().db.shop[k] = b[k].trim().slice(0, 80);
    // the owner / person at the counter, used to greet them ("Sahil ji")
    if (typeof b.owner_name === 'string') S().db.shop.owner_name = V.str(b.owner_name, 40);
    if (typeof b.language === 'string') S().db.shop.language = V.lang(b.language, S().db.shop.language || 'hi');
    // the supplier the shop orders from (assistant: "supplier ko order bhejo")
    if (b.supplier && typeof b.supplier === 'object' && !Array.isArray(b.supplier)) {
      const sup = Object.assign({}, S().db.shop.supplier);
      if (typeof b.supplier.name === 'string') sup.name = b.supplier.name.trim().slice(0, 40);
      if (b.supplier.phone !== undefined) {
        const v = Parser.validatePhone(String(b.supplier.phone || '').slice(0, 40));
        if (!v.ok) return fail(res, 400, 'bad_request', { field: 'supplier.phone' });
        sup.phone = v.phone;
      }
      S().db.shop.supplier = sup;
    }
    await commit();
    return send(res, 200, stateView());
  }

  // first-run setup / "start afresh": an empty khata, or the demo shop
  if (p === '/api/reset' && m === 'POST') {
    const b = await readJson(req);
    if (b.confirm !== 'yes') return fail(res, 400, 'bad_request', { reason: 'confirm required' });
    // the owner's name stays with the shop across "start afresh" unless a new one is given
    const owner = V.str(b.owner_name, 40) || V.str(S().db.shop && S().db.shop.owner_name, 40);
    const shop = { name: V.str(b.name, 80) || 'Meri Dukaan', language: V.lang(b.language, 'hi'), upi_id: V.str(b.upi_id, 80), owner_name: owner };
    await backupBeforeReset(S());
    const gen = Math.max(Date.now(), (Number(S().db.gen) || 0) + 1);   // a new khata generation: see mergeDocs
    S().db = b.demo ? seedDemo() : { shop, customers: [], entries: [] };
    S().db.gen = gen;
    if (b.demo) { S().db.shop.language = shop.language; S().db.shop.owner_name = owner; }
    await commit();
    A().audio.removeKhata(S().key);   // the old khata's voice clips go with it
    return send(res, 200, stateView());
  }

  if (p === '/api/customers' && m === 'POST') {
    const b = await readJson(req);
    // a retry of the same "add customer" (same client_id) must not create a second person
    const clientId = V.clientId(b.client_id);
    if (clientId) {
      const existing = S().db.customers.find((c) => c.client_id === clientId);
      if (existing) return send(res, 200, { customer: customerView(existing), state: stateView(), duplicate: true });
    }
    const name = V.str(b.display_name, 60);
    if (!name) return send(res, 400, { error: 'name required' });
    let phone = null;
    if (b.phone) {
      const v = Parser.validatePhone(String(b.phone).slice(0, 40));
      if (!v.ok) return send(res, 400, { error: 'bad phone', message: v.message });
      phone = v.phone;
    }
    const c = {
      id: id('c'), client_id: clientId, display_name: name, english_name: V.str(b.english_name, 60) || String(Parser.transliterate(name)).slice(0, 60),
      aliases: V.aliases(b.aliases, Parser.canonical), phone, phone_source: phone ? V.phoneSource(b.phone_source) : null,
      language: V.lang(b.language, V.lang(S().db.shop.language, 'hi')), receipts_on: false, created_at: new Date().toISOString()
    };
    S().db.customers.push(c); await commit();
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
      if (e.intent === 'credit') { bal += e.amount; credit += e.amount; } else if (e.intent === 'payment') { bal -= e.amount; paid += e.amount; }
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
        const v = Parser.validatePhone(String(b.phone).slice(0, 40));
        if (!v.ok) return send(res, 400, { error: 'bad phone', message: v.message });
        const dupe = S().db.customers.find((o) => o.id !== c.id && o.phone === v.phone);
        if (dupe && !b.force) return send(res, 409, { error: 'duplicate phone', duplicate: { id: dupe.id, name: dupe.display_name } });
        c.phone = v.phone; c.phone_source = V.phoneSource(b.phone_source);
      }
    }
    const alias = V.str(b.add_alias, V.ALIAS_LEN);
    if (alias) c.aliases = V.aliases((c.aliases || []).concat(alias), Parser.canonical);   // still ≤10
    if (V.str(b.display_name, 60)) c.display_name = V.str(b.display_name, 60);
    if (typeof b.language === 'string') c.language = V.lang(b.language, V.lang(c.language, 'hi'));
    if (typeof b.receipts_on === 'boolean') c.receipts_on = b.receipts_on;
    await commit();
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
    into.aliases = V.aliases((into.aliases || []).concat([from.display_name], from.aliases || []), Parser.canonical);
    if (!into.phone && from.phone) { into.phone = from.phone; into.phone_source = from.phone_source; }
    S().db.customers = S().db.customers.filter((c) => c.id !== from.id);
    // tombstone: a stale copy elsewhere must not bring `from` back on a conflict merge
    S().db.deleted_customer_ids = (S().db.deleted_customer_ids || []).concat(from.id).slice(-TOMBSTONES_MAX);
    S().db.merged_into = Object.assign({}, S().db.merged_into, { [from.id]: into.id });
    await commit();
    return send(res, 200, { customer: customerView(into), state: stateView() });
  }

  if (p === '/api/entries' && m === 'POST') {
    const b = await readJson(req);
    // offline replays send the same client_id again: never double-count
    const clientId = V.clientId(b.client_id);
    if (clientId) {
      const existing = S().db.entries.find((e) => e.client_id === clientId);
      if (existing) return send(res, 200, { entry: existing, state: stateView(), duplicate: true });
    }
    // an entry queued for a khata that was reset since ("start afresh" on another phone) never lands here
    if (typeof b.gen === 'number' && b.gen < (Number(S().db.gen) || 0)) return fail(res, 409, 'khata_reset');
    if (S().db.entries.length >= A().limits.maxEntries) return fail(res, 409, 'khata_full');
    const c = typeof b.customer_id === 'string' ? findCustomer(b.customer_id) : null;
    if (!c) return send(res, 400, { error: 'customer not found' });
    // cash_sale: goods paid for on the spot; kept in history, never in the balance (invariant 1)
    if (!['credit', 'payment', 'cash_sale'].includes(b.intent)) return send(res, 400, { error: 'intent must be credit, payment or cash_sale' });
    const amount = V.amount(b.amount);
    if (amount == null) return fail(res, 400, 'bad_amount');
    const e = {
      id: id('e'), client_id: clientId, customer_id: c.id, intent: b.intent, amount,
      items: V.items(b.items), transcript: String(b.transcript || '').slice(0, 500), note: String(b.note || '').slice(0, 200),
      audio_id: V.audioId(b.audio_id), confidence: V.confidence(b.confidence), status: b.status === 'needs_check' ? 'needs_check' : 'saved',
      created_at: V.createdAt(b.created_at)
    };
    S().db.entries.push(e); await commit();
    return send(res, 201, { entry: e, customer: customerView(c), state: stateView() });
  }

  mm = p.match(/^\/api\/entries\/([\w-]+)$/);
  if (mm && (m === 'DELETE' || m === 'PATCH')) {
    const e = S().db.entries.find((x) => x.id === mm[1]);
    if (!e) return send(res, 404, { error: 'entry not found' });
    if (m === 'DELETE') e.status = 'deleted';
    else {
      const b = await readJson(req);
      if (b.amount !== undefined) {
        const a = V.amount(b.amount);
        if (a == null) return fail(res, 400, 'bad_amount');
        e.amount = a;
      }
      if (b.status === 'saved') e.status = 'saved';
    }
    await commit();
    return send(res, 200, { entry: e, state: stateView() });
  }

  // voice clip kept with an entry: real audio only, ≤1 MB, ≤20 s, in this khata's own folder
  if (p === '/api/audio' && m === 'POST') {
    if (!/^audio\//i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'bad_audio');
    if (!allowCall(req, res, 'audio')) return;
    if (Audio.diskBusy(A().audio.root)) return fail(res, 507, 'disk_full');
    const buf = await readBody(req, BODY.audio);
    const chk = Audio.checkClip(buf);
    if (!chk.ok) return fail(res, chk.error === 'audio_too_long' ? 413 : 415, chk.error);
    return send(res, 201, { audio_id: A().audio.save(S().key, buf, chk.ext) });
  }
  mm = p.match(/^\/api\/audio\/([^/]+)$/);
  if (mm && m === 'GET') {
    const clip = A().audio.find(S().key, mm[1]);
    if (!clip) return fail(res, 404, 'not_found');
    res.writeHead(200, { 'Content-Type': clip.type, 'Content-Length': clip.size, 'Cache-Control': 'private, max-age=3600' });
    return fs.createReadStream(clip.file).pipe(res);
  }

  if (p === '/api/stt' && m === 'POST') {
    const keys = A().keys;
    if (!keys.wispr && !keys.sarvam) return fail(res, 501, 'key_not_set', { fallback: 'browser' });
    if (overBudget(req, res)) return;
    if (!allowCall(req, res, 'stt')) return;
    const wav = await readBody(req, BODY.audio);
    // only a real WAV of ≤30 s goes to a paid engine (Sarvam's own limit is 30 s)
    const chk = Audio.checkClip(wav, { maxSeconds: 30, only: ['wav'] });
    if (!chk.ok) return fail(res, chk.error === 'audio_too_long' ? 413 : 415, chk.error);
    const ql = String(url.searchParams.get('lang') || '').slice(0, 2);
    const lang = LANG_BCP[ql] ? ql : V.lang(S().db.shop.language, 'hi');
    const names = S().db.customers.flatMap((c) => [c.display_name, c.english_name].concat(c.aliases || [])).filter((n) => typeof n === 'string' && n);
    const providers = [];
    if (keys.wispr && (lang === 'hi' || lang === 'en')) providers.push(sttWispr);
    if (keys.sarvam) providers.push(sttSarvam);
    if (keys.wispr && !providers.includes(sttWispr)) providers.push(sttWispr);
    for (const fn of providers.slice(0, 2)) {   // one fallback at most
      // cost from the real size (audit N4): a header can claim anything; 16 kHz 16-bit mono = 32 KB/s
      try { spend(req, 'stt', { seconds: Math.max(chk.seconds || 0, wav.length / 32000) }); return send(res, 200, await fn(wav, lang, names)); }
      catch (err) { logFail('stt', err); }
    }
    return fail(res, 502, 'ai_failed', { fallback: 'browser' });
  }

  if (p === '/api/tts' && m === 'POST') {
    if (!A().keys.sarvam) return fail(res, 501, 'key_not_set', { fallback: 'browser' });
    if (overBudget(req, res)) return;
    if (!allowCall(req, res, 'tts')) return;
    const b = await readJson(req, BODY.ai);
    const text = String(b.text || '').slice(0, TTS_MAX_CHARS);
    try {
      spend(req, 'tts', { chars: text.length });
      const audio = await ttsSarvam(text, V.lang(String(b.lang || '').slice(0, 2), V.lang(S().db.shop.language, 'hi')));
      return send(res, 200, audio, { 'Content-Type': 'audio/wav' });
    } catch (err) { logFail('tts', err); return fail(res, 502, 'ai_failed', { fallback: 'browser' }); }
  }

  if (p === '/api/ask' && m === 'POST') {
    if (!A().aiProvider) return fail(res, 501, 'key_not_set');
    if (overBudget(req, res)) return;
    if (!allowCall(req, res, 'ask')) return;
    const b = await readJson(req, BODY.ai);
    const lang = { en: 'English', hi: 'Hinglish (Hindi in Roman letters, simple words)', mr: 'Marathi', ta: 'Tamil', bn: 'Bengali', gu: 'Gujarati' }[String(b.lang || S().db.shop.language || 'hi').slice(0, 2)] || 'Hinglish';
    try {
      spend(req, 'ask');
      const answer = await aiChat(ASK_INSTRUCTIONS.replace('LANG', lang), `Data: ${JSON.stringify(khataFacts())}\n\nQuestion: ${String(b.text || '').slice(0, 300)}`, { maxTokens: 300 });
      return send(res, 200, { answer: answer.replace(/\*\*/g, '').slice(0, 400) });
    } catch (err) { logFail('ask', err); return fail(res, 502, 'ai_failed'); }
  }

  if (p === '/api/parse' && m === 'POST') {
    if (!A().aiProvider) return fail(res, 501, 'key_not_set');
    if (overBudget(req, res)) return;
    if (!allowCall(req, res, 'parse')) return;
    const b = await readJson(req, BODY.ai);
    const t0 = Date.now();
    try {
      if (A().aiProvider !== 'sarvam') spend(req, 'parse');   // the Sarvam reader books each call itself
      const read = await llmParse(String(b.text || '').slice(0, 500), S().db.customers, req.clientIp);
      return send(res, 200, { result: read.result, result_v2: read.v2, ms: Date.now() - t0, provider: A().aiProvider });
    } catch (err) { logFail('parse', err); return fail(res, 502, 'ai_failed'); }
  }

  if (p === '/api/understand' && m === 'POST') return understandRoute(req, res, url);
  if (p === '/api/assistant' && m === 'POST') return assistantRoute(req, res);
  if (p === '/api/assistant/confirm' && m === 'POST') return assistantConfirm(req, res);

  // stock (ADR 003): its own document; it only reads the ledger
  if (A().stock && (p === '/api/stock' || p.startsWith('/api/stock/'))) {
    if (p === '/api/stock/import/preview' && !allowCall(req, res, 'import')) return;
    const slot = S();
    const budget = A().budget, ip = req.clientIp;
    const ctx = {
      khataId: slot.key, ledger: slot.db, ensureKhata: async () => { if (!slot.version) await commitSlot(slot); },
      // paid photo reading uses the same daily AI budget (and per-network share) as voice
      ai: { over: () => budget.over(ip), spend: (inr) => budget.spend(inr, ip) }
    };
    if (await A().stock(req, res, url, ctx)) return;
  }

  return fail(res, 404, 'not_found');
}

// ---------------------------------------------------------------------------
// Greeting (no AI): greetingFor({ owner, facts: { owing, due }, now, lang }) -> { hi, en, text, lang }
// ---------------------------------------------------------------------------
const GREET = {
  hi: { parts: ['शुभ प्रभात', 'नमस्ते', 'शुभ संध्या', 'नमस्ते'], name: (n) => n + ' जी', due: (n, d) => `आज ${n} ग्राहकों का ₹${d} बाकी आना है।`, none: 'आज किसी का बाकी नहीं है।' },
  en: { parts: ['Good morning', 'Good afternoon', 'Good evening', 'Hello'], name: (n) => n, due: (n, d) => `${n} customers owe ₹${d} in all.`, none: 'No dues pending today.' },
  mr: { parts: ['सुप्रभात', 'नमस्कार', 'शुभ संध्याकाळ', 'नमस्कार'], name: (n) => n + ' जी', due: (n, d) => `${n} ग्राहकांकडून ₹${d} येणे बाकी आहे.`, none: 'आज कोणाचीही बाकी नाही.' },
  ta: { parts: ['காலை வணக்கம்', 'வணக்கம்', 'மாலை வணக்கம்', 'வணக்கம்'], name: (n) => n, due: (n, d) => `${n} வாடிக்கையாளர்களிடம் ₹${d} பாக்கி வர வேண்டும்.`, none: 'இன்று பாக்கி இல்லை.' },
  bn: { parts: ['সুপ্রভাত', 'নমস্কার', 'শুভ সন্ধ্যা', 'নমস্কার'], name: (n) => n, due: (n, d) => `${n} জন গ্রাহকের কাছে ₹${d} বাকি।`, none: 'আজ কোনো বাকি নেই।' },
  gu: { parts: ['સુપ્રભાત', 'નમસ્તે', 'શુભ સાંજ', 'નમસ્તે'], name: (n) => n + ' જી', due: (n, d) => `${n} ગ્રાહકો પાસે ₹${d} બાકી છે.`, none: 'આજે કોઈ બાકી નથી.' }
};
function greetingFor({ owner, facts, now = Date.now(), lang = 'hi' }) {
  const h = new Date(now + IST_MS).getUTCHours();
  const part = h >= 4 && h < 12 ? 0 : h < 17 && h >= 12 ? 1 : h >= 17 && h < 21 ? 2 : 3;
  const name = String(owner || '').trim().slice(0, 40);
  const due = Math.round((facts && facts.due) || 0).toLocaleString('en-IN');
  const say = (L) => {
    const t = GREET[L] || GREET.hi;
    return t.parts[part] + (name ? ' ' + t.name(name) : '') + '! ' + (facts && facts.owing > 0 ? t.due(facts.owing, due) : t.none);
  };
  const L = GREET[lang] ? lang : 'hi';
  return { hi: say('hi'), en: say('en'), text: say(L), lang: L };
}

// ---------------------------------------------------------------------------
// Shop assistant (ADR 005): POST /api/assistant { text, lang? } and /api/assistant/confirm
// ---------------------------------------------------------------------------
// The phone gives up at 4.5 s and then uses its rules. So the whole answer must be back before that,
// and nothing may be saved after it (the phone would save the same thing again from its rules).
const ASSIST_FIRST_MS = 3800, ASSIST_DEADLINE_MS = 4300, ASSIST_SECOND_MIN_MS = 1500;
const PHONE_TIMEOUT_MS = 4500, WRITE_MARGIN_MS = 600;   // writes only start with ≥ 600 ms left before the phone gives up
const ASSIST_WRITES = new Set(['ledger.sale', 'ledger.payment', 'ledger.edit', 'ledger.delete', 'customer.add', 'customer.update',
  'stock.in', 'stock.out', 'stock.recount', 'stock.threshold', 'supplier.set', 'settings.set']);
const fallbackRules = (res, reason, extra) => send(res, 200, Object.assign({ fallback: 'rules', reason }, extra || {}));

// what the assistant needs to know about this khata right now (and to act on it)
async function assistantContext(req) {
  const app = A(), slot = S();
  const customers = slot.db.customers.map(customerView);
  let stock = null;
  if (app.stockOn && slot.key !== 'default') {
    const r = await app.inject(req, 'GET', '/api/stock');
    if (r.status === 200 && r.json) stock = { on: !!(r.json.enabled && !r.json.paused), enabled: !!r.json.enabled, items: (r.json.items || []).slice(), settings: r.json.settings || {} };
  }
  // 3 key lines of the stock report ("kya zyada bik raha hai", "kya mangwana chahiye")
  if (stock && stock.enabled && stock.items.length) {
    const ins = await app.inject(req, 'GET', '/api/stock/insights');
    const lines = ins.status === 200 && ins.json && ins.json.report ? ins.json.report.lines : [];
    stock.report = ins.status === 200 && ins.json ? ins.json.report : null;
    const en = V.lang(slot.db.shop.language, 'hi') === 'en';
    stock.insights = ['top', 'runs_out', 'dead', 'slow', 'value'].map((t) => lines.find((l) => l.type === t)).filter(Boolean).slice(0, 3).map((l) => (en ? l.en : l.hi));
  }
  const shop = slot.db.shop;
  const dist = stock && stock.settings && stock.settings.distributor;
  const supplier = shop.supplier && (shop.supplier.name || shop.supplier.phone) ? shop.supplier : dist ? { name: dist.name || null, phone: String(dist.phone || '').replace(/^\+91/, '') } : null;
  return { customers, stock, shop, supplier };
}
// an in-process request to this same app, as this same caller (same khata, same sign-in)
const apiAs = (req) => (method, path, body) => A().inject(req, method, path, body);

async function assistantRoute(req, res) {
  const app = A(), slot = S();
  const b = await readJson(req, BODY.ai);
  const text = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return fail(res, 400, 'bad_request');
  req._assistAudio = b.audio_id;   // voice clip kept with every entry this plan saves
  // the phone's conversation id is echoed back; the memory itself is per khata on the server
  const conversationId = typeof b.conversation_id === 'string' && /^[\w-]{1,64}$/.test(b.conversation_id) ? b.conversation_id : 'cv_' + crypto.randomBytes(6).toString('hex');
  if (!app.keys.sarvam || app.assistantProvider !== 'sarvam') return fallbackRules(res, 'no_key');
  if (app.aiMode === 'off') return fallbackRules(res, 'off');
  if (!allowCall(req, res, 'assistant')) return;
  if (app.budget.over(req.clientIp)) { const [hi, en] = MSG.ai_budget_exceeded; return fallbackRules(res, 'budget', { message_hi: hi, message_en: en }); }
  if (!app.limiter.check([{ key: 'aiq:k:' + slot.key, perDay: app.limits.aiPerDay }]).ok) return fallbackRules(res, 'quota');
  const lang = V.lang(String(b.lang || '').slice(0, 2), V.lang(slot.db.shop.language, 'hi'));
  const t0 = Date.now();
  const ctx = await assistantContext(req);
  const snapshot = Assistant.buildSnapshot({ shop: ctx.shop, customers: ctx.customers, entries: slot.db.entries, stockItems: ctx.stock && ctx.stock.enabled ? ctx.stock.items : null, stockInsights: ctx.stock && ctx.stock.insights, supplier: ctx.supplier });
  const convo = app.assistantMemory.get(slot.key);
  const deps = (ms) => ({ fetch: app.assistantFetch, key: app.keys.sarvam, base: app.sarvamBase, ms, spendCall: () => spend(req, 'assistant') });
  let first;
  try { first = await Assistant.askProvider(text, snapshot, convo, deps(app.assistantMs || ASSIST_FIRST_MS)); }
  catch (e) { logFail('assistant', e); return fallbackRules(res, e.code === 'timeout' ? 'timeout' : 'ai_error'); }
  let plan = first.plan, calls = first.calls;
  if (first.usage) app.budget.spend(Math.max(0, AI.costInr({ usage: first.usage }, app.rates) - estimateCost('assistant')), req.clientIp);
  // second call (max one): the model asked for a read tool, or it had to answer from a trimmed snapshot
  const wantsTool = plan.tool && typeof plan.tool === 'object' && typeof plan.tool.name === 'string' && !!Tools.TOOLS[plan.tool.name];
  const answers = (plan.actions || []).some((a) => a && a.type === 'answer');
  const left = ASSIST_DEADLINE_MS - (Date.now() - t0);
  if ((wantsTool || (answers && snapshot.trimmed)) && !app.budget.over(req.clientIp) && left >= ASSIST_SECOND_MIN_MS) {
    const named = ctx.customers.filter((c) => [c.display_name, c.english_name].concat(c.aliases || []).some((n) => n && Parser.canonical(text).includes(Parser.canonical(n)))).map((c) => c.id);
    const args = wantsTool && plan.tool.args && typeof plan.tool.args === 'object' ? plan.tool.args : {};
    const toolResults = {};
    const toolCtx = { db: slot.db, customers: ctx.customers, stock: ctx.stock, now: Date.now(), lang, identity: req.identity };
    if (wantsTool) toolResults[plan.tool.name] = Tools.runTool(plan.tool.name, args, toolCtx);
    else {
      toolResults.query_entries = Assistant.queryEntries(slot.db, { customerIds: typeof args.customer_id === 'string' ? [args.customer_id] : named, from: /^\d{4}-\d{2}-\d{2}$/.test(args.from) ? args.from : dayKey(new Date(Date.now() - 365 * 86400000).toISOString()), to: /^\d{4}-\d{2}-\d{2}$/.test(args.to) ? args.to : null });
    }
    if (!wantsTool && ctx.stock && ctx.stock.enabled) toolResults.query_stock = Tools.runTool('query_stock', {}, toolCtx);
    try {
      const second = await Assistant.askProvider(text, Object.assign({}, snapshot, { tool_results: toolResults }), convo, deps(left - 200));
      plan = second.plan; calls += second.calls;
      if (second.usage) app.budget.spend(Math.max(0, AI.costInr({ usage: second.usage }, app.rates) - estimateCost('assistant')), req.clientIp);
    } catch (e) { logFail('assistant', e); /* keep the first plan */ }
  }
  // past the phone's deadline: it is already using its rules, so save nothing here
  if (Date.now() - t0 > ASSIST_DEADLINE_MS) return fallbackRules(res, 'timeout');
  return finishPlan(req, res, { plan, text, lang, ctx, t0, calls, conversationId });
}
// the phone's view of one action: id, type, status 'auto' (done now) | 'confirm' (waits for ✓), the
// checked fields, a WhatsApp message where there is one, and what happened
function phoneAction(a, r) {
  const o = Object.assign({}, a, { id: 'a' + a.i });
  if (r) {
    o.done = r.status === 'done';
    o.result = r;
    if (r.status === 'failed') Object.assign(o, { error: r.error, message_hi: r.message_hi, message_en: r.message_en });
    if (r.status === 'ask') o.needs = r.needs;
    if (r.statement) o.whatsapp = { phone: r.statement.has_phone ? (S().db.customers.find((c) => c.id === r.customer_id) || {}).phone || null : null, text: r.statement.text, url: r.statement.whatsapp_url, upi_url: r.statement.upi_url };
    if (r.order) o.whatsapp = { phone: (r.order.whatsapp_url || '').match(/wa\.me\/91(\d{10})/) ? r.order.whatsapp_url.match(/wa\.me\/91(\d{10})/)[1] : null, text: r.order.text, url: r.order.whatsapp_url };
    if (r.reminders) o.whatsapp_list = r.reminders.map((x) => ({ customer_id: x.customer_id, name: x.name, balance: x.balance, phone: x.has_phone ? (S().db.customers.find((c) => c.id === x.customer_id) || {}).phone || null : null, text: x.text, url: x.whatsapp_url, upi_url: x.upi_url }));
  }
  return o;
}

async function finishPlan(req, res, { plan, text, lang, ctx, t0, calls, conversationId }) {
  const app = A(), slot = S();
  const checked = Assistant.validatePlan(plan, { utterance: text, lang, customers: ctx.customers, entries: slot.db.entries, stock: ctx.stock });
  // too close to the phone's timeout: it may fall back to its rules any moment, so offer the writes
  // for a tap instead of saving them (answers and reminder texts still come)
  if (Date.now() - t0 > PHONE_TIMEOUT_MS - WRITE_MARGIN_MS) {
    for (const a of checked.actions) if (a.status === 'auto' && ASSIST_WRITES.has(a.type)) { a.status = 'confirm'; a.reasons = (a.reasons || []).concat('late'); }
  }
  const auto = checked.actions.filter((a) => a.status === 'auto');
  const waiting = checked.actions.filter((a) => a.status === 'confirm');
  const token = waiting.length ? app.assistantPending.put({ khata: slot.key, actions: waiting, text, lang, audio_id: V.audioId(req._assistAudio) }) : null;
  const run = 'run_' + crypto.randomBytes(6).toString('hex');
  const results = await Assistant.execute(auto, {
    api: apiAs(req), cid: (sfx) => 'as_' + run + '_' + sfx, utterance: text, audio_id: V.audioId(req._assistAudio), db: slot.db, customers: ctx.customers, stock: ctx.stock,
    shop: slot.db.shop, supplier: ctx.supplier, lang, plan
  });
  const byI = new Map(results.map((r) => [r.i, r]));
  const actions = checked.actions.filter((a) => a.status !== 'rejected').map((a) => phoneAction(a, a.status === 'auto' ? byI.get(a.i) || { i: a.i, status: 'failed', error: 'server_error' } : null));
  const rejected = checked.actions.filter((a) => a.status === 'rejected').map((a) => ({ id: 'a' + a.i, type: a.type, reasons: a.reasons || [] }));
  // a supplier order without items (or without a number) keeps the turn open
  let ask = checked.ask;
  const pend = results.find((r) => r.status === 'ask');
  if (!ask && pend) ask = pend.needs === 'supplier_phone' ? (lang === 'en' ? 'What is the supplier\'s phone number?' : 'सप्लायर का फ़ोन नंबर बताइए।') : (lang === 'en' ? 'What should I order?' : 'क्या-क्या मँगवाना है?');
  app.assistantMemory.add(slot.key, text, [checked.say, ask].filter(Boolean).join(' '));
  return send(res, 200, { fallback: null, plan_id: token || 'pl_' + run.slice(4), conversation_id: conversationId, say: checked.say, ask, actions, rejected, token, state: stateView(), timings: { total_ms: Date.now() - t0, llm_calls: calls } });
}

async function assistantConfirm(req, res) {
  const app = A(), slot = S();
  const b = await readJson(req);
  const token = typeof b.plan_id === 'string' ? b.plan_id : typeof b.token === 'string' ? b.token : '';
  const rec = token ? app.assistantPending.take(token, slot.key) : null;
  if (!rec) return fail(res, 404, 'not_found');
  // action_ids ['a0', 'a2'] (phone) or accept [0, 2]; edits keyed by either
  const ids = (Array.isArray(b.action_ids) ? b.action_ids : []).map((x) => (typeof x === 'string' && /^a\d{1,3}$/.test(x) ? Number(x.slice(1)) : NaN));
  const accept = new Set(ids.concat(Array.isArray(b.accept) ? b.accept : []).filter((n) => Number.isInteger(n)));
  const rawEdits = b.edits && typeof b.edits === 'object' && !Array.isArray(b.edits) ? b.edits : {};
  const edits = {};
  for (const [k, v] of Object.entries(rawEdits)) { const n = /^a?\d{1,3}$/.test(k) ? Number(k.replace(/^a/, '')) : NaN; if (Number.isInteger(n)) edits[n] = v; }
  const chosen = rec.actions.filter((a) => accept.has(a.i)).map((a) => Assistant.applyEdits(a, edits[a.i]));
  const ctx = await assistantContext(req);
  // a customer chosen by tap must exist in this khata
  for (const a of chosen) if (a.customer && a.customer.id && !ctx.customers.some((c) => c.id === a.customer.id)) return fail(res, 400, 'bad_request', { field: 'customer' });
  const results = await Assistant.execute(chosen, {
    api: apiAs(req), cid: (sfx) => 'as_' + token.slice(3) + '_' + sfx, utterance: rec.text, audio_id: V.audioId(rec.audio_id), db: slot.db, customers: ctx.customers, stock: ctx.stock,
    shop: slot.db.shop, supplier: ctx.supplier, lang: rec.lang
  });
  const byI = new Map(results.map((r) => [r.i, r]));
  const actions = rec.actions.map((a) => (accept.has(a.i) ? phoneAction(Object.assign({}, a, { status: 'confirm' }), byI.get(a.i) || { i: a.i, status: 'failed', error: 'server_error' }) : Object.assign(phoneAction(a, null), { skipped: true })));
  return send(res, 200, { plan_id: token, actions, state: stateView() });
}

// POST /api/understand (ADR 002 §5): audio/wav (≤1 MB, ≤30 s) or JSON { text, context }.
// 200 always carries the transcript (when there is one); ai:null + fallback_reason means "use the rules".
async function understandRoute(req, res, url) {
  const app = A(), slot = S();
  if (!allowCall(req, res, 'understand')) return;
  const ql = String(url.searchParams.get('lang') || '').slice(0, 2);
  const lang = LANG_BCP[ql] ? ql : V.lang(slot.db.shop.language, 'hi');
  const type = String(req.headers['content-type'] || '');
  let input, previous = null;
  if (/^audio\//i.test(type)) {
    if (!app.keys.sarvam) return fail(res, 501, 'key_not_set', { fallback: 'browser' });
    const wav = await readBody(req, BODY.audio);
    if (!wav.length) return fail(res, 400, 'empty_audio');
    const chk = Audio.checkClip(wav, { maxSeconds: 30, only: ['wav'] });
    if (!chk.ok) return fail(res, chk.error === 'audio_too_long' ? 413 : 415, chk.error);
    input = { wav, seconds: chk.seconds };
  } else if (isJson(req)) {
    const b = await readJson(req, BODY.ai);
    input = { text: String(b.text || '').slice(0, 500) };
    if (typeof b.context === 'string') previous = b.context.slice(0, 200);
  } else return fail(res, 415, 'not_json');
  const quotaKey = 'aiq:k:' + slot.key;
  const deps = {
    key: app.keys.sarvam, base: app.sarvamBase, mode: app.aiMode,
    gate: (kind) => {
      if (app.budget.over(req.clientIp)) return 'budget';
      if (kind === 'llm' && !app.limiter.check([{ key: quotaKey, perDay: app.limits.aiPerDay }]).ok) return 'quota';
      return null;
    },
    spend: (kind, info) => {
      if (kind === 'stt') spend(req, 'stt', { seconds: Math.max((info && info.seconds) || 0, input.wav ? input.wav.length / 32000 : 0) });
      else if (kind === 'llm') spend(req, 'parse');
      else if (kind === 'llm_usage') app.budget.spend(Math.max(0, AI.costInr({ usage: info && info.usage }, app.rates) - estimateCost('parse')), req.clientIp);
    }
  };
  const ctx = { lang, customers: slot.db.customers, entries: slot.db.entries, items: [], previousCard: previous };
  const out = await AI.understand(input, ctx, deps);
  const extra = { quota: { used: app.limiter.used(quotaKey), limit: app.limits.aiPerDay } };
  if (out.error === 'empty_audio') return fail(res, 400, 'empty_audio');
  if (out.error === 'key_not_set') return fail(res, 501, 'key_not_set', { fallback: 'browser' });
  if (out.error === 'stt_failed') { logFail('understand', { code: 'stt_failed' }); return fail(res, 502, 'stt_failed', { fallback: 'browser', fallback_reason: out.fallback_reason }); }
  delete out.error;
  if (out.fallback_reason === 'budget') { const [hi, en] = MSG.ai_budget_exceeded; Object.assign(extra, { message_hi: hi, message_en: en }); }
  return send(res, 200, Object.assign(out, extra));
}

// createApp({ storage }) -> { server, storage, health, close }. Tests inject their own storage;
// `node server.js` builds one from STORAGE / SUPABASE_URL / SUPABASE_SERVICE_KEY / DATA_DIR.
// Other options (tests): allowDefault (no X-Khata -> shared default khata; only NODE_ENV=test),
// limits (see server/limits.js), keys + sarvamBase (fake providers), audioDir, production (HSTS).
function createApp({
  storage, maxSlots = MAX_IN_MEMORY, allowDefault = process.env.NODE_ENV === 'test', limits = {},
  keys = KEYS, sarvamBase = SARVAM_BASE, audioDir = AUDIO_DIR, production = process.env.NODE_ENV === 'production',
  auth, stockStore, stockEnv, aiMode = AI.aiModeFromEnv(process.env), debugIp = process.env.DEBUG_IP === '1',
  supabaseUrl = process.env.SUPABASE_URL || '', backupSecret, stockFetch, assistantFetch, assistantMs
} = {}) {
  const injected = !!storage;
  storage = storage || createStorage(configFromEnv());
  const slots = new Map();      // LRU of khatas in memory, most recent last
  const evicted = new Map();    // khata id -> times sign-in dropped it (a load in progress then re-reads)
  const loading = new Map();    // khata id -> load in progress (concurrent first requests share it)
  const L = Object.assign(limitsFromEnv(), limits);
  fs.mkdirSync(audioDir, { recursive: true });
  auth = auth || Auth.authFromEnv(process.env);
  // stock: its own store; tests that inject a ledger storage get a throw-away stock folder
  const sEnv = stockEnv || process.env;
  if (!stockStore) stockStore = injected ? Stock.jsonStockStore({ dataDir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'bk-stock-')) }) : Stock.storeFromEnv(sEnv);
  const app = {
    storage, slots, keys, sarvamBase, aiProvider: aiProviderOf(keys), limits: L,
    limiter: createLimiter({ perMin: L.perMin, perDay: L.perDay }),
    budget: createBudget({ dailyInr: L.budgetInr, ipShare: L.aiIpShare }),
    audio: Audio.createAudioStore(audioDir),
    auth, aiMode, debugIp, rates: AI.ratesFromEnv(process.env),
    stock: Stock.createStockRoutes({ store: stockStore, env: sEnv, fetch: stockFetch }),
    assistantMemory: Assistant.createMemory(), assistantPending: Assistant.createPending(),
    assistantFetch, assistantMs, assistantProvider: String(process.env.ASSISTANT_PROVIDER || 'sarvam').toLowerCase(),
    backupSecret,
    stockOn: String(sEnv.STOCK_FEATURE || '').toLowerCase() !== 'off'
  };
  const csp = cspFor(auth.enabled ? supabaseUrl : '');
  // signed-in user -> their khata id, so a request does not ask the database every time
  // (one khata per user; changed only by POST /api/session, which updates it)
  const ownerCache = new Map();
  const ownerLookup = {
    async findKhataByOwner(userId) {
      if (ownerCache.has(userId)) return { id: ownerCache.get(userId) };
      const row = await storage.findKhataByOwner(userId);
      if (row) { if (ownerCache.size > 10000) ownerCache.clear(); ownerCache.set(userId, row.id); }
      return row;
    }
  };
  let loggedHops = false;
  // clips older than 7 days go, at start and every 6 hours
  const sweep = () => { try { const n = app.audio.sweep(); if (n) console.log('[audio] swept', n, 'old clips'); } catch (e) { /* next time */ } };
  sweep();
  const sweeper = setInterval(sweep, 6 * 3600000); sweeper.unref();

  // Returns the slot already held (pending++) by the caller, who must release it (pending--) when
  // the request ends: eviction skips held slots, so a request waiting for its body or the AI never
  // loses its khata from memory half-way.
  async function getSlot(key) {
    const hit = slots.get(key);
    if (hit) { slots.delete(key); slots.set(key, hit); hit.pending++; return hit; }
    let l = loading.get(key);
    if (!l) {
      l = { waiters: 0 };
      l.promise = (async () => {
        try {
          // sign-in may change who owns this khata while it loads: then read it again
          const seq = evicted.get(key) || 0;
          let row = await storage.loadKhata(key);
          if ((evicted.get(key) || 0) !== seq) row = await storage.loadKhata(key);
          const valid = row && row.data && row.data.shop;
          // never saved: a fresh khata in memory only; it is written on the first change
          const slot = { key, app, db: valid ? row.data : freshDb(), version: valid ? row.version : 0, owner: (valid && row.owner) || null, chain: Promise.resolve(), pending: l.waiters, dead: false, isBackup: !!(valid && row.data.backup) };
          slots.set(key, slot);
          for (const [oldKey, old] of slots) {        // drop least recently used, never one in use
            if (slots.size <= maxSlots) break;
            if (old.pending === 0) slots.delete(oldKey);
          }
          return slot;
        } finally { loading.delete(key); }
      })();
      loading.set(key, l);
    }
    l.waiters++;
    return l.promise;
  }
  // also evict when a request ends, so the cap holds once busy khatas go idle
  function release(slot) {
    slot.pending--;
    for (const [oldKey, old] of slots) {
      if (slots.size <= maxSlots) break;
      if (old.pending === 0) slots.delete(oldKey);
    }
  }

  let healthCache = null, healthInFlight = null;
  app.health = () => {
    if (healthCache && Date.now() - healthCache.at < HEALTH_CACHE_MS) return Promise.resolve(healthCache.h);
    // many pings at cache expiry share one database check
    if (!healthInFlight) healthInFlight = checkHealth().finally(() => { healthInFlight = null; });
    return healthInFlight;
  };
  async function checkHealth() {
    const t0 = Date.now();
    const h = await Promise.race([
      Promise.resolve().then(() => storage.health()).catch(() => ({ ok: false })),
      new Promise((r) => setTimeout(() => r({ ok: false }), HEALTH_WAIT_MS).unref())
    ]);
    healthCache = { at: Date.now(), h: { ok: !!h.ok, ms: typeof h.ms === 'number' ? h.ms : Date.now() - t0 } };
    return healthCache.h;
  }

  // Routes that change a khata (and so may create one on first save)
  const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
  const NO_SAVE = /^\/api\/(audio|stt|tts|ask|parse|understand)$/;
  // routes whose body is not JSON (audio; stock's CSV/photo import checks its own types)
  const RAW_BODY = /^\/api\/(audio|stt|understand|stock\/import\/preview)$/;

  // POST /api/session (ADR 004 §3.3): the signed-in user's khata, claiming or merging this phone's guest khata
  async function handleSession(req, res, identity) {
    if (!identity || identity.kind !== 'user') return fail(res, 401, auth.enabled ? 'auth_required' : 'auth_off');
    const r = app.limiter.check([{ key: 'session:ip:' + req.clientIp, perMin: 10 }]);
    if (!r.ok) return fail(res, 429, 'rate_limited', { retry_after: r.retryAfter }, { 'Retry-After': String(r.retryAfter) });
    if (!isJson(req)) return fail(res, 415, 'not_json');
    const b = await readJson(req);
    const out = await Auth.signInSession({
      storage, userId: identity.userId, guestKhataId: b.guest_khata, consent: b.consent,
      settle: async (id) => { const sl = slots.get(id); if (sl) await sl.chain; },
      evict: (id) => app.evict(id),
      // the guest's voice clips move with its entries, so they still play from the account's khata
      onMerged: (guestId, ownerId) => { try { app.audio.moveKhata(guestId, ownerId); } catch (e) { console.warn('[audio] move after merge failed', e && e.code); } }
    });
    ownerCache.set(identity.userId, out.khata_id);
    const slot = await getSlot(out.khata_id);
    try {
      return als.run(slot, () => send(res, 200, { khata_id: out.khata_id, outcome: out.outcome, merged: out.merged, setup_done: out.setup_done, state: stateView({ full: true }) }));
    } finally { release(slot); }
  }

  const server = http.createServer(async (req, res) => {
    securityHeaders(res, production, csp);
    let khataKey = null;
    try {
      const url = new URL(req.url, 'http://localhost');
      req.clientIp = clientIp(req, L.trustProxyHops);
      if (debugIp && !loggedHops) {
        // once, to check TRUST_PROXY_HOPS on the host: how many addresses the proxy chain sends (never the addresses)
        loggedHops = true;
        console.log('[debug-ip] x-forwarded-for entries:', String(req.headers['x-forwarded-for'] || '').split(',').filter((x) => x.trim()).length);
      }
      if (url.pathname.startsWith('/api/')) {
        if (await handleOpenApi(app, req, res, url)) return;
        // who is asking: a signed-in user (verified Bearer) or a guest (X-Khata); a bad Bearer is refused
        const identity = await auth.resolveIdentity(req);
        req.identity = identity;
        if (url.pathname === '/api/session' && req.method === 'POST') return await handleSession(req, res, identity);
        // H1: JSON writes must say they are JSON (a cross-site form or text/plain post cannot)
        const hasBody = req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT';
        if (hasBody && !RAW_BODY.test(url.pathname) && !isJson(req)) return fail(res, 415, 'not_json');
        // which khata (ADR 004 §3.2): the user's own; a guest's own unless it now belongs to an account;
        // no shared 'default' outside tests (H1)
        let pre = null;
        try {
          khataKey = await Auth.chooseKhata({ storage: ownerLookup, identity, allowDefault, ownerOf: async (id) => { pre = await getSlot(id); return pre.owner; } });
        } catch (e) { if (pre) release(pre); throw e; }
        let slot = pre;
        if (!slot || slot.key !== khataKey) { if (pre) release(pre); slot = await getSlot(khataKey); }
        try {
          // a backup copy is never opened as a khata, whatever id reaches it
          if (slot.isBackup) return fail(res, 404, 'not_found');
          // N3: saves per khata per minute
          if (WRITES.has(req.method) && !NO_SAVE.test(url.pathname)) {
            const w = app.limiter.check([{ key: 'write:k:' + khataKey, perMin: L.writePerMin }]);
            if (!w.ok) return fail(res, 429, 'rate_limited', { retry_after: w.retryAfter }, { 'Retry-After': String(w.retryAfter) });
          }
          // H2: a khata is created on its first save; cap how many one network creates per day
          if (WRITES.has(req.method) && !NO_SAVE.test(url.pathname) && !slot.version && !slot.counted) {
            const r = app.limiter.check([{ key: 'newkhata:ip:' + req.clientIp, perDay: L.newKhataPerIpPerDay }]);
            if (!r.ok) {
              console.warn('[limit] new khata', 'khata=' + khataTag(khataKey));
              return fail(res, 429, 'too_many_new_khatas', { retry_after: r.retryAfter }, { 'Retry-After': String(r.retryAfter) });
            }
            slot.counted = true;
          }
          return await als.run(slot, () => handleApi(req, res, url));
        } finally { release(slot); }
      }
      return serveStatic(req, res, url.pathname);
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      if (err instanceof Auth.AuthError) {
        if (err.status >= 500) console.warn('[auth]', err.code);
        return fail(res, err.status, err.code, err.retry ? { retry: true } : undefined);
      }
      if (err instanceof StorageError) {
        // log the error code and a khata hash only (audit L3)
        console.error('[storage]', err.code, 'khata=' + khataTag(khataKey));
        if (err.status === 503) return fail(res, 503, 'storage_unavailable', { retry: true });
        if (err.status === 400) return fail(res, 400, 'bad_request');
        return fail(res, 500, 'server_error');
      }
      if (err.code === 'too_large') {
        res.on('finish', () => setTimeout(() => req.destroy(), 1000).unref());   // stop a sender that keeps going
        return fail(res, 413, 'too_large');
      }
      if (err.status && err.status < 500) return fail(res, err.status, 'bad_request');
      // name and code plus where it happened; never the message (it can quote khata data)
      console.error('[server]', err && err.name, (err && err.code) || '', String((err && err.stack) || '').split('\n')[1] || '');
      return fail(res, 500, 'server_error');
    }
  });
  // An in-process request through the full handler (identity, khata choice, limits, validation): the
  // assistant carries out actions exactly as the phone's own taps would. Same caller, same khata.
  app.inject = (from, method, path, body) => new Promise((resolve) => {
    const buf = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(buf ? [buf] : []);
    const h = { 'content-type': 'application/json' };
    for (const k of ['x-khata', 'authorization', 'x-forwarded-for']) if (from.headers[k]) h[k] = from.headers[k];
    if (buf) h['content-length'] = String(buf.length);
    Object.assign(req, { method, url: path, headers: h, socket: { remoteAddress: from.socket && from.socket.remoteAddress } });
    const chunks = [];
    const res = {
      statusCode: 200, headersSent: false, _h: {}, _on: {},
      setHeader(k, v) { this._h[k.toLowerCase()] = v; }, getHeader(k) { return this._h[k.toLowerCase()]; },
      writeHead(st, hd) { this.statusCode = st; Object.assign(this._h, hd || {}); this.headersSent = true; return this; },
      write(c) { chunks.push(Buffer.from(c)); return true; },
      end(c) {
        if (c) chunks.push(Buffer.from(c));
        let json = null; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { json = null; }
        (this._on.finish || []).forEach((f) => f());
        resolve({ status: this.statusCode, json });
      },
      on(ev, f) { (this._on[ev] = this._on[ev] || []).push(f); return this; }, once(ev, f) { return this.on(ev, f); },
      emit() { return true; }, removeListener() { return this; }
    };
    server.emit('request', req, res);
  });
  app.evict = (id) => { evicted.set(id, (evicted.get(id) || 0) + 1); slots.delete(id); };
  app.server = server;
  app.close = () => new Promise((resolve) => { clearInterval(sweeper); server.closeAllConnections(); server.close(() => resolve()); });
  return app;
}

// Refuse to start rather than silently fall back to throw-away files in production.
function storageFromEnv(env) {
  const cfg = configFromEnv(env);
  if (cfg.driver !== 'json' && cfg.driver !== 'supabase') throw new Error('STORAGE must be "json" or "supabase"');
  if (cfg.driver === 'supabase') {
    const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'].filter((n) => !env[n]);
    if (missing.length) throw new Error('STORAGE=supabase needs ' + missing.join(' and ') + ' (set them in Render > Environment or .env)');
  }
  return createStorage(cfg);
}

if (require.main === module) {
  let storage;
  try { storage = storageFromEnv(process.env); }
  catch (e) {
    // StorageError / our own messages name the variable, never its value
    console.error('Bol-Khata cannot start: ' + e.message);
    process.exit(1);
  }
  const app = createApp({ storage });
  app.server.listen(PORT, async () => {
    const mode = KEYS.wispr ? 'Wispr Flow API' : KEYS.sarvam ? 'Sarvam AI' : 'browser speech (no keys needed)';
    console.log(`Bol-Khata running on http://localhost:${PORT}  |  speech: ${mode}  |  understanding: ${AI_PROVIDER ? AI_PROVIDER + ' AI + rules' : 'built-in rules'}`);
    const h = await app.health();
    console.log(`storage: ${storage.name}${storage.name === 'supabase' ? ' (Mumbai)' : ''} | db ${h.ok ? 'ok' : 'DOWN'} ${h.ms} ms | auth: ${app.auth.mode()} | ai mode: ${app.aiMode}`);
  });
}
module.exports = { createApp, mergeDocs, freshDb, storageFromEnv, MSG, backupIdsFor, backupSecretFrom, greetingFor };
