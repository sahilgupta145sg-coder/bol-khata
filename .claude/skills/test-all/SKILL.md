---
name: test-all
description: Run every automated test (unit + browser e2e) and summarise in plain words. Use when Sahil asks "sab theek hai?", "run tests", or before any commit.
---
1. `npm test` (unit). 2. `npm run test:e2e` (browser; if Chromium is missing run `npm run e2e:install`, or in a sandbox set `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`).
3. If anything fails: re-run that test once to rule out flakiness; open the failure screenshot in test-results/ and look at it.
4. Report: "X/Y passing". For each failure: which feature (F-id from docs/FEATURES.md), what a shopkeeper would see go wrong, likely cause, which agent should fix it. Do not fix anything unless asked.
