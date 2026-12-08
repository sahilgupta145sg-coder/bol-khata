// The core promise: what the shopkeeper says is what lands in the khata.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, stage, balance, confirm, settle, DEMO } = require('./helpers');

test('new customer udhaar needs a tap to save', async ({ page }) => {
  const t = trackErrors(page);
  await openDemo(page);
  await say(page, 'Ramu 100 udhaar');
  expect(await stage(page)).toContain('NAYA GRAHAK');
  expect(await balance(page, 'Ramu')).toBeUndefined();   // nothing saved yet
  await confirm(page);
  expect(await balance(page, 'Ramu')).toBe(100);
  t.expectNoErrors();
});

test('a clear payment from a known customer auto-saves', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 300);
  await page.waitForTimeout(4500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500);
});

test('saying "nahi" stops an auto-save', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye', 500);
  await say(page, 'nahi', 4500);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji']);
});

test('"X ne 200 diye aur 200 udhaar" = one purchase of 400 (+200 udhaar)', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Vansh Rastogi ne 200 diye aur 200 udhaar');
  const card = await stage(page);
  expect(card).toContain('₹400');
  await confirm(page);
  expect(await balance(page, 'Vansh Rastogi')).toBe(200);
});

test('flip button turns the cash into payment of old dues', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Verma ji ne 500 diye aur 200 udhaar');
  await page.click('#stage [data-act="flip-cash"]');
  await page.waitForTimeout(400);
  await confirm(page);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 500 + 200);
});

test('two customers in one sentence', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Pinky 50 udhaar, Abdul bhai ne 100 diye');
  await say(page, 'haan', 2500);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky'] + 50);
  expect(await balance(page, 'Abdul Bhai')).toBe(DEMO['Abdul Bhai'] - 100);
});

test('items are added up', async ({ page }) => {
  await openDemo(page);
  await say(page, 'Pinky cheeni 90, tel 180 udhaar');
  await settle(page);
  expect(await balance(page, 'Pinky')).toBe(DEMO['Pinky'] + 270);
});

const HINDI = [
  ['राकेश शर्मा ने 500 का सामान खरीदा, 200 दिए, 300 उधार हुए।', 'Rakesh Sharma', DEMO['Rakesh Sharma'] + 300],
  ['पिंकी को 300 का सामान दिया।', 'Pinky', DEMO['Pinky'] + 300],
  ['वर्मा जी ने यूपीआई से 500 भेजे।', 'Verma ji', DEMO['Verma ji'] - 500],
  ['लक्ष्मी जी 2 किलो चावल 180 और 1 लीटर तेल 160 उधार।', 'Lakshmi Iyer', DEMO['Lakshmi Iyer'] + 340],
  ['अब्दुल भाई ने 500 का सामान खरीदा, 200 दिए।', 'Abdul Bhai', DEMO['Abdul Bhai'] + 300],
  ['जोशी काका ने 300 का सामान खरीदा और पूरे 300 दिए।', 'Joshi Kaka', DEMO['Joshi Kaka']],
];
for (const [text, who, expected] of HINDI) {
  test(`Devanagari: ${text}`, async ({ page }) => {
    await openDemo(page);
    await say(page, text, 1500);
    await settle(page);
    expect(await balance(page, who)).toBe(expected);
  });
}

const ENGLISH = [
  ['Rakesh took goods worth 800, paid 300, rest on credit', 'Rakesh Sharma', DEMO['Rakesh Sharma'] + 500],
  ['Verma ji paid 500 and took 200 on credit', 'Verma ji', DEMO['Verma ji'] + 200],
  ["Add 150 to Pinky's account", 'Pinky', DEMO['Pinky'] + 150],
];
for (const [text, who, expected] of ENGLISH) {
  test(`English: ${text}`, async ({ page }) => {
    await openDemo(page, { lang: 'en' });
    await say(page, text, 1500);
    await settle(page);
    expect(await balance(page, who)).toBe(expected);
  });
}

test('a question with no amount is never saved as an entry', async ({ page }) => {
  await openDemo(page);
  const before = (await page.evaluate(() => fetch('/api/state').then((r) => r.json()))).entries.length;
  await say(page, 'Kisne sabse lambe samay se paise nahi diye?', 2000);
  const after = (await page.evaluate(() => fetch('/api/state').then((r) => r.json()))).entries.length;
  expect(after).toBe(before);
  expect(await stage(page)).not.toContain('NAYA GRAHAK');
});
