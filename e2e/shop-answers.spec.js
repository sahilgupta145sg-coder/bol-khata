// P0-5 shop questions answered by the rules on the phone (no AI, no network): public/answers.js.
// Zero keys; fresh private khata per test.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, state } = require('./helpers');

test.beforeEach(async ({ page }) => {
  await page.route('**/api/tts', (r) => r.fulfill({ status: 501, body: '{}' }));
});

/** What answers.js says for this sentence, from the khata's own /api/state (the numbers are not invented here). */
const expected = (page, text, key) => page.evaluate(async ([t, k]) => {
  const st = await fetch('/api/state').then((r) => r.json());
  const q = window.BolParser.parse(t, { customers: st.customers }).query;
  const a = window.BolAnswers.answerShopQuery(q, { customers: st.customers, entries: st.entries }, new Date());
  return a[k] || a.hi;
}, [text, key]);

const cases = [
  { lang: 'hi', text: 'kal kitna udhaar diya', key: 'hi_deva', must: 'कल' },
  { lang: 'en', text: 'kal kitna udhaar diya', key: 'en', must: 'Yesterday' },
  { lang: 'hi', text: 'sabse zyada baaki kiska', key: 'hi_deva', must: 'Verma ji' },
  { lang: 'en', text: 'sabse zyada baaki kiska', key: 'en', must: 'Verma ji' }
];
for (const c of cases) {
  test(`P0-5 "${c.text}" is answered from the khata (${c.lang})`, async ({ page }) => {
    const t = trackErrors(page);
    await openDemo(page, { lang: c.lang === 'en' ? 'en' : undefined });
    const before = (await state(page)).entries.length;
    await say(page, c.text, 1200);
    const want = await expected(page, c.text, c.key);
    expect(want).toContain(c.must);
    await expect(page.locator('#stage')).toContainText(want);
    if (c.must === 'Verma ji') await expect(page.locator('#stage')).toContainText('1,270');
    expect((await state(page)).entries.length).toBe(before);   // a question is never an entry
    t.expectNoErrors();
  });
}
