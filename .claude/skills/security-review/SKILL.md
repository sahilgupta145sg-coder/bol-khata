---
name: security-review
description: Full security, privacy (DPDP) and cost-abuse review using the security-auditor agent, then a fix plan. Use before releases, after auth/data changes, or when Sahil asks "is it secure?".
argument-hint: "[optional: 'diff' to review only uncommitted changes]"
---
1. Run the `security-auditor` agent on ${ARGUMENTS:-the whole repo}. Ask it to prove each finding with an exact local request and to write/update docs/security/REPORT.md.
2. In parallel, run `code-reviewer` on the same scope for non-security bugs it finds on the way.
3. Turn Critical/High findings into BACKLOG items (P0) with acceptance criteria, owner agent and a test that proves the fix.
4. Tell Sahil in plain words: the top risks (what could go wrong for a shop), what will be fixed first, and anything needing his action (rotating a key, changing a Render setting). Do not start fixing unless he says so or this was called from /ship-feature.
