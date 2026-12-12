// Khata screens: customer list + detail (F31), edit/delete an entry (F32), settings reset (F33),
// UPI pay link in the reminder (F27), WhatsApp receipt after a payment (F28).
// Zero keys; fresh private khata per test; phone-sized screen (Pixel 7 from the config).
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, state, balance, customer, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });

async function openCustomer(page, name) {
  await page.click('.tab[data-tab="customers"]');
  await page.locator('#clist .row', { hasText: name }).first().click();
  await expect(page.locator('.detail-head .name')).toHaveText(name);
}

// ---------------------------------------------------------------------------
// F31 Customer list + detail + entry history
// ---------------------------------------------------------------------------
test('F31 customer list shows all 8 demo customers, highest dues first, with balances', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  const rows = page.locator('#clist .row');
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toContainText('Verma ji');
  await expect(rows.first()).toContainText('1,270');
  await expect(rows.last()).toContainText('Pinky');
  await shot(page, 'F31-customer-list-hi');
  t.expectNoErrors();
});

test('F31 search filters the customer list (by name and alias)', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  await page.fill('#search', 'abdul');
  await expect(page.locator('#clist .row')).toHaveCount(1);
  await expect(page.locator('#clist .row')).toContainText('Abdul Bhai');
  await page.fill('#search', 'Bunty');                     // alias of Rakesh Sharma
  await expect(page.locator('#clist .row')).toContainText('Rakesh Sharma');
  await page.fill('#search', '');
  await expect(page.locator('#clist .row')).toHaveCount(8);
});

test('F31 customer detail shows balance, phone and a full khata with running balance', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await openCustomer(page, 'Verma ji');
  await expect(page.locator('.detail-head')).toContainText('1,270');
  await expect(page.locator('.detail-head')).toContainText('90099');
  // the full khata from /api/customers/:id replaces the short list
  await expect(page.locator('#khata .khata-row').first()).toBeVisible();
  const totals = await page.innerText('#khata .khata-totals');
  expect(totals).toContain('1,270');
  // newest row first; its running balance equals the customer balance
  await expect(page.locator('#khata .khata-row .kb').first()).toContainText('1,270');
  // a spoken transcript is kept with each entry
  await expect(page.locator('#khata')).toContainText('Verma ji');
  await shot(page, 'F31-customer-detail-hi');
  await page.click('[data-act="back"]');
  await expect(page.locator('#clist .row')).toHaveCount(8);
  t.expectNoErrors();
});

test('F31 a new entry appears in that customer\'s history (English UI, 360px)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openDemo(page, { lang: 'en' });
  await say(page, 'Pinky 50 udhaar');
  await page.click('#stage [data-act="confirm"]').catch(() => {});
  await page.waitForTimeout(1500);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky'] + 50);
  await openCustomer(page, 'Pinky');
  await expect(page.locator('#khata .khata-row').first()).toContainText('₹50');
  await expect(page.locator('#khata .khata-row .kb').first()).toContainText('145');
  await expect(page.locator('#khata .khata-head')).toContainText('Credit');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow, 'page scrolls sideways at 360px').toBe(false);
  await shot(page, 'F31-customer-detail-en-360');
});

// ---------------------------------------------------------------------------
// F32 Edit / delete an entry
// ---------------------------------------------------------------------------
test('F32 the Undo button on the saved card deletes the entry and restores the balance', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage [data-act="undo-entry"]')).toBeVisible({ timeout: 8000 });
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
  await page.click('#stage [data-act="undo-entry"]');
  await page.waitForTimeout(800);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
  // the deleted entry is gone from the customer's khata too
  await openCustomer(page, 'Verma ji');
  await expect(page.locator('#khata .khata-row .kb').first()).toContainText('1,270');
});

test('F32 "pichli entry hatao" by voice asks, then deletes the last entry', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Pinky 40 udhaar');
  await page.click('#stage [data-act="confirm"]').catch(() => {});
  await page.waitForTimeout(1500);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky'] + 40);
  await say(page, 'pichli entry hatao');
  await expect(page.locator('#stage')).toContainText('Pinky');
  await say(page, 'haan', 1500);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky']);
});

