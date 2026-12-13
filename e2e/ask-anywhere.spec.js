// Ask from anywhere: the floating 🎙 on every tab except Bolo; answers in a bottom sheet with the
// assistant's own words (spoken as is), "और पूछिए" continues, ✕ closes. /api/assistant is mocked.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

async function assistant(page, reply) {
  const calls = [];
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, caps: { ...(real.caps || {}), ai: true } }) });
  });
  await page.route('**/api/assistant', (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    calls.push(b);
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(typeof reply === 'function' ? reply(b, calls.length) : reply) });
  });
  return calls;
}
const ask = async (page, text) => { await page.fill('#asInput', text); await page.click('#asForm button[type="submit"]'); };

for (const lang of ['hi', 'en']) {
  test(`from the Stock tab: the floating mic opens the sheet; the answer is the assistant's own words, spoken (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    const SAY = lang === 'en' ? 'Sugar has about 8 kg left; it will last 3 days.' : 'चीनी लगभग 8 किलो बची है, 3 दिन चलेगी।';
    const calls = await assistant(page, { plan_id: 'p', conversation_id: 'conv-1', say: SAY, ask: null, actions: [{ type: 'answer', text: SAY }] });
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await page.click('.tab[data-tab="settings"]');
    await page.check('#stockOn');
    await expect(page.locator('#fab')).toBeVisible();
    await page.click('.tab[data-tab="stock"]');
    const fab = page.locator('#fab');
    const b = await fab.boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(56);
    await fab.dispatchEvent('pointerdown'); await fab.dispatchEvent('pointerup');
    await expect(page.locator('#assistSheet .as-card')).toBeVisible();
    await ask(page, lang === 'en' ? 'how much sugar is left' : 'cheeni kitni bachi hai');
    await expect(page.locator('#assistSheet .as-say')).toHaveText(SAY);
    expect(await page.evaluate(() => window.BolKhata.spoken.slice(-1)[0])).toBe(SAY);
    await shot(page, `360-${lang}-80-ask-anywhere-stock`);
    // "ask more" keeps the conversation
    await ask(page, lang === 'en' ? 'and flour?' : 'aur atta?');
    expect(calls[1].conversation_id).toBe('conv-1');
    await page.click('[data-as="close"]');
    await expect(page.locator('#assistSheet')).toBeHidden();
    t.expectNoErrors();
  });
}

test('from a customer page: a plan with a confirm row is answered in the sheet with one tap', async ({ page }) => {
  let vid;
  const calls = await assistant(page, () => ({ plan_id: 'p9', conversation_id: 'c9', say: 'Verma ji से ₹200 मिले — सेव करें?', ask: null,
    actions: [{ id: 'x1', type: 'ledger.payment', status: 'confirm', customer: { id: vid }, amount: 200 }] }));
  const confirms = [];
  await page.route('**/api/assistant/confirm', async (route) => {
    confirms.push(JSON.parse(route.request().postData() || '{}'));
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await openDemo(page);
  vid = await page.evaluate(() => window.BolKhata.app.state.customers.find((c) => c.display_name === 'Verma ji').id);
  await page.click('.tab[data-tab="customers"]');
  await page.locator('#clist .row', { hasText: 'Verma ji' }).click();
  await expect(page.locator('#fab')).toBeVisible();
  await page.locator('#fab').dispatchEvent('pointerdown'); await page.locator('#fab').dispatchEvent('pointerup');
  await ask(page, 'Verma ji ne 200 diye');
  await expect(page.locator('#assistSheet .as-say')).toHaveText('Verma ji से ₹200 मिले — सेव करें?');
  await expect(page.locator('#assistSheet .plan-row')).toContainText('₹200');
  await shot(page, '360-hi-80-ask-anywhere-customer');
  await page.click('[data-as="confirm"]');
  await expect.poll(() => confirms.length).toBe(1);
  expect(confirms[0]).toMatchObject({ plan_id: 'p9', action_ids: ['x1'] });
  expect(calls.length).toBe(1);
});

test('no floating mic on the Bolo screen (the big mic is there)', async ({ page }) => {
  await openDemo(page);
  await expect(page.locator('#fab')).toBeHidden();
  await page.click('.tab[data-tab="customers"]');
  await expect(page.locator('#fab')).toBeVisible();
});

test('without AI the sentence goes to the Bolo screen and the rules answer it', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="customers"]');
  await page.locator('#fab').dispatchEvent('pointerdown'); await page.locator('#fab').dispatchEvent('pointerup');
  await ask(page, 'Verma ji ka kitna baaki hai');
  await expect(page.locator('#stage')).toContainText('1,270');
});
