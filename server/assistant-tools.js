// Read tools for the shop assistant (ADR 005): data beyond the snapshot, plus an in-app help manual.
// The model may ask for ONE tool per utterance ({tool:{name, args}} in its plan); the server runs it
// here and asks once more with the result. Pure functions over the khata: no writes, no network.
// Never returned: phone numbers (yes/no only), UPI ids (set yes/no), keys, other khatas.
'use strict';
const P = require('../public/parser.js');

const IST_MS = 330 * 60000;
const DAY_MS = 86400000;
const dayKey = (t) => new Date((typeof t === 'number' ? t : Date.parse(t)) + IST_MS).toISOString().slice(0, 10);
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const fitBytes = (list, max) => { while (list.length && Buffer.byteLength(JSON.stringify(list)) > max) list.length = Math.floor(list.length * 0.8); return list; };

// ctx: { db, customers (with balance), stock: { on, enabled, items, report } | null, now, lang, identity }
function findCustomer(name, customers) {
  const n = str(name, 60);
  if (!n) return null;
  const exact = customers.find((c) => [c.display_name, c.english_name].concat(c.aliases || []).some((x) => typeof x === 'string' && x.toLowerCase() === n.toLowerCase()));
  if (exact) return exact;
  const m = P.matchCustomer(P.tokenize(n).map((t) => t.raw), customers);
  if (m && m.best) return m.best.customer;
  if (m && m.ambiguous) return { ambiguous: m.candidates.map((x) => x.customer.display_name) };
  return null;
}
const live = (db) => (db.entries || []).filter((e) => e && e.status !== 'deleted');
const slim = (e, byId) => ({ id: e.id, date: dayKey(e.created_at), customer: (byId.get(e.customer_id) || {}).display_name || null, type: e.intent, amount: e.amount,
  items: (e.items || []).map((i) => i && i.name).filter(Boolean).slice(0, 4).join(', ') || undefined });

function queryEntries(args, ctx) {
  const byId = new Map(ctx.customers.map((c) => [c.id, c]));
  let cust = null;
  if (args.customer) {
    cust = findCustomer(args.customer, ctx.customers);
    if (!cust) return { error: 'customer_not_found' };
    if (cust.ambiguous) return { error: 'ambiguous_customer', candidates: cust.ambiguous };
  }
  const type = ['credit', 'payment', 'cash_sale'].includes(args.type) ? args.type : null;
  const rows = live(ctx.db).filter((e) => (!cust || e.customer_id === cust.id) && (!type || e.intent === type)
    && (!isDay(args.from) || dayKey(e.created_at) >= args.from) && (!isDay(args.to) || dayKey(e.created_at) <= args.to))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const limit = Math.min(200, Math.max(1, Math.round(Number(args.limit) || 50)));
  const out = fitBytes(rows.slice(0, limit).map((e) => slim(e, byId)), 4000);
  const sum = (t) => rows.filter((e) => e.intent === t).reduce((a, e) => a + e.amount, 0);
  return { customer: cust ? cust.display_name : null, from: isDay(args.from) ? args.from : null, to: isDay(args.to) ? args.to : null, type,
    total_matching: rows.length, sums: { credit: sum('credit'), paid: sum('payment'), cash_sales: sum('cash_sale') }, entries: out };
}

