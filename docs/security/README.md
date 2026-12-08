# Security

`REPORT.md` (findings, written by the `security-auditor` agent) and `BREACH_RUNBOOK.md` (DPDP: inform users, report to the Data Protection Board within 72 hours).

Known leads (9 Dec 2026), to verify and rank:
- `/api/stt`, `/api/tts`, `/api/parse`, `/api/ask`, `/api/audio` have no rate limit: with real Sarvam keys anyone can spend the credits.
- A request without a valid `X-Khata` header uses one shared `default` khata that anyone can read and write.
- Unlimited new khata ids and audio files can fill the disk.
- No security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, frame-ancestors).
