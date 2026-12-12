# Bol-Khata — 3-minute demo script (finale, Sun 13 Dec 2026)

Live site: https://bol-khata-olq8.onrender.com · Use Chrome on your phone, headset mic if the room is loud.
Before you start: open the site once (wakes the server), tap **"सहमत हूँ — बिना लॉगिन के चलाएँ" → "पहले डेमो देखें"**,
or sign in with Google on your own demo account.

## 0:00 – 0:25 · The problem (talk, no phone)
"India has more than a crore kirana shops, and almost all of them run on **udhaar** — credit written in a
paper notebook. The notebook gets lost, the math goes wrong, and asking a regular customer for money is
awkward. Apps like Khatabook exist, but they need **typing** — and a shopkeeper with a queue at the counter,
one hand on the scale, doesn't type. **He talks.** So we built a khata you just talk to."

## 0:25 – 1:30 · Speak entries (the core)
Hold the mic and say each line naturally (your own accent, mix languages):

1. **"Verma ji ne paanch sau GPay kar diye"** → card: Verma ji paid ₹500, balance goes down, "Sarvam AI से जाँचा",
   saves itself in 3 seconds. *Say:* "No typing, no buttons — it understood GPay is a payment."
2. **"Rakesh bhaiya do kilo cheeni nabbe rupaye, khaate mein likh do"** → ₹90 udhaar, "2 kg sugar".
   *Say:* "It matched 'Rakesh bhaiya' to Rakesh Sharma already in the khata."
3. **"Pinky didi aaj teen sau nahi de payi, kal degi"** → **"ठीक है, कुछ नहीं लिखा"**.
   *Say:* "This is the most important one. The AI heard ₹300, but she didn't pay. A khata that saves money
   nobody paid is worse than paper. **Money is never invented** — if we're unsure, we ask."
4. **"Vansh ne do sau diye aur do sau udhaar"** → one purchase of ₹400 (₹200 cash + ₹200 udhaar), with a
   one-tap flip if it was old dues.

## 1:30 – 2:05 · It's an assistant, not a form
5. **"Verma ji ne 1200 ka saman liya, 500 diye, baaki khate mein"** → one card: Verma ji, ₹1,200 sale,
   ₹500 paid, ₹700 udhaar. *Say:* "Any order, any way you say it — Sarvam's AI reasons over the whole shop."
6. **"Sabse zyada baaki kiska hai?"** / **"Cheeni kitni bachi?"** → exact name, amount, stock left.
7. **"Supplier ko order bhejo"** → it asks **"क्या-क्या मँगवाना है?"** → say "10 kilo cheeni, 5 litre tel" →
   WhatsApp order to the supplier. *Say:* "It asks back when it needs to — like a real helper."
8. (Optional, shows languages) switch to தமிழ் or ગુજરાતી and say one line.
*Say:* "Questions are answered from the shop's own numbers — and a question is never saved as an entry."

## 2:05 – 2:35 · Get paid
7. **"Sabko reminder bhejo"** → list of everyone who owes money; tap **भेजें** → WhatsApp opens with a polite
   Hindi message and a **UPI pay link with the exact amount**. *Say:* "From his own number, free, one tap each."

## 2:35 – 2:50 · Stock (optional, if time)
8. **"Das kilo cheeni aayi"** → stock card → tap. **"Cheeni kitni bachi?"** → answer + low-stock warning.
*Say:* "Stock is optional and separate — switching it off never touches anyone's udhaar."

## 2:50 – 3:00 · Close
"Voice-first, Hindi-first, works offline, data stays in India, and it never saves money that wasn't said.
**Bol-Khata — bolo, aur khata tayyar.**"

## If something goes wrong
| Problem | What to do / say |
|---|---|
| Room too loud, mic mishears | Use headset mic. Or type the sentence in the box under the mic — "same AI, just typed". |
| Internet / Sarvam slow (> 4.5 s) | The rules card still appears. *Say:* "That's our fallback — it never freezes." |
| Site asleep (first load slow) | Open it 2 minutes before your slot. |
| Wrong amount on a card | Tap **ग़लत है** or say "nahi" — *Say:* "Unsure entries always wait for the shopkeeper." |
| Everything down | Run locally: `npm start` on the laptop → http://localhost:3000 (works with zero keys). |
