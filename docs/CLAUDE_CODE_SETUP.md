# Running Bol-Khata in Claude Code (for Sahil)

Everything Claude Code needs is in this repo: `CLAUDE.md` (project guide it reads automatically),
`.claude/agents/` (the 10-agent team), `.claude/skills/` (slash commands), `docs/` (plan, backlog,
feature checklist) and `e2e/` (browser tests).

## Option A — Claude desktop app (easiest, no terminal)
1. Install the Claude desktop app for Mac and sign in (Claude Code needs a Pro, Max, Team or Enterprise plan).
2. Open the **Code** tab → choose the GitHub repo `sahilgupta145sg-coder/bol-khata`
   (or a folder where you cloned it).
3. Paste the kickoff prompt below.

## Option B — Terminal on your Mac
```bash
curl -fsSL https://claude.ai/install.sh | bash      # install Claude Code (one time)
git clone https://github.com/sahilgupta145sg-coder/bol-khata.git
cd bol-khata
npm install && npm run e2e:install                  # test tools (one time)
claude                                              # start; paste the kickoff prompt
```

## Option C — Claude Code on the web (claude.ai/code)
Connect GitHub, pick the repo, start a session, paste the kickoff prompt. If the browser tests
can't download Chromium there, Claude will use `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`.

## Your API keys — where they go (never paste them in the chat)
| Where | How |
|---|---|
| Live site | Render dashboard → bol-khata → **Environment** → add `SARVAM_API_KEY` (and later `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`) → Save → redeploy |
| Your Mac | copy `.env.example` to `.env` in the project folder and fill it. Claude Code is blocked from reading `.env` by `.claude/settings.json`. |

## Kickoff prompt (paste this first)
```
Read CLAUDE.md, docs/PRODUCT_PLAN.md, docs/BACKLOG.md and docs/FEATURES.md.
You are the lead of the agent team in .claude/agents. The finale is Sunday 13 Dec.

1. Run /test-all and tell me in plain words where we stand.
2. In parallel: run the security-auditor (whole repo) and the feature-tester (walk every
   feature in docs/FEATURES.md, write tests for the ⚠️ ones), and the ux-reviewer.
3. Then use /ship-feature for the P0 items in BACKLOG order (P0-1 durable data first; architect
   before any storage/auth work). Run testers and reviewers after every feature.
4. After each feature: show me screenshots, tell me what a shopkeeper will notice, and ask me
   before pushing or deploying. Tell me exactly which accounts/keys I need to create and where
   to paste them - never ask me to paste keys into this chat.
```

## Useful commands inside Claude Code
| Type | What happens |
|---|---|
| `/test-all` | runs all tests, explains failures in plain words |
| `/ship-feature P0-3` | builds one backlog item with the whole team |
| `/security-review` | full security + privacy audit, fix plan |
| `/voice-torture numbers in words` | hundreds of test sentences, fixes dangerous misreads |
| `/demo-prep` | finale checklist, demo script, fallback plan |
| `/release-check` | pre-deploy checks, then guides you through deploying |
| `@agent-ux-reviewer look at the home screen` | call one agent directly |

## Optional: agent teams (experimental)
Claude Code can also run several full sessions in parallel as a "team" (a lead plus teammates that
message each other). It is experimental and uses more of your plan's usage. To try it, add this to
`.claude/settings.local.json` and restart:
```json
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" } }
```
The normal setup above (subagents) already gives you builders + testers + reviewers working in parallel.
