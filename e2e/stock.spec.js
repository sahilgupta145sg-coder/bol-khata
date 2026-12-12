// Stock (ADR 003) on the phone: tap-only stock cards, "Cheeni −2 kg" on ledger cards, Stock tab,
// order list on WhatsApp, Settings on/off — and stock never changes the khata's money.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, state, balance, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});
const money = async (page) => { const s = await state(page); return { due: s.total_due, credit: s.today.credit, paid: s.today.payment, n: s.entries.length }; };

async function stockOn(page) {
  await page.click('.tab[data-tab="settings"]');
  await page.check('#stockOn');
  await expect(page.locator('.tab[data-tab="stock"]')).toBeVisible();
  await page.click('.tab[data-tab="home"]');
}

for (const lang of ['hi', 'en']) {
  test(`stock in by voice: a card that waits for a tap, then the Stock tab shows ≈ on hand (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    const before = await money(page);
    await stockOn(page);
    await say(page, '10 kilo cheeni aayi 42 rupaye kilo', 1200);
    await expect(page.locator('#stage .card.stock')).toBeVisible();
    await expect(page.locator('#stage .countdown')).toHaveCount(0);           // never auto-saves
    await shot(page, `360-${lang}-40-stock-card`);
    await page.waitForTimeout(5000);
    await expect(page.locator('#stage .card.stock')).toBeVisible();            // still waiting
    await page.click('#stage [data-act="confirm"]');
    await expect(page.locator('#stage')).toContainText(lang === 'en' ? 'Stock updated' : 'स्टॉक में लिख लिया');
    await page.click('.tab[data-tab="stock"]');
    await expect(page.locator('#slist')).toContainText(/≈ 10 (kg|kilo)/);
    await shot(page, `360-${lang}-41-stock-tab`);
    expect(await money(page)).toEqual(before);                                // the khata's money is untouched
    t.expectNoErrors();
  });
}

test('a ledger card shows "Cheeni −2 kg" and saving it takes 2 kg out of stock; money is the spoken amount only', async ({ page }) => {
  await openDemo(page);
  await stockOn(page);
  await say(page, '10 kilo cheeni aayi', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
  await say(page, 'Pinky 2 kilo cheeni 90 udhaar', 1200);
  await expect(page.locator('#stage .stock-line')).toContainText('−2 kg');
  await shot(page, '360-hi-42-ledger-card-stock-line');
  await page.click('#stage [data-act="confirm"]');
  await expect.poll(() => balance(page, 'Pinky')).toBe(DEMO['Pinky'] + 90);
  await expect.poll(async () => {
    const st = await page.evaluate(() => fetch('/api/stock').then((r) => r.json()));
    return (st.items.find((i) => /cheeni/i.test(i.name)) || {}).on_hand_display;
  }, { timeout: 10_000 }).toContain('8 kg');
});

test('switching stock on and off never changes the khata totals', async ({ page }) => {
  await openDemo(page);
  const before = await money(page);
  await stockOn(page);
  await say(page, '5 kilo atta aaya', 1200);
  await page.click('#stage [data-act="confirm"]');
  await page.waitForTimeout(800);
  await page.click('.tab[data-tab="settings"]');
  await page.uncheck('#stockOn');
  await expect(page.locator('.tab[data-tab="stock"]')).toBeHidden();
  expect(await money(page)).toEqual(before);
  // with stock off a stock sentence is never saved anywhere
  await page.click('.tab[data-tab="home"]');
  await say(page, '10 kilo cheeni aayi', 1200);
  await expect(page.locator('#stage .card.stock')).toHaveCount(0);
  expect(await money(page)).toEqual(before);
});

test('"cheeni khatam" makes it low; the order list goes to WhatsApp', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  await stockOn(page);
  await say(page, '10 kilo cheeni aayi', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
  await say(page, 'cheeni khatam', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
  await page.click('.tab[data-tab="stock"]');
  await expect(page.locator('#slist .badge.red')).toBeVisible();
  await page.click('[data-act="stock-reorder"]');
  const href = await page.getAttribute('#stage a[data-wa]', 'href');
  expect(decodeURIComponent(href)).toMatch(/cheeni|sugar/i);
  await shot(page, '360-en-43-stock-reorder');
});

test('settings: stock section in Hindi with pause, alerts, supplier, CSV and erase', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  await page.check('#stockOn');
  await expect(page.locator('#stockPause')).toBeVisible();
  await expect(page.locator('[data-act="stock-export"]')).toBeVisible();
  await page.screenshot({ path: 'docs/ux/after/360-hi-44-stock-settings.png', fullPage: true });
});
