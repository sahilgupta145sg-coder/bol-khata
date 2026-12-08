// Voice commands: language, help, counts, shop name, UPI, questions.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, stage, state, balance } = require('./helpers');

const lang = async (page) => (await state(page)).shop.language;

test('language can be changed by tapping the header button', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  expect(await lang(page)).toBe('en');
  await page.click('#langBtn');
  await page.click('[data-pick-lang="hi"]');
  await page.waitForTimeout(800);
  expect(await lang(page)).toBe('hi');
});

test('language can be changed by voice, both ways, even mid-card', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await say(page, 'English mein baat karo');
  expect(await lang(page)).toBe('en');
  await say(page, 'switch to Hindi');
  expect(await lang(page)).toBe('hi');
  await say(page, 'Pinky ka number jodo');
  await say(page, 'English mein baat karo');
  expect(await lang(page)).toBe('en');
  t.expectNoErrors();
});

test('help lists example sentences', async ({ page }) => {
  await openDemo(page);
  await say(page, 'madad');
  expect(await stage(page)).toMatch(/udhaar/i);
});

test('customer count is answered from the khata', async ({ page }) => {
  await openDemo(page);
  await say(page, 'kitne grahak hain');
  expect(await stage(page)).toContain('8');
});

test('shop name can be changed by voice after confirming', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Dukaan ka naam Sharma General Store rakho');
  await say(page, 'haan', 1200);
  expect((await state(page)).shop.name).toBe('Sharma General Store');
});

test('UPI ID can be set by voice', async ({ page }) => {
  await openDemo(page);
  await say(page, 'UPI ID sharma store at the rate upi hai');
  await page.click('#stage [data-act="confirm"]');
  await page.waitForTimeout(800);
  expect((await state(page)).shop.upi_id).toMatch(/@upi$/);
});

test('a single customer balance question is answered, nothing is saved', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Abdul bhai ka kitna baaki hai', 1500);
  expect(await stage(page)).toContain('390');
  expect(await balance(page, 'Abdul Bhai')).toBe(390);
});
