// State paging (server: GET /api/state = last 90 days; a save's answer = newest 60, entries_partial).
const { test, expect } = require('@playwright/test');
const { openDemo, say } = require('./helpers');

test.beforeEach(async ({ page }) => { await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' })); });

test('a partial state from a save keeps the older entries already on the phone, never a dropped recent one', async ({ page }) => {
  await openDemo(page);
  const out = await page.evaluate(() => {
    const K = window.BolKhata, base = K.app.state;
    const at = (d) => new Date(Date.UTC(2026, 10, d)).toISOString();
    const mk = (id, d) => ({ id, customer_id: base.customers[0].id, intent: 'credit', amount: 10, created_at: at(d), status: 'saved' });
    K.app.state = Object.assign({}, base, { gen: 5, entries: [mk('recentGone', 29), mk('old1', 2), mk('old2', 1)], entries_from: '2026-09-01', has_older: true });
    const sent = []; for (let i = 0; i < 60; i++) sent.push(mk('n' + i, 28 - Math.floor(i / 3)));   // newest 60, oldest on Nov 9
    const s = K.setState(Object.assign({}, base, { gen: 5, entries: sent, entries_partial: true }));
    return { ids: s.entries.map((e) => e.id), from: s.entries_from, older: s.has_older };
  });
  expect(out.ids).toContain('old1');
  expect(out.ids).toContain('old2');
  expect(out.ids).not.toContain('recentGone');        // deleted on the server: not brought back
  expect(out.ids.length).toBe(62);
  expect(out.from).toBe('2026-09-01');
  expect(out.older).toBe(true);
});

test('a partial state after a reset (new gen) replaces everything', async ({ page }) => {
  await openDemo(page);
  const n = await page.evaluate(() => {
    const K = window.BolKhata, base = K.app.state;
    K.app.state = Object.assign({}, base, { gen: 1 });
    return K.setState(Object.assign({}, base, { gen: 2, entries: [], entries_partial: true })).entries.length;
  });
  expect(n).toBe(0);
});

for (const lang of ['hi', 'en']) {
  test(`P0-5 an older month is fetched from /api/entries?month= for "pichle mahine" (${lang})`, async ({ page }) => {
    const asked = [];
    // the phone holds only this month; last month lives on the server
    await page.route('**/api/state', async (route) => {
      const real = await (await route.fetch()).json();
      const now = new Date(Date.now() + 330 * 60000);
      const from = now.toISOString().slice(0, 8) + '01';
      real.entries = real.entries.filter((e) => new Date(new Date(e.created_at).getTime() + 330 * 60000).toISOString().slice(0, 10) >= from);
      real.entries_from = from; real.has_older = true;
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(real) });
    });
    await page.route((u) => u.pathname === '/api/entries' && u.searchParams.has('month'), (route) => {
      const month = new URL(route.request().url()).searchParams.get('month');
      asked.push(month);
      const [y, m] = month.split('-').map(Number);
      const entries = asked.length === 2 ? [{ id: 'oldmonth1', customer_id: null, intent: 'credit', amount: 4321, items: [], status: 'saved', created_at: new Date(Date.UTC(y, m - 1, 10, 6)).toISOString() }] : [];
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ month, entries, has_older: asked.length < 3 }) });
    });
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await page.reload();                                  // open from GET /api/state (the paged one)
    await expect(page.locator('#mic')).toBeVisible();
    await say(page, 'pichle mahine kitna udhaar diya', 2500);
    expect(asked.length).toBeGreaterThanOrEqual(2);
    await expect(page.locator('#stage')).toContainText('4,321');
  });
}
