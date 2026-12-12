// The keyed paths, with every AI/speech call mocked in the browser (page.route): no real keys,
// no network. F16 ask-your-khata, F37 AI double-check notes, F36 mic auto-listen (Sarvam STT).
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, stage, balance, mockSpeech, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });

/**
 * Present the app as if a Sarvam AI key were set, and answer /api/parse and /api/ask from a script.
 * parse: list of AI results (one per /api/parse call, last one repeats); ask: answer text or null (502).
 */
async function mockAi(page, { parse = [], ask = null } = {}) {
  const calls = { parse: [], ask: [] };
  let i = 0;
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ...real, llm: true, ai: 'sarvam', keys: { ...real.keys, sarvam: true, llm: true } }) });
  });
  await page.route('**/api/parse', (route) => {
    calls.parse.push(JSON.parse(route.request().postData() || '{}').text);
    const result = parse.length ? parse[Math.min(i++, parse.length - 1)] : null;
    if (!result) return route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"ai failed"}' });
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result, ms: 5, provider: 'sarvam' }) });
  });
  await page.route('**/api/ask', (route) => {
    calls.ask.push(JSON.parse(route.request().postData() || '{}'));
    if (ask == null) return route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"ai failed"}' });
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ answer: ask }) });
  });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
  return calls;
}
const pay = (name, amount) => ({ intent: 'entries', customer_name: name, entries: [{ customer_name: name, type: 'payment', amount, items: [] }] });
const credit = (name, amount) => ({ intent: 'entries', customer_name: name, entries: [{ customer_name: name, type: 'credit', amount, items: [] }] });

// ---------------------------------------------------------------------------
// F16 Ask your khata with AI
// ---------------------------------------------------------------------------
// The rules now answer shop totals themselves (P0-5, e2e/shop-answers.spec.js), so these use questions
// only the AI can answer.
test('F16 a shop-level question is answered by the AI from the khata, and nothing is saved', async ({ page }) => {
  const t = trackErrors(page);
  const calls = await mockAi(page, { parse: [{ intent: 'question' }], ask: 'Kal ₹640 ka doodh 3 logon ne liya.' });
  await openDemo(page);
  const before = (await page.evaluate(() => fetch('/api/state').then((r) => r.json()))).entries.length;
  await say(page, 'Doodh kitne logon ne liya', 2000);
  await expect(page.locator('#stage')).toContainText('Kal ₹640 ka doodh 3 logon ne liya');
  await expect(page.locator('#stage .ai-note')).toContainText('Sarvam AI');
  expect(calls.ask.length).toBe(1);
  expect(calls.ask[0].text).toBe('Doodh kitne logon ne liya');
  expect(calls.ask[0].lang).toBe('hi');
  const after = (await page.evaluate(() => fetch('/api/state').then((r) => r.json()))).entries.length;
  expect(after).toBe(before);                               // a question is never an entry
  await shot(page, 'F16-ask-khata-hi');
  t.expectNoErrors();
});

test('F16 English UI sends lang=en and shows the English AI label', async ({ page }) => {
  const calls = await mockAi(page, { parse: [{ intent: 'question' }], ask: 'Tuesday was the busiest: 9 entries.' });
  await openDemo(page, { lang: 'en' });
  await say(page, 'Which day was the busiest this month', 2000);
  await expect(page.locator('#stage')).toContainText('Tuesday was the busiest: 9 entries.');
  await expect(page.locator('#stage .ai-note')).toContainText('Answered by Sarvam AI');
  expect(calls.ask[0].lang).toBe('en');
  await shot(page, 'F16-ask-khata-en');
});

test('F16 when the AI fails, the app says it did not understand (no crash, no entry)', async ({ page }) => {
  const t = trackErrors(page);
  await mockAi(page, { parse: [{ intent: 'question' }], ask: null });
  await openDemo(page);
  await say(page, 'Doodh kitne logon ne liya', 2500);
  const s = await stage(page);
  expect(s.length).toBeGreaterThan(0);
  expect(s).not.toContain('₹640');
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
  t.expectNoErrors();
});

