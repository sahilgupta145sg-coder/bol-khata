// server/ai.js (ADR 002): Saaras keyterms, Sarvam-105B request shape, fallbacks and deadlines.
// Every network call is a fake fetch; no keys, no Sarvam.
const test = require('node:test');
const assert = require('node:assert');
const AI = require('../server/ai.js');
const P = require('../public/parser.js');
const customers = require('../seed.js').seedDemo().customers;

const KEY = 'test-key-not-real';
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const chatReply = (obj, usage) => json(200, { choices: [{ message: { content: typeof obj === 'string' ? obj : JSON.stringify(obj) } }], usage: usage || null });
const goodRead = { intent: 'entries', heard_unclear: false, entries: [{ customer_ref: 'c_verma', customer_candidates: [], name_as_spoken: 'Barma ji', type: 'payment', amount: 500, amount_spoken: 'paanch so', items: [] }], customer_name: null, phone: null, language: null, shop_name: null };
// records every call; `replies` is a list of functions (url, opts) -> response (or a promise)
function fakeFetch(replies) {
  const calls = [];
  const f = async (url, opts) => { calls.push({ url, opts, body: typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body }); const fn = replies[Math.min(calls.length - 1, replies.length - 1)]; return fn(url, opts); };
  f.calls = calls;
  return f;
}
const never = (url, opts) => new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(new Error('aborted'))));
const wav = Buffer.alloc(3200, 1);

// --- mode switch ---------------------------------------------------------------------------------
test('AI_MODE: ai_first / first / assist (default) / off', () => {
  assert.strictEqual(AI.aiModeFromEnv({ AI_MODE: 'ai_first' }), 'ai_first');
  assert.strictEqual(AI.aiModeFromEnv({ AI_MODE: 'first' }), 'ai_first');
  assert.strictEqual(AI.aiModeFromEnv({ AI_MODE: 'off' }), 'off');
  assert.strictEqual(AI.aiModeFromEnv({}), 'assist');
  assert.strictEqual(AI.aiModeFromEnv({ AI_MODE: 'nonsense' }), 'assist');
});

// --- keyterms ------------------------------------------------------------------------------------
test('keyterms: at most 50, recent customers first, 15 item slots', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ id: 'c' + i, display_name: 'Customer ' + i, aliases: ['Alias ' + i] }));
  const items = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, name: 'item' + i }));
  const entries = [{ customer_id: 'c70', created_at: '2026-12-10T10:00:00Z' }, { customer_id: 'c5', created_at: '2026-12-11T10:00:00Z' }];
  const k = AI.buildKeyterms(many, items, entries);
  assert.strictEqual(k.length, 50);
  assert.deepStrictEqual(k.slice(0, 2), ['Customer 5', 'Customer 70']);
  assert.strictEqual(k.filter((t) => t.startsWith('item')).length, 15);
  assert.strictEqual(k.filter((t) => t.startsWith('Customer')).length, 35);
});
test('keyterms: small shop gets names + aliases, no duplicates, no quotes', () => {
  const k = AI.buildKeyterms(customers.concat([{ id: 'x', display_name: 'Ram "Bhai"' }]), []);
  assert.ok(k.includes('Verma ji') && k.includes('Bunty') && k.includes('Anil Verma'));
  assert.strictEqual(new Set(k.map((t) => t.toLowerCase())).size, k.length);
  assert.ok(k.every((t) => !t.includes('"')));
});

