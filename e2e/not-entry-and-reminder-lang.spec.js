// Parser hand-offs to the screen: money that was said but not given (flags.notEntry) gets a short
// note instead of a card and saves nothing; "X ko English mein reminder bhejo" picks the message language.
// Zero keys; fresh private khata per test.
const { test, expect } = require('@playwright/test');
const { openDemo, say, balance, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });
const waText = async (page) => decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));

test('notEntry (hi): "Verma ji ne 500 nahi diye" shows a note, no card, nothing saved', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 nahi diye', 1500);
  const st = page.locator('#stage');
  await expect(st.locator('.not-entry')).toBeVisible();
  await expect(st).toContainText('kuch nahi likha');
  await expect(st).toContainText('Verma ji ne 500 nahi diye');
  await expect(st).toContainText('₹500');                      // the amount that was heard, from the parse
  await expect(st.locator('[data-act="confirm"]')).toHaveCount(0);
  await shot(page, 'not-entry-negated-hi');
  await page.waitForTimeout(4500);                              // no hidden auto-save countdown either
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('notEntry (en): future, price and already-written each get their own reason', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  const cases = [
    ['Verma ji kal 500 denge', 'later'],
    ['tel 160 ka hai', 'price'],
    ['Verma ji ka 300 pehle hi likh diya', 'already written']
  ];
  for (const [text, reason] of cases) {
    await say(page, text, 1200);
    const st = page.locator('#stage');
    await expect(st).toContainText('nothing written');
    await expect(st).toContainText(reason);
    await expect(st.locator('[data-act="confirm"]')).toHaveCount(0);
  }
  await shot(page, 'not-entry-en');
  await page.waitForTimeout(4500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('reminderLanguage: "English mein" in a Hindi shop sends the English message', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ko English mein reminder bhejo', 1500);
  const text = await waText(page);
  expect(text).toContain('gentle reminder');
  expect(text).toContain('1,270');
});

test('reminderLanguage: "Hindi mein" for an English-language customer sends the Hindi message', async ({ page }) => {
  await openDemo(page, { lang: 'en' });
  await say(page, 'Lakshmi ko Hindi mein reminder bhejo', 1500);   // Lakshmi's own language is Tamil -> English today
  const text = await waText(page);
  expect(text).toContain('Namaste');
});

test('reminderLanguage we have no words for (Tamil): falls back and says so', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ko Tamil mein reminder bhejo', 1500);
  const text = await waText(page);
  expect(text).toContain('Namaste');                             // Verma ji's usual (Hindi) message
  await expect(page.locator('#stage')).toContainText('Tamil');
  await shot(page, 'reminder-lang-fallback-hi');
});

// Chrome gives several guesses for one phrase; the mic path passes them all to handleUtterance.
const sayAlts = (page, alts, waitMs = 1500) => page.evaluate((a) => window.BolKhata.handleUtterance(a[0], null, a), alts).then(() => page.waitForTimeout(waitMs));

test('speech alternatives: if any guess says "nahi diye", nothing is saved (even when the first guess sounds sure)', async ({ page }) => {
  await openDemo(page);
  await sayAlts(page, ['Verma ji ne 500 diye', 'Verma ji ne 500 nahi diye']);
  await expect(page.locator('#stage .not-entry')).toBeVisible();
  await expect(page.locator('#stage')).toContainText('kuch nahi likha');
  await page.waitForTimeout(4500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('speech alternatives that disagree on the amount show a card that waits for a tap', async ({ page }) => {
  await openDemo(page);
  await sayAlts(page, ['Verma ji ne 500 diye', 'Verma ji ne 50 diye']);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
  await page.waitForTimeout(5500);                               // no 4-second auto-save
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
  await expect(page.locator('#stage [data-act="confirm"]')).toBeVisible();
});

test('speech alternatives that agree still auto-save as before', async ({ page }) => {
  await openDemo(page);
  await sayAlts(page, ['Verma ji ne 500 diye', 'Verma ji ne 500 diye.']);
  await expect.poll(() => balance(page, 'Verma ji'), { timeout: 10_000 }).toBe(DEMO['Verma ji'] - 500);
});