// ---------------------------------------------------------------------------
// F37 AI double-check notes on the card (agree / fixed / unsure)
// ---------------------------------------------------------------------------
test('F37 AI agrees with the rules: "checked by Sarvam AI" and it still auto-saves', async ({ page }) => {
  const calls = await mockAi(page, { parse: [pay('Verma ji', 500)] });
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage .ai-note.agree')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#stage .ai-note.agree')).toContainText('Sarvam AI से जाँचा');
  await shot(page, 'F37-ai-agree');
  expect(calls.parse.length).toBe(1);                       // one read is enough when it agrees
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 10_000 }).toBe(DEMO['Verma ji'] - 500);
});

test('F37 two AI reads agree against the rules: "fixed" card, and it waits for a tap', async ({ page }) => {
  // rules read a payment; both AI reads say it was credit (same spoken amount)
  const calls = await mockAi(page, { parse: [credit('Verma ji', 500), credit('Verma ji', 500)] });
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage .ai-note.fixed')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('#stage')).toContainText('उधार');
  await shot(page, 'F37-ai-fixed');
  expect(calls.parse.length).toBe(2);
  await page.waitForTimeout(6000);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);   // not auto-saved
  await page.click('#stage [data-act="confirm"]');
  await expect.poll(() => balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] + 500);
});

test('F37 AI unsure (reads disagree): "pakka nahi" note and it NEVER auto-saves', async ({ page }) => {
  await mockAi(page, { parse: [credit('Verma ji', 500), { intent: 'unknown' }] });
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage .ai-note.unsure')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('#stage .ai-note.unsure')).toContainText('पक्का नहीं');
  await shot(page, 'F37-ai-unsure');
  await page.waitForTimeout(6500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('F37 an amount the shopkeeper never said is refused (AI says 5000, she said 500)', async ({ page }) => {
  await mockAi(page, { parse: [pay('Verma ji', 5000), pay('Verma ji', 5000)] });
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('₹500');
  await expect(page.locator('#stage')).not.toContainText('5,000');
  await page.click('#stage [data-act="confirm"]').catch(() => {});
  await page.waitForTimeout(5000);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
});

test('F37 AI down (502): the rules still work and auto-save (English card, no AI note)', async ({ page }) => {
  await mockAi(page, { parse: [] });
  await openDemo(page, { lang: 'en' });
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('₹500');
  await expect(page.locator('#stage .ai-note')).toHaveCount(0);
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 10_000 }).toBe(DEMO['Verma ji'] - 500);
});

test('F37 English UI shows the English AI note', async ({ page }) => {
  await mockAi(page, { parse: [pay('Verma ji', 500)] });
  await openDemo(page, { lang: 'en' });
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage .ai-note.agree')).toContainText('Checked by Sarvam AI', { timeout: 5000 });
});

// ---------------------------------------------------------------------------
// F36 Mic auto-listen after a read-back + silence detection (Sarvam STT, mocked)
// ---------------------------------------------------------------------------
test('F36 after the read-back the mic listens by itself; "haan" saves the new customer', async ({ page }) => {
  const mic = await mockSpeech(page, ['हाँ']);
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar', 300);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
  // the auto-listen ends on its own (pause / time limit), posts to /api/stt, hears "haan"
  await expect.poll(() => balance(page, 'Ramu'), { timeout: 30_000 }).toBe(100);
  expect(mic.heard[0]).toBe('हाँ');
  await shot(page, 'F36-auto-listen-saved');
});

test('F36 auto-listen hearing "nahi" cancels the card; nothing is saved', async ({ page }) => {
  const mic = await mockSpeech(page, ['nahi']);
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar', 300);
  await expect.poll(() => mic.heard.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(page.locator('#stage [data-act="confirm"]')).toHaveCount(0);
  expect(await balance(page, 'Ramu')).toBeUndefined();
});

test('F36 the mic ignores its own read-back echoed from the speaker', async ({ page }) => {
  // what the mic "hears" is the app's own question: it must not be taken as an answer
  const mic = await mockSpeech(page, ['Ramu 100 rupaye udhaar theek hai', '']);
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar', 300);
  await expect.poll(() => mic.heard.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
  expect(await balance(page, 'Ramu')).toBeUndefined();
});