// --- STT -----------------------------------------------------------------------------------------
test('STT: saaras:v4, transcribe for hi, keyterms sent as a JSON array', async () => {
  const f = fakeFetch([() => json(200, { transcript: 'Barma ji ne paanch so diye', language_code: 'hi-IN', language_probability: null })]);
  const r = await AI.transcribe(wav, { lang: 'hi', customers }, { fetch: f, key: KEY, base: 'http://sarvam.test' });
  assert.strictEqual(r.transcript, 'Barma ji ne paanch so diye');
  const fd = f.calls[0].body;
  assert.strictEqual(f.calls[0].url, 'http://sarvam.test/speech-to-text');
  assert.strictEqual(f.calls[0].opts.headers['api-subscription-key'], KEY);
  assert.strictEqual(fd.get('model'), 'saaras:v4');
  assert.strictEqual(fd.get('mode'), 'transcribe');
  assert.strictEqual(fd.get('language_code'), 'hi-IN');
  const terms = JSON.parse(fd.get('keyterms'));
  assert.ok(terms.includes('Verma ji') && terms.length <= 50);
});
test('STT: Tamil is translated to English', async () => {
  const f = fakeFetch([() => json(200, { transcript: 'Lakshmi 500 credit' })]);
  await AI.transcribe(wav, { lang: 'ta', customers }, { fetch: f, key: KEY });
  assert.strictEqual(f.calls[0].body.get('mode'), 'translate');
});
test('STT: keyterms refused (422) -> one plain retry without them', async () => {
  const f = fakeFetch([() => json(422, {}), () => json(200, { transcript: 'Pinky 50 udhaar' })]);
  const r = await AI.transcribe(wav, { lang: 'hi', customers }, { fetch: f, key: KEY });
  assert.strictEqual(r.transcript, 'Pinky 50 udhaar');
  assert.strictEqual(f.calls.length, 2);
  assert.strictEqual(f.calls[1].body.get('keyterms'), null);
});
test('STT: slower than its cap -> timeout error', async () => {
  const f = fakeFetch([never]);
  await assert.rejects(AI.transcribe(wav, { lang: 'hi', customers }, { fetch: f, key: KEY, sttMs: 60 }), (e) => e.code === 'timeout');
});

// --- the reading request ------------------------------------------------------------------------
test('LLM body: sarvam-105b, json_schema strict, thinking off, ids in context, sentence last', () => {
  const b = AI.buildChatBody('Barma ji ne paanch so diye', { customers, items: [{ id: 's_01', name: 'cheeni', names: ['shakkar'], unit: 'kg' }], lang: 'hi' }, 'json_schema');
  assert.strictEqual(b.model, 'sarvam-105b');
  assert.strictEqual(b.temperature, 0);
  assert.strictEqual(b.reasoning_effort, null);
  assert.strictEqual(b.response_format.type, 'json_schema');
  assert.strictEqual(b.response_format.json_schema.strict, true);
  assert.strictEqual(b.response_format.json_schema.name, 'khata_read_v2');
  const sys = b.messages[0].content;
  assert.ok(sys.includes('c_verma | Verma ji | Anil Verma'));
  assert.ok(sys.includes('s_01 | cheeni, shakkar | kg'));
  assert.ok(sys.includes('Barma ji ne paanch so diye'), 'few-shot accent example present');
  assert.ok(sys.indexOf('KNOWN CUSTOMERS (id') > sys.indexOf('Examples:'), 'fixed part first, shop lists after');
  assert.strictEqual(b.messages[1].role, 'user');
  assert.ok(b.messages[1].content.startsWith('Sentence: Barma ji ne paanch so diye'));
});
test('schema: every property required (strict mode), entries need amount_spoken', () => {
  const s = AI.READ_SCHEMA;
  assert.deepStrictEqual(s.required.slice().sort(), Object.keys(s.properties).sort());
  const ent = s.properties.entries.items;
  assert.deepStrictEqual(ent.required.slice().sort(), Object.keys(ent.properties).sort());
  assert.ok(ent.required.includes('amount_spoken'));
});
test('few-shot examples: every example passes our own validator (or is a non-entry)', () => {
  const exCustomers = [{ id: 'c_ex1', display_name: 'Verma ji', aliases: ['वर्मा जी'] }, { id: 'c_ex2', display_name: 'Sharma ji' }, { id: 'c_ex3', display_name: 'Pinky', aliases: ['पिंकी'] },
    { id: 'c_ex4', display_name: 'Patil kaka' }, { id: 'c_ex5', display_name: 'Murugan' }, { id: 'c_ex6', display_name: 'Rakesh Sharma' }];
  for (const [text, read] of AI.FEW_SHOTS) {
    const v = P.validateAiRead(read, text, exCustomers);
    if (read.intent === 'entries' && read.entries.length) {
      const vetoed = v.notEntry != null;
      assert.ok(v.ok || vetoed, text + ' -> ' + v.reasons.join(','));
    }
  }
});
test('few-shots stay ≤ 16 and the prompt stays small', () => {
  assert.ok(AI.FEW_SHOTS.length <= 16);
  const b = AI.buildChatBody('x', { customers }, 'json_schema');
  assert.ok(Buffer.byteLength(b.messages[0].content) < 14000);
});
test('shop context caps at 150 customers and ~6 KB', () => {
  const many = Array.from({ length: 400 }, (_, i) => ({ id: 'c' + i, display_name: 'Customer number ' + i, aliases: ['a' + i, 'b' + i] }));
  const ctx = AI.buildShopContext({ customers: many });
  assert.ok(ctx.split('\n').filter((l) => /^c\d+ \|/.test(l)).length <= 150);
  assert.ok(Buffer.byteLength(ctx) < 6500);
});