test('F32 a deleted entry cannot be deleted twice (balance stays right)', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 100 diye', 300);
  await expect(page.locator('#stage [data-act="undo-entry"]')).toBeVisible({ timeout: 8000 });
  const id = await page.getAttribute('#stage [data-act="undo-entry"]', 'data-entry');
  for (let i = 0; i < 2; i++) await page.evaluate((eid) => fetch('/api/entries/' + eid, { method: 'DELETE' }), id);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

// F32 on the customer page: every khata row has ✎ (amount via keypad) and 🗑 (two taps).
// Full flows in e2e/ux-fixes.spec.js.
test('F32 an older entry can be edited from the customer page (✎ on each row)', async ({ page }) => {
  await openDemo(page);
  await openCustomer(page, 'Verma ji');
  await expect(page.locator('#khata .khata-row').first()).toBeVisible();
  await shot(page, 'F32-edit-on-customer-page');
  const row = page.locator('#khata .khata-row[data-entry]').first();
  await expect(row.locator('[data-act="edit-entry"]')).toHaveCount(1);
  await expect(row.locator('[data-act="delete-entry"]')).toHaveCount(1);
});

// ---------------------------------------------------------------------------
// F33 Settings: reset demo / start empty
// ---------------------------------------------------------------------------
test('F33 "start empty" needs a second tap, then empties the khata', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  const btn = page.locator('[data-act="reset-empty"]');
  await btn.click();
  await expect(btn).toContainText('⚠️');                   // asks first
  expect((await state(page)).customers.length).toBe(8);     // nothing deleted on the first tap
  await shot(page, 'F33-reset-confirm-hi');
  await btn.click();
  await expect.poll(async () => (await state(page)).customers.length).toBe(0);
  const st = await state(page);
  expect(st.entries.length).toBe(0);
  expect(st.shop.name).toBe('Meri Dukaan');                 // demo name is not kept
  t.expectNoErrors();
});

test('F33 a single tap that is not repeated does nothing (armed state expires)', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  await page.click('[data-act="reset-empty"]');
  await page.waitForTimeout(4500);
  await expect(page.locator('[data-act="reset-empty"]')).not.toContainText('⚠️');
  await page.click('[data-act="reset-empty"]');              // this is a "first" tap again
  await page.waitForTimeout(500);
  expect((await state(page)).customers.length).toBe(8);
});

test('F33 "bring back demo" restores the 8 demo customers after an empty start (English)', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  await page.click('.tab[data-tab="settings"]');
  await page.click('[data-act="reset-empty"]'); await page.click('[data-act="reset-empty"]');
  await expect.poll(async () => (await state(page)).customers.length).toBe(0);
  await page.click('[data-act="reset-demo"]'); await page.click('[data-act="reset-demo"]');
  await expect.poll(async () => (await state(page)).customers.length).toBe(8);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
  expect((await state(page)).shop.language).toBe('en');
  await expect(page.locator('[data-act="reset-demo"]')).toContainText('demo');
  await shot(page, 'F33-settings-en');
});

test('F33 shop name and UPI save from the settings form', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  await page.fill('#shopForm input[name="name"]', 'Gupta Kirana');
  await page.fill('#shopForm input[name="upi_id"]', 'gupta@okaxis');
  await page.click('#shopForm button[type="submit"]');
  await expect.poll(async () => (await state(page)).shop.name).toBe('Gupta Kirana');
  expect((await state(page)).shop.upi_id).toBe('gupta@okaxis');
  await expect(page.locator('#shopName')).toHaveText('Gupta Kirana');
});

