// Sign-in (ADR 004) with a pretend Supabase on page.route: first screen, consent, Google round trip,
// Bearer on every /api call, account row and sign-out. The local server has auth off, so the test strips
// the Bearer before it reaches it (and records that it was sent).
const { test, expect } = require('@playwright/test');
const { trackErrors, gotoOnboard, gotoSetup } = require('./helpers');

// the service worker would fetch the page itself, past page.route (which adds the pretend auth host to the CSP)
test.use({ serviceWorkers: 'block' });

const AUTH = { google: true, url: 'https://fake-auth.test', publishable_key: 'sb_publishable_test' };
const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });

async function fakeAuth(page, { sessionReply } = {}) {
  const seen = { bearer: 0, session: null, consent: [], tokenCalls: 0 };
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
  // the real server allows its own SUPABASE_URL in the CSP; here the pretend one is added the same way
  await page.route((u) => u.pathname === '/' && u.hostname === 'localhost', async (route) => {
    const res = await route.fetch();
    const headers = Object.assign({}, res.headers());
    if (headers['content-security-policy']) headers['content-security-policy'] = headers['content-security-policy'].replace("connect-src 'self'", "connect-src 'self' https://fake-auth.test");
    route.fulfill({ response: res, headers });
  });
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, auth: AUTH }) });
  });
  await page.route('https://fake-auth.test/auth/v1/authorize**', (route) => {
    const redirect = new URL(route.request().url()).searchParams.get('redirect_to');
    // a tiny "account chooser" that sends the browser back (a fresh navigation, so page.route sees it)
    route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(redirect + '?code=fakecode123')})</script>` });
  });
  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' };
  await page.route('https://fake-auth.test/auth/v1/**', (route) => (route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS, body: '' }) : route.fallback()));
  await page.route('https://fake-auth.test/auth/v1/token**', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    seen.tokenCalls++;
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ access_token: 'tok-' + seen.tokenCalls, refresh_token: 'ref', expires_in: 3600, user: { id: 'u-1', email: 'dukaan@example.com', user_metadata: { full_name: 'Ramesh' } } }) });
  });
  await page.route('https://fake-auth.test/auth/v1/logout**', (route) => route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const h = Object.assign({}, req.headers());
    if (h.authorization) { seen.bearer++; delete h.authorization; }
    const path = new URL(req.url()).pathname;
    if (path === '/api/session') {
      seen.session = JSON.parse(req.postData() || '{}');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionReply ? sessionReply(seen.session) : { khata_id: seen.session.guest_khata, outcome: 'claimed', setup_done: true }) });
    }
    if (path === '/api/consent') seen.consent.push(JSON.parse(req.postData() || '{}'));
    return route.fallback({ headers: h });
  });
  return seen;
}

for (const lang of ['hi', 'en']) {
  test(`first screen offers Google and guest; guest goes to shop setup and the consent is stored (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    const seen = await fakeAuth(page);
    await gotoOnboard(page, { lang });
    await expect(page.locator('[data-auth="google"]')).toContainText(lang === 'en' ? 'sign in with Google' : 'Google से लॉगिन');
    await expect(page.locator('[data-auth="guest"]')).toContainText(lang === 'en' ? 'without sign-in' : 'बिना लॉगिन');
    await expect(page.locator('.consent')).toContainText(lang === 'en' ? 'India' : 'भारत');
    await shot(page, `360-${lang}-00-first-screen`);
    await page.click('[data-auth="guest"]');
    await expect(page.locator('#setupShop')).toBeVisible();
    await page.fill('#setupShop', 'Raju Store');
    await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
    await expect(page.locator('#setupShop')).toBeHidden();
    await expect.poll(() => seen.consent.length).toBe(1);
    expect(seen.consent[0]).toMatchObject({ v: '2026-12-v1', how: 'tap_guest', lang });
    t.expectNoErrors();
  });
}

