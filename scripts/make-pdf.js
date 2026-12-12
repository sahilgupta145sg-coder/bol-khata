// Render docs/pitch/bol-khata-product.html to docs/Bol-Khata-Product.pdf (A4) with Playwright's Chromium.
const { chromium } = require('@playwright/test');
const path = require('path');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const src = 'file://' + path.join(__dirname, '..', 'docs', 'pitch', 'bol-khata-product.html');
  await page.goto(src, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const out = path.join(__dirname, '..', 'docs', 'Bol-Khata-Product.pdf');
  await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
  await browser.close();
  console.log('PDF:', out);
})();
