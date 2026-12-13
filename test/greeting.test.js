// The shop owner's name: kept on the shop, sent to the assistant, used in a short greeting (no AI).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp, greetingFor } = require('../server.js');
const { createStorage } = require('../storage.js');
const A = require('../server/assistant.js');
const Prompt = require('../server/assistant-prompt.js');

const K = 'greettest00000000001';
async function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-greet-'));
  const app = createApp(Object.assign({ storage: createStorage({ driver: 'json', dataDir: dir }), audioDir: path.join(dir, 'audio') }, opts));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Khata': K }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* */ }
    return { status: r.status, json, text };
  };
  return { app, call, close: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('owner_name: saved (≤ 40, trimmed, strings only), kept by "start afresh", returned in state', async () => {
  const s = await start();
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Gupta Kirana', owner_name: '  Sahil  ' });
    assert.strictEqual((await s.call('GET', '/api/state')).json.shop.owner_name, 'Sahil');
    const long = await s.call('POST', '/api/shop', { owner_name: 'x'.repeat(100) });
    assert.strictEqual(long.json.shop.owner_name.length, 40);
    await s.call('POST', '/api/shop', { owner_name: { evil: 1 } });
    assert.strictEqual((await s.call('GET', '/api/state')).json.shop.owner_name.length, 40, 'non-string ignored');
    await s.call('POST', '/api/shop', { owner_name: 'Sahil' });
    await s.call('POST', '/api/reset', { confirm: 'yes', name: 'Nayi Dukaan' });
    assert.strictEqual((await s.call('GET', '/api/state')).json.shop.owner_name, 'Sahil', 'kept across a reset');
    await s.call('POST', '/api/reset', { confirm: 'yes', demo: true });
    assert.strictEqual((await s.call('GET', '/api/state')).json.shop.owner_name, 'Sahil', 'kept when loading the demo');
  } finally { await s.close(); }
});

test('assistant snapshot has shop.owner_name; the prompt says to address the owner by name', () => {
  const snap = A.buildSnapshot({ shop: { name: 'S', owner_name: 'Sahil', language: 'hi' }, customers: [], entries: [] });
  assert.strictEqual(snap.shop.owner_name, 'Sahil');
  assert.match(Prompt.SYSTEM, /owner by name/i);
  assert.match(Prompt.SYSTEM, /ji/);
});

test('GET /api/greeting: time of day in IST, owner name, one fact, in the shop language; no AI call', async () => {
  const s = await start();
  try {
    await s.call('POST', '/api/reset', { confirm: 'yes', demo: true, owner_name: 'Sahil' });
    const r = await s.call('GET', '/api/greeting');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.hi && r.json.en && r.json.text);
    assert.match(r.json.hi, /साहिल जी|Sahil जी/);
    assert.match(r.json.hi, /₹[\d,]+/);
    assert.strictEqual(r.json.text, r.json.hi, 'shop language hi');
    assert.match((await s.call('GET', '/api/greeting?lang=en')).json.text, /Sahil/);
  } finally { await s.close(); }
  const at = (h) => Date.parse('2026-12-13T00:00:00Z') + (h * 60 - 330) * 60000;   // h o'clock IST
  const facts = { owing: 3, due: 1240, today_paid: 0 };
  assert.strictEqual(greetingFor({ owner: 'Sahil', facts, now: at(8) }).hi, 'शुभ प्रभात Sahil जी! आज 3 ग्राहकों का ₹1,240 बाकी आना है।');
  assert.match(greetingFor({ owner: 'Sahil', facts, now: at(14) }).en, /^Good afternoon Sahil!/);
  assert.match(greetingFor({ owner: 'Sahil', facts, now: at(19) }).hi, /^शुभ संध्या/);
  assert.match(greetingFor({ owner: '', facts, now: at(8) }).hi, /^शुभ प्रभात!/, 'no name: no blank');
  for (const L of ['mr', 'ta', 'bn', 'gu']) assert.match(greetingFor({ owner: 'Sahil', facts, now: at(8), lang: L }).text, /[^\x00-\x7F]/, L);
  assert.match(greetingFor({ owner: 'Sahil', facts: { owing: 0, due: 0, today_paid: 0 }, now: at(8) }).en, /No dues/);
});