function queryCustomer(args, ctx) {
  const c = findCustomer(args.name || args.customer, ctx.customers);
  if (!c) return { error: 'customer_not_found' };
  if (c.ambiguous) return { error: 'ambiguous_customer', candidates: c.ambiguous };
  const mine = live(ctx.db).filter((e) => e.customer_id === c.id).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const lastPay = mine.filter((e) => e.intent === 'payment').pop();
  // oldest credit not yet covered by later payments (first in, first out)
  let paid = mine.filter((e) => e.intent === 'payment').reduce((a, e) => a + e.amount, 0), oldest = null;
  for (const e of mine.filter((x) => x.intent === 'credit')) { if (paid >= e.amount) { paid -= e.amount; continue; } oldest = e; break; }
  const st = require('./assistant.js').buildStatement({ customer: c, entries: ctx.db.entries, shop: ctx.db.shop, lang: ctx.lang, days: 30, now: ctx.now });
  return {
    name: c.display_name, also_called: (c.aliases || []).slice(0, 5), balance: c.balance, has_phone: !!c.phone, language: c.language || null,
    entry_count: mine.length, first_entry: mine.length ? dayKey(mine[0].created_at) : null,
    last_payment: lastPay ? { date: dayKey(lastPay.created_at), amount: lastPay.amount, days_ago: Math.floor((ctx.now - Date.parse(lastPay.created_at)) / DAY_MS) } : null,
    oldest_unpaid: oldest && c.balance > 0 ? { date: dayKey(oldest.created_at), amount: oldest.amount, days: Math.floor((ctx.now - Date.parse(oldest.created_at)) / DAY_MS) } : null,
    statement_lines: st.text.split('\n').slice(1, 30)
  };
}

function queryTotals(args, ctx) {
  const today = dayKey(ctx.now);
  let from = isDay(args.from) ? args.from : today, to = isDay(args.to) ? args.to : today;
  if (from > to) [from, to] = [to, from];
  // at most 62 days per answer
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS > 61) from = dayKey(Date.parse(to) - 61 * DAY_MS);
  const days = new Map();
  for (let t = Date.parse(from); dayKey(t) <= to; t += DAY_MS) days.set(dayKey(t), { date: dayKey(t), credit: 0, paid: 0, cash_sales: 0, entries: 0 });
  for (const e of live(ctx.db)) {
    const d = days.get(dayKey(e.created_at));
    if (!d) continue;
    d.entries++;
    if (e.intent === 'credit') d.credit += e.amount; else if (e.intent === 'payment') d.paid += e.amount; else if (e.intent === 'cash_sale') d.cash_sales += e.amount;
  }
  const by = [...days.values()];
  const sum = (k) => by.reduce((a, d) => a + d[k], 0);
  return { from, to, credit: sum('credit'), paid: sum('paid'), cash_sales: sum('cash_sales'), entries: sum('entries'), by_day: by };
}

function queryStock(args, ctx) {
  const s = ctx.stock;
  if (!s || !s.enabled) return { stock_on: false, items: [], insights: [] };
  let items = s.items || [];
  if (args.item) {
    const q = str(args.item, 40).toLowerCase();
    items = items.filter((i) => [i.name].concat(i.names || []).some((n) => String(n).toLowerCase().includes(q) || q.includes(String(n).toLowerCase())));
  }
  const rows = fitBytes(items.map((i) => ({ name: i.name, unit: i.display_unit, on_hand: String(i.on_hand_display || '').replace(/^≈\s*/, ''), low: !!i.low,
    alert_at: i.min_base != null ? i.min_base : null, last_in_date: i.last_in_at ? dayKey(i.last_in_at) : null, last_in_qty: i.last_in_display || null,
    last_out_date: i.last_sale_at ? dayKey(i.last_sale_at) : null, buy_price: i.buy_price || null, sell_price: i.sell_price || null })), 3500);
  const rep = s.report || {};
  return { stock_on: !!s.on, paused: s.enabled && !s.on, items: rows, total_value: rep.total_value || 0,
    insights: (rep.lines || []).map((l) => (ctx.lang === 'en' ? l.en : l.hi)).slice(0, 6) };
}

function querySettings(args, ctx) {
  const shop = ctx.db.shop || {};
  const sup = shop.supplier || {};
  return {
    shop_name: shop.name || null, owner_name: shop.owner_name || null, upi_set: !!shop.upi_id, language: shop.language || 'hi',
    stock_on: !!(ctx.stock && ctx.stock.on), supplier_set: !!(sup.name || sup.phone), supplier_name: sup.name || null, supplier_phone_set: !!sup.phone,
    signed_in: !!(ctx.identity && ctx.identity.kind === 'user'), customers: ctx.customers.length, entries: live(ctx.db).length
  };
}

