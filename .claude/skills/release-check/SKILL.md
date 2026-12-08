---
name: release-check
description: Pre-deploy checklist and guided deploy to the live site. Use only when Sahil asks to deploy/release/go live.
disable-model-invocation: true
---
Run in order; stop at the first failure and report it.

1. `git status` clean, on main, everything committed. `npm run test:all` green.
2. `code-reviewer` on `git diff origin/main..HEAD` → must be APPROVE.
3. `security-auditor` quick pass on the same diff → no Critical/High.
4. `public/sw.js` CACHE bumped if any file in public/ changed.
5. `.env.example` and docs/DEPLOY.md list every env var the code reads (`grep -o "process.env.[A-Z_]*" server.js | sort -u`).
6. Ask Sahil (final question, on its own line): "Push these commits to GitHub and deploy to the live site?"
7. After yes: `git push`. Then give Sahil the Render steps: dashboard → bol-khata → Manual Deploy → "Deploy latest commit". Wait for him to say it is live.
8. Verify live: `/api/health` ok, `/api/config` shows the new build hash, then the smoke set: `E2E_BASE_URL=https://bol-khata-olq8.onrender.com npx playwright test e2e/setup.spec.js e2e/ledger.spec.js` (each test uses a fresh private khata, safe for live).
9. Write the release note (3 lines, Hinglish OK) and the rollback step (Render → previous deploy → Redeploy).