// ---------------------------------------------------------------------------
// F27 UPI pay link in the reminder
// ---------------------------------------------------------------------------
async function setUpi(page, upi) {
  await page.evaluate((u) => fetch('/api/shop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ upi_id: u }) }), upi);
  await page.reload();
  await expect(page.locator('#stage')).toBeVisible();
}

test('F27 reminder mentions the shop UPI ID when one is set', async ({ page }) => {
  await openDemo(page);
  await setUpi(page, 'gupta@okaxis');
  await say(page, 'Verma ji ko reminder send kare', 1500);
  const text = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
  expect(text).toContain('gupta@okaxis');
  expect(text).toContain('1,270');
});

test('F27 reminder has no UPI line when the shop has no UPI ID', async ({ page }) => {
  await openDemo(page);
  await setUpi(page, '');                                    // the demo shop has one; clear it
  await say(page, 'Verma ji ko reminder send kare', 1500);
  const text = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
  expect(text).not.toMatch(/UPI/i);
});

test('F27 reminder carries a upi://pay link with the due amount (&am=1270)', async ({ page }) => {
  await openDemo(page);
  await setUpi(page, 'gupta@okaxis');
  await say(page, 'Verma ji ko reminder send kare', 1500);
  await shot(page, 'F27-reminder-upi-pay-link');
  const text = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
  expect(text).toContain('upi://pay?pa=gupta%40okaxis');
  expect(text).toContain('&am=1270.00&');
});

// ---------------------------------------------------------------------------
// F28 Receipt after payment (WhatsApp)
// ---------------------------------------------------------------------------
test('F28 with receipts on, a payment shows a Receipt button with the new balance', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await openCustomer(page, 'Verma ji');
  await page.check('#receipts');
  await expect.poll(async () => (await customer(page, 'Verma ji')).receipts_on).toBe(true);
  await page.click('.tab[data-tab="home"]');
  await say(page, 'Verma ji ne 500 diye', 300);
  const rc = page.locator('#stage [data-act="receipt"]');
  await expect(rc).toBeVisible({ timeout: 8000 });
  await rc.click();
  const href = await page.getAttribute('#stage a[data-wa]', 'href');
  expect(href).toContain('wa.me/919009988776');
  const text = decodeURIComponent(href);
  expect(text).toContain('Jama mila: ₹500');
  expect(text).toContain('Kul baaki: *₹770*');
  await shot(page, 'F28-receipt');
  t.expectNoErrors();
});

test('F28 receipts off (default): no Receipt button after a payment', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage [data-act="undo-entry"]')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#stage [data-act="receipt"]')).toHaveCount(0);
});

test('F28 receipts on but no phone number: no Receipt button (Pinky)', async ({ page }) => {
  await openDemo(page);
  await openCustomer(page, 'Pinky');
  await page.check('#receipts');
  await expect.poll(async () => (await customer(page, 'Pinky')).receipts_on).toBe(true);
  await page.click('.tab[data-tab="home"]');
  await say(page, 'Pinky ne 50 diye', 300);
  await expect(page.locator('#stage [data-act="undo-entry"]')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#stage [data-act="receipt"]')).toHaveCount(0);
});

// cash_sale: goods paid for on the spot are shown in the history but never change the balance
for (const lang of ['hi', 'en']) {
  test(`cash sale: credit 500 then goods 300 paid cash → balance still 500, history shows the cash row (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    const st0 = await state(page);
    await page.evaluate(async () => {
      const r = await fetch('/api/customers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ display_name: 'Uma ji' }) }).then((x) => x.json());
      const post = (b) => fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ customer_id: r.customer.id }, b)) });
      await post({ intent: 'credit', amount: 500 });
      await post({ intent: 'cash_sale', amount: 300, items: [{ name: 'bread', qty: 6, unit: 'pc' }] });
    });
    await page.reload();
    await expect(page.locator('#mic')).toBeVisible();
    expect(await balance(page, 'Uma ji')).toBe(500);
    const st = await state(page);
    expect(st.total_due).toBe(st0.total_due + 500);
    expect(st.today.credit).toBe(st0.today.credit + 500);
    expect(st.today.payment).toBe(st0.today.payment);
    await expect(page.locator('#tPaid')).toHaveText('₹' + st0.today.payment.toLocaleString('en-IN'));
    const row = page.locator('#recent .row.cash-sale').first();
    await expect(row).toContainText(lang === 'en' ? '₹300 goods — paid cash' : '₹300 का सामान — नकद');
    await expect(row).toContainText('bread');
    await openCustomer(page, 'Uma ji');
    await expect(page.locator('#khata .kcash')).toContainText(lang === 'en' ? 'paid cash' : 'नकद');
    await expect(page.locator('.detail-head .balance')).toContainText('500');
    await page.screenshot({ path: `docs/ux/after/360-${lang}-60-cash-sale-history.png`, fullPage: true });
    t.expectNoErrors();
  });
}
