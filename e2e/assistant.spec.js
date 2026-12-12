// ADR 005 shop assistant on the phone: /api/assistant first when caps.ai, plan card with one tap,
// follow-up questions, answers, rules fallback; 30-day statement reminders; stock dates; regional UI.
// /api/assistant is mocked here (same shape as docs/decisions/005-assistant.md).
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, state, customer, DEMO } = require('./helpers');

const shot = (page, name) => page.screenshot({ path: `docs/ux/after/${name}.png` });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

/** caps.ai on; /api/assistant answers from `replies` (a function of the request body) */
async function assistant(page, replies, { delayMs = 0, caps = {} } = {}) {
  const calls = { ask: [], confirm: [] };
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, caps: { server_stt: false, server_tts: false, ai: true, regional_languages: false, ...caps } }) });
  });
  await page.route('**/api/assistant', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    calls.ask.push(body);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const reply = typeof replies === 'function' ? replies(body, calls.ask.length) : replies;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply) });
  });
  await page.route('**/api/assistant/confirm', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    calls.confirm.push(body);
    const st = await (await route.fetch({ url: route.request().url().replace('/api/assistant/confirm', '/api/state'), method: 'GET', postData: null })).json();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: st, results: body.action_ids.map((id) => ({ id, ok: true })) }) });
  });
  return calls;
}

for (const lang of ['hi', 'en']) {
  test(`plan card: auto rows show ✓, confirm rows wait for one tap, ✕ drops one row (${lang})`, async ({ page }) => {
    const t = trackErrors(page);
    let vid;
    const calls = await assistant(page, () => ({
      plan_id: 'p1', conversation_id: 'c1',
      say: lang === 'en' ? 'Uma ji: ₹600 bread, ₹300 paid, ₹300 on credit. Add Raju as a new customer?' : 'उमा जी: ₹600 की ब्रेड, ₹300 मिले, ₹300 उधार। राजू को नया ग्राहक बनाएँ?',
      ask: null,
      actions: [
        { id: 'a1', type: 'ledger.sale', status: 'auto', customer: { id: vid }, total: 600, paid: 300, credit: 300, items: [{ name: 'bread', qty: 6, unit: 'pc' }], spoken: '600 ki bread' },
        { id: 'a2', type: 'customer.add', status: 'confirm', name: 'Raju', spoken: 'Raju' },
        { id: 'a3', type: 'ledger.payment', status: 'confirm', customer: { id: null, new_name: 'Raju' }, amount: 50, spoken: '50 diye' }
      ]
    }));
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    vid = (await customer(page, 'Verma ji')).id;
    const before = await state(page);
    await say(page, 'Verma ji 600 ki bread 300 mile 300 udhaar, Raju naya grahak 50 diye', 1500);
    expect(calls.ask[0].text).toContain('600 ki bread');
    const card = page.locator('#stage .card.plan');
    await expect(card.locator('.plan-row')).toHaveCount(3);
    await expect(card.locator('.plan-row.done')).toHaveCount(1);
    await expect(card.locator('.plan-row.done')).toContainText('₹300');
    await expect(card.locator('.plan-x')).toHaveCount(2);
    expect((await card.locator('.plan-x').first().boundingBox()).height).toBeGreaterThanOrEqual(48);
    await shot(page, `360-${lang}-60-plan-card`);
    await card.locator('.plan-x').nth(1).click();                      // drop the payment row
    await expect(card.locator('.plan-row.dropped')).toHaveCount(1);
    expect((await state(page)).entries.length).toBe(before.entries.length);   // nothing changed without the tap
    await page.click('#stage [data-act="confirm"]');
    await expect.poll(() => calls.confirm.length).toBe(1);
    expect(calls.confirm[0]).toMatchObject({ plan_id: 'p1', conversation_id: 'c1', action_ids: ['a2'] });
    t.expectNoErrors();
  });
}

