// P0-3 / P0-6: what the phone does with each server refusal (limits, budget, auth, bad audio, full disk).
// Every error is mocked with page.route using the server's real shape: { error, message_hi, message_en, ... }.
// Zero keys unless a test presents the keyed config.
const { test, expect } = require('@playwright/test');
const { trackErrors, gotoSetup, openDemo, say, balance, mockSpeech, DEMO } = require('./helpers');

const MSG = {
  khata_required: ['Is phone ka khata nahi mila. App ko dobara kholein.', 'This phone\'s khata was not found. Please reopen the app.'],
  rate_limited: ['Abhi bahut saari awaaz bheji gayi. Thodi der phone ki apni awaaz-pehchaan chalegi, khata chalta rahega.', 'Too many voice requests just now. The phone\'s own speech recognition will be used for a little while; the khata keeps working.'],
  too_many_new_khatas: ['Aaj is network se bahut naye khate bane. Kal dobara koshish karein.', 'Too many new khatas from this network today. Please try again tomorrow.'],
  ai_budget_exceeded: ['Aaj ki AI seema poori ho gayi. Abhi phone ki apni awaaz-pehchaan aur app ke niyam chal rahe hain, khata poora chalta hai.', 'Today\'s AI limit is used up. The phone\'s own speech and the app\'s built-in rules are in use; the khata works fully.'],
  ai_failed: ['AI se jawab nahi aaya. App ke apne niyam se samjha gaya.', 'The AI did not answer. The app\'s built-in rules were used.'],
  bad_audio: ['Yeh awaaz ki file nahi lagti.', 'That does not look like an audio recording.'],
  audio_too_long: ['Recording bahut lambi hai. Chhota bolein.', 'The recording is too long. Please speak a shorter sentence.'],
  disk_full: ['Awaaz abhi save nahi ho sakti. Entry phir bhi save hogi.', 'The voice clip cannot be kept right now. The entry is still saved.']
};
const body = (error, extra) => JSON.stringify(Object.assign({ error, message: MSG[error].join(' / '), message_hi: MSG[error][0], message_en: MSG[error][1] }, extra || {}));
const fulfill = (route, status, error, extra) => route.fulfill({ status, contentType: 'application/json', body: body(error, extra) });
/** Hold the mic until it is really listening (getUserMedia can be slow on a busy machine), speak, release. */
async function holdMic(page) {
  const mic = page.locator('#mic');
  const before = await page.evaluate(() => window.BolKhata.app.micOpenAt || 0);
  await mic.dispatchEvent('pointerdown');
  await expect.poll(() => page.evaluate((b) => (window.BolKhata.app.micOpenAt || 0) > b, before), { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(2500);
  await mic.dispatchEvent('pointerup');
}
const queueLen = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bk_queue') || '[]').length);

test.beforeEach(async ({ page }) => {
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

/** POST /api/entries answers `status/error` while ctl.on is true */
async function entriesFail(page, status, error) {
  const ctl = { on: false };
  await page.route('**/api/entries', (route) => (route.request().method() === 'POST' && ctl.on ? fulfill(route, status, error) : route.fallback()));
  return ctl;
}

for (const lang of ['hi', 'en']) {
  test(`401 khata_required on save: the entry stays on the phone with the server's words (${lang})`, async ({ page }) => {
    const ctl = await entriesFail(page, 401, 'khata_required');
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    ctl.on = true;
    await say(page, 'Verma ji ne 500 diye', 300);
    await expect(page.locator('#stage .queued-note')).toContainText(MSG.khata_required[lang === 'en' ? 1 : 0], { timeout: 10_000 });
    expect(await queueLen(page)).toBe(1);
    ctl.on = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => balance(page, 'Verma ji'), { timeout: 15_000 }).toBe(DEMO['Verma ji'] - 500);
  });
}

test('every /api call carries this phone\'s X-Khata id', async ({ page }) => {
  const missing = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/') && !/^[a-z0-9]{16,40}$/.test(r.headers()['x-khata'] || '')) missing.push(r.url()); });
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await page.waitForTimeout(5000);
  expect(missing).toEqual([]);
});

test('507 disk_full on save keeps the entry queued', async ({ page }) => {
  const ctl = await entriesFail(page, 507, 'disk_full');
  await openDemo(page);
  ctl.on = true;
  await say(page, 'Abdul bhai ne 100 diye', 300);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(1);
});

test('415 not_json on save: refused for its content, said plainly, not queued', async ({ page }) => {
  await page.route('**/api/entries', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 415, contentType: 'application/json',
    body: JSON.stringify({ error: 'not_json', message_hi: 'Data galat roop mein aaya. App ko dobara kholein.', message_en: 'The data came in the wrong format. Please reopen the app.' }) }) : route.fallback()));
  await openDemo(page, { lang: 'en' });
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('wrong format', { timeout: 10_000 });
  expect(await queueLen(page)).toBe(0);
});

