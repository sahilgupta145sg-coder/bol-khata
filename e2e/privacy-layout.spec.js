// Every browser has its own private khata; the layout never hides the totals.
const { test, expect } = require('@playwright/test');
const { gotoSetup, openDemo, say, state, confirm } = require('./helpers');

test('two browsers never see each other\'s khata', async ({ browser }) => {
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await gotoSetup(A);
  await A.fill('#setupShop', 'Judge A Store');
  await A.click('[data-setup="start"]'); await A.click('[data-setup="start"]');
  await A.waitForTimeout(800);
  await say(A, 'Ramu 100 udhaar'); await confirm(A);
  await openDemo(B);
  const sa = await state(A), sb = await state(B);
  expect(sa.shop.name).toBe('Judge A Store');
  expect(sa.customers.map((c) => c.display_name)).toEqual(['Ramu']);
  expect(sb.customers).toHaveLength(8);
  expect(sb.customers.find((c) => c.display_name === 'Ramu')).toBeUndefined();
});

for (const width of [360, 412, 1068]) {
  test(`header never covers the totals at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openDemo(page);
    const covered = await page.evaluate(() => [...document.querySelectorAll('#tCredit, #tPaid, #tDue')].map((el) => {
      const card = el.parentElement, b = card.getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + 4);
      return card.contains(top) ? null : card.innerText;
    }).filter(Boolean));
    expect(covered).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