test('read: json_schema refused (400) -> json_object -> plain', async () => {
  const f = fakeFetch([() => json(400, {}), () => json(422, {}), () => chatReply('<think>hmm</think>' + JSON.stringify(goodRead))]);
  const r = await AI.readText('Barma ji ne paanch so diye', { customers }, { fetch: f, key: KEY });
  assert.strictEqual(r.calls, 3);
  assert.strictEqual(f.calls[0].body.response_format.type, 'json_schema');
  assert.strictEqual(f.calls[1].body.response_format.type, 'json_object');
  assert.strictEqual(f.calls[2].body.response_format, undefined);
  assert.deepStrictEqual(r.result, goodRead);
});
test('read: 500 from Sarvam -> error (caller falls back to rules)', async () => {
  const f = fakeFetch([() => json(500, {})]);
  await assert.rejects(AI.readText('x', {}, { fetch: f, key: KEY }), (e) => e.status === 500);
});
test('read: garbage text -> bad_json error', async () => {
  const f = fakeFetch([() => chatReply('sorry, I cannot')]);
  await assert.rejects(AI.readText('x', {}, { fetch: f, key: KEY }), (e) => e.code === 'bad_json');
});

// --- the whole pipeline -------------------------------------------------------------------------
test('understand(text): one LLM call, transcript + raw read back, usage metered', async () => {
  const f = fakeFetch([() => chatReply(goodRead, { prompt_tokens: 3000, completion_tokens: 150 })]);
  const spent = [];
  const r = await AI.understand({ text: 'Barma ji ne paanch so diye' }, { customers, lang: 'hi' }, { fetch: f, key: KEY, mode: 'ai_first', spend: (k, i) => spent.push(k) });
  assert.strictEqual(r.transcript, 'Barma ji ne paanch so diye');
  assert.strictEqual(r.fallback_reason, null);
  assert.deepStrictEqual(r.ai.result, goodRead);
  assert.deepStrictEqual(spent, ['llm', 'llm_usage']);
  assert.ok(Math.abs(AI.costInr({ usage: r.ai.usage }) - (3000 * 10 + 150 * 25) / 1e6) < 1e-9);
});
test('understand(wav): STT then LLM, both mocked', async () => {
  const f = fakeFetch([() => json(200, { transcript: 'Barma ji ne paanch so diye' }), () => chatReply(goodRead)]);
  const r = await AI.understand({ wav, seconds: 2 }, { customers, lang: 'hi' }, { fetch: f, key: KEY, mode: 'ai_first' });
  assert.strictEqual(f.calls.length, 2);
  assert.ok(f.calls[0].url.endsWith('/speech-to-text'));
  assert.ok(f.calls[1].url.endsWith('/v1/chat/completions'));
  assert.strictEqual(r.ai.result.entries[0].amount, 500);
});
test('understand: slow LLM -> transcript back, ai:null, fallback timeout, within the deadline', async () => {
  const f = fakeFetch([never]);
  const t0 = Date.now();
  const r = await AI.understand({ text: 'Pinky 50 udhaar' }, { customers }, { fetch: f, key: KEY, mode: 'ai_first', deadlineMs: 150 });
  assert.ok(Date.now() - t0 < 1000);
  assert.strictEqual(r.transcript, 'Pinky 50 udhaar');
  assert.strictEqual(r.ai, null);
  assert.strictEqual(r.fallback_reason, 'timeout');
});
test('understand: default deadline is under the phone\'s 4.5 s race', () => {
  assert.ok(AI.TIMEOUTS.deadlineMs < AI.TIMEOUTS.clientMs);
  assert.strictEqual(AI.TIMEOUTS.clientMs, 4500);
});
test('understand: STT fails -> stt_failed (phone says "dobara boliye")', async () => {
  const f = fakeFetch([() => json(503, {})]);
  const r = await AI.understand({ wav }, { customers, lang: 'hi' }, { fetch: f, key: KEY, mode: 'ai_first' });
  assert.strictEqual(r.error, 'stt_failed');
});
test('understand: budget/quota gate is checked before any paid call', async () => {
  const f = fakeFetch([() => chatReply(goodRead)]);
  const r1 = await AI.understand({ text: 'Pinky 50 udhaar' }, { customers }, { fetch: f, key: KEY, mode: 'ai_first', gate: () => 'budget' });
  assert.strictEqual(r1.fallback_reason, 'budget');
  assert.strictEqual(r1.ai, null);
  const r2 = await AI.understand({ wav }, { customers }, { fetch: f, key: KEY, mode: 'ai_first', gate: (kind) => (kind === 'stt' ? 'quota' : null) });
  assert.strictEqual(r2.fallback_reason, 'quota');
  assert.strictEqual(f.calls.length, 0, 'no network when the gate says no');
});
test('understand: no key / mode off -> rules only, no network', async () => {
  const f = fakeFetch([() => chatReply(goodRead)]);
  assert.strictEqual((await AI.understand({ text: 'Pinky 50 udhaar' }, {}, { fetch: f, mode: 'ai_first' })).fallback_reason, 'no_key');
  assert.strictEqual((await AI.understand({ text: 'Pinky 50 udhaar' }, {}, { fetch: f, key: KEY, mode: 'off' })).fallback_reason, 'off');
  assert.strictEqual((await AI.understand({ wav }, {}, { fetch: f, mode: 'ai_first' })).error, 'key_not_set');
  assert.strictEqual(f.calls.length, 0);
});
test('understand: Sarvam error -> ai_error fallback, transcript kept', async () => {
  const f = fakeFetch([() => json(402, {})]);
  const r = await AI.understand({ text: 'Pinky 50 udhaar' }, { customers }, { fetch: f, key: KEY, mode: 'ai_first' });
  assert.strictEqual(r.fallback_reason, 'ai_error');
  assert.strictEqual(r.transcript, 'Pinky 50 udhaar');
});
test('second read only with ≥ 1.8 s left', () => {
  assert.strictEqual(AI.secondReadAllowed(1000, 2000), true);
  assert.strictEqual(AI.secondReadAllowed(1000, 4000), false);
});