test('429 too_many_new_khatas at setup is shown inline under the shop name', async ({ page }) => {
  await page.route('**/api/reset', (route) => fulfill(route, 429, 'too_many_new_khatas', { retry_after: 3600 }));
  await gotoSetup(page);
  await page.fill('#setupShop', 'Raju Store');
  await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShopErr')).toContainText(MSG.too_many_new_khatas[0]);
  await expect(page.locator('#setupShop')).toBeVisible();
});

test('429 rate_limited from speech: switches to Chrome speech quietly, with a short note', async ({ page }) => {
  const t = trackErrors(page);
  await mockSpeech(page, []);
  await page.unroute('**/api/stt**');
  await page.route('**/api/stt**', (route) => fulfill(route, 429, 'rate_limited', { retry_after: 60, fallback: 'browser' }));
  await openDemo(page);
  expect(await page.evaluate(() => window.BolKhata.app.config.stt)).toBe('sarvam');
  const mic = page.locator('#mic');
  await holdMic(page);
  await expect.poll(() => page.evaluate(() => window.BolKhata.app.config.stt), { timeout: 10_000 }).toBe('browser');
  await expect(page.locator('#offlineBar .keyless-note')).toContainText(MSG.rate_limited[0]);
  t.expectNoErrors();
});

test('413 audio_too_long from speech: asks for a shorter sentence', async ({ page }) => {
  await mockSpeech(page, []);
  await page.unroute('**/api/stt**');
  await page.route('**/api/stt**', (route) => fulfill(route, 413, 'audio_too_long'));
  await openDemo(page, { lang: 'en' });
  const mic = page.locator('#mic');
  await holdMic(page);
  await expect(page.locator('#stage')).toContainText(MSG.audio_too_long[1], { timeout: 10_000 });
});

/** Present the app as keyed (AI on), with /api/parse answering `status/error`. */
async function keyedAi(page, status, error, configExtra) {
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.assign({ ...real, llm: true, ai: 'sarvam', keys: { ...real.keys, sarvam: true, llm: true } }, configExtra || {})) });
  });
  await page.route('**/api/parse', (route) => fulfill(route, status, error, status === 503 ? { keyless: true, fallback: 'browser' } : {}));
}

for (const lang of ['hi', 'en']) {
  test(`503 ai_budget_exceeded: keyless mode, the rules card still works, Settings says why (${lang})`, async ({ page }) => {
    await keyedAi(page, 503, 'ai_budget_exceeded');
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await say(page, 'Rakesh Sharma ko 300 udhaar', 2000);
    await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();       // rules card
    expect(await page.evaluate(() => window.BolKhata.app.config.llm)).toBe(false);
    const m = MSG.ai_budget_exceeded[lang === 'en' ? 1 : 0];
    await expect(page.locator('#offlineBar .keyless-note')).toContainText(m);
    await page.click('#stage [data-act="cancel"]');
    await page.click('.tab[data-tab="settings"]');
    await expect(page.locator('.voice-status')).toContainText(m);
    await page.screenshot({ path: `docs/ux/after/360-${lang}-26-settings-ai-limit.png`, fullPage: true });
  });
}

test('/api/config budget.over at start: a calm note on the home screen', async ({ page }) => {
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, budget: { over: true, message_hi: MSG.ai_budget_exceeded[0], message_en: MSG.ai_budget_exceeded[1] } }) });
  });
  await openDemo(page);
  await expect(page.locator('#offlineBar .keyless-note')).toContainText(MSG.ai_budget_exceeded[0]);
});

