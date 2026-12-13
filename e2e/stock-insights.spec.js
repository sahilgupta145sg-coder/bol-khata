// Stock insights behind a DEMO "Plus" paywall (no payment of any kind), demo stock button, voice report.
// /api/stock/insights and /api/stock/demo are mocked until the server shapes land.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png`, fullPage: true });
// the server's real shape (stock.js buildReport): GET /api/stock/insights -> { insights, plan, report }
const INS = { insights: [], plan: 'free', report: {
  total_value: 18400,
  summary_hi: 'स्टॉक ₹18400 का। Cheeni 3 दिन में खत्म — 30 किलो मँगवाएँ।', summary_en: 'Stock worth ₹18400. Cheeni runs out in 3 days — order 30 kg.',
  top_7d: [{ item_id: 's1', name: 'Cheeni', sold_display: '42 kg', sold_display_hi: '42 किलो', revenue: 1890 }, { item_id: 's2', name: 'Doodh', sold_display: '60 l', sold_display_hi: '60 लीटर', revenue: 3600 }],
  top_21d: [],
  cover: [{ item_id: 's1', name: 'Cheeni', days_of_cover: 3.4, runs_out_days: 3 }, { item_id: 's3', name: 'Atta', days_of_cover: 5.2, runs_out_days: 5 }],
  reorder: [{ item_id: 's1', name: 'Cheeni', qty_display: '30 kg', qty_display_hi: '30 किलो', runs_out_days: 3 }],
  slow: [], dead: [{ item_id: 's9', name: 'Sabun (bada)', value_locked: 1200 }], margins: [], lines: []
} };

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
  await page.route('**/api/stock/insights', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(INS) }));
});

async function stockOnWithItem(page, lang) {
  await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
  await page.click('.tab[data-tab="settings"]');
  await page.check('#stockOn');
  await page.click('.tab[data-tab="home"]');
  await say(page, '10 kilo cheeni aayi', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
}

for (const lang of ['hi', 'en']) {
  test(`paywall (demo): locked card with price, benefits and "no money" line; one tap unlocks insights (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await stockOnWithItem(page, lang);
    await page.click('.tab[data-tab="stock"]');
    const card = page.locator('#insightsCard.paywall');
    await expect(card).toContainText(lang === 'en' ? '₹49/month' : '₹49/महीना');
    await expect(card).toContainText(lang === 'en' ? 'no money will be taken' : 'कोई पैसा नहीं लिया जाएगा');
    await expect(card.locator('input')).toHaveCount(0);                      // no payment form at all
    expect((await card.locator('[data-act="plus-demo"]').boundingBox()).height).toBeGreaterThanOrEqual(48);
    await shot(page, lang === 'en' ? '360-en-70-paywall' : '360-hi-70-paywall');
    await card.locator('[data-act="plus-demo"]').click();
    await expect(page.locator('#toast')).toContainText(lang === 'en' ? 'Plus on' : 'Plus चालू');
    const open = page.locator('#insightsCard:not(.paywall)');
    await expect(open).toContainText(lang === 'en' ? 'Cheeni runs out in 3 days' : 'Cheeni 3 दिन में खत्म');
    await expect(open).toContainText(lang === 'en' ? 'in 3 days' : '3 दिन में');
    await expect(open).toContainText('₹1,200');
    await expect(open).toContainText('₹18,400');
    expect(await page.evaluate(() => localStorage.getItem('bk_plus_demo'))).toBe('1');
    await shot(page, `360-${lang}-70-insights`);
    // order list goes to WhatsApp with 91 + 10 digits when a supplier is set (else WhatsApp's chooser)
    await open.locator('[data-act="stock-reorder"]').click();
    await expect(page.locator('#stage a[data-wa]')).toBeVisible();
    t.expectNoErrors();
  });
}

test('voice "stock ka hisaab batao": locked → says it is Plus; unlocked → says the summary', async ({ page }) => {
  await stockOnWithItem(page, 'hi');
  await say(page, 'stock ka hisaab batao', 1500);
  await expect(page.locator('#insightsCard.paywall')).toBeVisible();
  expect(await page.evaluate(() => window.BolKhata.spoken.slice(-1)[0])).toBe('यह Plus में है।');
  await page.click('[data-act="plus-demo"]');
  await page.click('.tab[data-tab="home"]');
  await say(page, 'stock ka hisaab batao', 1500);
  await expect(page.locator('#insightsCard:not(.paywall)')).toBeVisible();
  expect(await page.evaluate(() => window.BolKhata.spoken.slice(-1)[0])).toContain('Cheeni 3 दिन में');
});

test('settings: "add demo stock" asks first, and asks again before replacing existing stock', async ({ page }) => {
  const calls = [];
  await page.route('**/api/stock/demo', async (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    calls.push(b);
    if (!b.replace) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'stock_exists', message_hi: 'स्टॉक पहले से है', message_en: 'Stock exists' }) });
    const real = await (await route.fetch({ url: route.request().url().replace('/api/stock/demo', '/api/stock'), method: 'GET', postData: null })).json();
    route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ stock: real }) });
  });
  await stockOnWithItem(page, 'hi');
  await page.click('.tab[data-tab="settings"]');
  const btn = page.locator('[data-act="stock-demo"]');
  expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(48);
  await btn.click();
  expect(calls.length).toBe(0);                                              // first tap only asks
  await btn.click();
  await expect.poll(() => calls.length).toBe(1);
  await expect(btn).toContainText('पुराना स्टॉक बदलें?');
  await btn.click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1]).toMatchObject({ confirm: 'yes', replace: true });
  await expect(page.locator('#toast')).toContainText('डेमो स्टॉक जुड़ गया');
});

test('start fresh clears the Plus demo unlock', async ({ page }) => {
  await openDemo(page);
  await page.evaluate(() => localStorage.setItem('bk_plus_demo', '1'));
  await page.click('.tab[data-tab="settings"]');
  await page.click('[data-act="start-fresh"]'); await page.click('[data-act="start-fresh"]');
  await expect(page.locator('[data-ob="skip"]')).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => localStorage.getItem('bk_plus_demo'))).toBeNull();
});

// end to end with the real server: demo stock -> Plus (demo) -> insights from the server's own numbers
test('real server: demo stock, unlock, insights card shows the server summary and stock value', async ({ page }) => {
  await page.unroute('**/api/stock/insights');
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  await page.check('#stockOn');
  const btn = page.locator('[data-act="stock-demo"]');
  await btn.click(); await btn.click();
  await expect(page.locator('#toast')).toContainText('डेमो स्टॉक जुड़ गया', { timeout: 10_000 });
  const ins = await page.evaluate(() => fetch('/api/stock/insights').then((r) => r.json()));
  expect(ins.report.total_value).toBeGreaterThan(0);
  await page.click('.tab[data-tab="stock"]');
  await page.click('[data-act="plus-demo"]');
  const open = page.locator('#insightsCard:not(.paywall)');
  await expect(open).toContainText(ins.report.summary_hi.slice(0, 12));
  await expect(open).toContainText('₹' + ins.report.total_value.toLocaleString('en-IN'));
  await expect(open.locator('.ins-row').first()).toBeVisible();
  await page.screenshot({ path: 'docs/ux/after/360-hi-70-insights-real.png', fullPage: true });
  // adding the demo again is harmless (server answers duplicate: true)
  await page.click('.tab[data-tab="settings"]');
  const b2 = page.locator('[data-act="stock-demo"]');
  await b2.click(); await b2.click();
  await expect(page.locator('#toast')).toContainText('डेमो स्टॉक जुड़ गया', { timeout: 10_000 });
});