for (const lang of ['hi', 'en']) {
  test(`follow-up question: shown, spoken, the reply goes back in the same conversation; supplier order → WhatsApp (${lang})`, async ({ page }) => {
    const q = lang === 'en' ? 'What should I order?' : 'क्या-क्या मँगवाना है?';
    const calls = await assistant(page, (b, n) => (n === 1
      ? { plan_id: 'p1', conversation_id: 'conv-9', say: '', ask: q, actions: [] }
      : { plan_id: 'p2', conversation_id: 'conv-9', say: lang === 'en' ? 'Order ready.' : 'ऑर्डर तैयार है।', ask: null, actions: [{ id: 'o1', type: 'supplier.order', status: 'auto', items: [{ name: 'Cheeni', qty: 10, unit: 'kg' }, { name: 'Atta', qty: 2, unit: 'bori' }] }] }));
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await say(page, 'supplier ko order bhejo', 1500);
    await expect(page.locator('#stage .alert.ask')).toContainText(q);
    expect(await page.evaluate(() => window.BolKhata.spoken.slice(-1)[0])).toBe(q);
    await shot(page, `360-${lang}-60-ask`);
    await say(page, '10 kilo cheeni aur 2 bori atta', 1500);
    expect(calls.ask[1].conversation_id).toBe('conv-9');
    const href = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
    expect(href).toContain('Cheeni - 10 kg');
    await shot(page, `360-${lang}-60-supplier-order`);
  });
}

test('a question gets a clean answer card', async ({ page }) => {
  await assistant(page, { plan_id: 'p', conversation_id: 'c', say: 'Verma ji ने 30 दिन से पैसे नहीं दिए — ₹1,270 बाकी।', ask: null, actions: [{ type: 'answer', text: 'Verma ji ने 30 दिन से पैसे नहीं दिए — ₹1,270 बाकी।' }] });
  await openDemo(page);
  await say(page, 'kisne sabse lambe samay se paise nahi diye', 1500);
  await expect(page.locator('#stage .card.answer')).toContainText('₹1,270');
  await expect(page.locator('#stage [data-act="confirm"]')).toHaveCount(0);
});

test('fallback "rules" and a slow assistant both give the rules card', async ({ page }) => {
  await assistant(page, (b, n) => (n === 1 ? { fallback: 'rules' } : { say: 'late', actions: [] }), { delayMs: 0 });
  await openDemo(page);
  await say(page, 'Rakesh Sharma ko 300 udhaar', 1500);
  await expect(page.locator('#stage .card.entry')).toContainText('₹300');
});

test('the assistant takes longer than 4.5 s: the rules card comes up', async ({ page }) => {
  await assistant(page, { say: 'late', actions: [] }, { delayMs: 7000 });
  await openDemo(page);
  await page.evaluate(() => window.BolKhata.handleUtterance('Rakesh Sharma ko 300 udhaar', null));
  await expect(page.locator('#stage .card.entry')).toContainText('₹300', { timeout: 6000 });
});

for (const lang of ['hi', 'en']) {
  test(`reminder carries the 30-day statement, the final due and the UPI link (${lang})`, async ({ page }) => {
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await say(page, lang === 'en' ? 'Verma ji ko English mein reminder bhejo' : 'Verma ji ko yaad dilao', 1500);
    const text = decodeURIComponent(await page.getAttribute('#stage a[data-wa]', 'href'));
    expect(text).toContain(lang === 'en' ? 'Last 30 days' : 'pichhle 30 din');
    expect(text).toMatch(lang === 'en' ? /Balance due: \*₹1,270\*/ : /Kul baaki: \*₹1,270\*/);
    expect((text.match(/• /g) || []).length).toBeGreaterThanOrEqual(2);
    expect(text).toContain('upi://pay');
    await shot(page, `360-${lang}-60-statement-reminder`);
  });
}

for (const lang of ['hi', 'en']) {
  test(`stock tab shows the last stock-in and last sale dates (${lang})`, async ({ page }) => {
    await openDemo(page, { lang: lang === 'en' ? 'en' : undefined });
    await page.click('.tab[data-tab="settings"]');
    await page.check('#stockOn');
    await page.click('.tab[data-tab="home"]');
    await say(page, '10 kilo cheeni aayi', 1200);
    await page.click('#stage [data-act="confirm"]');
    await expect(page.locator('#stage .card.saved')).toBeVisible();
    await say(page, 'Pinky 2 kilo cheeni 90 udhaar', 1200);
    await page.click('#stage [data-act="confirm"]');
    await page.waitForTimeout(1500);
    await page.click('.tab[data-tab="stock"]');
    await expect(page.locator('#slist')).toContainText(lang === 'en' ? 'in ' : 'आया ');
    await expect(page.locator('#slist')).toContainText(lang === 'en' ? 'sold ' : 'बिका ');
    await shot(page, `360-${lang}-60-stock-dates`);
  });
}

