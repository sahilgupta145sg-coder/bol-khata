// Reminders: phone numbers by voice (Hindi/English digit words), wa.me links.
const { test, expect } = require('@playwright/test');
const { openDemo, say, stage, customer, mockSpeech } = require('./helpers');

test('reminder for a customer with a phone gives a tappable WhatsApp link', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ko reminder send kare', 1500);
  const href = await page.getAttribute('#stage a[data-wa]', 'href');
  expect(href).toContain('wa.me/919009988776');
  expect(decodeURIComponent(href)).toContain('1,270');
});

test('Devanagari reminder command works', async ({ page }) => {
  await openDemo(page);
  await say(page, 'वर्मा जी को रिमाइंडर भेजें', 1500);
  await expect(page.locator('#stage a[data-wa]')).toHaveCount(1);
});

test('no phone yet: asks for the number instead of failing', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Pinky ko reminder bhejo');
  expect(await stage(page)).toMatch(/NUMBER/i);
  await expect(page.locator('#stage [data-act="speak-number"]')).toHaveCount(1);
});

test('phone number spoken in Hindi words through the mic is saved, then reminder works', async ({ page }) => {
  const mic = await mockSpeech(page, ['नौ आठ दो छह शून्य पांच पांच चार चार तीन', 'हाँ', 'हां जी']);
  await openDemo(page);
  await say(page, 'पिंकी का नंबर जोड़ें', 500);
  await expect.poll(async () => (await customer(page, 'Pinky')).phone, { timeout: 30_000 }).toBe('9826055443');
  await page.waitForTimeout(2500);
  await say(page, 'पिंकी को रिमाइंडर भेजें', 1500);
  expect(await page.getAttribute('#stage a[data-wa]', 'href')).toContain('wa.me/919826055443');
  expect(mic.heard.length).toBeGreaterThan(0);
});