// --- when to ask the AI ----------------------------------------------------------------------------
test('shouldAskAi: ai_first asks for open sentences, never for haan/nahi, commands or vetoed money', () => {
  const ask = (t, mode, extra) => AI.shouldAskAi(t, Object.assign({ mode, customers }, extra));
  assert.strictEqual(ask('Barma ji ne paanch so diye', 'ai_first'), true);
  assert.strictEqual(ask('Pinky 50 udhaar', 'ai_first'), true);
  assert.strictEqual(ask('Pinky 50 udhaar', 'assist'), true);
  assert.strictEqual(ask('Verma ji ka kitna baaki hai', 'assist'), false);
  assert.strictEqual(ask('haan', 'ai_first'), false);
  assert.strictEqual(ask('nahi', 'ai_first'), false);
  assert.strictEqual(ask('English mein baat karo', 'ai_first'), false);
  assert.strictEqual(ask('Verma ji ne 500 nahi diye', 'ai_first'), false);
  assert.strictEqual(ask('300 karo', 'ai_first', { cardOpen: true }), false);
  assert.strictEqual(ask('Pinky 50 udhaar', 'off'), false);
});

// --- end to end with the decision policy -----------------------------------------------------------
test('accent sentence: rules alone miss Verma; AI-first read fixes it on a card (no auto-save)', async () => {
  const text = 'Barma ji ne paanch so diye';
  const rules = P.parse(text, { customers });
  assert.notStrictEqual(rules.customer && rules.customer.id, 'c_verma');
  const f = fakeFetch([() => chatReply(goodRead)]);
  const u = await AI.understand({ text }, { customers }, { fetch: f, key: KEY, mode: 'ai_first' });
  const d = AI.decide(rules, [u.ai.result], u.transcript, customers, { mode: 'ai_first' });
  assert.strictEqual(d.pick, 'ai');
  assert.strictEqual(d.result.customer.id, 'c_verma');
  assert.strictEqual(d.result.amount, 500);
  assert.strictEqual(d.autoSave, false);
});
test('a hallucinated amount from the AI never reaches the card', async () => {
  const text = 'Barma ji ne paanch so diye';
  const bad = JSON.parse(JSON.stringify(goodRead)); bad.entries[0].amount = 5000;
  const f = fakeFetch([() => chatReply(bad)]);
  const u = await AI.understand({ text }, { customers }, { fetch: f, key: KEY, mode: 'ai_first' });
  const d = AI.decide(P.parse(text, { customers }), [u.ai.result], text, customers, { mode: 'ai_first' });
  assert.strictEqual(d.pick, 'rules');
  assert.notStrictEqual(d.result.amount, 5000);
});
