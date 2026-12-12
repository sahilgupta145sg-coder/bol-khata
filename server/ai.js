// AI-first voice understanding (ADR 002): Sarvam Saaras v4 hears the shop (customer names as
// keyterms), Sarvam-105B reads the sentence into a strict JSON form, and the rules parser's
// validateAiRead() checks every rupee and name before anything is shown. Zero dependencies.
//
// Everything that touches the network takes `deps.fetch`, so tests never call Sarvam. Nothing here
// logs a transcript, a name, a phone number or a key (CLAUDE.md conventions).
'use strict';

const P = require('../public/parser.js');

const SARVAM_BASE = 'https://api.sarvam.ai';
const STT_MODEL = 'saaras:v4';         // keyterms only work on v4
const LLM_MODEL = 'sarvam-105b';
const LANG_BCP = { hi: 'hi-IN', en: 'en-IN', mr: 'mr-IN', ta: 'ta-IN', bn: 'bn-IN', gu: 'gu-IN' };

// Time budget (ADR 002 §4.2). The phone races 4.5 s; the server answers by 4.2 s so the phone
// always gets at least the transcript back and falls back to the rules card.
const TIMEOUTS = { sttMs: 2500, deadlineMs: 4200, clientMs: 4500, secondReadMinMs: 1800 };
const MAX_KEYTERMS = 50, KEYTERM_CUSTOMERS = 35, KEYTERM_ITEMS = 15;

// ---------------------------------------------------------------------------
// Mode switch: AI_MODE=ai_first | assist | off (ADR also says "first": same thing)
// ---------------------------------------------------------------------------
function aiModeFromEnv(env) {
  const v = String((env || process.env).AI_MODE || '').trim().toLowerCase();
  if (v === 'ai_first' || v === 'first') return 'ai_first';
  if (v === 'off') return 'off';
  return 'assist';                       // today's behaviour: rules boss, AI double-checks
}

// Per-utterance rupee estimate from the response `usage` (rates in env: intro pricing ends 31 Dec 2026)
const DEFAULT_RATES = { stt_min: 0.49, in: 10, cached: 0.25, out: 25 };   // ₹/min, ₹ per 1M tokens
function ratesFromEnv(env) {
  try { return Object.assign({}, DEFAULT_RATES, JSON.parse((env || process.env).SARVAM_RATES_JSON || '{}')); }
  catch (e) { return Object.assign({}, DEFAULT_RATES); }
}
function costInr({ sttSeconds = 0, usage = null } = {}, rates = DEFAULT_RATES) {
  const u = usage || {};
  const cached = Number((u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0);
  const input = Math.max(0, Number(u.prompt_tokens || 0) - cached), out = Number(u.completion_tokens || 0);
  return (sttSeconds / 60) * rates.stt_min + (input * rates.in + cached * rates.cached + out * rates.out) / 1e6;
}

// ---------------------------------------------------------------------------
// Hearing: Saaras v4 with the shop's own names as keyterms
// ---------------------------------------------------------------------------
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f"\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// 35 customers (most recently active first) + 15 stock items; unused item slots go to customers.
// entries (optional) rank customers by their latest entry.
function buildKeyterms(customers, items, entries) {
  const last = new Map();
  for (const e of entries || []) if (e && e.customer_id && (!last.has(e.customer_id) || e.created_at > last.get(e.customer_id))) last.set(e.customer_id, e.created_at);
  const cs = (customers || []).filter((c) => c && c.display_name).map((c, i) => ({ c, i, at: last.get(c.id) || '' }))
    .sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : a.i - b.i)).map((x) => x.c);
  const itemTerms = (items || []).map((it) => it && (it.name || (Array.isArray(it.names) && it.names[0]))).filter(Boolean).map((n) => clean(n, 60));
  const out = [], seen = new Set();
  const add = (t) => { const k = t.toLowerCase(); if (t && !seen.has(k) && out.length < MAX_KEYTERMS) { seen.add(k); out.push(t); } };
  const itemsWanted = Math.min(KEYTERM_ITEMS, itemTerms.length);
  for (const c of cs) { if (out.length >= MAX_KEYTERMS - itemsWanted) break; add(clean(c.display_name, 60)); }
  for (const t of itemTerms.slice(0, itemsWanted)) add(t);
  // room left: aliases / english names of the same recent customers
  for (const c of cs) for (const a of [c.english_name].concat(c.aliases || [])) if (typeof a === 'string') add(clean(a, 60));
  return out;
}

