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

fs.mkdirSync(AUDIO_DIR, { recursive: true });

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
// JSON error with a friendly message in both languages (message = both, for older clients' toasts)
const MSG = {
  storage_unavailable: ['Khata abhi save nahi ho paaya. Entry phone par rakhi hai, thodi der mein apne aap bhej denge.', 'Could not save right now. The entry is kept on this phone and will be sent again shortly.'],
  bad_amount: ['Rakam sahi nahi hai. 1 se 1,00,00,000 ke beech likhein.', 'That amount is not valid. Use 1 to 1,00,00,000.'],
  not_found: ['Yeh cheez nahi mili.', 'Not found.'],
  too_large: ['Bheja gaya data bahut bada hai.', 'The data sent is too large.'],
  server_error: ['Kuch gadbad ho gayi. Dobara koshish karein.', 'Something went wrong. Please try again.']
};
function fail(res, status, error, extra, headers) {
  const [hi, en] = MSG[error] || MSG.server_error;
  send(res, status, Object.assign({ error, message: hi + ' / ' + en, message_hi: hi, message_en: en }, extra || {}), headers);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, over = false;
    // over the limit: stop keeping the bytes and let the caller answer 413; the connection is closed
    // only after that answer is sent (destroying here would drop the answer too)
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > (limit || 2e6)) { over = true; chunks.length = 0; reject(Object.assign(new Error('too large'), { status: 413, code: 'too_large' })); }
      else chunks.push(c);
    });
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

// The AI reads the whole sentence (any Indian language) and lists every money movement in it.
// The app checks its answer against what was actually said before anything is saved.
const SARVAM_LLM_MODEL = process.env.SARVAM_LLM_MODEL || 'sarvam-105b';
const AI_PROVIDER = KEYS.anthropic ? 'anthropic' : KEYS.llm ? 'llm' : KEYS.sarvam ? 'sarvam' : null;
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
    if (!r.ok) { const e = new Error('ai ' + r.status + ' ' + text.slice(0, 200)); e.status = r.status; throw e; }
    return JSON.parse(text);
  } finally { clearTimeout(timer); }
}

