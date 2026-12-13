// Phone UI fixes from docs/ux/REVIEW.md (B3, M1-M8, minors) plus F32 (edit/delete an old entry)
// and F27 (upi://pay link). Zero keys; fresh private khata per test; 360 px wide phone.
// Screenshots of every changed screen go to docs/ux/after/ (hi + en).
const { test, expect } = require('@playwright/test');
const { trackErrors, gotoSetup, openDemo, say, state, balance, DEMO } = require('./helpers');

const after = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
const afterFull = (page, name) => page.screenshot({ path: `docs/ux/after/${name}-full.png`, fullPage: true });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

/** The element is on screen and nothing (tab bar, overlay) sits on top of its centre. */
async function tappable(page, sel) {
  return page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return 'missing';
    const b = el.getBoundingClientRect();
    if (b.top < 0 || b.bottom > window.innerHeight) return 'off-screen ' + Math.round(b.top) + '-' + Math.round(b.bottom);
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return el.contains(top) ? 'ok' : 'covered by ' + (top && (top.className || top.tagName));
  }, sel);
}
async function size(page, sel) {
  const b = await page.locator(sel).first().boundingBox();
  return b ? { w: Math.round(b.width), h: Math.round(b.height) } : null;
}
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const lang of ['hi', 'en']) {
  test(`B3 split card: Save / Wrong are visible above the tab bar (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang });
    await say(page, 'Rakesh Sharma ne 500 diye aur 200 udhaar', 1500);
    await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
    expect(await tappable(page, '#stage [data-act="confirm"]')).toBe('ok');
    expect(await tappable(page, '#stage [data-act="cancel"]')).toBe('ok');
    // the purchase banner replaces the grey "not added to the khata" line
    await expect(page.locator('#stage .tx-row.cash .tx-items')).toHaveCount(0);
    expect(await noHScroll(page)).toBeLessThanOrEqual(0);
    await after(page, `360-${lang}-11-split-card`);
    t.expectNoErrors();
  });
}

test('M1 Hindi mode shows Devanagari labels', async ({ page }) => {
  await openDemo(page);
  await expect(page.locator('.total.credit .label')).toHaveText('आज उधार दिया');
  await expect(page.locator('.total.pay .label')).toHaveText('आज पैसे मिले');
  await expect(page.locator('.tab[data-tab="customers"]')).toContainText('ग्राहक');
  await after(page, '360-hi-06-home-demo');
  await say(page, 'Verma ji ne 500 diye', 300);
  await expect(page.locator('#stage [data-act="confirm"]')).toContainText('सही है');
  await after(page, '360-hi-08-confirm-autosave');
});

test('M1 English mode stays English', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  await expect(page.locator('.total.credit .label')).toHaveText('Credit given today');
  await after(page, '360-en-06-home-demo');
});

for (const lang of ['hi', 'en']) {
  test(`M2/M3 setup: no "needs key" tiles, start button fully on screen at 640 px (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/');
    await page.click('[data-ob="skip"]');
    // the language step: only usable languages, one "more coming soon" line, no key talk
    await expect(page.locator('.sheet .lang:disabled')).toHaveCount(0);
    await expect(page.locator('.sheet')).not.toContainText(/Sarvam/i);
    await expect(page.locator('.sheet .more-langs')).toBeVisible();
    await page.click(`[data-lang="${lang}"]`);
    await expect(page.locator('#setupShop')).toBeVisible();
    expect(await tappable(page, '[data-setup="start"]')).toBe('ok');
    // m10: the header language chip follows the tap in the setup sheet
    if (lang === 'en') await expect(page.locator('#langBtn')).toContainText('English');
    await after(page, `360-${lang}-01-setup`);
  });
}

test('M4 setup errors are shown inline under the field and stay', async ({ page }) => {
  await gotoSetup(page);
  await page.click('[data-setup="start"]');
  const nameErr = page.locator('#setupShopErr');
  await expect(nameErr).toBeVisible();
  await expect(nameErr).toContainText('दुकान का नाम');
  await page.waitForTimeout(3000);                         // a toast would be gone by now
  await expect(nameErr).toBeVisible();
  await after(page, '360-hi-02-setup-need-name');
  await page.fill('#setupShop', 'Sharma Store');
  await expect(nameErr).toBeHidden();                      // cleared once the field changes
  await page.fill('#setupUpi', 'sharma');
  await page.click('[data-setup="start"]');
  await expect(page.locator('#setupUpiErr')).toContainText('sharma@okaxis');
  await after(page, '360-hi-03-setup-upi-error');
  await page.fill('#setupUpi', '');
  await page.click('[data-setup="start"]');               // no UPI: asks once, with a clear "later" label
  await expect(page.locator('[data-setup="start"]')).toContainText('UPI बाद में');
  await after(page, '360-hi-04-setup-upi-ask');
});

test('M4 setup inline error in English', async ({ page }) => {
  await gotoSetup(page, { lang: 'en' });
  await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShopErr')).toContainText('shop name');
  await after(page, '360-en-02-setup-need-name');
});