for (const [code, label, credit] of [['mr', 'बोला', 'आज उधार दिले'], ['ta', 'பேசு', 'இன்று கடன் கொடுத்தது'], ['bn', 'বলুন', 'আজ ধার দেওয়া'], ['gu', 'બોલો', 'આજે ઉધાર આપ્યું']]) {
  test(`regional language ${code}: core screens in that language`, async ({ page }) => {
    const t = trackErrors(page);
    await page.route('**/api/config', async (route) => {
      const real = await (await route.fetch()).json();
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...real, caps: { ...(real.caps || {}), regional_languages: true } }) });
    });
    await openDemo(page);
    await page.click('#langBtn');
    await page.click(`[data-pick-lang="${code}"]`);
    await expect(page.locator('.tab[data-tab="home"]')).toContainText(label);
    await expect(page.locator('.total.credit .label')).toHaveText(credit);
    await say(page, 'Verma ji ne 500 diye', 300);
    await expect(page.locator('#stage [data-act="confirm"]')).not.toContainText('सही है');
    await page.screenshot({ path: `docs/ux/after/360-${code}-60-home-card.png` });
    t.expectNoErrors();
  });
}

test('supplier order WhatsApp link always has 91 + 10 digits; a server-built wa.me url is used as is', async ({ page }) => {
  await assistant(page, (b, n) => ({ plan_id: 'p' + n, conversation_id: 'c', say: 'ok', ask: null, actions: [
    n === 1 ? { id: 'o1', type: 'supplier.order', status: 'auto', items: [{ name: 'Cheeni', qty: 10, unit: 'kg' }], whatsapp: { phone: '98765 43210', text: 'list' } }
      : { id: 'o2', type: 'supplier.order', status: 'auto', items: [{ name: 'Atta' }], whatsapp: { url: 'https://wa.me/919999988888?text=server%20list', text: 'x' } }] }));
  await openDemo(page);
  await say(page, 'supplier ko cheeni ka order bhejo', 1500);
  expect(await page.getAttribute('#stage a[data-wa]', 'href')).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  await say(page, 'supplier ko atta ka order bhejo', 1500);
  expect(await page.getAttribute('#stage a[data-wa]', 'href')).toBe('https://wa.me/919999988888?text=server%20list');
});

test('stock order list to a supplier saved as +91… opens wa.me/91 + 10 digits', async ({ page }) => {
  await openDemo(page);
  await page.click('.tab[data-tab="settings"]');
  await page.check('#stockOn');
  await page.fill('#stockDist', '9876543210');
  await page.click('[data-act="stock-dist"]');
  await page.waitForTimeout(800);
  await page.click('.tab[data-tab="home"]');
  await say(page, '10 kilo cheeni aayi', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
  await say(page, 'cheeni khatam', 1200);
  await page.click('#stage [data-act="confirm"]');
  await expect(page.locator('#stage .card.saved')).toBeVisible();
  await page.click('.tab[data-tab="stock"]');
  await page.click('[data-act="stock-reorder"]');
  expect(await page.getAttribute('#stage a[data-wa]', 'href')).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
});

test('plan row for a sale paid fully in cash: "सामान ₹300 · पूरा नकद · पुराना बाकी वही ₹1,270"', async ({ page }) => {
  let vid;
  await assistant(page, () => ({ plan_id: 'p', conversation_id: 'c', say: 'ठीक है', ask: null,
    actions: [{ id: 'a1', type: 'ledger.sale', status: 'auto', customer: { id: vid }, total: 300, paid: 300, credit: 0, items: [] }] }));
  await openDemo(page);
  vid = (await customer(page, 'Verma ji')).id;
  await say(page, 'Verma ji 300 ka saman nakad', 1500);
  await expect(page.locator('#stage .plan-row')).toContainText('सामान ₹300 · पूरा नकद · पुराना बाकी वही ₹1,270');
});