// In-app manual (hi + en). Labels match the app's own buttons and tabs: बोलो/Speak, ग्राहक/Customers,
// स्टॉक/Stock, दुकान/Shop.
const HELP = [
  { topic: 'add_entry', keys: 'entry likho add udhaar jama payment likh daalo kaise bolein credit add entry write record', hi: 'बोलो टैब में माइक दबाकर बोलिए, जैसे "पिंकी 50 उधार" या "वर्मा जी ने 500 दिए"। कार्ड पर ✓ दबाएँ या कुछ सेकंड रुकें, अपने आप सेव हो जाएगा।', en: 'On the Speak tab, tap the mic and say e.g. "Pinky 50 udhaar" or "Verma ji paid 500". Tap ✓ on the card, or wait a few seconds and it saves itself.' },
  { topic: 'edit_entry', keys: 'edit badlo badle amount galat sahi karo change rakam correct mistake', hi: 'ग्राहक टैब → ग्राहक का नाम → एंट्री पर "रकम बदलें" दबाएँ। या बोलिए: "पिछली एंट्री 300 नहीं 350 थी"।', en: 'Customers tab → the customer → tap "Change amount" on the entry. Or say: "last entry was 350, not 300".' },
  { topic: 'delete_entry', keys: 'delete hatao hataye mitao remove undo galti cancel', hi: 'तुरंत: "नहीं" या "पिछली एंट्री हटाओ" बोलिए। बाद में: ग्राहक टैब → ग्राहक → एंट्री पर "एंट्री हटाएँ" → दोबारा दबाकर पक्का करें।', en: 'Right away: say "no" or "remove the last entry". Later: Customers tab → the customer → "Remove entry" → tap again to confirm.' },
  { topic: 'reminder', keys: 'reminder yaad dilao remind whatsapp message bhejo statement hisaab bhejo', hi: 'बोलिए "राकेश को याद दिलाओ"। 30 दिन का हिसाब और UPI लिंक के साथ WhatsApp संदेश बनेगा — "भेजें" दबाकर WhatsApp में Send दबाएँ। नंबर न हो तो पहले "📱 नंबर जोड़ें"।', en: 'Say "remind Rakesh". A WhatsApp message with the 30-day statement and a UPI link is made — tap Send, then Send in WhatsApp. No number yet? Use "📱 Add number" first.' },
  { topic: 'remind_all', keys: 'sabko sab ko everyone all remind sabhi reminder sab baaki wale', hi: 'ग्राहक टैब में "सबको याद दिलाओ" दबाएँ, या बोलिए "500 से ज़्यादा वाले सबको रिमाइंडर भेजो"। एक-एक करके भेजें या छोड़ें।', en: 'On the Customers tab tap "Remind everyone", or say "remind everyone who owes more than 500". Send or skip one by one.' },
  { topic: 'add_phone', keys: 'number jodo jode phone mobile add number save contact', hi: 'ग्राहक के पेज पर "📱 नंबर जोड़ें" दबाएँ, या बोलिए "पिंकी का नंबर 98765 43210"।', en: 'On the customer page tap "📱 Add number", or say "Pinky\'s number is 98765 43210".' },
  { topic: 'customer', keys: 'naya grahak customer add naam badlo merge do baar same person', hi: 'नया ग्राहक: बस नाम के साथ एंट्री बोलिए, या "नया ग्राहक फरहान"। नाम बदलना: ग्राहक पेज पर "✎ नाम बदलो"। एक ही आदमी दो बार बना हो तो ग्राहक पेज से जोड़ें (merge)।', en: 'New customer: just say an entry with the name, or "new customer Farhan". Rename: "✎ Edit name" on the customer page. Same person saved twice: join them (merge) from the customer page.' },
  { topic: 'supplier', keys: 'supplier order mangwao distributor wholesale saman mangana', hi: 'बोलिए "सप्लायर को ऑर्डर भेजो: 10 किलो चीनी, 5 लीटर तेल"। पहली बार सप्लायर का नंबर बताइए ("सप्लायर का नंबर ...")। WhatsApp पर ऑर्डर बनकर खुलेगा।', en: 'Say "send the supplier an order: 10 kg sugar, 5 litres oil". The first time, tell the supplier\'s number ("supplier\'s number is ..."). The order opens in WhatsApp.' },
  { topic: 'stock', keys: 'stock maal aaya bika kitna bacha inventory saman aaya', hi: 'स्टॉक टैब में "स्टॉक चालू" करें। फिर बोलिए "10 किलो चीनी आई", "2 किलो चीनी बिकी", "चीनी कितनी बची?"। उधार की बिक्री में सामान बोलें तो स्टॉक अपने आप घटेगा।', en: 'Turn on "Stock on" in the Stock tab. Then say "10 kg sugar came", "sold 2 kg sugar", "how much sugar is left?". Items said in a credit sale reduce stock too.' },
  { topic: 'stock_off', keys: 'stock band off pause rok roko hatao stock disable stop', hi: 'स्टॉक टैब में "स्टॉक चालू" का निशान हटाएँ (बंद)। थोड़ी देर के लिए: "स्टॉक थोड़ी देर रोकें"। पूरा मिटाना: "स्टॉक मिटाएँ" — खाता नहीं मिटता।', en: 'In the Stock tab untick "Stock on". For a short while: "Pause stock for a while". To erase: "Erase stock" — the khata is not touched.' },
  { topic: 'stock_alert', keys: 'kam ho to batana alert threshold low kam hai yaad', hi: 'बोलिए "मैगी 30 पैकेट से कम हो तो बताना"। स्टॉक टैब में कम चीज़ें लाल दिखेंगी, और "कम होने पर बोलकर बताएँ" चालू हो तो ऐप बोलकर बताएगा।', en: 'Say "tell me when Maggi is below 30 packets". Low items turn red in the Stock tab; with "Say it out loud when something runs low" on, the app says it.' },
  { topic: 'demo_stock', keys: 'demo stock dekhna try sample dummy', hi: 'स्टॉक टैब में "डेमो स्टॉक जोड़ें" — 15 चीज़ें और 3 हफ़्ते का हिसाब जुड़ जाएगा। खाता नहीं बदलता।', en: 'In the Stock tab tap "Add demo stock" — 15 items with 3 weeks of history are added. The khata does not change.' },
  { topic: 'insights', keys: 'stock ka hisaab zyada bik raha kya mangwana munafa profit report insight samajh', hi: 'स्टॉक टैब में स्टॉक की समझ देखें, या पूछिए "क्या ज़्यादा बिक रहा है?", "क्या मँगवाना चाहिए?"।', en: 'See stock insights in the Stock tab, or ask "what is selling most?", "what should I order?".' },
  { topic: 'plus', keys: 'plus paid subscription price kitne ka premium', hi: 'Bol-Khata Plus ₹49/महीना: स्टॉक की समझ, हर वाक्य पर AI, कई फ़ोन पर एक खाता, क्लाउड बैकअप। डेमो में "Plus चालू करें (डेमो)" — कोई पैसा नहीं लगता।', en: 'Bol-Khata Plus is ₹49/month: stock insights, AI on every sentence, one khata on many phones, cloud backup. In the demo, "Turn on Plus (demo)" costs nothing.' },
  { topic: 'language', keys: 'language bhasha hindi english marathi tamil bangla gujarati badlo', hi: 'बोलिए "English में बात करो" या "मराठी में बोलो", या दुकान टैब → भाषा।', en: 'Say "talk in English" or "speak Marathi", or Shop tab → Language.' },
  { topic: 'upi', keys: 'upi id badlo badlein payment link gpay phonepe paytm qr', hi: 'दुकान टैब → UPI ID में नया UPI लिखकर सेव करें। रिमाइंडर में ग्राहक को इसी UPI का लिंक जाता है।', en: 'Shop tab → UPI ID: type the new UPI and save. Reminders send customers a link to this UPI.' },
  { topic: 'shop_name', keys: 'dukaan naam shop name badlo owner mera naam', hi: 'बोलिए "दुकान का नाम शर्मा जनरल स्टोर रखो", या दुकान टैब में नाम बदलें।', en: 'Say "name the shop Sharma General Store", or change it in the Shop tab.' },
  { topic: 'sign_in', keys: 'login sign in google account dusre phone do phone', hi: 'दुकान टैब → खाता (लॉगिन) → Google से लॉगिन। फिर दूसरे फ़ोन पर उसी Google से लॉगिन करें — एक ही खाता दिखेगा।', en: 'Shop tab → Account (sign-in) → sign in with Google. Sign in with the same Google on another phone to see the same khata.' },
  { topic: 'sign_out', keys: 'logout log out sign out bahar niklo', hi: 'दुकान टैब → "लॉग आउट"। बिना भेजी एंट्री हों तो पहले चेतावनी आएगी।', en: 'Shop tab → "Log out". If some entries are not sent yet, you are warned first.' },
  { topic: 'start_fresh', keys: 'naya shuru reset sab mitao fresh start khali demo wapas', hi: 'दुकान टैब → "सारा हिसाब मिटाकर ख़ाली खाता शुरू करें" (पक्का करना होगा)। पिछली 3 कॉपी 30 दिन सुरक्षित रहती हैं। डेमो वापस: "डेमो डेटा वापस लाएँ"।', en: 'Shop tab → "Wipe everything and start an empty khata" (asks to confirm). The last 3 copies are kept for 30 days. Demo back: "Bring back demo data".' },
  { topic: 'offline', keys: 'internet nahi offline network net band', hi: 'इंटरनेट न हो तो भी बोलिए — एंट्री फ़ोन में सेव रहती है और इंटरनेट आते ही अपने आप भेज दी जाती है। ऊपर "ऑफ़लाइन" पट्टी दिखेगी।', en: 'Without internet keep speaking — entries are saved on the phone and sent by themselves when the internet is back. An "Offline" bar shows at the top.' },
  { topic: 'privacy', keys: 'privacy data safe download delete account suraksha', hi: 'आपका खाता भारत (मुंबई) में रखा जाता है। पूरी जानकारी: दुकान टैब → Privacy, या /privacy पेज।', en: 'Your khata is stored in India (Mumbai). Details: Shop tab → Privacy, or the /privacy page.' }
];
function appHelp(args) {
  const q = String(args.topic || args.q || '').toLowerCase();
  // filler words ("kaise", "how", "do") say nothing about the topic
  const STOP = new Set(['kaise', 'kaisa', 'kya', 'karein', 'karen', 'kare', 'karo', 'karu', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'hai', 'hain', 'how', 'do', 'to', 'the', 'an', 'my', 'can', 'what', 'is', 'kar', 'sakte', 'batao', 'bataiye']);
  const words = q.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !STOP.has(w));
  const scored = HELP.map((h) => {
    const keys = (h.topic.replace(/_/g, ' ') + ' ' + h.keys).toLowerCase().split(/\s+/);
    let s = 0;
    for (const w of words) if (keys.some((k) => k === w || (w.length >= 4 && k.length >= 4 && (k.startsWith(w) || w.startsWith(k))))) s++;
    if (h.topic === q) s += 5;
    return { h, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const answers = (scored.length ? scored.slice(0, 2) : HELP.filter((h) => h.topic === 'add_entry').map((h) => ({ h }))).map((x) => ({ topic: x.h.topic, hi: x.h.hi, en: x.h.en }));
  return { answers, topics: HELP.map((h) => h.topic) };
}

const TOOLS = { query_entries: queryEntries, query_customer: queryCustomer, query_totals: queryTotals, query_stock: queryStock, query_settings: querySettings, app_help: appHelp };
function runTool(name, args, ctx) {
  const fn = TOOLS[name];
  if (!fn) return { error: 'unknown_tool' };
  try { return fn(args && typeof args === 'object' ? args : {}, ctx); } catch (e) { return { error: 'tool_failed' }; }
}

module.exports = { runTool, TOOLS, HELP, findCustomer };