for (const lang of ['hi', 'en']) {
  test(`M5 settings show a plain voice line, no developer text (${lang})`, async ({ page }) => {
    await openDemo(page, { lang });
    await page.click('.tab[data-tab="settings"]');
    await expect(page.locator('#view')).not.toContainText('WISPR_API_KEY');
    await expect(page.locator('#view')).not.toContainText('Speech-to-text');
    await expect(page.locator('#view .voice-status')).toContainText(lang === 'en' ? 'Voice' : 'आवाज़');
    await expect(page.locator('#view .voice-status')).toContainText('Chrome');
    // m14: the wipe button sits in a separate danger zone
    await expect(page.locator('.danger [data-act="reset-empty"]')).toBeVisible();
    await afterFull(page, `360-${lang}-26-settings`);
  });
}

test('M5 ?debug=1 still shows the engine details for us', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.click('[data-ob="skip"]'); await page.click('[data-lang="hi"]');
  await page.click('[data-setup="demo"]');
  await page.click('.tab[data-tab="settings"]');
  await expect(page.locator('#view')).toContainText('WISPR_API_KEY');
});

for (const lang of ['hi', 'en']) {
  test(`M6 an entry saved offline shows in history as pending and counts in today's totals (${lang})`, async ({ page, context }) => {
    await openDemo(page, { lang });
    const paidBefore = (await state(page)).today.payment;
    await context.setOffline(true);
    await say(page, 'Joshi Kaka ne 50 diye', 300);
    await expect(page.locator('#stage .queued-note')).toContainText('Joshi Kaka', { timeout: 10_000 });
    await expect(page.locator('#stage .queued-note')).toContainText('₹50');
    await expect(page.locator('#recent .row.pending').first()).toContainText('Joshi Kaka');
    await expect(page.locator('#recent .row.pending').first()).toContainText('⏳');
    await expect(page.locator('#tPaid')).toHaveText('₹' + (paidBefore + 50).toLocaleString('en-IN'));
    // m9: singular in English
    if (lang === 'en') await expect(page.locator('#offlineBar')).toContainText('1 entry waiting');
    await after(page, `360-${lang}-27-offline`);
    await context.setOffline(false);
    await expect.poll(() => balance(page, 'Joshi Kaka'), { timeout: 20_000 }).toBe(DEMO['Joshi Kaka'] - 50);
    await expect(page.locator('#recent .row.pending')).toHaveCount(0);
    await expect(page.locator('#tPaid')).toHaveText('₹' + (paidBefore + 50).toLocaleString('en-IN'));   // not counted twice
  });
}

test('M7 ask-for-phone card: no "Contact" text without a contact button; Hindi "लिखिए"', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Pinky ko yaad dilao', 1500);
  const st = page.locator('#stage');
  await expect(st.locator('[data-act="speak-number"]')).toBeVisible();
  await expect(st.locator('[data-act="contact"]')).toHaveCount(0);
  await expect(st).not.toContainText(/contact|कॉन्टैक्ट/i);
  await expect(st.locator('[data-act="keypad-phone"]')).toContainText('लिखिए');
  await after(page, '360-hi-18-ask-phone');
});

test('M8 the tab bar never covers the last row of a long screen', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  await page.locator('#clist .row', { hasText: 'Verma ji' }).click();
  await expect(page.locator('#khata .khata-row').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  const gap = await page.evaluate(() => {
    const rows = document.querySelectorAll('#khata .khata-row');
    const last = rows[rows.length - 1].getBoundingClientRect();
    return document.querySelector('.tabs').getBoundingClientRect().top - last.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
});

// ---------------------------------------------------------------------------
// F32: ✎ edit and 🗑 delete on each entry of the customer page
// ---------------------------------------------------------------------------
async function openVerma(page) {
  await page.click('.tab[data-tab="customers"]');
  await page.locator('#clist .row', { hasText: 'Verma ji' }).click();
  await expect(page.locator('#khata .khata-row [data-act="edit-entry"]').first()).toBeVisible();
}

for (const lang of ['hi', 'en']) {
  test(`F32 change the amount of an old entry with the keypad (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang });
    await openVerma(page);
    await afterFull(page, `360-${lang}-25-customer-detail`);
    const s0 = await state(page);
    const vid = s0.customers.find((c) => c.display_name === 'Verma ji').id;
    const first = s0.entries.filter((e) => e.customer_id === vid)[0];   // newest entry
    const row = page.locator(`#khata .khata-row[data-entry="${first.id}"]`);
    await row.locator('[data-act="edit-entry"]').click();
    await expect(page.locator('.sheet h2')).toContainText('Verma ji');
    await after(page, `360-${lang}-13-edit-entry-keypad`);
    for (let i = 0; i < 7; i++) await page.click('.key[data-k="⌫"]');
    for (const k of String(first.amount + 10)) await page.click(`.key[data-k="${k}"]`);
    await page.click('.key[data-k="✓"]');
    const delta = first.intent === 'payment' ? -10 : 10;
    await expect.poll(() => balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] + delta);
    await expect(page.locator('.detail-head .balance')).toContainText((DEMO['Verma ji'] + delta).toLocaleString('en-IN'));
    t.expectNoErrors();
  });

  test(`F32 delete an old entry needs a second tap (${lang})`, async ({ page }) => {
    await openDemo(page, { lang });
    await openVerma(page);
    const s0 = await state(page);
    const vid = s0.customers.find((c) => c.display_name === 'Verma ji').id;
    const first = s0.entries.filter((e) => e.customer_id === vid)[0];
    const del = page.locator(`#khata .khata-row[data-entry="${first.id}"] [data-act="delete-entry"]`);
    await del.click();
    await expect(del).toContainText('⚠️');
    expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);   // nothing deleted yet
    await after(page, `360-${lang}-25-delete-confirm`);
    await del.click();
    const delta = first.intent === 'payment' ? first.amount : -first.amount;
    await expect.poll(() => balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] + delta);
    await expect(page.locator(`#khata .khata-row[data-entry="${first.id}"]`)).toHaveCount(0);
  });
}