// Hindi/English: words as spoken (numbers come back as digits). Other languages: translated to English
// so the same reading works everywhere.
function sttMode(lang) { return lang === 'hi' || lang === 'en' ? 'transcribe' : 'translate'; }
function buildSttForm({ wav, lang, keyterms, model }) {
  const fd = new FormData();
  fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  fd.append('model', model || STT_MODEL);
  fd.append('mode', sttMode(lang));
  if (LANG_BCP[lang]) fd.append('language_code', LANG_BCP[lang]);
  if (keyterms && keyterms.length) fd.append('keyterms', JSON.stringify(keyterms.slice(0, MAX_KEYTERMS)));
  return fd;
}

// Runs fn(signal) and gives up after ms (aborting it), even if the fetch ignores the signal.
async function withTimeout(ms, fn) {
  const ctrl = new AbortController();
  let timer;
  const late = new Promise((_, rej) => { timer = setTimeout(() => { ctrl.abort(); rej(Object.assign(new Error('timeout'), { code: 'timeout' })); }, Math.max(1, ms)); });
  try { return await Promise.race([fn(ctrl.signal), late]); } finally { clearTimeout(timer); }
}
const httpError = (where, status) => Object.assign(new Error(where + ' ' + status), { status, code: 'http' });

async function transcribe(wav, ctx, deps) {
  ctx = ctx || {}; deps = deps || {};
  const f = deps.fetch || fetch, base = deps.base || SARVAM_BASE, t0 = Date.now();
  const keyterms = buildKeyterms(ctx.customers, ctx.items, ctx.entries);
  const call = (withTerms) => withTimeout(deps.sttMs || TIMEOUTS.sttMs, (signal) => f(base + '/speech-to-text', {
    method: 'POST', headers: { 'api-subscription-key': deps.key }, signal,
    body: buildSttForm({ wav, lang: ctx.lang, keyterms: withTerms ? keyterms : [], model: deps.sttModel })
  }));
  let r = await call(true);
  if ((r.status === 400 || r.status === 422) && keyterms.length) r = await call(false);   // keyterms refused: plain retry
  if (!r.ok) throw httpError('sarvam stt', r.status);
  const j = await r.json();
  return { transcript: String(j.transcript || '').slice(0, 500), language: j.language_code || LANG_BCP[ctx.lang] || null,
    language_probability: j.language_probability == null ? null : j.language_probability, provider: 'sarvam', mode: sttMode(ctx.lang), ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------
// Reading: Sarvam-105B fills a strict JSON form (prompt v2, ADR 002 §4.3)
// ---------------------------------------------------------------------------
const nullable = (schema) => Object.assign({}, schema, { type: [schema.type, 'null'] });
const READ_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['intent', 'heard_unclear', 'entries', 'customer_name', 'phone', 'language', 'shop_name'],
  properties: {
    intent: { type: 'string', enum: ['entries', 'balance_query', 'today_total', 'top_dues', 'reminder', 'add_phone', 'undo', 'summary', 'set_language', 'set_shop_name', 'help', 'question', 'stock', 'unknown'] },
    heard_unclear: { type: 'boolean' },
    entries: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['customer_ref', 'customer_candidates', 'name_as_spoken', 'type', 'amount', 'amount_spoken', 'items'],
      properties: {
        customer_ref: nullable({ type: 'string' }),
        customer_candidates: { type: 'array', items: { type: 'string' } },
        name_as_spoken: nullable({ type: 'string' }),
        type: { type: 'string', enum: ['credit', 'payment', 'cash_for_goods'] },
        amount: { type: 'number' },
        amount_spoken: nullable({ type: 'string' }),
        items: { type: 'array', items: {
          type: 'object', additionalProperties: false, required: ['item_ref', 'name_as_spoken', 'qty', 'unit'],
          properties: { item_ref: nullable({ type: 'string' }), name_as_spoken: { type: 'string' }, qty: nullable({ type: 'number' }), unit: nullable({ type: 'string' }) }
        } }
      }
    } },
    customer_name: nullable({ type: 'string' }),
    phone: nullable({ type: 'string' }),
    language: nullable({ type: 'string' }),
    shop_name: nullable({ type: 'string' })
  }
};

