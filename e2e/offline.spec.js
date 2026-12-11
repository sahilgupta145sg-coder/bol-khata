// PWA behaviour: the offline queue (F34) and the quiet auto-reload on a new deploy (F35).
// Zero keys; fresh private khata per test; phone-sized screen.
const { test, expect } = require('@playwright/test');
const { openDemo, say, state, balance, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });
const queueLen = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bk_queue') || '[]').length);

// ---------------------------------------------------------------------------
// F34 Offline queue
// ---------------------------------------------------------------------------
test('F34 an entry said with no internet is queued, shown, then sent once back online', async ({ page, context }) => {
  await openDemo(page);
  await context.setOffline(true);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('Internet nahi hai', { timeout: 10_000 });
  await expect(page.locator('#offlineBar')).toContainText('1');
  expect(await queueLen(page)).toBe(1);
  await shot(page, 'F34-offline-queued-hi');
  await context.setOffline(false);
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 20_000 }).toBe(DEMO['Verma ji'] - 500);
  expect(await queueLen(page)).toBe(0);
  await expect(page.locator('#offlineBar')).not.toContainText('Offline');
});

test('F34 two offline entries in English are both sent, and never double-counted', async ({ page, context }) => {
  await openDemo(page, { lang: 'en' });
  await context.setOffline(true);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('No internet', { timeout: 10_000 });
  await say(page, 'Abdul bhai ne 100 diye', 300);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(2);
  await expect(page.locator('#offlineBar')).toContainText('2 entries waiting');
  await shot(page, 'F34-offline-two-en');
  await context.setOffline(false);
  await expect.poll(() => queueLen(page), { timeout: 20_000 }).toBe(0);
  // flushing again (the 15 s timer, a second 'online' event) must not add the entries twice
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
  expect(await balance(page, 'Abdul Bhai')).toBe(DEMO['Abdul Bhai'] - 100);
  expect((await state(page)).entries.filter((e) => e.transcript === 'Verma ji ne 500 diye').length).toBe(1);
});

test('F34 a queued entry survives a reload and is sent afterwards', async ({ page, context }) => {
  await openDemo(page);
  await context.setOffline(true);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(1);
  await context.setOffline(false);
  // reload before the queue had a chance to flush: stop the flush by reloading at once
  await page.reload();
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 20_000 }).toBe(DEMO['Verma ji'] - 500);
  expect(await queueLen(page)).toBe(0);
});

// The service worker caches the app shell so the app "opens even with no internet" (sw.js).
// Fixed (P0-1): boot() opens from the last khata cached on the phone (bk_state_<id>) when /api/state fails.
test('F34 reloading with no internet still opens the app and lets the shopkeeper record', async ({ page, context }) => {
  await openDemo(page);
  // let the service worker install and take control
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 10_000 }).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.waitForTimeout(1500);
  await shot(page, 'F34-offline-reload');
  await expect(page.locator('#mic')).toBeVisible({ timeout: 3000 });
});

// ---------------------------------------------------------------------------
// F35 Auto-reload on a new version, only when idle
// ---------------------------------------------------------------------------
async function fakeDeploy(page) {
  let build = null;
  const flip = { deployed: false };
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    if (build == null) build = real.build || 'b1';
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, build: flip.deployed ? build + '-new' : build }) });
  });
  return flip;
}
const checkNow = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('F35 a new deploy reloads the app quietly when nothing is happening', async ({ page }) => {
  const deploy = await fakeDeploy(page);
  await openDemo(page);
  await page.evaluate(() => { window.__marker = 1; });
  deploy.deployed = true;
  await checkNow(page);
  await expect.poll(() => page.evaluate(() => window.__marker === undefined), { timeout: 10_000 }).toBe(true);
  await expect(page.locator('#mic')).toBeVisible();
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('F35 a new deploy does NOT reload while a card is waiting for an answer', async ({ page }) => {
  const deploy = await fakeDeploy(page);
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar');                     // new customer: card waits for a tap
  await page.evaluate(() => { window.__marker = 1; });
  deploy.deployed = true;
  await checkNow(page);
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__marker)).toBe(1);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
});

test('F35 same build: no reload', async ({ page }) => {
  await fakeDeploy(page);
  await openDemo(page);
  await page.evaluate(() => { window.__marker = 1; });
  await checkNow(page);
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => window.__marker)).toBe(1);
});