async function aiChat(system, user, opts) {
  opts = opts || {};
  if (AI_PROVIDER === 'anthropic') {
    const j = await postJson('https://api.anthropic.com/v1/messages', { 'x-api-key': KEYS.anthropic, 'anthropic-version': '2023-06-01' },
      { model: ANTHROPIC_MODEL, max_tokens: opts.maxTokens || 500, system, messages: [{ role: 'user', content: user }] });
    return (j.content || []).map((b) => b.text || '').join('');
  }
  if (AI_PROVIDER === 'llm') {
    const j = await postJson(LLM_BASE_URL.replace(/\/$/, '') + '/chat/completions', { Authorization: 'Bearer ' + KEYS.llm },
      { model: LLM_MODEL, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
    return j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
  }
  const body = { model: SARVAM_LLM_MODEL, temperature: 0, max_tokens: opts.maxTokens || 600, reasoning_effort: null,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  if (opts.json) body.response_format = { type: 'json_object' };
  let j;
  try { j = await postJson('https://api.sarvam.ai/v1/chat/completions', { 'api-subscription-key': KEYS.sarvam }, body); }
  catch (e) {
    if (!(opts.json && (e.status === 400 || e.status === 422))) throw e;
    delete body.response_format;
    j = await postJson('https://api.sarvam.ai/v1/chat/completions', { 'api-subscription-key': KEYS.sarvam }, body);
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
    const bal = mine.reduce((a, e) => a + (e.intent === 'payment' ? -e.amount : e.amount), 0);
    const lastPay = mine.filter((e) => e.intent === 'payment').pop(), lastCredit = mine.filter((e) => e.intent === 'credit').pop();
    return { name: c.display_name, also_called: c.aliases || [], balance: bal, has_phone: !!c.phone,
      last_payment: lastPay ? { date: dayKey(lastPay.created_at), amount: lastPay.amount } : null,
      last_credit: lastCredit ? { date: dayKey(lastCredit.created_at), amount: lastCredit.amount } : null,
      days_since_last_payment: lastPay ? Math.floor((now - Date.parse(lastPay.created_at)) / dayMs) : null };
  });
  return {
    shop: db.shop.name, today: todayKey,
    today_totals: period(live.filter((e) => dayKey(e.created_at) === todayKey)),
    yesterday_totals: period(live.filter((e) => dayKey(e.created_at) === yKey)),
    last_7_days: period(since(7)), last_30_days: period(since(30)),
    total_due: customers.reduce((a, c) => a + Math.max(0, c.balance), 0),
    customer_count: customers.length, customers
  };
}

async function llmParse(text, customers) {
  const names = customers.map((c) => c.display_name + (c.aliases && c.aliases.length ? ' (also called ' + c.aliases.join(', ') + ')' : '')).join('; ');
  const user = `Known customers: ${names || 'none'}\nSentence: ${text}`;
  const raw = await aiChat(LLM_INSTRUCTIONS, user, { json: true });
  const m = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('ai: no json');
  return JSON.parse(m[0]);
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
    return send(res, 200, {
      stt: KEYS.wispr ? 'wispr' : KEYS.sarvam ? 'sarvam' : 'browser',
      tts: KEYS.sarvam ? 'sarvam' : 'browser',
      llm: !!AI_PROVIDER,
      ai: AI_PROVIDER,
      build: BUILD,
      keys: { wispr: !!KEYS.wispr, sarvam: !!KEYS.sarvam, llm: !!(KEYS.llm || KEYS.anthropic) }
    });
    return true;
  }
  return false;
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (p === '/api/state' && m === 'GET') return send(res, 200, stateView());

  if (p === '/api/shop' && m === 'POST') {
    const b = await readJson(req);
    for (const k of ['name', 'language', 'upi_id', 'owner_name']) if (typeof b[k] === 'string') S().db.shop[k] = b[k].trim().slice(0, 80);
    await commit();
    return send(res, 200, stateView());
  }

  // first-run setup / "start afresh": an empty khata, or the demo shop
  if (p === '/api/reset' && m === 'POST') {
    const b = await readJson(req);
    if (b.confirm !== 'yes') return send(res, 400, { error: 'confirm required' });
    const shop = { name: String(b.name || '').trim().slice(0, 80) || 'Meri Dukaan', language: String(b.language || 'hi').slice(0, 5), upi_id: String(b.upi_id || '').trim().slice(0, 80), owner_name: '' };
    const gen = Math.max(Date.now(), (Number(S().db.gen) || 0) + 1);   // a new khata generation: see mergeDocs
    S().db = b.demo ? seedDemo() : { shop, customers: [], entries: [] };
    S().db.gen = gen;
    if (b.demo) { S().db.shop.language = shop.language; }
    await commit();
    return send(res, 200, stateView());
  }

  if (p === '/api/customers' && m === 'POST') {
    const b = await readJson(req);
    // a retry of the same "add customer" (same client_id) must not create a second person
    const clientId = typeof b.client_id === 'string' && /^[\w-]{1,64}$/.test(b.client_id) ? b.client_id : null;
    if (clientId) {
      const existing = S().db.customers.find((c) => c.client_id === clientId);
      if (existing) return send(res, 200, { customer: customerView(existing), state: stateView(), duplicate: true });
    }
    const name = String(b.display_name || '').trim();
    if (!name) return send(res, 400, { error: 'name required' });
    let phone = null;
    if (b.phone) {
      const v = Parser.validatePhone(b.phone);
      if (!v.ok) return send(res, 400, { error: 'bad phone', message: v.message });
      phone = v.phone;
    }
    const c = {
      id: id('c'), client_id: clientId, display_name: name.slice(0, 60), english_name: String(b.english_name || Parser.transliterate(name)).slice(0, 60),
      aliases: Array.isArray(b.aliases) ? b.aliases.slice(0, 10) : [], phone, phone_source: phone ? (b.phone_source || 'keypad') : null,
      language: b.language || S().db.shop.language || 'hi', receipts_on: false, created_at: new Date().toISOString()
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
    into.aliases = Array.from(new Set(into.aliases.concat(from.aliases, [from.display_name])));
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
        const a = typeof b.amount === 'number' || typeof b.amount === 'string' ? Number(b.amount) : NaN;
        if (!isFinite(a) || a <= 0 || a > 10000000) return fail(res, 400, 'bad_amount');
        e.amount = Math.round(a * 100) / 100;
      }
      if (b.status === 'saved') e.status = 'saved';
    }
    await commit();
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

  if (p === '/api/ask' && m === 'POST') {
    if (!AI_PROVIDER) return send(res, 501, { error: 'key not set' });
    const b = await readJson(req);
    const lang = { en: 'English', hi: 'Hinglish (Hindi in Roman letters, simple words)', mr: 'Marathi', ta: 'Tamil', bn: 'Bengali', gu: 'Gujarati' }[String(b.lang || S().db.shop.language || 'hi').slice(0, 2)] || 'Hinglish';
    try {
      const answer = await aiChat(ASK_INSTRUCTIONS.replace('LANG', lang), `Data: ${JSON.stringify(khataFacts())}\n\nQuestion: ${String(b.text || '').slice(0, 300)}`, { maxTokens: 300 });
      return send(res, 200, { answer: answer.replace(/\*\*/g, '').slice(0, 400) });
    } catch (err) { console.warn('[ask]', err.message); return send(res, 502, { error: 'ai failed' }); }
  }

  if (p === '/api/parse' && m === 'POST') {
    if (!AI_PROVIDER) return send(res, 501, { error: 'key not set' });
    const b = await readJson(req);
    const t0 = Date.now();
    try { const result = await llmParse(String(b.text || '').slice(0, 500), S().db.customers); return send(res, 200, { result, ms: Date.now() - t0, provider: AI_PROVIDER }); }
    catch (err) { console.warn('[ai]', err.message); return send(res, 502, { error: 'ai failed', detail: String(err.message).slice(0, 200) }); }
  }

  return fail(res, 404, 'not_found');
}

// createApp({ storage }) -> { server, storage, health, close }. Tests inject their own storage;
// `node server.js` builds one from STORAGE / SUPABASE_URL / SUPABASE_SERVICE_KEY / DATA_DIR.
function createApp({ storage, maxSlots = MAX_IN_MEMORY } = {}) {
  storage = storage || createStorage(configFromEnv());
  const slots = new Map();      // LRU of khatas in memory, most recent last
  const loading = new Map();    // khata id -> load in progress (concurrent first requests share it)
  const app = { storage, slots };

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
          const row = await storage.loadKhata(key);
          const valid = row && row.data && row.data.shop;
          // never saved: a fresh khata in memory only; it is written on the first change
          const slot = { key, app, db: valid ? row.data : freshDb(), version: valid ? row.version : 0, chain: Promise.resolve(), pending: l.waiters, dead: false };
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

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        if (await handleOpenApi(app, req, res, url)) return;
        const k = String(req.headers['x-khata'] || '');
        const slot = await getSlot(/^[a-z0-9]{16,40}$/.test(k) ? k : 'default');
        try { return await als.run(slot, () => handleApi(req, res, url)); }
        finally { release(slot); }
      }
      const am = url.pathname.match(/^\/audio\/(a_[a-f0-9]+\.(webm|wav))$/);
      if (am) {
        const f = path.join(AUDIO_DIR, am[1]);
        if (!fs.existsSync(f)) return fail(res, 404, 'not_found');
        res.writeHead(200, { 'Content-Type': am[2] === 'wav' ? 'audio/wav' : 'audio/webm' });
        return fs.createReadStream(f).pipe(res);
      }
      return serveStatic(req, res, decodeURIComponent(url.pathname));
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      if (err instanceof StorageError) {
        // StorageError messages hold a khata id and a status code at most: safe to log
        console.error('[storage]', err.code, err.message);
        if (err.status === 503) return fail(res, 503, 'storage_unavailable', { retry: true });
        if (err.status === 400) return send(res, 400, { error: 'bad khata id' });
        return fail(res, 500, 'server_error');
      }
      if (err.code === 'too_large') {
        res.on('finish', () => setTimeout(() => req.destroy(), 1000).unref());   // stop a sender that keeps going
        return fail(res, 413, 'too_large', undefined, { Connection: 'close' });
      }
      if (err.status && err.status < 500) return send(res, err.status, { error: err.message });
      console.error('[server]', err && err.message);
      return fail(res, 500, 'server_error');
    }
  });
  app.server = server;
  app.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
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
    console.log(`storage: ${storage.name}${storage.name === 'supabase' ? ' (Mumbai)' : ''} | db ${h.ok ? 'ok' : 'DOWN'} ${h.ms} ms`);
  });
}
module.exports = { createApp, mergeDocs, freshDb, storageFromEnv };
