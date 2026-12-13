// First run: welcome slides → language → your name + shop → ready card; returning: greeting splash.
const { test, expect } = require('@playwright/test');
const { trackErrors, state } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

for (const lang of ['hi', 'en']) {
  test(`fresh phone: slides → language → name → shop → guest → ready (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await page.goto('/');
    const slide = page.locator('.ob-slide.on');
    await expect(slide).toContainText('बोलिए,');                          // Hindi until a language is picked
    await expect(page.locator('.ob-dot')).toHaveCount(3);
    expect((await page.locator('[data-ob="next"]').boundingBox()).height).toBeGreaterThanOrEqual(48);
    await page.waitForTimeout(2300);                                      // let the speech → entry animation finish
    await shot(page, `360-hi-80-slide-1`);
    await page.click('[data-ob="next"]');
    await expect(slide).toContainText('सबसे ज़्यादा बाकी किसका?');
    await page.waitForTimeout(1600);
    await shot(page, '360-hi-80-slide-2');
    await page.click('[data-ob="next"]');
    await expect(page.locator('[data-ob="next"]')).toHaveText('शुरू करें');
    await shot(page, '360-hi-80-slide-3');
    await page.click('[data-ob="next"]');
    await expect(page.locator('.lang-step [data-lang="hi"]')).toBeVisible();
    await shot(page, '360-hi-80-language');
    await page.click(`[data-lang="${lang}"]`);
    await expect(page.locator('#setupOwner')).toBeVisible();
    await page.fill('#setupOwner', 'Ramesh');
    await page.fill('#setupShop', 'Ramesh General Store');
    await shot(page, `360-${lang}-80-name-shop`);
    await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');   // UPI later
    await expect(page.locator('#setupShop')).toBeHidden();
    const ready = page.locator('#stage .card.ready');
    await expect(ready).toContainText(lang === 'en' ? 'Welcome, Ramesh! 🙏' : 'नमस्ते Ramesh जी! 🙏');
    await expect(page.locator('#ownerLine')).toHaveText(lang === 'en' ? 'Ramesh’s shop' : 'Ramesh जी की दुकान');
    await shot(page, `360-${lang}-80-ready`);
    const s = await state(page);
    expect(s.shop.owner_name).toBe('Ramesh');
    expect(s.shop.name).toBe('Ramesh General Store');
    t.expectNoErrors();
  });
}

test('slides can be swiped and skipped', async ({ page }) => {
  await page.goto('/');
  const box = await page.locator('.sheet.onboard').boundingBox();
  const y = box.y + 200;
  await page.mouse.move(box.x + 300, y); await page.mouse.down(); await page.mouse.move(box.x + 60, y); await page.mouse.up();
  await expect(page.locator('.ob-dot').nth(1)).toHaveClass(/on/);
  await page.click('[data-ob="skip"]');
  await expect(page.locator('.lang-step')).toBeVisible();
});

for (const lang of ['hi', 'en']) {
  test(`returning phone: a greeting splash with the name and one fact, which never blocks a tap (${lang})`, async ({ page }) => {
    await page.route('**/api/greeting**', (r) => r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ hi: 'कल आपने ₹640 उधार दिया था।', en: 'Yesterday you gave ₹640 on credit.' }) }));
    await page.goto('/');
    await page.click('[data-ob="skip"]'); await page.click(`[data-lang="${lang}"]`);
    await page.fill('#setupOwner', 'Ramesh');
    await page.fill('#setupShop', 'Ramesh Store');
    await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
    await expect(page.locator('#setupShop')).toBeHidden();
    await page.reload();
    const splash = page.locator('#splash');
    await expect(splash).toContainText(lang === 'en' ? 'Ramesh' : 'Ramesh जी');
    await expect(splash).toContainText(lang === 'en' ? 'Yesterday you gave ₹640' : 'कल आपने ₹640');
    await shot(page, `360-${lang}-80-greeting`);
    await page.click('.tab[data-tab="customers"]');                       // a tap goes straight through
    await expect(page.locator('#search')).toBeVisible();
    await expect(splash).toHaveCount(0, { timeout: 3000 });
  });
}

test('greeting falls back to today\'s own numbers when /api/greeting fails', async ({ page }) => {
  await page.route('**/api/greeting**', (r) => r.fulfill({ status: 500, body: '{}' }));
  await page.goto('/');
  await page.click('[data-ob="skip"]'); await page.click('[data-lang="hi"]');
  await page.click('[data-setup="demo"]');
  await page.reload();
  // the splash is short; what it said is also spoken (once a day), so check the spoken words
  await expect.poll(() => page.evaluate(() => (window.BolKhata.spoken || []).join(' ')), { timeout: 10_000 }).toMatch(/आज अब तक|कुल बाकी/);
});

test('real server greeting: name and a fact from /api/greeting', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-ob="skip"]'); await page.click('[data-lang="hi"]');
  await page.fill('#setupOwner', 'Ramesh');
  await page.fill('#setupShop', 'Ramesh Store');
  await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShop')).toBeHidden();
  const g = await page.evaluate(() => fetch('/api/greeting?lang=hi').then((r) => r.json()));
  await page.reload();
  await expect(page.locator('#splash')).toContainText('Ramesh');
  await expect(page.locator('#splash')).toContainText(g.text.split('! ')[1].slice(0, 10));
});