const SYSTEM_V2 = `You turn ONE sentence spoken by an Indian kirana (grocery) shop owner into JSON for his credit ledger (khata).
The sentence is a speech transcript from a noisy shop. It can be Hindi, Hinglish, English, Marathi, Tamil, Bengali or Gujarati, in any script, mixed freely. Names and numbers may be misheard: use KNOWN CUSTOMERS and KNOWN ITEMS to recover what was meant (Barma -> Verma, Sarma -> Sharma, Pinki -> Pinky, "5 so" / "paanch so" / "panch sho" -> 500).
Return ONLY JSON matching the schema. Fill every field; use null or [] when empty.

Entry types:
- credit: the customer now owes this much MORE (udhaar, "likh do", "khate mein", baaki, owes, the unpaid rest of a purchase).
- payment: money the customer paid towards what he already owed (diye, jama, mile, bheje, chukaye, wapas, paid, gave, cleared).
- cash_for_goods: cash paid on the spot for goods bought in this same sentence. It does not touch the ledger.

Rules:
1. Goods bought and partly paid: total 800, paid 300 -> cash_for_goods 300 + credit 500 (the rest).
2. "X ne 200 diye aur 200 udhaar" in one sentence = one purchase of 400: cash_for_goods 200 + credit 200. Only when the money is for OLD dues ("purane hisaab ke", "jama kiye", "chukaye", "wapas kiye") or a separate later step ("uske baad", "phir") is it payment + credit.
3. Amounts are rupees. Quantities of goods (2 kilo, 1 packet, 200 gram) are items, never amounts. "likh do" / "kar do" means "write it / do it", not 2.
4. Indian number words: sau 100, dedh sau 150, dhai sau 250, saadhe teen sau 350, paune paanch sau 475, sava do hazaar 2250, "one fifty" 150.
5. For every entry copy the exact words of the sentence that gave the amount into amount_spoken (e.g. "paanch so", "500", "dhai sau").
6. customer_ref: pick ONLY an id from KNOWN CUSTOMERS. name_as_spoken: the name exactly as it appears in the sentence. If the person is not in the list, customer_ref = null. If unsure between two people, customer_ref = null and put both ids in customer_candidates. Pronouns (usne, unhone, uska, he, she) mean the person already named. Never invent a name; null if nobody is named.
7. Never invent an amount. The only amount you may calculate is the unpaid rest of a purchase (total minus paid).
8. A question, a promise (kal denge, dega), a refusal (nahi diye) or the shop's own expenses (kiraya, bijli bill) is NOT an entry: entries = [] and intent is not "entries".
9. "kitna baaki" -> balance_query; "yaad dilao" / remind -> reminder; aaj ka hisaab -> today_total; sabse zyada baaki -> top_dues; number jodo -> add_phone (phone = digits); galti / hatao -> undo; speak another language -> set_language (language = hi|en|mr|ta|bn|gu); rename shop -> set_shop_name; madad -> help; any other question about the khata -> question.
10. "poora hisaab clear" with no amount: intent entries, entries = [], customer_name = the person.
11. If the transcript looks garbled or you are guessing, set heard_unclear = true.
The examples below use example ids (c_ex1...), not real ones.`;

// Few-shot examples: accents, code-mixing and STT errors (ADR 002 §4.6). voice-qa extends this list.
const E = (ref, name, type, amount, spoken, items) => ({ customer_ref: ref, customer_candidates: [], name_as_spoken: name, type, amount, amount_spoken: spoken, items: items || [] });
const R = (entries, extra) => Object.assign({ intent: 'entries', heard_unclear: false, entries, customer_name: null, phone: null, language: null, shop_name: null }, extra);
const FEW_SHOTS = [
  ['Barma ji ne paanch so diye', R([E('c_ex1', 'Barma ji', 'payment', 500, 'paanch so')])],
  ['Sarma ji ka teen sau likh do', R([E('c_ex2', 'Sarma ji', 'credit', 300, 'teen sau')])],
  ['Pinki ko pachas udhar', R([E('c_ex3', 'Pinki', 'credit', 50, 'pachas')])],
  ['Bermaji panch sho taka dilo', R([E('c_ex1', 'Bermaji', 'payment', 500, 'panch sho')])],
  ['Patil kaka na shambhar rupaye udhaar', R([E('c_ex4', 'Patil kaka', 'credit', 100, 'shambhar')])],
  ['Murugan five hundred credit, he paid two hundred', R([E('c_ex5', 'Murugan', 'credit', 500, 'five hundred'), E('c_ex5', 'he', 'payment', 200, 'two hundred')])],
  ['Verma ji one fifty udhaar', R([E('c_ex1', 'Verma ji', 'credit', 150, 'one fifty')])],
  ['haan toh woh Rakesh ka na, dhai sau, khate mein', R([E('c_ex6', 'Rakesh', 'credit', 250, 'dhai sau')])],
  ['राकेश शर्मा ने 300 दिए, 500 उधार', R([E('c_ex6', 'राकेश शर्मा', 'cash_for_goods', 300, '300'), E('c_ex6', null, 'credit', 500, '500')])],
  ['Verma ji ne purane hisaab ke 500 diye aur 200 udhaar', R([E('c_ex1', 'Verma ji', 'payment', 500, '500'), E('c_ex1', null, 'credit', 200, '200')])],
  ['Pinky ne 2 kilo cheeni li, 90 rupaye udhaar', R([E('c_ex3', 'Pinky', 'credit', 90, '90', [{ item_ref: null, name_as_spoken: 'cheeni', qty: 2, unit: 'kg' }])])],
  ['Naya grahak Salim bhai 400 udhaar', R([E(null, 'Salim bhai', 'credit', 400, '400')])],
  ['Verma ji ne 500 nahi diye', R([], { intent: 'unknown' })],
  ['Pinky kal 200 degi', R([], { intent: 'unknown' })],
  ['Kisne sabse zyada udhaar liya?', R([], { intent: 'top_dues' })],
  ['Verma ji ne poora hisaab clear kar diya', R([], { customer_name: 'Verma ji' })]
];
const EXAMPLE_CUSTOMERS = 'c_ex1 | Verma ji | वर्मा जी\nc_ex2 | Sharma ji\nc_ex3 | Pinky | पिंकी\nc_ex4 | Patil kaka\nc_ex5 | Murugan\nc_ex6 | Rakesh Sharma';

