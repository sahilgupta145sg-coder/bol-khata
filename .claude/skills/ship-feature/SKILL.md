---
name: ship-feature
description: Build one backlog item end to end with the agent team - design, build, test feature by feature, review, security check, then commit. Use when Sahil says "build X", "next feature", or names a BACKLOG id like P0-3.
argument-hint: "[BACKLOG id or feature description]"
---
Ship: $ARGUMENTS

You are the lead. Follow these steps in order; keep Sahil posted in one short line per step.

1. **Scope** - find the item in docs/BACKLOG.md (or add it with acceptance criteria). If it changes data shape, login, storage or money, first run the `architect` agent and wait for its ADR + plan.
2. **Build** - hand each step to the right builder agent (`backend-builder`, `frontend-builder`, `voice-nlu-engineer`). One builder per file at a time; independent files may run in parallel. Give each builder: the AC, the ADR path, the files it owns, and "write the failing test first".
3. **Test, in parallel** (these are read-only on product code):
   - `feature-tester` on the new feature + every feature in docs/FEATURES.md that touches the same files (regression).
   - `voice-qa` if parser.js or AI prompts changed.
   - `ux-reviewer` if a screen changed.
   - `security-auditor` if auth, data, keys, uploads, rate limits or money changed.
4. **Fix loop** - send each blocker/major finding back to the builder that owns the file. Repeat step 3 for what changed. Max 3 loops, then stop and tell Sahil what is left.
5. **Review** - `code-reviewer` on the full diff. CHANGES REQUIRED → back to step 4.
6. **Done check** - `npm run test:all` green; FEATURES.md and BACKLOG.md updated; README if user-visible.
7. **Commit** locally with a plain-English message (what the shopkeeper notices). Then ask Sahil, as a separate final question: "Push to GitHub and deploy to the live site?" - do not push or deploy without a yes.

Finish with: what's new (2-3 lines a shopkeeper would understand), screenshots, test counts, anything Sahil must do (keys, accounts).
