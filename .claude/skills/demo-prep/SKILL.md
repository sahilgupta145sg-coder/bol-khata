---
name: demo-prep
description: Get Bol-Khata ready for the finale jury demo - live site warm and correct, demo script, fallback plan, checklist for the day. Use when Sahil says "demo ready karo", "finale prep", or on 12-13 Dec.
---
Finale: Sun 13 Dec 2026, Scaler campus, Electronic City, Bengaluru. Jury: investors (Nexus, PeakXV, Together Fund), founders (Cars24, The Product Folks), Microsoft, Moneycontrol, Scaler. They see it for a few minutes - it must work first time.

1. Live site: `/api/health`, `/api/config` (engines live as expected), then `feature-tester` runs the full docs/FEATURES.md walk against the live URL (fresh private khata per test). All green or list blockers.
2. Write/refresh `docs/DEMO_SCRIPT.md`: a 3-minute flow - problem (1 line) → setup by voice (shop name, UPI) → 3 entries (Hindi credit, Hinglish purchase split with flip, English payment) → "Abdul bhai ka kitna baaki hai" → WhatsApp reminder with UPI pay link → language switch → privacy/data in India → business model (free tier ₹0 cost, Plus tier) → ask. Exact sentences to say, what the jury should see after each.
3. Fallback plan in the same file: venue Wi-Fi fails → phone hotspot; Sarvam fails → zero-key mode still works (show it); noisy hall → headset mic + type fallback; site down → local `npm start` on the laptop with the demo shop.
4. Checklist for Sahil: laptop + charger, govt photo ID, acknowledgement email, headset with mic, phone charged with the PWA installed and logged in, QR code to the live site printed, UptimeRobot green, Sarvam credit balance checked.
5. Reset the demo shop right before presenting: Settings → reset demo (on a fresh browser profile).
Report: ready / not ready, with the blocker list.