function fewShotText() {
  return 'Example customers (id | name | also called):\n' + EXAMPLE_CUSTOMERS + '\n\nExamples:\n' +
    FEW_SHOTS.map(([s, r]) => `"${s}" -> ${JSON.stringify(r)}`).join('\n');
}

// Per-shop lists: ids, names, aliases (≤150 customers, ≤100 items, ≤6 KB), most recently active first.
function buildShopContext({ customers, items, entries, lang } = {}, maxBytes = 6000) {
  const order = buildKeyterms(customers, [], entries);   // recency order of display names
  const rank = new Map(order.map((n, i) => [n.toLowerCase(), i]));
  const cs = (customers || []).filter((c) => c && c.id && c.display_name)
    .map((c, i) => ({ c, r: rank.has(clean(c.display_name, 60).toLowerCase()) ? rank.get(clean(c.display_name, 60).toLowerCase()) : 1000 + i }))
    .sort((a, b) => a.r - b.r).slice(0, 150).map((x) => x.c);
  const lines = ['KNOWN CUSTOMERS (id | name | also called):'];
  let size = 0;
  for (const c of cs) {
    const also = [c.english_name].concat(c.aliases || []).filter((a) => typeof a === 'string' && a).slice(0, 5).map((a) => clean(a, 40));
    const line = clean(c.id, 40) + ' | ' + clean(c.display_name, 60) + (also.length ? ' | ' + also.join(', ') : '');
    size += Buffer.byteLength(line) + 1;
    if (size > maxBytes) break;
    lines.push(line);
  }
  if (lines.length === 1) lines.push('(none yet)');
  const its = (items || []).filter((it) => it && it.id).slice(0, 100);
  if (its.length) {
    lines.push('KNOWN ITEMS (id | names | unit):');
    for (const it of its) lines.push(clean(it.id, 40) + ' | ' + [it.name].concat(it.names || []).filter(Boolean).slice(0, 5).map((n) => clean(n, 30)).join(', ') + ' | ' + clean(it.unit || '', 10));
  }
  lines.push('SHOP LANGUAGE: ' + (LANG_BCP[lang] ? lang : 'hi'));
  return lines.join('\n');
}

