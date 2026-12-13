// Shared helpers for Bol-Khata end-to-end tests.
// Every test gets a fresh browser context = a fresh private khata (X-Khata id in localStorage).
const { expect } = require('@playwright/test');

/** Collect uncaught page errors; call expectNoErrors() at the end of a test. */
function trackErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { errors, expectNoErrors: () => expect(errors, 'uncaught page errors').toEqual([]) };
}

/** Fresh phone: skip the welcome slides, pick the language. Ends on the next onboarding step
 *  (the shop setup sheet, or the sign-in choice when auth is on). */
async function gotoOnboard(page, { lang } = {}) {
  await page.goto('/');
  await page.locator('[data-ob="skip"]').click();
  await page.locator(`[data-lang="${lang || 'hi'}"]`).click();
}
/** Fresh phone straight to the "your name / shop name" sheet. */
async function gotoSetup(page, opts) {
  await gotoOnboard(page, opts);
  await expect(page.locator('#setupShop')).toBeVisible();
}

/** Open the app and start the 8-customer demo shop. lang: 'hi' | 'en' */
async function openDemo(page, { lang } = {}) {
  await gotoSetup(page, { lang });
  await page.click('[data-setup="demo"]');
  await expect(page.locator('#setupShop')).toBeHidden();
}

/** Simulate the shopkeeper saying something (same path as the mic). */
async function say(page, text, waitMs = 1300) {
  await page.evaluate((t) => window.BolKhata.handleUtterance(t, null), text);
  await page.waitForTimeout(waitMs);
}

const state = (page) => page.evaluate(() => fetch('/api/state').then((r) => r.json()));
const stage = async (page) => (await page.innerText('#stage')).replace(/\n/g, ' | ');
async function balance(page, name) {
  const c = (await state(page)).customers.find((x) => x.display_name === name);
  return c ? c.balance : undefined;
}
async function customer(page, name) {
  return (await state(page)).customers.find((x) => x.display_name === name);
}

/** Tap the card's Save/Confirm button and wait for the ledger write. */
async function confirm(page) {
  await page.click('#stage [data-act="confirm"]');
  await page.waitForTimeout(1200);
}

/** Make the mic return these transcripts in order (Sarvam-style STT), and silence TTS/AI. */
async function mockSpeech(page, transcripts = []) {
  const queue = [...transcripts];
  const heard = [];
  await page.route('**/api/stt**', (route) => {
    const t = queue.length ? queue.shift() : '';
    heard.push(t);
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ transcript: t }) });
  });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
  await page.route('**/api/parse', (r) => r.fulfill({ status: 501, body: '{}' }));
  // present the app as if Sarvam speech were configured, so the mic records and posts to /api/stt
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ...real, stt: 'sarvam', tts: 'sarvam', keys: { ...real.keys, sarvam: true } }) });
  });
  return { heard, queue };
}

module.exports = { trackErrors, gotoOnboard, gotoSetup, openDemo, say, state, stage, balance, customer, confirm, mockSpeech };

/** Save whatever card is showing: tap Save if there is one, else wait for auto-save. */
async function settle(page) {
  const btn = page.locator('#stage [data-act="confirm"]');
  if (await btn.count()) { await btn.first().click(); }
  await page.waitForTimeout(1500);
}

// Demo shop balances right after "Demo dukaan" (seed.js). Tests assert changes against these.
const DEMO = {
  'Verma ji': 1270, 'Mohan Sharma': 600, 'सुनीता देवी': 530, 'Rakesh Sharma': 475,
  'Abdul Bhai': 390, 'Lakshmi Iyer': 330, 'Joshi Kaka': 210, 'Pinky': 95
};

module.exports.settle = settle;
module.exports.DEMO = DEMO;