test('F32 edit / delete buttons are at least 48 px', async ({ page }) => {
  await openDemo(page);
  await openVerma(page);
  for (const sel of ['#khata [data-act="edit-entry"]', '#khata [data-act="delete-entry"]', '.back', '#langBtn']) {
    const s = await size(page, sel);
    expect(s.h, sel).toBeGreaterThanOrEqual(48);
    expect(s.w, sel).toBeGreaterThanOrEqual(48);
  }
  // m3: the receipt toggle row is a big target
  expect((await size(page, '.receipts-row')).h).toBeGreaterThanOrEqual(48);
});

test('m1/m2 card links and ✎ buttons are at least 48 px', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar');
  for (const sel of ['#stage [data-act="edit-name"]', '#stage .tx-edit']) {
    const s = await size(page, sel);
    expect(s.h, sel).toBeGreaterThanOrEqual(48);
    expect(s.w, sel).toBeGreaterThanOrEqual(48);
  }
  await after(page, '360-hi-10-new-customer-card');
  await page.click('#stage [data-act="cancel"]');
  await say(page, 'Verma ji ne 500 diye', 300);
  await page.click('#stage [data-act="keypad-amount"]');      // stops the auto-save
  await page.click('.overlay [data-k="close"]');
  expect((await size(page, '#stage [data-act="keypad-amount"]')).h).toBeGreaterThanOrEqual(48);
});

test('m7/m8 customers list explains the red badge and shows a total line', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  await expect(page.locator('#view .list-summary')).toContainText('8');
  await expect(page.locator('#view .list-summary')).toContainText('ग्राहक');
  await expect(page.locator('#clist .badge.red').first()).toContainText('दिन से बाकी');
  await after(page, '360-hi-22-customers');
});

test('m7/m8 customers list in English', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  await page.click('.tab[data-tab="customers"]');
  await expect(page.locator('#view .list-summary')).toContainText('8 customers');
  await expect(page.locator('#clist .badge.red').first()).toContainText('due');
  await after(page, '360-en-22-customers');
});

test('m12 a new empty shop shows a friendly empty state', async ({ page }) => {
  await gotoSetup(page);
  await page.fill('#setupShop', 'Raju Store');
  await page.click('[data-setup="start"]'); await page.click('[data-setup="start"]');
  await expect(page.locator('#setupShop')).toBeHidden();
  await expect(page.locator('#recent')).toContainText('रामू 100 उधार');
  await after(page, '360-hi-05-new-shop-empty-home');
});

// ---------------------------------------------------------------------------
// F27 reminder carries a upi://pay link + m15 header on two lines
// ---------------------------------------------------------------------------
for (const lang of ['hi', 'en']) {
  test(`F27 the reminder has a tappable upi://pay link with the amount (${lang})`, async ({ page }) => {
    await openDemo(page, { lang });
    await page.evaluate(() => fetch('/api/shop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ upi_id: 'gupta@okaxis' }) }));
    await page.reload();
    await expect(page.locator('#stage')).toBeVisible();
    await say(page, lang === 'en' ? 'Remind Verma ji' : 'Verma ji ko yaad dilao', 1500);
    const text = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
    expect(text).toContain('upi://pay?pa=gupta%40okaxis');
    expect(text).toContain('&am=1270.00&');
    await expect(page.locator('#stage .wa-name')).toHaveText('Verma ji');
    expect(await noHScroll(page)).toBeLessThanOrEqual(0);
    await after(page, `360-${lang}-17-whatsapp-reminder`);
  });
}

for (const lang of ['hi', 'en']) {
  test(`412 px: home, split card and customer page have no overlap or sideways scroll (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 860 });
    await openDemo(page, { lang });
    expect(await noHScroll(page)).toBeLessThanOrEqual(0);
    await say(page, 'Rakesh Sharma ne 500 diye aur 200 udhaar', 1500);
    expect(await tappable(page, '#stage [data-act="confirm"]')).toBe('ok');
    await page.screenshot({ path: `docs/ux/after/412-${lang}-11-split-card.png` });
    await page.click('#stage [data-act="cancel"]');
    await openVerma(page);
    expect(await noHScroll(page)).toBeLessThanOrEqual(0);
  });
}