// Fixed part first, shop lists next, the sentence last (so the long prefix can be cached).
// format: 'json_schema' | 'json_object' | 'none'
function buildChatBody(text, ctx, format, model) {
  ctx = ctx || {};
  const system = SYSTEM_V2 + '\n\n' + fewShotText() + '\n\n' + buildShopContext(ctx);
  const user = 'Sentence: ' + String(text || '').slice(0, 500) + (ctx.previousCard ? '\nPrevious card: ' + clean(ctx.previousCard, 200) : '');
  const body = { model: model || LLM_MODEL, temperature: 0, max_tokens: 500, reasoning_effort: null,   // thinking off: it eats max_tokens and time
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  if (format === 'json_schema') body.response_format = { type: 'json_schema', json_schema: { name: 'khata_read_v2', strict: true, schema: READ_SCHEMA } };
  else if (format === 'json_object') body.response_format = { type: 'json_object' };
  return body;
}

function parseReadJson(content) {
  const s = String(content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) throw Object.assign(new Error('ai: no json'), { code: 'bad_json' });
  try { return JSON.parse(m[0]); } catch (e) { throw Object.assign(new Error('ai: bad json'), { code: 'bad_json' }); }
}

// One read of the sentence. json_schema -> json_object -> plain on 400/422 (older deployments).
// ms = time left for this read; the whole chain shares it.
async function readText(text, ctx, deps) {
  deps = deps || {};
  const f = deps.fetch || fetch, base = deps.base || SARVAM_BASE, t0 = Date.now();
  const ms = deps.ms || TIMEOUTS.deadlineMs;
  let calls = 0, usage = null;
  for (const format of ['json_schema', 'json_object', 'none']) {
    const left = ms - (Date.now() - t0);
    if (left <= 50) throw Object.assign(new Error('timeout'), { code: 'timeout' });
    calls++;
    if (deps.spendCall) deps.spendCall();   // every paid call is booked, retries included
    const r = await withTimeout(left, (signal) => f(base + '/v1/chat/completions', {
      method: 'POST', signal, headers: { 'api-subscription-key': deps.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildChatBody(text, ctx, format, deps.model))
    }));
    if (r.status === 400 || r.status === 422) continue;
    if (!r.ok) throw httpError('sarvam llm', r.status);
    const j = await r.json();
    usage = j.usage || null;
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    return { result: parseReadJson(msg ? msg.content : ''), ms: Date.now() - t0, calls, usage, provider: 'sarvam' };
  }
  throw httpError('sarvam llm', 400);
}

// ---------------------------------------------------------------------------
// One chat call returning JSON, for the shop assistant (ADR 005): reasoning ON, strict json_schema,
// falling back to json_object on 400/422 (older deployments). Every HTTP call is booked via
// deps.spendCall before it goes out. -> { content, usage, calls, ms }
// ---------------------------------------------------------------------------
async function chatJson(messages, responseFormat, deps) {
  deps = deps || {};
  const f = deps.fetch || fetch, base = deps.base || SARVAM_BASE, t0 = Date.now();
  const ms = deps.ms || TIMEOUTS.clientMs;
  let calls = 0;
  for (const format of [responseFormat, { type: 'json_object' }]) {
    const left = ms - (Date.now() - t0);
    if (left <= 50) throw Object.assign(new Error('timeout'), { code: 'timeout' });
    calls++;
    if (deps.spendCall) deps.spendCall();
    const body = { model: deps.model || LLM_MODEL, temperature: 0, max_tokens: deps.maxTokens || 2000, messages };
    if (deps.reasoning) body.reasoning_effort = deps.reasoning; else body.reasoning_effort = null;
    if (format) body.response_format = format;
    const r = await withTimeout(left, (signal) => f(base + '/v1/chat/completions', {
      method: 'POST', signal, headers: { 'api-subscription-key': deps.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }));
    if ((r.status === 400 || r.status === 422) && format && format.type !== 'json_object') continue;
    if (!r.ok) throw httpError('sarvam llm', r.status);
    const j = await r.json();
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    return { content: msg ? String(msg.content || '') : '', usage: j.usage || null, calls, ms: Date.now() - t0 };
  }
  throw httpError('sarvam llm', 400);
}

// ---------------------------------------------------------------------------
// The whole pipeline for POST /api/understand (ADR 002 §5)
// input: { text } (browser speech) or { wav, seconds } (recorded clip)
// ctx:   { lang, customers, items, entries, previousCard }
// deps:  { fetch, key, base, mode, gate(kind) -> null|'budget'|'quota', spend(kind, info), now }
// -> { transcript, stt, ai, fallback_reason, timings }  or  { error: 'stt_failed'|'key_not_set'|'empty_audio', fallback_reason }
// Any AI failure returns ai:null + fallback_reason: the phone then uses the rules exactly as today.
// ---------------------------------------------------------------------------
async function understand(input, ctx, deps) {
  input = input || {}; ctx = ctx || {}; deps = deps || {};
  const t0 = Date.now(), deadline = deps.deadlineMs || TIMEOUTS.deadlineMs;
  const mode = deps.mode || 'assist';
  const gate = deps.gate || (() => null), spend = deps.spend || (() => {});
  const out = { transcript: null, stt: null, ai: null, fallback_reason: null, timings: {} };
  let text = typeof input.text === 'string' ? input.text.slice(0, 500).trim() : '';

  if (input.wav) {
    if (!deps.key) return Object.assign(out, { error: 'key_not_set', fallback_reason: 'no_key' });
    if (!input.wav.length) return Object.assign(out, { error: 'empty_audio' });
    const g = gate('stt');
    if (g) return Object.assign(out, { error: g, fallback_reason: g });
    try {
      spend('stt', { seconds: input.seconds || 0 });
      out.stt = await transcribe(input.wav, ctx, Object.assign({}, deps, { sttMs: Math.min(deps.sttMs || TIMEOUTS.sttMs, deadline) }));
      text = out.stt.transcript.trim();
      out.timings.stt_ms = out.stt.ms;
    } catch (e) {
      return Object.assign(out, { error: 'stt_failed', fallback_reason: e.code === 'timeout' ? 'timeout' : 'ai_error' });
    }
    if (!text) return Object.assign(out, { transcript: '', error: 'stt_failed', fallback_reason: 'ai_error' });
  }
  out.transcript = text;
  if (!text) return Object.assign(out, { fallback_reason: 'ai_error' });
  if (mode === 'off') return Object.assign(out, { fallback_reason: 'off' });
  if (!deps.key) return Object.assign(out, { fallback_reason: 'no_key' });
  const g = gate('llm');
  if (g) return Object.assign(out, { fallback_reason: g });
  const left = deadline - (Date.now() - t0);
  if (left < 300) return Object.assign(out, { fallback_reason: 'timeout' });
  try {
    const read = await readText(text, ctx, Object.assign({}, deps, { ms: left, spendCall: () => spend('llm', {}) }));
    out.ai = read;
    out.timings.llm_ms = read.ms;
    if (read.usage) spend('llm_usage', { usage: read.usage });
  } catch (e) {
    out.fallback_reason = e.code === 'timeout' ? 'timeout' : 'ai_error';
  }
  out.timings.total_ms = Date.now() - t0;
  return out;
}

// A tie-break read is only worth asking with ≥ 1.8 s left before the deadline (ADR §4.2).
function secondReadAllowed(startedAt, now, deadlineMs) {
  return (deadlineMs || TIMEOUTS.deadlineMs) - ((now || Date.now()) - startedAt) >= TIMEOUTS.secondReadMinMs;
}

// ---------------------------------------------------------------------------
// When to ask the AI at all, and whose answer to use
// ---------------------------------------------------------------------------
// shouldAskAi(text, { mode, rules, command, cardOpen }) -> boolean
//   off: never. assist: today's rule (money-looking sentences only).
//   ai_first: everything except the closed set (haan/nahi, card replies, language/help/open khata commands).
//   Never when the rules say "not an entry" (invariant 4: the veto stays with the rules either way).
function shouldAskAi(text, opts) {
  opts = opts || {};
  const mode = opts.mode || 'assist';
  if (mode === 'off' || !String(text || '').trim()) return false;
  const r = opts.rules || P.parse(text, { customers: opts.customers || [] });
  const cmd = opts.command !== undefined ? opts.command : P.parseCommand(text);
  if (r.isConfirm || r.isDeny || (r.flags && r.flags.notEntry) || r.intent === 'add_phone') return false;
  if (cmd && ['set_language', 'help', 'set_shop_name', 'set_upi', 'customer_count'].includes(cmd.cmd)) return false;
  // short replies while a card is open ("300 karo", "Pinky nahi Priya") stay on the rules: closed vocabulary
  if (opts.cardOpen && String(text).trim().split(/\s+/).length <= 4) return false;
  if (mode === 'ai_first') return true;
  return ['credit', 'payment', 'multi', 'unknown'].includes(r.intent) || r.confidence < 0.85 || (r.intent === 'balance_query' && !r.customer);
}

// decide(rules, aiReads, transcript, customers, opts) — see P.decideAi (shared with the browser).
const decide = (rules, reads, transcript, customers, opts) => P.decideAi(rules, reads, transcript, customers, opts);

module.exports = {
  aiModeFromEnv, ratesFromEnv, costInr, TIMEOUTS, STT_MODEL, LLM_MODEL,
  buildKeyterms, buildSttForm, transcribe,
  READ_SCHEMA, SYSTEM_V2, FEW_SHOTS, buildShopContext, buildChatBody, parseReadJson, readText,
  understand, secondReadAllowed, shouldAskAi, decide, chatJson, withTimeout
};
