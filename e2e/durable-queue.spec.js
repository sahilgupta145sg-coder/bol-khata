// P0-1 Durable data, browser side: an entry is never lost when the server or its database is down.
// Server answers are mocked with page.route; zero keys; fresh private khata per test.
const { test, expect } = require('@playwright/test');
const { openDemo, say, balance, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });
const queueLen = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bk_queue') || '[]').length);
const flushNow = (page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

/** Make POST /api/entries answer with `mode`: a status number, 'abort' (network error) or null (real server). */
async function entriesServer(page) {
  const ctl = { mode: null, posts: 0 };
  await page.route('**/api/entries', (route) => {
    if (route.request().method() !== 'POST' || ctl.mode == null) return route.fallback();
    ctl.posts++;
    if (ctl.mode === 'abort') return route.abort('failed');
    const body = ctl.mode === 503 ? { error: 'storage_unavailable' } : ctl.mode === 400 ? { error: 'customer not found' } : { error: 'boom' };
    return route.fulfill({ status: ctl.mode, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return ctl;
}

test('P0-1 a 503 storage_unavailable on save keeps the entry on the phone and says so (hi), then syncs', async ({ page }) => {
  const srv = await entriesServer(page);
  await openDemo(page);
  srv.mode = 503;
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('फ़ोन में सेव', { timeout: 10_000 });
  await expect(page.locator('#offlineBar')).toContainText('1');
  expect(await queueLen(page)).toBe(1);
  await shot(page, 'P0-1-queued-503-hi');
  srv.mode = null;
  await flushNow(page);
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 15_000 }).toBe(DEMO['Verma ji'] - 500);
  expect(await queueLen(page)).toBe(0);
  await expect(page.locator('#offlineBar')).toBeEmpty();
});

test('P0-1 a network error on save keeps the entry and says so (en)', async ({ page }) => {
  const srv = await entriesServer(page);
  await openDemo(page, { lang: 'en' });
  srv.mode = 'abort';
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage')).toContainText('Saved on this phone', { timeout: 10_000 });
  expect(await queueLen(page)).toBe(1);
  await shot(page, 'P0-1-queued-network-en');
  srv.mode = null;
  await flushNow(page);
  await expect.poll(() => queueLen(page), { timeout: 15_000 }).toBe(0);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
});

test('P0-1 a plain 500 on save is queued too, not shown as an error and forgotten', async ({ page }) => {
  const srv = await entriesServer(page);
  await openDemo(page);
  srv.mode = 500;
  await say(page, 'Abdul bhai ne 100 diye', 300);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(1);
  await expect(page.locator('#stage')).toContainText('फ़ोन में सेव');
});

test('P0-1 flushQueue keeps the entry on 5xx and network errors; drops only on 4xx and tells the shopkeeper', async ({ page }) => {
  const srv = await entriesServer(page);
  await openDemo(page);
  srv.mode = 503;
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(1);

  for (const mode of [500, 503, 'abort']) {
    srv.mode = mode;
    const before = srv.posts;
    await flushNow(page);
    await expect.poll(() => srv.posts, { timeout: 10_000 }).toBeGreaterThan(before);
    await page.waitForTimeout(300);
    expect(await queueLen(page), `kept after ${mode}`).toBe(1);
  }

  srv.mode = 400;
  await flushNow(page);
  await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(0);
  await expect(page.locator('#stage')).toContainText('नहीं मानी');
  await expect(page.locator('#stage')).toContainText('Verma ji ne 500 diye');
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

for (const lang of ['hi', 'en']) {
  test(`P0-1 offline start: last known khata, offline banner, typed entry queued, synced when back (${lang})`, async ({ page, context }) => {
    await openDemo(page, lang === 'en' ? { lang: 'en' } : {});
    await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 10_000 }).toBe(true);
    const dueOnline = await page.locator('#tDue').innerText();

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#mic')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#offlineBar')).toContainText(lang === 'en' ? 'Offline' : 'ऑफ़लाइन');
    await expect(page.locator('#offlineBar')).toContainText(lang === 'en' ? 'last saved khata' : 'पिछला खाता');
    await expect(page.locator('#tDue')).toHaveText(dueOnline);       // numbers from the cached /api/state, not invented
    await shot(page, `P0-1-offline-start-${lang}`);

    await page.fill('#typeInput', 'Verma ji ne 500 diye');
    await page.click('#typeForm button[type=submit]');
    // the card auto-saves after a short countdown; tap Save if it is still showing
    await page.waitForTimeout(500);
    const save = page.locator('#stage [data-act="confirm"]');
    if (await save.count()) await save.first().click();
    await expect.poll(() => queueLen(page), { timeout: 10_000 }).toBe(1);
    await expect(page.locator('#stage')).toContainText(lang === 'en' ? 'Saved on this phone' : 'फ़ोन में सेव');
    await shot(page, `P0-1-offline-queued-${lang}`);

    await context.setOffline(false);
    await expect.poll(() => queueLen(page), { timeout: 20_000 }).toBe(0);
    await expect.poll(() => balance(page, 'Verma ji'), { timeout: 10_000 }).toBe(DEMO['Verma ji'] - 500);
    await expect(page.locator('#offlineBar')).toBeEmpty({ timeout: 10_000 });
  });
}

test('P0-1 the khata copy on the phone is written when server data arrives, not on every screen redraw', async ({ page }) => {
  await openDemo(page);
  await page.waitForTimeout(1500);                                 // let the copy from the demo start land
  await page.evaluate(() => {
    window.__stateWrites = 0;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('bk_state_')) window.__stateWrites++; return orig.call(this, k, v); };
  });
  for (let i = 0; i < 4; i++) {                                    // pure redraws: tab switches
    await page.click('.tab[data-tab="customers"]');
    await page.click('.tab[data-tab="home"]');
  }
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__stateWrites)).toBe(0);
  await say(page, 'Verma ji ne 500 diye', 300);
  const cached = () => page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('bk_state_'));
    const s = JSON.parse(localStorage.getItem(k) || 'null');
    return s ? (s.customers.find((c) => c.display_name === 'Verma ji') || {}).balance : null;
  });
  await expect.poll(cached, { timeout: 15_000 }).toBe(DEMO['Verma ji'] - 500);
});

test('P0-1 a cold start with no server and no saved khata still reloads on a new deploy', async ({ page }) => {
  let down = true, build = null, deployed = false;
  await page.route('**/api/state', (route) => (down ? route.abort('failed') : route.fallback()));
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    if (build == null) build = real.build || 'b1';
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, build: deployed ? build + '-new' : build }) });
  });
  await page.goto('/');
  await expect(page.locator('#view')).toContainText('सर्वर से कनेक्ट नहीं हो पाया');
  await page.evaluate(() => { window.__marker = 1; });
  deployed = true; down = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => page.evaluate(() => window.__marker === undefined), { timeout: 10_000 }).toBe(true);
  await expect(page.locator('#mic')).toBeVisible();               // the reloaded page opened the khata
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
