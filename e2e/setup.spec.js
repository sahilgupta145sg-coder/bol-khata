// Onboarding: shop name is required, UPI is validated, UPI can be skipped, demo works.
const { test, expect } = require('@playwright/test');
const { trackErrors, state, mockSpeech, gotoSetup } = require('./helpers');

test.beforeEach(async ({ page }) => {
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

test('shop name is required before starting', async ({ page }) => {
  const t = trackErrors(page);
  await gotoSetup(page);
  await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShop')).toBeVisible();
  t.expectNoErrors();
});

test('an invalid UPI ID is rejected, a valid one is saved', async ({ page }) => {
  await gotoSetup(page);
  await page.fill('#setupShop', 'Sharma General Store');
  await page.fill('#setupUpi', 'sharma');
  await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShop')).toBeVisible();
  await page.fill('#setupUpi', 'sharmastore@okaxis');
  await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShop')).toBeHidden();
  const s = await state(page);
  expect(s.shop.name).toBe('Sharma General Store');
  expect(s.shop.upi_id).toBe('sharmastore@okaxis');
  expect(s.customers).toHaveLength(0);
});

test('UPI can be skipped with a second tap', async ({ page }) => {
  await gotoSetup(page);
  await page.fill('#setupShop', 'Raju Store');
  await page.click('[data-setup="start"]');       // asks for UPI
  await expect(page.locator('#setupShop')).toBeVisible();
  await page.click('[data-setup="start"]');       // continue without it
  await expect(page.locator('#setupShop')).toBeHidden();
  const s = await state(page);
  expect(s.shop.name).toBe('Raju Store');
  expect(s.shop.upi_id || '').toBe('');
});

test('UPI ID can be spoken during setup', async ({ page }) => {
  await mockSpeech(page, ['sharma store at the rate okaxis']);
  await gotoSetup(page);
  await page.fill('#setupShop', 'Sharma General Store');
  await page.click('[data-setup="speak-upi"]');
  await expect(page.locator('#setupUpi')).not.toHaveValue('', { timeout: 15_000 });
  expect(await page.inputValue('#setupUpi')).toMatch(/@okaxis$/);
});

test('demo shop loads 8 customers', async ({ page }) => {
  await gotoSetup(page);
  await page.click('[data-setup="demo"]');
  await expect(page.locator('#setupShop')).toBeHidden();
  expect((await state(page)).customers).toHaveLength(8);
});
