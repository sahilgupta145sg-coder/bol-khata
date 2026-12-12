// "Sabko yaad dilao": a queue card, one WhatsApp reminder at a time, oldest dues first.
// Also: the "· समझ रहा हूँ…" status under the mic is cleared after a save.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, state } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

for (const lang of ['hi', 'en']) {
  test(`remind everyone: queue card, send advances, skip, progress, no-phone shows "add number" (${lang})`, async ({ page, context }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    const st = await state(page);
    const owing = st.customers.filter((c) => c.balance > 0);
    await say(page, lang === 'en' ? 'remind everyone' : 'सबको याद दिलाओ', 1200);
    const card = page.locator('#stage .remind-all');
    await expect(card).toContainText(String(owing.length));
    await expect(card.locator('.ra-progress')).toHaveText(`1 / ${owing.length}`);
    // oldest due first
    const first = owing.slice().sort((a, b) => (b.due_days || 0) - (a.due_days || 0) || b.balance - a.balance)[0];
    await expect(card.locator('.wa-name')).toHaveText(first.display_name);
    await shot(page, `360-${lang}-50-remind-all`);
    for (const sel of ['[data-act="remind-all-skip"]', '[data-act="remind-all-sent"], [data-act="remind-all-phone"]']) {
      const b = await page.locator('#stage ' + sel).first().boundingBox();
      expect(b.height).toBeGreaterThanOrEqual(48);
    }
    // walk the queue: send where there is a phone (opens WhatsApp), skip the rest
    let sent = 0, sawNoPhone = false;
    for (let i = 1; i <= owing.length; i++) {
      await expect(card.locator('.ra-progress')).toHaveText(`${i} / ${owing.length}`);
      const send = page.locator('#stage [data-act="remind-all-sent"]');
      if (await send.count()) {
        const href = await send.getAttribute('href');
        expect(href).toContain('wa.me/91');
        const [popup] = await Promise.all([context.waitForEvent('page'), send.click()]);
        await popup.close();
        sent++;
      } else {
        await expect(page.locator('#stage [data-act="remind-all-phone"]')).toBeVisible();
        if (!sawNoPhone) await shot(page, `360-${lang}-50-remind-all-no-phone`);
        sawNoPhone = true;
        await page.click('#stage [data-act="remind-all-skip"]');
      }
    }
    await expect(page.locator('#stage')).toContainText(String(sent));
    expect(sawNoPhone).toBe(true);
    t.expectNoErrors();
  });
}

test('remind everyone with a minimum: only customers owing at least that much', async ({ page }) => {
  await openDemo(page);
  // "se zyada" = more than 500 when the parser marks it strict; otherwise at least 500
  const strict = await page.evaluate(() => !!window.BolKhata.parse('500 se zyada wale sabko reminder').strict);
  const owing = (await state(page)).customers.filter((c) => (strict ? c.balance > 500 : c.balance >= 500));
  await say(page, '500 se zyada wale sabko reminder', 1200);
  await expect(page.locator('#stage .ra-progress')).toHaveText(`1 / ${owing.length}`);
});

test('"सबको याद दिलाओ" button on the Grahak tab; adding a number continues the queue', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  await page.click('[data-act="remind-all-start"]');
  await expect(page.locator('#stage .remind-all')).toBeVisible();
  // skip until a customer without a phone, add the number by keypad, the queue comes back on the same customer
  for (let i = 0; i < 10 && !(await page.locator('#stage [data-act="remind-all-phone"]').count()); i++) await page.click('#stage [data-act="remind-all-skip"]');
  const name = await page.locator('#stage .wa-name').innerText();
  await page.click('#stage [data-act="remind-all-phone"]');
  await page.click('#stage [data-act="keypad-phone"]');
  for (const k of '9812345678') await page.click(`.key[data-k="${k}"]`);
  await page.click('.key[data-k="✓"]');
  await expect(page.locator('#stage .remind-all .wa-name')).toHaveText(name);
  await expect(page.locator('#stage [data-act="remind-all-sent"]')).toBeVisible();
});

test('the "· समझ रहा हूँ…" status is cleared after an entry auto-saves', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage [data-act="undo-entry"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#live')).toHaveText('');
});

test('a new sentence or a tab change ends the run; "later" or a saved number never brings it back', async ({ page }) => {
  await openDemo(page);
  await say(page, 'सबको याद दिलाओ', 1200);
  await expect(page.locator('#stage .remind-all')).toBeVisible();
  await say(page, 'Verma ji ne 100 diye', 300);
  expect(await page.evaluate(() => window.BolKhata.app.remindAll)).toBeNull();
  await expect(page.locator('#stage .remind-all')).toHaveCount(0);
  // tab change
  await page.click('.tab[data-tab="customers"]');
  await page.click('[data-act="remind-all-start"]');
  await expect(page.locator('#stage .remind-all')).toBeVisible();
  await page.click('.tab[data-tab="customers"]');
  expect(await page.evaluate(() => window.BolKhata.app.remindAll)).toBeNull();
  // the add-number step of a live run keeps it; "baad mein" there moves to the next customer
  await page.click('[data-act="remind-all-start"]');
  for (let i = 0; i < 10 && !(await page.locator('#stage [data-act="remind-all-phone"]').count()); i++) await page.click('#stage [data-act="remind-all-skip"]');
  const pos = await page.locator('#stage .ra-progress').innerText();
  await page.click('#stage [data-act="remind-all-phone"]');
  await page.click('#stage [data-act="later"]');
  await expect(page.locator('#stage .ra-progress')).not.toHaveText(pos);
});
