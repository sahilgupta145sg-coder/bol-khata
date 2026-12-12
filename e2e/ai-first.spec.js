// AI-first (ADR 002) through POST /api/understand when /api/config.caps.ai is on; caps instead of key names.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, balance, DEMO } = require('./helpers');

const credit = (name, amount) => ({ intent: 'entries', customer_name: name, entries: [{ customer_name: name, type: 'credit', amount, items: [] }] });

/** The server as it will be: caps only (no stt/tts/ai/keys), AI on; /api/understand answers `reply` after `delayMs`. */
async function capsServer(page, { reply, delayMs = 0, mode = 'assist' } = {}) {
  const calls = [];
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    for (const k of ['stt', 'tts', 'ai', 'keys', 'llm']) delete real[k];
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, ai_mode: mode, caps: { server_stt: false, server_tts: false, ai: true, regional_languages: false } }) });
  });
  await page.route('**/api/understand**', async (route) => {
    calls.push(JSON.parse(route.request().postData() || '{}').text);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ transcript: calls[calls.length - 1], ai: reply ? { result: reply, ms: 50 } : null, fallback_reason: reply ? null : 'ai_error' }) });
  });
  await page.route('**/api/parse', (r) => r.fulfill({ status: 500, body: '{}' }));    // must not be used
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
  return calls;
}

test('caps.ai: the sentence goes to /api/understand and an agreeing read shows "checked"', async ({ page }) => {
  const t = trackErrors(page);
  const calls = await capsServer(page, { reply: credit('Rakesh Sharma', 300) });
  await openDemo(page);
  await say(page, 'Rakesh Sharma ko 300 udhaar', 1500);
  expect(calls).toEqual(['Rakesh Sharma ko 300 udhaar']);
  await expect(page.locator('#stage .ai-note.agree')).toBeVisible();
  t.expectNoErrors();
});

test('caps.ai, AI-first: an AI amount nobody said is refused; the rules card is shown', async ({ page }) => {
  await capsServer(page, { reply: credit('Rakesh Sharma', 3000), mode: 'ai_first' });
  await openDemo(page);
  await say(page, 'Rakesh Sharma ko 300 udhaar', 1500);
  await expect(page.locator('#stage')).toContainText('₹300');
  await expect(page.locator('#stage')).not.toContainText('3,000');
});

test('the AI takes longer than 4.5 s: the rules card comes up anyway', async ({ page }) => {
  await capsServer(page, { reply: credit('Rakesh Sharma', 300), delayMs: 7000 });
  await openDemo(page, { lang: 'en' });
  await page.evaluate(() => window.BolKhata.handleUtterance('Rakesh Sharma ko 300 udhaar', null));
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('#stage')).toContainText('₹300');
  await page.click('#stage [data-act="confirm"]');
  await expect.poll(() => balance(page, 'Rakesh Sharma')).toBe(DEMO['Rakesh Sharma'] + 300);
});

test('settings never show key names, only "Voice: working"', async ({ page }) => {
  await capsServer(page, { reply: null });
  await openDemo(page, { lang: 'en' });
  await page.click('.tab[data-tab="settings"]');
  await expect(page.locator('.voice-status')).toContainText('Voice');
  await expect(page.locator('#view')).not.toContainText(/API_KEY|caps/);
});
