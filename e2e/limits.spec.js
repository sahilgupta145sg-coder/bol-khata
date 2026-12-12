// P0-3: when the server refuses paid calls (rate limit 429, daily AI budget over), the phone keeps
// working on the zero-key path (rules parser) and nothing breaks. The refusals are mocked with the
// exact JSON shapes server.js sends; the limits themselves are proven in test/security.test.js.
const { test, expect } = require('@playwright/test');
const { trackErrors, openDemo, say, balance, settle, DEMO } = require('./helpers');

const RATE_LIMITED = { error: 'rate_limited', retry_after: 42, fallback: 'browser', message_hi: 'Abhi bahut saari awaaz bheji gayi.', message_en: 'Too many voice requests just now.' };
const OVER_BUDGET = { error: 'ai_budget_exceeded', keyless: true, fallback: 'browser', message_hi: 'Aaj ki AI seema poori ho gayi.', message_en: 'Today\'s AI limit is used up.' };

async function aiRefuses(page, status, body, { configOver = false } = {}) {
  const calls = [];
  await page.route('**/api/config', async (route) => {
    const real = await (await route.fetch()).json();
    const cfg = configOver
      ? { ...real, llm: false, ai: null, stt: 'browser', tts: 'browser', budget: { over: true, message_hi: OVER_BUDGET.message_hi, message_en: OVER_BUDGET.message_en } }
      : { ...real, llm: true, ai: 'sarvam', keys: { ...real.keys, sarvam: true, llm: true } };
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cfg) });
  });
  for (const p of ['parse', 'ask', 'tts', 'stt']) {
    await page.route('**/api/' + p + '**', (route) => {
      calls.push(p);
      route.fulfill({ status, contentType: 'application/json', headers: status === 429 ? { 'Retry-After': '42' } : {}, body: JSON.stringify(body) });
    });
  }
  return calls;
}

test('AI rate-limited (429): the rules parser still saves the entry', async ({ page }) => {
  const t = trackErrors(page);
  const calls = await aiRefuses(page, 429, RATE_LIMITED);
  await openDemo(page);
  await say(page, 'Pinky 50 udhaar', 2000);
  await settle(page);
  expect(calls).toContain('parse');
  expect(await balance(page, 'Pinky')).toBe(DEMO.Pinky + 50);
  t.expectNoErrors();
});

test('AI over the daily budget (503 + keyless config): the app works keyless', async ({ page }) => {
  const t = trackErrors(page);
  await aiRefuses(page, 503, OVER_BUDGET, { configOver: true });
  await openDemo(page);
  await say(page, 'Verma ji ne 200 diye', 2000);
  await settle(page);
  expect(await balance(page, 'Verma ji')).toBe(DEMO['Verma ji'] - 200);
  t.expectNoErrors();
});

test('pages carry the security headers and the app runs under the CSP', async ({ page }) => {
  const csp = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
  const res = await page.goto('/');
  const h = res.headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['referrer-policy']).toBe('no-referrer');
  await openDemo(page);
  await say(page, 'Pinky 20 udhaar', 1500);
  await settle(page);
  expect(csp, 'no CSP violations').toEqual([]);
});