test('Google round trip: code is exchanged, the address bar is clean, /api/session gets the guest id, then every call carries the token', async ({ page }) => {
  const seen = await fakeAuth(page);
  await gotoOnboard(page);
  const guest = await page.evaluate(() => localStorage.getItem('bk_khata'));
  await page.click('[data-auth="google"]');
  await expect.poll(() => seen.session, { timeout: 15_000 }).not.toBeNull();
  expect(seen.session.guest_khata).toBe(guest);
  expect(seen.session.consent).toMatchObject({ how: 'tap_google' });
  await expect(page.locator('#mic')).toBeVisible({ timeout: 15_000 });
  expect(page.url()).not.toContain('code=');
  expect(await page.evaluate(() => !!localStorage.getItem('bk_session'))).toBe(true);
  const before = seen.bearer;
  await page.evaluate(() => fetch('/api/state'));
  expect(seen.bearer).toBeGreaterThan(before);
  // account row + sign-out
  await page.click('.tab[data-tab="settings"]');
  await expect(page.locator('.account')).toContainText('dukaan@example.com');
  await shot(page, '360-hi-26-settings-account');
  await page.click('[data-act="logout"]');
  // a fresh guest again: the welcome slides come back first
  await expect(page.locator('[data-ob="skip"]')).toBeVisible({ timeout: 15_000 });
  // the new page is a fresh guest: nothing of the signed-in khata is left on the phone
  const left = await page.evaluate((old) => Object.keys(localStorage).filter((k) => k.startsWith('bk_') && (k === 'bk_session' || k === 'bk_setup_done' || k === 'bk_queue' || k.endsWith(old))), guest);
  expect(left).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('bk_khata'))).not.toBe(guest);
});

test('a merge on sign-in is announced', async ({ page }) => {
  await fakeAuth(page, { sessionReply: (b) => ({ khata_id: b.guest_khata, outcome: 'merged', merged: { customers: 1, entries: 3 }, setup_done: true }) });
  await gotoOnboard(page);
  await page.click('[data-auth="google"]');
  await expect(page.locator('#toast')).toContainText('3', { timeout: 15_000 });
});

test('auth off: the old setup sheet with a one-line notice; consent stored on start', async ({ page }) => {
  const seen = { consent: [] };
  await page.route('**/api/consent', async (route) => { seen.consent.push(JSON.parse(route.request().postData() || '{}')); route.fallback(); });
  await gotoSetup(page);
  await expect(page.locator('#setupShop')).toBeVisible();
  await expect(page.locator('.consent-line')).toBeVisible();
  await page.fill('#setupShop', 'Raju Store');
  await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
  await expect.poll(() => seen.consent.length).toBe(1);
});

for (const lang of ['hi', 'en']) {
  test(`guest: "start fresh" needs a second tap, then the welcome screen shows and the old khata is gone (${lang})`, async ({ page }) => {
    await fakeAuth(page);
    await gotoOnboard(page, { lang });
    await page.click('[data-auth="guest"]');
    await page.fill('#setupShop', 'Purani Dukaan');
    await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
    await expect(page.locator('#shopName')).toHaveText('Purani Dukaan');
    const old = await page.evaluate(() => localStorage.getItem('bk_khata'));
    await page.click('.tab[data-tab="settings"]');
    const btn = page.locator('[data-act="start-fresh"]');
    expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(48);
    await expect(page.locator('.account .note')).toContainText(lang === 'en' ? 'Nothing is deleted on the server' : 'सर्वर से कुछ नहीं मिटता');
    await btn.click();
    await expect(btn).toContainText(lang === 'en' ? 'removed from this phone' : 'इस फ़ोन से यह खाता हट जाएगा');
    await page.screenshot({ path: `docs/ux/after/360-${lang}-26-settings-start-fresh.png`, fullPage: true });
    await btn.click();
    await expect(page.locator('[data-ob="skip"]')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => localStorage.getItem('bk_khata'))).not.toBe(old);
    expect(await page.evaluate((o) => Object.keys(localStorage).filter((k) => k.endsWith(o) || k === 'bk_setup_done'), old)).toEqual([]);
    await page.click('[data-ob="skip"]'); await page.click(`[data-lang="${lang}"]`);
    await page.click('[data-auth="guest"]');
    await expect(page.locator('#setupShop')).toHaveValue('');
  });
}

test('signed-in users do not get "start fresh", only log out', async ({ page }) => {
  await fakeAuth(page);
  await gotoOnboard(page);
  await page.click('[data-auth="google"]');
  await expect(page.locator('#mic')).toBeVisible({ timeout: 15_000 });
  await page.click('.tab[data-tab="settings"]');
  await expect(page.locator('[data-act="logout"]')).toBeVisible();
  await expect(page.locator('[data-act="start-fresh"]')).toHaveCount(0);
});