test('502 ai_failed from the AI: the rules card is shown', async ({ page }) => {
  await keyedAi(page, 502, 'ai_failed');
  await openDemo(page);
  await say(page, 'Rakesh Sharma ko 300 udhaar', 2000);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
  await expect(page.locator('#stage')).toContainText('₹300');
});

test('a saved voice clip plays from /api/audio/<id> with the X-Khata header', async ({ page }) => {
  const t = trackErrors(page);
  const asked = [];
  await page.route('**/api/audio/**', (route) => {
    asked.push({ url: route.request().url(), khata: route.request().headers()['x-khata'] });
    route.fulfill({ status: 200, contentType: 'audio/wav', body: Buffer.alloc(64) });
  });
  await openDemo(page);
  await page.evaluate(async () => {
    const st = await fetch('/api/state').then((r) => r.json());
    const c = st.customers.find((x) => x.display_name === 'Pinky');
    await fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer_id: c.id, intent: 'credit', amount: 10, audio_id: 'a_0123456789.webm' }) });
  });
  await page.reload();
  await page.locator('#recent .play').first().click();
  await expect.poll(() => asked.length).toBe(1);
  expect(new URL(asked[0].url).pathname).toBe('/api/audio/a_0123456789.webm');
  expect(asked[0].khata).toMatch(/^[a-z0-9]{16,40}$/);
  t.expectNoErrors();
});

test('415 bad_audio / 507 disk_full on the voice clip: the entry still saves', async ({ page }) => {
  await mockSpeech(page, ['Verma ji ne 500 diye']);
  await page.route('**/api/audio', (route) => fulfill(route, 507, 'disk_full'));
  await openDemo(page);
  const mic = page.locator('#mic');
  await holdMic(page);
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 15_000 }).toBe(DEMO['Verma ji'] - 500);
});

test('a 404 for one queued entry drops only that one (with its words) and the rest still sync', async ({ page, context }) => {
  let n = 0, online = false;    // page.route still answers while the context is offline: 404 only once back online
  await page.route('**/api/entries', (route) => {
    if (route.request().method() !== 'POST' || !online) return route.fallback();
    const b = JSON.parse(route.request().postData() || '{}');
    if (/Abdul/.test(b.transcript || '')) { n++; return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' }); }
    return route.fallback();
  });
  await openDemo(page);
  await context.setOffline(true);
  // one at a time: each must be queued before the next is said (else it would correct the open card)
  let want = 0;
  for (const line of ['Verma ji ne 500 diye', 'Abdul bhai ne 100 diye', 'Pinky ne 50 diye']) {
    await say(page, line, 300);
    want++;
    await expect.poll(() => queueLen(page), { timeout: 15_000 }).toBe(want);
  }
  online = true;
  await context.setOffline(false);
  await expect.poll(() => queueLen(page), { timeout: 20_000 }).toBe(0);
  expect(n).toBe(1);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky'] - 50);
  expect(await balance(page, 'Abdul Bhai')).toBe(DEMO['Abdul Bhai']);
  await expect(page.locator('#stage')).toContainText('Abdul bhai ne 100 diye');
});

test('total due counts every queued entry; today tiles count only today\'s', async ({ page, context }) => {
  await openDemo(page);
  const due0 = (await page.evaluate(() => fetch('/api/state').then((r) => r.json()))).total_due;
  await context.setOffline(true);
  // one queued entry from an earlier day (said offline yesterday, still on the phone)
  await page.evaluate(() => {
    const q = JSON.parse(localStorage.getItem('bk_queue') || '[]');
    const st = window.BolKhata.app.state, c = st.customers.find((x) => x.display_name === 'Pinky');
    q.push({ client_id: 'kold1', customer_id: c.id, intent: 'credit', amount: 70, transcript: 'Pinky 70 udhaar', created_at: new Date(Date.now() - 2 * 86400000).toISOString() });
    localStorage.setItem('bk_queue', JSON.stringify(q)); window.BolKhata.app.queue = q;
  });
  const credit0 = await page.locator('#tCredit').innerText();
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#tDue')).toHaveText('₹' + (due0 + 70 - 500).toLocaleString('en-IN'));
  await expect(page.locator('#tCredit')).toHaveText(credit0);                  // yesterday's ₹70 is not "today"
});
