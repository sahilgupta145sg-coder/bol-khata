/* Bol-Khata front end. One conversation at a time: the owner speaks, the app
 * shows a card and reads it back, the owner says haan / nahi / a correction. */
(function () {
  'use strict';
  const P = window.BolParser;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupees = (n) => (Number(n) < 0 ? '−' : '') + '₹' + Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  // a balance below zero means the customer has paid in advance
  const balText = (n) => (Number(n) < 0 ? 'Advance ' + rupees(-n) : rupees(n));

  // ---------------------------------------------------------------------------
  // Words the app says and shows (Hindi/Hinglish default, English option)
  // ---------------------------------------------------------------------------
  const T = {
    hi: {
      tab_home: 'Bolo', tab_customers: 'Grahak', tab_settings: 'Dukaan',
      today_credit: 'Aaj udhaar diya', today_paid: 'Aaj paise mile', total_due: 'Kul baaki',
      credit_tag: 'Udhaar diya', payment_tag: 'Paise mile', before: 'Pehle baaki', after: 'Ab baaki', advance: 'Advance',
      you_said: 'Aapne bola', right: '✓ Sahi hai', wrong: '✗ Galat hai', change_amt: '✎ Rakam badlo', undo_btn: '↩ Galti hui? Hatao',
      examples_title: 'Aise boliye', col_date: 'Tarikh', col_credit: 'Udhaar diya', col_paid: 'Jama mila', col_bal: 'Baaki',
      total_credit: 'Kul udhaar diya', total_paid: 'Kul jama mila', entries_n: 'entry',
      edit_name: '✎ Naam badlo', name_prompt: 'Grahak ka poora naam', new_tag: 'Naya grahak', add_phone_btn: '📱 Number jodein',
      multi_mile: '{amount} mile', multi_udhaar: '{amount} udhaar', multi_now: 'Ab baaki {balance}', no_due: '{name} ka koi baaki nahi hai.',
      which_row: 'Rakam badalne ke liye us line ka ✎ dabaiye.', full_pay: 'Poora hisaab',
      cash_tag: 'Cash mila (is saman ka)', cash_note: 'Khaate mein nahi judta', flip_to_old: '↔ Yeh purane hisaab ka paisa tha', flip_to_cash: '↔ Yeh aaj ke saman ka cash tha', purchase_line: 'Saman {total} = {cash} cash + {credit} udhaar',
      multi_cash: '{amount} cash mile', multi_saman: 'Saman {amount}',
      all_cash: 'Poora paisa cash mila — udhaar nahi', implied: 'baaki ka udhaar', old_due: 'purane baaki mein',
      mismatch: 'Hisaab mel nahi kha raha: saman {total}, cash {paid}, udhaar {credit}. Rakam check kijiye.',
      hint_title: 'Mic dabaiye aur boliye', hint_sub: 'Jaise aap grahak se baat karte hain',
      hold: 'Dabaake boliye, phir chhodiye', listening: 'Sun raha hoon…', thinking: 'Samajh raha hoon…', ai_fixed: '🤖 Sarvam AI ne samjha', ai_agree: '🤖 Sarvam AI se jaancha', ai_unsure: '🤖 Sarvam AI pakka nahi — dekh ke "Sahi hai" boliye',
      type_placeholder: 'Ya yahan likhiye…', send: 'Bhejo',
      credit: 'Udhaar', payment: 'Jama', yes: '✓ Haan', no: '✗ Nahi', edit: '✎ Badlein',
      heard: 'Suna', saving_in: 'sec mein save hoga — "nahi" boliye rokne ke liye',
      readback_credit: '{name}, {amount} udhaar. Theek?', readback_payment: '{name} ne {amount} diye. Theek?',
      saved: 'Save ho gaya', saved_bal: 'Save. {name} ka ab {balance} baaki.', cancelled: 'Theek hai, cancel.',
      not_clear: 'Awaaz saaf nahi aayi, phir boliye.', not_understood: 'Samajh nahi aaya. Aise boliye: Sharma ji 340 udhaar. Ya "madad" boliye.',
      lang_title: 'Bhasha chuniye', lang_done: 'Ab main Hindi mein baat karunga.', lang_needs_key: 'Is bhasha ke liye Sarvam key chahiye. Abhi Hindi ya English chuniye.',
      name_q: 'Dukaan ka naam "{name}" rakhein?', name_done: 'Dukaan ka naam ab {name} hai.', upi_q: 'UPI ID "{upi}" rakhein?', upi_done: 'UPI ID save ho gayi: {upi}', upi_bad: 'UPI ID samajh nahi aayi. Dukaan tab mein likh dijiye.',
      count_is: 'Aapke {n} grahak hain. Kul baaki {due}.', thinking_q: 'Khata dekh raha hoon…', ai_answer: '🤖 Sarvam AI ne khate se bataya',
      help_title: 'Aap yeh bol sakte hain', help_say: 'Aap udhaar, jama, hisaab, yaad dilana, number jodna aur bhasha badalna, sab bolkar kar sakte hain.',
      help_rows: ['📕 Rakesh 350 udhaar', '📗 Verma ji ne 500 diye', '🛒 400 ka saman, 200 diye', '❓ Abdul bhai ka kitna baaki hai', '📊 Aaj ka hisaab · Kitne grahak hain', '💬 Verma ji ko yaad dilao', '📱 Pinky ka number jodo', '↩ Pichli entry hatao', '🌐 English mein baat karo', '🏪 Dukaan ka naam Sharma Store rakho', '🤖 Is hafte kitna paisa aaya? (Sarvam AI)'],
      ask_amount: 'Kitne rupaye?', ask_customer: 'Kiske khaate mein?', which: '{a} ya {b}?', which_title: 'Kaunse grahak?',
      new_customer: 'Naya grahak: {name}. Save karein?', new_customer_title: 'Naya grahak',
      link_phone: '{name} ka number jodein? Contact se chuniye ya number boliye.', link_title: 'Number jodein',
      from_contact: '📇 Contact se', speak_number: '🎙 Number boliye', type_number: '⌨ Type', later: 'Baad mein',
      say_number: '{name} ka number boliye.', customer_speaks: 'Grahak khud bolega', customer_speaks_msg: 'Grahak ji, apna mobile number boliye.',
      number_check: 'Number: {digits}. Sahi?', first_wrong: 'Pehla hissa galat', second_wrong: 'Doosra hissa galat',
      say_half: '{half} ke paanch ank boliye.', half_first: 'Pehle', half_second: 'Aakhri',
      phone_saved: '{name} ka number save ho gaya.', dup_phone: 'Yeh number {other} ka hai. Kya dono ek hi grahak hain?',
      same_customer: 'Haan, ek hi hain', different: 'Nahi, alag hain', merged: 'Dono khaate jod diye.',
      welcome_wa: 'Welcome message bhejein (number check)',
      balance_is: '{name} ka {balance} baaki hai.', balance_clear: '{name} ka koi baaki nahi.',
      today_is: 'Aaj {credit} udhaar gaya, {paid} jama hua.', top_is: 'Sabse zyada baaki: {list}.',
      summary_is: 'Aaj ka hisaab: {count} entry. Udhaar {credit}, jama {paid}. Kul baaki {due}.',
      undo_q: 'Pichli entry hatayein? {name}, {amount}.', undone: 'Entry hata di.', nothing_undo: 'Hatane ke liye koi entry nahi.',
      remind: '📲 Yaad dilao', remind_open: 'WhatsApp khul raha hai. Bhejne ke liye Send dabaiye.', no_phone: '{name} ka number nahi hai. Pehle number jodiye.',
      big_amount: 'Yeh {name} ke aam udhaar se bahut zyada hai. Ank: {digits}. Pakka?',
      offline_saved: 'Internet nahi hai. Phone mein save hai — internet aate hi bhej denge.', offline_bar: 'Offline — {n} entry bhejni baaki',
      server_saved: 'Server abhi jawab nahi de raha. Phone mein save hai — thodi der mein bhej denge.',
      offline_mode: 'Offline — pichhla khata dikh raha hai. Entry boliye, phone mein save hogi.',
      queue_waiting: '{n} entry bhejni baaki — phone mein save hai',
      queue_waiting_1: '1 entry bhejni baaki — phone mein save hai',
      queue_dropped: 'Yeh entry server ne nahi maani: “{text}”. Kripya dobara boliye.',
      no_server: 'Server se connect nahi ho paya. Internet chalu karke dobara kholiye.',
      not_entry: 'Theek hai, kuch nahi likha — aapne “{text}” kaha.', heard_amount: 'Suna: {amount} — khate mein nahi gaya',
      ne_negated: 'Paise nahi diye/liye, isliye entry nahi.', ne_future: 'Yeh baad ki baat hai — jab paise lein ya dein, tab boliye.',
      ne_conditional: 'Yeh “agar” wali baat hai — jab sach mein ho, tab boliye.', ne_question: 'Yeh sawaal laga, entry nahi.',
      ne_price: 'Yeh daam (rate) laga, kisi ka udhaar nahi.', ne_shopMoney: 'Yeh dukaan ka kharcha laga, grahak ka hisaab nahi.',
      ne_alreadyWritten: 'Yeh pehle se likha hai, dobara nahi likha.', ne_other: 'Isme koi len-den nahi laga.',
      remind_lang_fallback: '{lang} mein message abhi nahi hai — {used} mein bana diya.',
      keypad_amount: 'Rakam likhiye', keypad_phone: 'Mobile number', done: 'Theek',
      no_mic: 'Is browser mein mic nahi chalta. Neeche likhiye, ya Chrome kholiye.',
      customers_title: 'Grahak', search: 'Naam se dhundhiye…', days: 'din', no_number: 'number nahi', add_number: '+ Number jodein', change_number: '✎ Number badlein',
      history: 'Hisaab', back: '← Wapas', receipts: 'Har entry par WhatsApp receipt', play: 'Awaaz suniye',
      shop_settings: 'Dukaan', shop_name: 'Dukaan ka naam', upi: 'UPI ID', language: 'Bhasha', save: 'Save karein',
      engine_title: 'Awaaz ka engine', setup_title: 'Namaste! Bol-Khata mein swagat hai', setup_lang: 'Apni bhasha chuniye',
      setup_shop: 'Dukaan ka naam boliye ya likhiye', setup_start: 'Meri dukaan shuru karein', setup_demo: 'Pehle demo dekhein',
      setup_upi: 'UPI ID (paise lene ke liye, zaroori nahi)', setup_need_name: 'Dukaan ka naam boliye ya likhiye.', setup_speak: '🎙 Boliye',
      setup_need_upi: 'UPI ID boliye ya likhiye, taaki grahak seedhe paise bhej sakein. Nahi hai to phir se "Meri dukaan shuru karein" dabaiye.',
      setup_bad_upi: 'UPI ID sahi nahi lag rahi. Aise boliye: sharma store at the rate okaxis. Ya likh dijiye.',
      setup_done: '{name} ka khata taiyaar hai. Mic dabaiye aur pehli entry boliye.', wa_title: 'WhatsApp message taiyaar', wa_send: '📲 WhatsApp par bhejein',
      wa_hint: 'Button dabaiye, WhatsApp khulega. Wahan Send dabaiye.', reset_title: 'Nayi shuruaat', reset_empty: 'Khaali khata shuru karein', reset_demo: 'Demo data wapas laayein',
      reset_confirm: 'Saara hisaab mit jayega. Pakka?', reset_done: 'Ho gaya.', upi_label: 'UPI ID',
      needs_key: 'Sarvam key chahiye'
    },
    en: {
      tab_home: 'Speak', tab_customers: 'Customers', tab_settings: 'Shop',
      today_credit: 'Credit given today', today_paid: 'Received today', total_due: 'Total due',
      credit_tag: 'Credit given', payment_tag: 'Payment received', before: 'Before', after: 'Now', advance: 'Advance',
      you_said: 'You said', right: '✓ Correct', wrong: '✗ Wrong', change_amt: '✎ Change amount', undo_btn: '↩ Mistake? Remove',
      examples_title: 'Try saying', col_date: 'Date', col_credit: 'Credit', col_paid: 'Paid', col_bal: 'Balance',
      total_credit: 'Total credit', total_paid: 'Total paid', entries_n: 'entries',
      edit_name: '✎ Edit name', name_prompt: 'Customer full name', new_tag: 'New customer', add_phone_btn: '📱 Add number',
      multi_mile: '{amount} received', multi_udhaar: '{amount} credit', multi_now: 'Now owes {balance}', no_due: '{name} owes nothing.',
      which_row: 'To change an amount, tap ✎ on that line.', full_pay: 'Full settlement',
      cash_tag: 'Cash paid (for these goods)', cash_note: 'Not added to the khata', flip_to_old: '↔ This paid old dues', flip_to_cash: '↔ This was cash for today’s goods', purchase_line: 'Goods {total} = {cash} cash + {credit} credit',
      multi_cash: '{amount} paid in cash', multi_saman: 'Goods {amount}',
      all_cash: 'Paid fully in cash — no credit', implied: 'the rest, on credit', old_due: 'towards old dues',
      mismatch: 'The numbers do not add up: goods {total}, cash {paid}, credit {credit}. Please check.',
      hint_title: 'Hold the mic and speak', hint_sub: 'The way you talk to customers',
      hold: 'Hold, speak, release', listening: 'Listening…', thinking: 'Understanding…', ai_fixed: '🤖 Understood by Sarvam AI', ai_agree: '🤖 Checked by Sarvam AI', ai_unsure: '🤖 Sarvam AI is not sure — check and say "Correct"',
      type_placeholder: 'Or type here…', send: 'Send',
      credit: 'Credit', payment: 'Paid', yes: '✓ Yes', no: '✗ No', edit: '✎ Edit',
      heard: 'Heard', saving_in: 's to auto-save — say "no" to stop',
      readback_credit: '{name}, {amount} on credit. Correct?', readback_payment: '{name} paid {amount}. Correct?',
      saved: 'Saved', saved_bal: 'Saved. {name} now owes {balance}.', cancelled: 'Okay, cancelled.',
      not_clear: 'I could not hear clearly, please say it again.', not_understood: 'Sorry, try: Sharma ji 340 credit. Or say "help".',
      lang_title: 'Choose a language', lang_done: 'Okay, I will speak English now.', lang_needs_key: 'This language needs the Sarvam key. Please choose Hindi or English for now.',
      name_q: 'Rename the shop to "{name}"?', name_done: 'The shop is now called {name}.', upi_q: 'Set the UPI ID to "{upi}"?', upi_done: 'UPI ID saved: {upi}', upi_bad: 'I could not get the UPI ID. Please type it in the Shop tab.',
      count_is: 'You have {n} customers. Total due {due}.', thinking_q: 'Checking the khata…', ai_answer: '🤖 Answered by Sarvam AI from your khata',
      help_title: 'You can say', help_say: 'You can record credit and payments, ask balances, send reminders, add numbers and change the language, all by voice.',
      help_rows: ['📕 Rakesh 350 credit', '📗 Verma ji paid 500', '🛒 Goods worth 400, paid 200', '❓ What is Abdul bhai\'s balance', '📊 Today\'s total · How many customers', '💬 Remind Verma ji', '📱 Add Pinky\'s number', '↩ Undo the last entry', '🌐 Hindi mein baat karo', '🏪 Change shop name to Sharma Store', '🤖 How much came in this week? (Sarvam AI)'],
      ask_amount: 'How much?', ask_customer: 'Which customer?', which: '{a} or {b}?', which_title: 'Which customer?',
      new_customer: 'New customer: {name}. Save?', new_customer_title: 'New customer',
      link_phone: 'Add {name}\'s number? Pick a contact or say the number.', link_title: 'Add number',
      from_contact: '📇 From contacts', speak_number: '🎙 Say number', type_number: '⌨ Type', later: 'Later',
      say_number: 'Say {name}\'s number.', customer_speaks: 'Customer will say it', customer_speaks_msg: 'Please say your mobile number.',
      number_check: 'Number: {digits}. Correct?', first_wrong: 'First half wrong', second_wrong: 'Second half wrong',
      say_half: 'Say the {half} five digits.', half_first: 'first', half_second: 'last',
      phone_saved: '{name}\'s number saved.', dup_phone: 'This number belongs to {other}. Same customer?',
      same_customer: 'Yes, same person', different: 'No, different', merged: 'Accounts merged.',
      welcome_wa: 'Send welcome message (checks number)',
      balance_is: '{name} owes {balance}.', balance_clear: '{name} owes nothing.',
      today_is: 'Today: {credit} credit, {paid} paid.', top_is: 'Highest dues: {list}.',
      summary_is: 'Today: {count} entries. Credit {credit}, paid {paid}. Total due {due}.',
      undo_q: 'Remove last entry? {name}, {amount}.', undone: 'Entry removed.', nothing_undo: 'Nothing to remove.',
      remind: '📲 Remind', remind_open: 'Opening WhatsApp. Tap Send to send it.', no_phone: 'No number for {name}. Add a number first.',
      big_amount: 'This is much more than {name} usually takes. Digits: {digits}. Sure?',
      offline_saved: 'No internet. Saved on this phone — will sync when back online.', offline_bar: 'Offline — {n} entries waiting',
      server_saved: 'Server is not answering. Saved on this phone — will sync shortly.',
      offline_mode: 'Offline — showing your last saved khata. Keep speaking; entries are saved on this phone.',
      queue_waiting: '{n} entries waiting to sync — saved on this phone',
      queue_waiting_1: '1 entry waiting to sync — saved on this phone',
      queue_dropped: 'The server did not accept this entry: “{text}”. Please say it again.',
      no_server: 'Could not reach the server. Turn on internet and open the app again.',
      not_entry: 'OK, nothing written — you said “{text}”.', heard_amount: 'Heard: {amount} — not added to the khata',
      ne_negated: 'No money changed hands, so no entry.', ne_future: 'That is for later — say it when the money is given or taken.',
      ne_conditional: 'That was an “if” — say it when it really happens.', ne_question: 'That sounded like a question, not an entry.',
      ne_price: 'That sounded like a price, not anyone’s credit.', ne_shopMoney: 'That sounded like a shop expense, not a customer’s khata.',
      ne_alreadyWritten: 'That is already written, so it was not added again.', ne_other: 'No money changed hands here.',
      remind_lang_fallback: 'No {lang} message yet — made it in {used}.',
      keypad_amount: 'Enter amount', keypad_phone: 'Mobile number', done: 'Done',
      no_mic: 'This browser has no speech input. Type below, or open in Chrome.',
      customers_title: 'Customers', search: 'Search by name…', days: 'days', no_number: 'no number', add_number: '+ Add number', change_number: '✎ Change number',
      history: 'History', back: '← Back', receipts: 'WhatsApp receipt on every entry', play: 'Play voice',
      shop_settings: 'Shop', shop_name: 'Shop name', upi: 'UPI ID', language: 'Language', save: 'Save',
      engine_title: 'Speech engine', setup_title: 'Welcome to Bol-Khata', setup_lang: 'Choose your language',
      setup_shop: 'Say or type your shop name', setup_start: 'Start my shop', setup_demo: 'See the demo first',
      setup_upi: 'UPI ID (to receive payments, optional)', setup_need_name: 'Please say or type your shop name.', setup_speak: '🎙 Speak',
      setup_need_upi: 'Say or type your UPI ID, so customers can pay you directly. No UPI ID? Tap "Start my shop" again.',
      setup_bad_upi: 'That UPI ID does not look right. Say it like: sharma store at the rate okaxis. Or type it.',
      setup_done: 'The khata for {name} is ready. Hold the mic and say your first entry.', wa_title: 'WhatsApp message ready', wa_send: '📲 Send on WhatsApp',
      wa_hint: 'Tap the button, WhatsApp opens, then press Send there.', reset_title: 'Start afresh', reset_empty: 'Start an empty khata', reset_demo: 'Bring back demo data',
      reset_confirm: 'All entries will be deleted. Sure?', reset_done: 'Done.', upi_label: 'UPI ID',
      needs_key: 'needs Sarvam key'
    }
  };
  const LANGS = [
    { code: 'hi', label: 'हिन्दी', sub: 'Hindi / Hinglish', bcp: 'hi-IN', hello: 'Namaste, Hindi chuni gayi' },
    { code: 'en', label: 'English', sub: 'English (India)', bcp: 'en-IN', hello: 'English selected' },
    { code: 'mr', label: 'मराठी', sub: 'Marathi', bcp: 'mr-IN', hello: 'Marathi', needsKey: true },
    { code: 'ta', label: 'தமிழ்', sub: 'Tamil', bcp: 'ta-IN', hello: 'Tamil', needsKey: true },
    { code: 'bn', label: 'বাংলা', sub: 'Bengali', bcp: 'bn-IN', hello: 'Bangla', needsKey: true },
    { code: 'gu', label: 'ગુજરાતી', sub: 'Gujarati', bcp: 'gu-IN', hello: 'Gujarati', needsKey: true }
  ];

  // ---------------------------------------------------------------------------
  // App state
  // ---------------------------------------------------------------------------
  const app = {
    state: null, config: { stt: 'browser', tts: 'browser', llm: false, keys: {} },
    tab: 'home', detailId: null, ctx: null, failures: 0, listening: false, countdown: null,
    queue: JSON.parse(localStorage.getItem('bk_queue') || '[]')
  };
  const uiLang = () => (app.state && app.state.shop.language === 'en' ? 'en' : 'hi');
  function t(key, vars) {
    let s = (T[uiLang()][key] != null ? T[uiLang()][key] : T.hi[key]) || key;
    for (const k in vars || {}) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }
  const speechLang = () => (LANGS.find((l) => l.code === (app.state ? app.state.shop.language : 'hi')) || LANGS[0]).bcp;
  const customers = () => (app.state ? app.state.customers : []);
  const customerById = (id) => customers().find((c) => c.id === id);
  const nameOf = (c) => (c ? c.display_name : '');
  const spokenAmount = (n) => (uiLang() === 'en' ? n + ' rupees' : n + ' rupaye');

  // ---------------------------------------------------------------------------
  // Server calls (+ offline queue)
  // ---------------------------------------------------------------------------
  // This browser's own private khata (the server keeps one per id)
  const KHATA = (() => {
    let k = '';
    try { k = localStorage.getItem('bk_khata') || ''; } catch (e) {}
    if (!/^[a-z0-9]{16,40}$/.test(k)) {
      k = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('bk_khata', k); } catch (e) {}
    }
    return k;
  })();
  const rawFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (typeof u === 'string' && u.startsWith('/api/')) {
      o = Object.assign({}, o);
      o.headers = Object.assign({}, o.headers, { 'X-Khata': KHATA });
    }
    return rawFetch(u, o);
  };
  async function api(path, opts) {
    const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
    let body = null;
    try { body = await res.json(); } catch (e) { /* audio etc */ }
    if (!res.ok) { const err = new Error((body && (body.message || body.error)) || res.status); err.status = res.status; err.body = body; throw err; }
    if (body && (body.state || (body.shop && Array.isArray(body.customers)))) scheduleCache();   // fresh khata from the server
    return body;
  }
  const post = (path, data, method) => api(path, { method: method || 'POST', body: JSON.stringify(data || {}) });

  // "Keep it on the phone and retry" errors: no answer at all (network down) or the server/database is
  // down (5xx). A 4xx means the request itself was rejected, so retrying the same thing will not help.
  const retryable = (e) => !e || !e.status || e.status >= 500 || e.status === 408 || e.status === 429;

  // The last khata the server sent, kept on this phone so the app can open with no internet (F34).
  // Stored per khata id, so another khata's numbers can never appear here.
  const STATE_KEY = 'bk_state_' + KHATA;
  function cacheState() {
    if (!app.state || app.offline) return;
    try { localStorage.setItem(STATE_KEY, JSON.stringify(app.state)); } catch (e) { /* storage full: not fatal */ }
  }
  // Writing the whole khata is slow on cheap phones: do it once, shortly after server data arrives
  // (the caller assigns app.state right after api() returns), never on plain redraws.
  let cacheTimer = null;
  function scheduleCache() { clearTimeout(cacheTimer); cacheTimer = setTimeout(flushCache, 800); }
  function flushCache() { if (cacheTimer == null) return; clearTimeout(cacheTimer); cacheTimer = null; cacheState(); }
  // a reload or closing the tab must not lose the latest copy
  window.addEventListener('pagehide', flushCache);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushCache(); });
  function cachedState() {
    try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return s && s.shop && Array.isArray(s.customers) ? s : null; }
    catch (e) { return null; }
  }

  async function refresh() {
    try { app.state = await api('/api/state'); }
    catch (e) { if (retryable(e)) { app.offline = true; renderOfflineBar(); } throw e; }
    app.offline = false;
    render();
  }

  function saveQueue() { try { localStorage.setItem('bk_queue', JSON.stringify(app.queue)); } catch (e) { /* storage full */ } }
  let flushing = false;
  async function flushQueue() {
    if (flushing || !navigator.onLine || (!app.queue.length && !app.offline)) return;
    flushing = true;
    const dropped = [];
    try {
      for (const item of app.queue.slice()) {
        try {
          await post('/api/entries', item);
        } catch (e) {
          if (retryable(e)) break;                   // server/db/network down: keep it, try again later
          dropped.push(item);                        // the entry itself was refused (4xx): tell the shopkeeper
        }
        app.queue = app.queue.filter((q) => q.client_id !== item.client_id);
        saveQueue();
      }
      await refresh().catch(() => {});
    } finally { flushing = false; }
    renderOfflineBar();
    if (dropped.length && !app.ctx) {
      const msgs = dropped.map((d) => t('queue_dropped', { text: d.transcript || rupees(d.amount) }));
      renderStage(`<div class="card warn">${msgs.map((m) => `<div class="msg">⚠️ ${esc(m)}</div>`).join('')}</div>`);
      speak(msgs[0]);
    } else if (dropped.length) toast(t('queue_dropped', { text: dropped[0].transcript || rupees(dropped[0].amount) }));
  }
  window.addEventListener('online', flushQueue);
  window.addEventListener('offline', () => renderOfflineBar());
  setInterval(flushQueue, 15000);

  // ---------------------------------------------------------------------------
  // Speaking (Sarvam Bulbul if a key is set, else the phone's own voice)
  // ---------------------------------------------------------------------------
  let currentAudio = null, lastSpoken = '', speakingUntil = 0;
  // Hindi voices stumble over Roman Hinglish, so spoken lines are switched to Devanagari word by word.
  const DEVA = {
    udhaar: 'उधार', udhar: 'उधार', theek: 'ठीक', thik: 'ठीक', hai: 'है', hain: 'हैं', rupaye: 'रुपये', ka: 'का', ki: 'की', ke: 'के', ko: 'को',
    baaki: 'बाकी', save: 'सेव', ho: 'हो', gaya: 'गया', gayi: 'गई', ab: 'अब', cancel: 'कैंसल', awaaz: 'आवाज़', saaf: 'साफ़', nahi: 'नहीं',
    aayi: 'आई', phir: 'फिर', se: 'से', boliye: 'बोलिए', samajh: 'समझ', aaya: 'आया', aise: 'ऐसे', kitne: 'कितने', kitna: 'कितना',
    kiske: 'किसके', khaate: 'खाते', mein: 'में', ya: 'या', naya: 'नया', grahak: 'ग्राहक', karein: 'करें', number: 'नंबर', jodein: 'जोड़ें',
    contact: 'कॉन्टैक्ट', chuniye: 'चुनिए', apna: 'अपना', mobile: 'मोबाइल', pehle: 'पहले', aakhri: 'आख़िरी', paanch: 'पाँच', ank: 'अंक',
    sahi: 'सही', yeh: 'यह', kya: 'क्या', dono: 'दोनों', ek: 'एक', hi: 'ही', jod: 'जोड़', diye: 'दिए', koi: 'कोई', aaj: 'आज', jama: 'जमा',
    hua: 'हुआ', sabse: 'सबसे', zyada: 'ज़्यादा', hisaab: 'हिसाब', entry: 'एंट्री', kul: 'कुल', pichli: 'पिछली', hatayein: 'हटाएँ', hata: 'हटा',
    di: 'दी', hatane: 'हटाने', liye: 'लिए', khul: 'खुल', raha: 'रहा', bhejne: 'भेजने', dabaiye: 'दबाइए', jodiye: 'जोड़िए', aam: 'आम',
    bahut: 'बहुत', pakka: 'पक्का', baad: 'बाद', bhejenge: 'भेजेंगे', ne: 'ने', sirf: 'सिर्फ़', mile: 'मिले', chahiye: 'चाहिए', shuru: 'शुरू',
    hota: 'होता', sunai: 'सुनाई', diya: 'दिया', kaunsa: 'कौनसा', hissa: 'हिस्सा', galat: 'ग़लत', aur: 'और', pehla: 'पहला', khaata: 'खाता',
    shoonya: 'शून्य', do: 'दो', teen: 'तीन', chaar: 'चार', chhah: 'छह', saat: 'सात', aath: 'आठ', nau: 'नौ', ji: 'जी', aapka: 'आपका',
    bhejein: 'भेजें', dhanyavaad: 'धन्यवाद', haan: 'हाँ', namaste: 'नमस्ते', chuni: 'चुनी', hindi: 'हिंदी'
  };
  function spokenForm(text) {
    let s = String(text).replace(/₹\s?(\d{1,3}(?:,\d{2,3})*(?:\.\d+)?)/g, (m, n) => n.replace(/,/g, '') + (uiLang() === 'en' ? ' rupees' : ' rupaye'));
    if (uiLang() === 'en') return s;
    return s.replace(/[A-Za-z]+/g, (w) => DEVA[w.toLowerCase()] || w);
  }
  function pickVoice(lang) {
    const voices = speechSynthesis.getVoices();
    const want = voices.filter((x) => x.lang === lang || (x.lang && x.lang.replace('_', '-') === lang));
    return want.find((x) => /google/i.test(x.name)) || want[0] || voices.find((x) => x.lang && x.lang.startsWith(lang.slice(0, 2)));
  }
  function stopSpeaking() {
    if (window.speechSynthesis) speechSynthesis.cancel();
    if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  }
  async function speak(text) {
    stopSpeaking();
    if (!text) return;
    lastSpoken = text;
    if (app.config.tts === 'sarvam') {
      try {
        const res = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: app.state.shop.language }) });
        if (res.ok) {
          const url = URL.createObjectURL(await res.blob());
          currentAudio = new Audio(url);
          speakingUntil = Date.now() + 15000;
          await new Promise((resolve) => { currentAudio.onended = resolve; currentAudio.onerror = resolve; currentAudio.play().catch(resolve); });
          speakingUntil = Date.now();
          return;
        }
      } catch (e) { /* fall through to browser voice */ }
    }
    if (!window.speechSynthesis) return;
    speakingUntil = Date.now() + 15000;
    await new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(spokenForm(text));
      const lang = uiLang() === 'en' ? 'en-IN' : 'hi-IN';
      u.lang = lang;
      const v = pickVoice(lang);
      if (v) u.voice = v;
      u.rate = 0.95;
      let done = false;
      const started = Date.now();
      const finish = () => { if (!done) { done = true; clearInterval(iv); resolve(); } };
      u.onend = finish; u.onerror = finish;
      // some engines never fire onend: finish when the engine goes quiet (or after 15 s at most)
      const iv = setInterval(() => { if ((Date.now() - started > 600 && !speechSynthesis.speaking) || Date.now() - started > 15000) finish(); }, 200);
      speechSynthesis.speak(u);
    });
    speakingUntil = Date.now();
  }
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();

  // ---------------------------------------------------------------------------
  // Listening: browser speech recognition, or record -> /api/stt (Wispr/Sarvam)
  // ---------------------------------------------------------------------------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let micStream = null;
  async function getMic() {
    if (micStream && micStream.active) return micStream;
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    return micStream;
  }
  const canListen = () => !!(SR || (app.config.stt !== 'browser' && navigator.mediaDevices && window.MediaRecorder));

  // Returns { stop(): Promise<{transcript, blob}> }; onPartial gets live words
  async function startListening(onPartial, opts) {
    opts = opts || {};
    let recorder = null, chunks = [];
    try {
      const stream = await getMic();
      if (window.MediaRecorder && !(app.noRecorder && app.config.stt === 'browser')) {
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
        recorder.start();
      }
    } catch (e) { if (app.config.stt !== 'browser') throw e; }
    const stopRecorder = () => new Promise((resolve) => {
      if (!recorder || recorder.state === 'inactive') return resolve(chunks.length ? new Blob(chunks, { type: recorder ? recorder.mimeType : 'audio/webm' }) : null);
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
      recorder.stop();
    });

    if (app.config.stt !== 'browser') {
      const vad = watchVoice(opts);
      return {
        ended: vad.ended,
        heard: () => vad.lastVoice,
        async stop() {
          vad.finish();             // also releases anyone waiting on `ended`
          const blob = await stopRecorder();
          if (opts.auto && !vad.spoke) return { transcript: '', blob };       // nobody spoke: nothing to send
          if (!blob || blob.size < 1200) return { transcript: '', blob };
          const wav = await toWav16k(blob);
          const res = await fetch('/api/stt?lang=' + app.state.shop.language, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
          if (!res.ok) {
            if (SR) { app.config.stt = 'browser'; renderEngineChip(); toast('Speech API failed — using browser speech'); }
            return { transcript: '', blob };
          }
          const j = await res.json();
          return { transcript: j.transcript || '', blob };
        }
      };
    }

    // browser speech recognition
    const rec = new SR();
    rec.lang = speechLang();
    rec.interimResults = true;
    rec.continuous = !opts.auto;
    rec.maxAlternatives = 4;
    let finals = [], interim = '', ended = false, endResolve, lastError = null, lastHeard = 0;
    const endPromise = new Promise((r) => { endResolve = r; });
    rec.onresult = (ev) => {
      interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finals.push(Array.from(r).map((a) => a.transcript.trim()).filter(Boolean));
        else interim += r[0].transcript;
      }
      lastHeard = Date.now();
      onPartial && onPartial((finals.map((f) => f[0]).join(' ') + ' ' + interim).trim());
    };
    rec.onerror = (ev) => { lastError = ev.error; };
    rec.onend = () => { ended = true; endResolve(); };
    rec.start();
    const result = {
      ended: endPromise,
      heard: () => lastHeard,
      async stop() {
        if (!ended) { try { rec.stop(); } catch (e) {} }
        await Promise.race([endPromise, new Promise((r) => setTimeout(r, 1500))]);
        const blob = await stopRecorder();
        const main = finals.map((f) => f[0]).join(' ').trim();
        const transcript = main || interim.trim();
        // Chrome's other guesses for the last phrase: the parser picks the one that makes sense
        const candidates = [transcript];
        if (finals.length) {
          const head = finals.slice(0, -1).map((f) => f[0]).join(' ');
          for (const alt of finals[finals.length - 1].slice(1)) candidates.push((head + ' ' + alt).trim());
        }
        if (lastError === 'audio-capture') app.noRecorder = true;
        return { transcript, candidates, blob, error: transcript ? null : lastError };
      }
    };
    return result;
  }

  // Voice activity on the mic stream: resolves `ended` after the speaker pauses, or when nobody speaks at all
  function watchVoice(opts) {
    const out = { spoke: false, lastVoice: 0, ended: null, close: () => {} };
    let done, finished = false;
    out.ended = new Promise((r) => { done = r; });
    const finish = () => { if (!finished) { finished = true; out.close(); done(); } };
    out.finish = finish;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      const src = ac.createMediaStreamSource(micStream);
      const an = ac.createAnalyser(); an.fftSize = 1024; src.connect(an);
      const buf = new Float32Array(an.fftSize);
      const t0 = Date.now();
      let floor = null;
      const pause = opts.pauseMs || (app.ctx && app.ctx.type === 'phone' ? 1600 : 1100);   // numbers are said with gaps
      const iv = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length), now = Date.now();
        // room noise = the quietest moment so far (the customer may already be talking when the mic opens)
        floor = floor == null ? rms : Math.min(floor, rms);
        const loud = rms > Math.max(0.02, Math.min(floor, 0.05) * 2.5);
        if (loud) { out.spoke = true; out.lastVoice = now; }
        if (!opts.auto) return;                                       // push-to-talk: the release ends it
        if (out.spoke && now - out.lastVoice > pause) finish();          // finished speaking
        else if (!out.spoke && now - t0 > (opts.waitMs || 5000)) finish(); // nobody spoke
        else if (now - t0 > (opts.maxMs || 15000)) finish();
      }, 60);
      out.close = () => { clearInterval(iv); try { src.disconnect(); ac.close(); } catch (e) {} };
    } catch (e) { out.spoke = true; setTimeout(finish, opts.maxMs || 6000); }
    return out;
  }

  // Wispr's API wants 16 kHz WAV; this also suits Sarvam.
  async function toWav16k(blob) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    ctx.close();
    const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const dv = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
    dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) { const s = Math.max(-1, Math.min(1, pcm[i])); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Blob([buf], { type: 'audio/wav' });
  }

  // after the app reads something back, listen briefly for "haan / nahi / 430"
  let autoSession = null;
  function soundsLikeUs(text) {
    // the mic can catch our own read-back from the speaker: ignore it
    const a = P.tokenize(text).map((t) => t.c), b = new Set(P.tokenize(lastSpoken).map((t) => t.c));
    if (a.length < 3) return false;
    return a.filter((w) => b.has(w)).length / a.length > 0.6;
  }
  async function autoListen() {
    if (!canListen() || !app.ctx) return;
    const ctxAtStart = app.ctx;
    // a new question replaces an automatic listen that is still open for the old one
    if (autoSession) { cancelAutoListen(); for (let i = 0; i < 20 && app.listening; i++) await new Promise((r) => setTimeout(r, 100)); }
    if (app.listening) return;
    // wait until the voice has really finished, plus a short gap
    for (let i = 0; i < 60 && (Date.now() < speakingUntil || (window.speechSynthesis && speechSynthesis.speaking)); i++) await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => setTimeout(r, 250));
    if (app.listening || app.ctx !== ctxAtStart) return;
    try {
      setMicState('listening');
      const phone = app.ctx && app.ctx.type === 'phone';
      autoSession = await startListening((p) => setLive(p), { auto: true, waitMs: phone ? 7000 : 5000, maxMs: phone ? 15000 : 8000 });
      const timer = setTimeout(() => autoSession && autoSession.stop(), phone ? 16000 : 9000);
      await autoSession.ended;
      clearTimeout(timer);
      if (!autoSession) { setMicState('idle'); return; }          // cancelled meanwhile
      const { transcript, candidates, blob } = await autoSession.stop();
      autoSession = null;
      setMicState('idle');
      if (!transcript || app.ctx !== ctxAtStart || soundsLikeUs(transcript)) return;
      handleUtterance(transcript, blob, candidates, { auto: true });
    } catch (e) { autoSession = null; setMicState('idle'); }
  }
  function cancelAutoListen() { if (autoSession) { const s = autoSession; autoSession = null; s.stop().catch(() => {}); } }

  // ---------------------------------------------------------------------------
  // The conversation: every utterance goes through here
  // ---------------------------------------------------------------------------
  const MIC_ERRORS = {
    'not-allowed': { hi: 'Mic ki permission dijiye: address bar mein mic ka nishaan dabaiye.', en: 'Please allow the microphone: click the mic icon in the address bar.' },
    'service-not-allowed': { hi: 'Mic ki permission dijiye: address bar mein mic ka nishaan dabaiye.', en: 'Please allow the microphone: click the mic icon in the address bar.' },
    'audio-capture': { hi: 'Mic nahi mila. Mic jodiye ya doosra mic chuniye.', en: 'No microphone found. Connect or choose a microphone.' },
    'network': { hi: 'Internet dheema hai. Phir boliye.', en: 'The internet is slow. Please say it again.' }
  };
  // Chrome's guesses for the same speech. Safety first (invariant 2): if ANY guess says no money moved
  // ("500 nahi diye"), believe that one; if the money guesses disagree on who or how much, never auto-save.
  function bestCandidate(cands) {
    let best = cands[0], bestScore = -1, notEntry = null;
    const seen = new Set();
    cands.forEach((c, i) => {
      const r = P.parse(c, { customers: customers() });
      if (r.flags && r.flags.notEntry && notEntry == null) notEntry = c;
      if (['credit', 'payment'].includes(r.intent)) seen.add(r.intent + '|' + (r.customer ? r.customer.id : r.newName || '') + '|' + r.amount);
      let score = r.intent === 'unknown' ? 0 : r.confidence + (r.customer ? 0.1 : 0) - i * 0.01;
      if (app.ctx && app.ctx.type === 'phone') score = P.validatePhone(P.extractPhoneDigits(c)).ok ? 2 - i * 0.01 : 0;
      if (score > bestScore) { bestScore = score; best = c; }
    });
    if (app.ctx && app.ctx.type === 'phone') return { text: best, disagree: false };
    return { text: notEntry != null ? notEntry : best, disagree: notEntry == null && seen.size > 1 };
  }
  async function handleUtterance(text, blob, candidates, opts) {
    opts = opts || {};
    if (opts.error && !text) {
      const m = MIC_ERRORS[opts.error];
      if (m) return sayAndShowError(m[uiLang()] || m.hi);
    }
    let unsureHeard = false;
    if (candidates && candidates.length > 1) { const pick = bestCandidate(candidates); text = pick.text; unsureHeard = pick.disagree; }
    stopCountdown();
    setLive(text);
    const ctx = app.ctx;
    if (!text || !text.trim()) return opts.auto ? null : sayAndShowError(t('not_clear'));

    // "English mein baat karo" / "madad" work even while a card is open
    const early = P.parseCommand(text);
    if (early && ['set_language', 'help'].includes(early.cmd)) { stopCountdown(); cancelAutoListen(); app.ctx = null; return runCommand(early); }

    // a card is waiting for an answer
    if (ctx) {
      if (ctx.type === 'phone') return phoneUtterance(text);
      const r = P.parse(text, { customers: customers() });
      if (r.isConfirm && !r.isDeny) return confirmCtx();
      if (ctx.type === 'choose') {
        const pick = P.pickCandidate(text, ctx.candidates);
        if (pick) return pickCustomer(pick);
        if (r.isDeny) return cancelCtx();
      }
      if (ctx.type === 'multi') {
        const newName = nameFromSpeech(text);
        if (newName) return renameNew(newName);
        if (r.isDeny) return cancelCtx();
        const corr = P.parseCorrection(text, customers());
        if (corr && corr.amount != null && ctx.data.transactions.length === 1) { ctx.data.transactions[0].amount = corr.amount; return showMultiCard(ctx.data); }
        if (corr && corr.newName) return renameNew(corr.newName);
        if (corr && corr.amount != null) { toast(t('which_row')); return speak(t('which_row')); }
        if (opts.auto) return;
      }
      if (ctx.type === 'entry' || ctx.type === 'newcust') {
        const corr = P.parseCorrection(text, customers());
        if (corr && !corr.cancel) return applyCorrection(corr);
        if (r.isDeny) return cancelCtx();
        if (ctx.type === 'entry' && ctx.data.amount == null && r.amount != null && !r.customer && !r.newName) {
          ctx.data.amount = r.amount; return showEntryCard(ctx.data, { picked: true });
        }
      }
      if (r.isDeny) return cancelCtx();
      // anything else: treat as a fresh command (but never from the automatic listen after a read-back)
      if (opts.auto) return;
    }
    if (opts.auto) return;
    app.ctx = null;
    const cmd = P.parseCommand(text);
    if (cmd) return runCommand(cmd);
    let r = P.parse(text, { customers: customers() });

    // With a key, the AI reads every money sentence (any language). The rules answer is the
    // fallback, and the AI's answer is only used after it passes the checks in fromAi().
    const money = ['credit', 'payment', 'multi', 'unknown'].includes(r.intent) || r.confidence < 0.85 || (r.intent === 'balance_query' && !r.customer);
    if (app.config.llm && money && r.intent !== 'add_phone' && !r.isConfirm && !r.isDeny && !(r.flags && r.flags.notEntry)) {
      setLive(text + '  · ' + t('thinking'));
      // one read; only when it disagrees with the rules is a second read asked, and the two must agree
      const a1 = await askAi(text);
      if (a1) {
        const first = reconcileAi(Object.assign({}, r), [a1], text);
        if (first.aiNote === 'agree' || first.aiNote == null) r = first;
        else { const a2 = await askAi(text); r = reconcileAi(r, [a1, a2].filter(Boolean), text); }
      }
    }
    if (unsureHeard && r.confidence != null) r.confidence = Math.min(r.confidence, 0.6);   // the guesses disagreed: show the card
    r.blob = blob;
    r.audioPromise = blob && blob.size > 1500 ? uploadAudio(blob) : null;
    await runIntent(r);
  }

  async function askAi(text) {
    try {
      const res = await Promise.race([post('/api/parse', { text }), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4500))]);
      return res && res.result ? res.result : null;
    } catch (e) { return null; }
  }

  // what each answer would do to the khata, per customer: used to compare rules vs AI
  function ledgerEffect(r) {
    const out = {};
    const txs = r.intent === 'multi' ? r.transactions : ['credit', 'payment'].includes(r.intent) ? [r] : [];
    for (const x of txs) {
      if (x.cashForPurchase || !x.amount) continue;
      const k = x.customer ? x.customer.id : x.newName ? 'new:' + P.canonical(x.newName) : 'amb:' + (x.candidates || []).map((c) => c.id).join('|');
      out[k] = (out[k] || 0) + (x.intent === 'payment' ? -x.amount : x.amount);
    }
    return out;
  }
  const sameEffect = (a, b) => { const ka = Object.keys(a).filter((k) => Math.abs(a[k]) > 0.01), kb = Object.keys(b).filter((k) => Math.abs(b[k]) > 0.01); return ka.length === kb.length && ka.every((k) => Math.abs(a[k] - (b[k] || 0)) < 0.5); };

  function reconcileAi(r, ais, text) {
    const money = ais.filter((a) => a.intent === 'entries');
    const other = ais[0];
    // commands and questions the rules did not catch
    // the rules found no real entry: no amount, or a balance question with nobody named
    const noEntry = r.intent === 'unknown' || (['credit', 'payment'].includes(r.intent) && r.amount == null && !(r.flags && r.flags.fullPayment)) || (r.intent === 'balance_query' && !r.customer && !(r.flags && r.flags.ambiguous));
    if (!money.length && other && (noEntry || ['multi', 'credit', 'payment'].indexOf(r.intent) < 0)) {
      if (other.intent === 'set_language' && other.language) return Object.assign({}, r, { intent: 'command', command: { cmd: 'set_language', language: other.language } });
      if (other.intent === 'set_shop_name' && other.shop_name) return Object.assign({}, r, { intent: 'command', command: { cmd: 'set_shop_name', name: String(other.shop_name).slice(0, 60) } });
      if (other.intent === 'help') return Object.assign({}, r, { intent: 'command', command: { cmd: 'help' } });
      if (other.intent === 'question' && noEntry) return Object.assign({}, r, { intent: 'question' });
    }
    if (!money.length) {
      // the rules already know questions and reminders; the AI only helps when they are lost
      return r.intent === 'unknown' ? mergeLlm(r, ais[0]) : r;
    }
    const reads = money.map((a) => fromAi(a, r, text)).filter(Boolean);
    if (!reads.length) return r;
    const ruleFx = ledgerEffect(r);
    if (reads.some((x) => sameEffect(ruleFx, ledgerEffect(x)))) { r.aiNote = 'agree'; return r; }
    if (reads.length === 2 && sameEffect(ledgerEffect(reads[0]), ledgerEffect(reads[1]))) { reads[0].aiNote = 'fixed'; return reads[0]; }
    // AI and rules disagree and the AI is not sure either: keep the rules, but never auto-save
    r.confidence = Math.min(r.confidence, 0.8);
    r.aiNote = 'unsure';
    return r;
  }

  // Turns the AI's entries into the same shape the cards use, refusing anything that was not said
  function fromAi(ai, r, text) {
    const ents = (Array.isArray(ai.entries) ? ai.entries : []).filter((e) => e && ['credit', 'payment', 'cash_for_goods'].includes(e.type) && Number(e.amount) > 0);
    if (!ents.length) return null;
    const toks = P.tokenize(text);
    const spoken = P.numberGroups(toks).map((g) => g.value);
    const allowed = new Set(spoken.map((v) => Math.round(v * 100)));
    for (const a of spoken) for (const b of spoken) { if (a > b) allowed.add(Math.round((a - b) * 100)); allowed.add(Math.round((a + b) * 100)); }
    for (const a of spoken) { allowed.add(Math.round(a * 50)); }                 // "aadha diya": half of a spoken amount
    if (!ents.every((e) => allowed.has(Math.round(Number(e.amount) * 100)))) return null;     // an amount nobody said
    if (ents.some((e) => e.type === 'cash_for_goods')) {
      const pairSums = new Set(spoken.map((v) => Math.round(v * 100)));
      spoken.forEach((a, i) => spoken.forEach((b, j) => { if (i < j) pairSums.add(Math.round((a + b) * 100)); }));
      const byWho = {};
      for (const e of ents) if (e.type !== 'payment') { const k = String(e.customer_name || ai.customer_name || ''); byWho[k] = (byWho[k] || 0) + Number(e.amount); }
      if (!Object.values(byWho).every((sum) => pairSums.has(Math.round(sum * 100)))) return null;   // goods total that nobody said
    }
    const ruleTx = r.intent === 'multi' ? r.transactions : [r];
    const ruleWho = ruleTx.find((x) => x.customer || x.newName || (x.candidates && x.candidates.length > 1)) || {};
    let prev = null;
    const tx = [];
    for (const e of ents) {
      let who = null;
      const name = String(e.customer_name || ai.customer_name || '').trim();
      if (!name) who = prev || { customer: ruleWho.customer || null, newName: ruleWho.newName || null, candidates: ruleWho.candidates || [], flags: { newCustomer: !!(ruleWho.flags && ruleWho.flags.newCustomer), ambiguous: !!(ruleWho.flags && ruleWho.flags.ambiguous) } };
      else {
        const words = name.split(/\s+/).filter(Boolean);
        const m = P.matchCustomer(words, customers());
        if (m.best) who = { customer: { id: m.best.customer.id, name: m.best.customer.display_name, score: m.best.score }, newName: null, candidates: [], flags: {} };
        else if (m.ambiguous) who = { customer: null, newName: null, candidates: m.candidates.map((x) => ({ id: x.customer.id, name: x.customer.display_name })), flags: { ambiguous: true } };
        else {
          // a new name must really have been said
          const said = words.filter((w) => !/^(ji|jee|bhai|didi|sahab|aunty|uncle)$/i.test(w)).every((w) => toks.some((tk) => P.similarity(w, tk.raw) >= 0.72));
          if (!said) return null;
          who = { customer: null, newName: name.replace(/\s+/g, ' '), candidates: [], flags: { newCustomer: true } };
        }
      }
      if (!who.customer && !who.newName && !(who.candidates && who.candidates.length)) return null;
      prev = who;
      const items = (Array.isArray(e.items) ? e.items : []).filter((it) => it && it.name && !/^(goods|items?|saman|samaan|stuff|groceries|things|sauda|माल|सामान)$/i.test(String(it.name).trim())).map((it) => ({ qty: it.qty != null && !isNaN(it.qty) ? Number(it.qty) : null, unit: it.unit || '', name: String(it.name) }));
      tx.push({ intent: e.type === 'credit' ? 'credit' : 'payment', amount: Number(e.amount), items, breakdown: null, customer: who.customer, newName: who.newName, candidates: who.candidates,
        flags: Object.assign({}, who.flags, e.type === 'cash_for_goods' ? { cashForPurchase: true } : {}), cashForPurchase: e.type === 'cash_for_goods' });
    }
    if (tx.every((x) => x.cashForPurchase)) tx.push(Object.assign({}, tx[0], { intent: 'credit', amount: 0, items: [], cashForPurchase: false, flags: Object.assign({}, tx[0].flags, { cashForPurchase: false, fullyPaidCash: true }) }));
    const base = { breakdown: null, mismatch: null, transactions: undefined, purchaseTotal: null, confidence: 0.8 };
    if (tx.length === 1) return Object.assign({}, r, base, tx[0], { flags: Object.assign({}, tx[0].flags), confidence: 0.8 });
    const first = tx[0];
    const sameCustomer = tx.every((x) => (x.customer && first.customer && x.customer.id === first.customer.id) || (x.newName && x.newName === first.newName));
    return Object.assign({}, r, base, {
      intent: 'multi', transactions: tx, sameCustomer,
      purchaseTotal: tx.some((x) => x.cashForPurchase) ? tx.reduce((a, x) => a + (x.amount || 0), 0) : null,
      customer: sameCustomer ? first.customer : null, newName: sameCustomer ? first.newName : null, candidates: first.candidates, amount: null,
      flags: { multi: true, newCustomer: tx.some((x) => x.flags.newCustomer), ambiguous: tx.some((x) => x.flags.ambiguous) },
      confidence: 0.75
    });
  }

  function mergeLlm(r, llm) {
    if (!llm || !llm.intent || llm.intent === 'unknown') return r;
    const out = Object.assign({}, r, { intent: llm.intent });
    if (llm.amount != null && !isNaN(llm.amount)) out.amount = Number(llm.amount);
    if (Array.isArray(llm.items) && llm.items.length) out.items = llm.items;
    if (llm.phone) { const v = P.validatePhone(llm.phone); out.phoneCheck = v; out.phone = v.ok ? v.phone : null; }
    if (llm.customer_name && !r.customer) {
      const m = P.matchCustomer(String(llm.customer_name).split(/\s+/), customers());
      if (m.best) { out.customer = { id: m.best.customer.id, name: m.best.customer.display_name, score: m.best.score }; out.flags = Object.assign({}, r.flags, { newCustomer: false, ambiguous: false }); out.newName = null; }
      else if (m.ambiguous) { out.candidates = m.candidates.map((s) => ({ id: s.customer.id, name: s.customer.display_name })); out.flags = Object.assign({}, r.flags, { ambiguous: true }); }
      else { out.newName = llm.customer_name; out.flags = Object.assign({}, r.flags, { newCustomer: true }); }
    }
    out.confidence = Math.min(0.8, Math.max(r.confidence, 0.6));   // AI help still needs a "haan"
    return out;
  }

  async function uploadAudio(blob) {
    try {
      const res = await fetch('/api/audio', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
      if (!res.ok) return null;
      return (await res.json()).audio_id;
    } catch (e) { return null; }
  }

  async function runIntent(r) {
    const st = app.state;
    if (r.flags && r.flags.notEntry && !['credit', 'payment', 'multi'].includes(r.intent)) return showNotEntry(r);
    // Defence in depth: a money result that still carries a "not an entry" flag must never auto-save.
    if (r.flags && r.flags.notEntry) r.confidence = Math.min(r.confidence || 0, 0.6);
    switch (r.intent) {
      case 'multi':
        app.failures = 0;
        return startMulti(r);
      case 'credit':
      case 'payment':
        app.failures = 0;
        if (r.flags.ambiguous) return showChooseCard(r);
        if (r.flags.newCustomer) return startMulti(asMulti(r));   // (a near match was already asked above)
        if (!r.customer) { app.ctx = { type: 'entry', data: r }; return showAsk(t('ask_customer')); }
        if (r.flags.fullPayment) {
          const c = customerById(r.customer.id);
          if (!c || c.balance <= 0) return showInfo(t('no_due', { name: nameOf(c) }));
          r.amount = c.balance;
        }
        return showEntryCard(r);
      case 'balance_query': {
        const c = r.customer && customerById(r.customer.id);
        if (!c) return r.flags.ambiguous ? showChooseCard(Object.assign(r, { intent: 'balance_query' })) : sayAndShowError(t('ask_customer'));
        return showBalance(c);
      }
      case 'reminder': {
        const c = r.customer && customerById(r.customer.id);
        if (!c) return r.flags.ambiguous ? showChooseCard(Object.assign(r, { intent: 'reminder' })) : sayAndShowError(t('ask_customer'));
        return sendReminder(c, r.reminderLanguage);
      }
      case 'add_phone': {
        if (r.flags.newCustomer && r.newName) {
          const c = await createCustomer(r.newName);
          return startPhoneCapture(c, r.phone);
        }
        const c = r.customer && customerById(r.customer.id);
        if (!c) return r.flags.ambiguous ? showChooseCard(Object.assign(r, { intent: 'add_phone' })) : sayAndShowError(t('ask_customer'));
        return startPhoneCapture(c, r.phone, r.phoneCheck);
      }
      case 'today_total':
        return showInfo(t('today_is', { credit: rupees(st.today.credit), paid: rupees(st.today.payment) }));
      case 'top_dues': {
        const top = st.customers.filter((c) => c.balance > 0).slice(0, 3).map((c) => c.display_name + ' ' + rupees(c.balance)).join(', ');
        return showInfo(t('top_is', { list: top || '—' }));
      }
      case 'summary': {
        const top = st.customers.filter((c) => c.balance > 0).slice(0, 3).map((c) => c.display_name + ' ' + rupees(c.balance)).join(', ');
        return showInfo(t('summary_is', { count: st.today.count, credit: rupees(st.today.credit), paid: rupees(st.today.payment), due: rupees(st.total_due) }) + (top ? ' ' + t('top_is', { list: top }) : ''));
      }
      case 'undo': {
        const last = st.entries[0];
        if (!last) return showInfo(t('nothing_undo'));
        app.ctx = { type: 'undo', entry: last };
        const c = customerById(last.customer_id);
        const msg = t('undo_q', { name: nameOf(c), amount: rupees(last.amount) });
        renderStage(`<div class="card warn"><div class="kicker">↩︎</div><div class="msg">${esc(msg)}</div>
          <div class="actions"><button class="btn yes" data-act="confirm">${t('yes')}</button><button class="btn no" data-act="cancel">${t('no')}</button></div></div>`);
        await speak(msg); return autoListen();
      }
      case 'command':
        return runCommand(r.command);
      case 'question':
        if (await askKhata(r.text) !== null) return;
        // fall through when the AI could not answer
      default:
        if (r.intent !== 'question' && app.config.llm && r.text && P.tokenize(r.text).length >= 3 && (await askKhata(r.text)) !== null) return;
        app.failures++;
        return sayAndShowError(app.failures >= 2 ? t('not_understood') : t('not_clear'), app.failures >= 2);
    }
  }

  // ---------------------------------------------------------------------------
  // Cards
  // ---------------------------------------------------------------------------
  function itemsText(items) {
    return (items || []).filter((i) => i.name || i.unit).map((i) => [i.qty, i.unit, i.name].filter((x) => x !== '' && x != null).join(' ')).join(', ');
  }

  async function showEntryCard(r, opts) {
    opts = opts || {};
    const c = customerById(r.customer.id);
    app.ctx = { type: 'entry', data: r };
    if (r.amount == null) {
      renderStage(entryCardHtml(r, c, null));
      await speak(nameOf(c) + '. ' + t('ask_amount'));
      return autoListen();
    }
    // sanity check: much bigger than this customer's usual credit
    const unusual = r.intent === 'credit' && c && c.credit_count >= 3 && r.amount > 5 * Math.max(c.avg_credit, 50);
    const auto = !unusual && !opts.picked && r.confidence >= 0.85;
    let line = t(r.intent === 'payment' ? 'readback_payment' : 'readback_credit', { name: nameOf(c), amount: spokenAmount(r.amount) });
    if (unusual) line = t('big_amount', { name: nameOf(c), digits: P.speakDigits(String(Math.round(r.amount)), uiLang()) });
    renderStage(entryCardHtml(r, c, unusual ? line : null, auto));
    await speak(line);
    if (app.ctx && app.ctx.data === r) {
      if (auto) startCountdown(4000);
      autoListen();
    }
  }

  function balanceLine(before, amount, intent) {
    if (amount == null) return '';
    const after = intent === 'payment' ? before - amount : before + amount;
    const fmt = (v) => (v < 0 ? `${t('advance')} ${rupees(-v)}` : rupees(v));
    return `<div class="balance-line"><div><span>${t('before')}</span><b>${fmt(before)}</b></div><div class="arrow">→</div><div><span>${t('after')}</span><b class="${after > before ? 'up' : 'down'}">${fmt(after)}</b></div></div>`;
  }
  function entryCardHtml(r, c, alert, auto) {
    const kind = r.intent === 'payment' ? 'payment' : 'credit';
    const before = c ? c.balance : 0;
    return `<div class="card entry ${kind}">
      <div class="tag ${kind}">${kind === 'payment' ? '📗 ' + t('payment_tag') : '📕 ' + t('credit_tag')}</div>
      <div class="who">${esc(nameOf(c))}</div>
      ${r.breakdown && r.breakdown.length > 1 ? `<div class="items">${esc(r.breakdown.join(' + '))} =</div>` : ''}
      <div class="amount">${r.amount == null ? '₹ ?' : rupees(r.amount)}</div>
      ${r.flags && r.flags.fullPayment ? `<div class="items">${t('full_pay')}</div>` : ''}
      ${itemsText(r.items) ? `<div class="items">🛒 ${esc(itemsText(r.items))}</div>` : ''}
      ${balanceLine(before, r.amount, r.intent)}
      ${alert ? `<div class="alert">⚠️ ${esc(alert)}</div>` : ''}
      ${r.text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(r.text)}”</div>` : ''}
      ${r.aiNote ? `<div class="ai-note ${r.aiNote}">${t(r.aiNote === 'fixed' ? 'ai_fixed' : r.aiNote === 'unsure' ? 'ai_unsure' : 'ai_agree').replace('Sarvam AI', app.config.ai === 'sarvam' ? 'Sarvam AI' : 'AI')}</div>` : ''}
      ${auto ? `<div class="countdown"><div id="cdbar"></div></div><div class="countdown-label" id="cdlabel"></div>` : ''}
      <div class="actions two">
        <button class="btn yes" data-act="confirm" ${r.amount == null ? 'disabled' : ''}>${t('right')}</button>
        <button class="btn no" data-act="cancel">${t('wrong')}</button>
      </div>
      <button class="btn link" data-act="keypad-amount">${t('change_amt')}</button></div>`;
  }

  async function showChooseCard(r, link) {
    app.ctx = { type: 'choose', candidates: r.candidates, base: r, multi: link && link.multi, tx: link && link.tx };
    const names = r.candidates.map((c) => (c.isNew ? t('new_tag') + ' ' + c.name : c.name));
    const q = t('which', { a: names[0], b: names.slice(1).join(uiLang() === 'en' ? ' or ' : ' ya ') || '' });
    renderStage(`<div class="card warn"><div class="kicker">${t('which_title')}</div><div class="msg">${esc(q)}</div>
      ${r.amount != null ? `<div class="amount" style="font-size:32px">${rupees(r.amount)}</div>` : ''}
      <div class="actions">${r.candidates.map((c) => `<button class="btn ${c.isNew ? 'ghost' : 'primary'}" data-act="pick" data-id="${esc(c.id)}">${c.isNew ? '✨ ' + t('new_tag') + ': ' : ''}${esc(c.name)}</button>`).join('')}
      <button class="btn ghost" data-act="cancel">${t('no')}</button></div></div>`);
    await speak(q); autoListen();
  }

  // ---------------------------------------------------------------------------
  // One or more transactions shown together (two in one sentence, or a new customer)
  // ---------------------------------------------------------------------------
  function asMulti(r) {
    return Object.assign({}, r, { intent: 'multi', sameCustomer: true, transactions: [{ intent: r.intent, amount: r.amount, items: r.items, breakdown: r.breakdown, customer: r.customer, newName: r.newName, candidates: r.candidates, flags: r.flags }] });
  }
  const txKey = (tx) => (tx.customer ? 'id:' + tx.customer.id : 'new:' + tx.newName);
  function nameFromSpeech(text) {
    // "naam Vansh Rastogi hai" / "नाम वंश रस्तोगी है"
    const m = String(text).match(/(?:^|\s)(?:naam|name|नाम)\s+(?:hai\s+|है\s+)?(.+?)(?:\s+(?:hai|he|है))?[\s।.!]*$/i);
    return m && m[1].trim().length >= 2 ? m[1].trim().replace(/[।.!]+$/, '') : null;
  }
  async function startMulti(r) {
    // ask "which Sharma?" for any line that needs it, one at a time
    const pending = r.transactions.find((tx) => tx.flags && tx.flags.ambiguous && !tx.customer);
    if (pending) return showChooseCard(Object.assign({}, pending, { amount: pending.amount, intent: pending.intent }), { multi: r, tx: pending });
    // "poora hisaab clear": pay what is owed at that point
    const running = {};
    for (const tx of r.transactions) {
      const k = txKey(tx);
      if (running[k] == null) running[k] = tx.customer ? (customerById(tx.customer.id) || { balance: 0 }).balance : 0;
      if (tx.flags && tx.flags.fullPayment && tx.amount == null) tx.amount = Math.max(0, running[k]);
      running[k] += tx.intent === 'payment' ? -(tx.amount || 0) : (tx.amount || 0);
    }
    return showMultiCard(r);
  }
  function multiGroups(r) {
    const groups = [];
    r.transactions.forEach((tx, i) => {
      const k = txKey(tx);
      let g = groups.find((x) => x.key === k);
      if (!g) {
        const c = tx.customer ? customerById(tx.customer.id) : null;
        g = { key: k, name: c ? c.display_name : tx.newName, isNew: !c, before: c ? c.balance : 0, rows: [] };
        groups.push(g);
      }
      g.rows.push(Object.assign({ i }, tx));
    });
    // a payment can be switched to "cash for today's goods" when the same person also took udhaar here
    for (const g of groups) { const hasCredit = g.rows.some((x) => x.intent === 'credit' && !x.cashForPurchase); g.rows.forEach((x) => { x.canFlip = hasCredit && x.intent === 'payment' && !x.cashForPurchase; }); }
    for (const g of groups) g.after = g.rows.reduce((b, tx) => b + (tx.cashForPurchase ? 0 : tx.intent === 'payment' ? -(tx.amount || 0) : (tx.amount || 0)), g.before);
    return groups;
  }
  function txRowHtml(tx) {
    if (tx.cashForPurchase) {
      return `<div class="tx-row cash"><div class="tag cash">💵 ${t('cash_tag')}</div>
        <div class="tx-amt">${rupees(tx.amount || 0)}</div>
        <button class="tx-edit" data-act="edit-tx" data-i="${tx.i}" aria-label="${t('change_amt')}">✎</button>
        <div class="tx-items">${t('cash_note')}</div>
        <button class="btn link flip" data-act="flip-cash" data-i="${tx.i}">${t('flip_to_old')}</button></div>`;
    }
    if (tx.flags && tx.flags.fullyPaidCash) return `<div class="tx-row cash"><div class="tag payment">✅ ${t('all_cash')}</div></div>`;
    const pay = tx.intent === 'payment';
    const extra = tx.breakdown && tx.breakdown.length > 1 ? tx.breakdown.join(' + ') + ' = ' : '';
    const sub = tx.flags && tx.flags.implied ? t('implied') : tx.flags && tx.flags.extraOverPurchase ? t('old_due') : '';
    return `<div class="tx-row ${pay ? 'payment' : 'credit'}">
      <div class="tag ${pay ? 'payment' : 'credit'}">${pay ? '📗 ' + t('payment_tag') : '📕 ' + t('credit_tag')}${tx.flags && tx.flags.fullPayment ? ' · ' + t('full_pay') : ''}</div>
      <div class="tx-amt">${extra ? `<small>${esc(extra)}</small>` : ''}${tx.amount == null ? '₹ ?' : rupees(tx.amount)}</div>
      <button class="tx-edit" data-act="edit-tx" data-i="${tx.i}" aria-label="${t('change_amt')}">✎</button>
      ${sub ? `<div class="tx-items">${esc(sub)}</div>` : ''}
      ${itemsText(tx.items) ? `<div class="tx-items">🛒 ${esc(itemsText(tx.items))}</div>` : ''}
      ${pay && tx.canFlip ? `<button class="btn link flip" data-act="flip-cash" data-i="${tx.i}">${t('flip_to_cash')}</button>` : ''}
    </div>`;
  }
  function purchaseLine(g, r) {
    const cash = g.rows.find((x) => x.cashForPurchase), cr = g.rows.find((x) => x.intent === 'credit');
    if (!cash || !cr) return '';
    const total = (r && r.purchaseTotal) || (cash.amount || 0) + (cr.amount || 0);
    const items = g.rows.map((x) => itemsText(x.items)).filter(Boolean).join(', ');
    return `<div class="purchase">🛒 ${items ? esc(items) + ' · ' : ''}${t('purchase_line', { total: rupees(total), cash: rupees(cash.amount || 0), credit: rupees(cr.amount || 0) })}</div>`;
  }
  function multiReadback(r) {
    const parts = multiGroups(r).map((g) => g.name + ': ' + (r.purchaseTotal ? t('multi_saman', { amount: spokenAmount(r.purchaseTotal) }) + ', ' : '') + g.rows.map((tx) => tx.flags && tx.flags.fullyPaidCash ? t('all_cash') : t(tx.cashForPurchase ? 'multi_cash' : tx.intent === 'payment' ? 'multi_mile' : 'multi_udhaar', { amount: spokenAmount(tx.amount || 0) })).join(', ') + '. ' + t('multi_now', { balance: spokenAmount(Math.max(0, g.after)) }) + '.');
    return parts.join(' ') + (uiLang() === 'en' ? ' Correct?' : ' Theek?');
  }
  async function showMultiCard(r) {
    app.ctx = { type: 'multi', data: r };
    const groups = multiGroups(r);
    const missing = r.transactions.some((tx) => tx.amount == null);
    renderStage(`<div class="card entry ${groups.length === 1 && groups[0].rows.every((x) => x.intent === 'payment' && !x.cashForPurchase) ? 'payment' : 'credit'}">
      ${groups.map((g) => `<div class="tx-group">
        ${g.isNew ? `<div class="tag new">✨ ${t('new_tag')}</div>` : ''}
        <div class="who-row"><div class="who">${esc(g.name)}</div>${g.isNew ? `<button class="btn link inline" data-act="edit-name" data-name="${esc(g.name)}">${t('edit_name')}</button>` : ''}</div>
        ${purchaseLine(g, r)}${g.rows.map(txRowHtml).join('')}
        ${balanceLineRaw(g.before, g.after)}
      </div>`).join('')}
      ${r.mismatch ? `<div class="alert">⚠️ ${esc(t('mismatch', { total: rupees(r.mismatch.total), paid: rupees(r.mismatch.paid), credit: rupees(r.mismatch.credit) }))}</div>` : ''}
      ${r.text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(r.text)}”</div>` : ''}
      ${r.aiNote ? `<div class="ai-note ${r.aiNote}">${t(r.aiNote === 'fixed' ? 'ai_fixed' : r.aiNote === 'unsure' ? 'ai_unsure' : 'ai_agree').replace('Sarvam AI', app.config.ai === 'sarvam' ? 'Sarvam AI' : 'AI')}</div>` : ''}
      <div class="actions two">
        <button class="btn yes" data-act="confirm" ${missing ? 'disabled' : ''}>${t('right')}</button>
        <button class="btn no" data-act="cancel">${t('wrong')}</button>
      </div></div>`);
    if (missing) { await speak(t('ask_amount')); return; }
    await speak(multiReadback(r));
    if (app.ctx && app.ctx.data === r) autoListen();
  }
  function balanceLineRaw(before, after) {
    const fmt = (v) => (v < 0 ? `${t('advance')} ${rupees(-v)}` : rupees(v));
    return `<div class="balance-line"><div><span>${t('before')}</span><b>${fmt(before)}</b></div><div class="arrow">→</div><div><span>${t('after')}</span><b class="${after > before ? 'up' : 'down'}">${fmt(after)}</b></div></div>`;
  }
  async function renameNew(newName, oldName) {
    const r = app.ctx && app.ctx.data;
    if (!r || !r.transactions) return;
    const target = oldName || (r.transactions.find((tx) => !tx.customer) || {}).newName;
    for (const tx of r.transactions) if (!tx.customer && tx.newName === target) tx.newName = newName;
    return showMultiCard(r);
  }
  async function saveMulti(r) {
    const made = {};
    const ids = [];
    app.ctx = null;
    const audioId = r.audioPromise ? await Promise.race([r.audioPromise, new Promise((res) => setTimeout(() => res(null), 2500))]) : null;
    try {
      const cashTx = r.transactions.find((x) => x.cashForPurchase);
      for (const tx of r.transactions) {
        if (tx.amount == null || tx.amount <= 0 || tx.cashForPurchase) continue;
        const note = cashTx && tx.intent === 'credit' ? t('purchase_line', { total: rupees(r.purchaseTotal || (cashTx.amount || 0) + tx.amount), cash: rupees(cashTx.amount || 0), credit: rupees(tx.amount) }) : '';
        let cid = tx.customer && tx.customer.id;
        if (!cid) {
          if (!made[tx.newName]) made[tx.newName] = await createCustomer(tx.newName);
          cid = made[tx.newName].id;
        }
        const res = await post('/api/entries', {
          client_id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), customer_id: cid, intent: tx.intent,
          amount: tx.amount, items: (tx.items && tx.items.length ? tx.items : (cashTx && cashTx.items) || []), note, transcript: r.text || '', confidence: r.confidence, audio_id: audioId, created_at: new Date().toISOString()
        });
        ids.push(res.entry.id);
        app.state = res.state;
      }
    } catch (e) { toast(String(e.message || e)); }
    render();
    const touched = Array.from(new Set(r.transactions.map((tx) => tx.customer ? tx.customer.id : (made[tx.newName] || {}).id))).map(customerById).filter(Boolean);
    const firstNew = Object.values(made)[0];
    renderStage(`<div class="card saved"><div class="saved-row"><div class="tick">✓</div><div><div class="msg">${esc(t('saved'))}</div>
      ${touched.map((c) => `<div class="sub">${esc(c.display_name)} · ${t('after')} <b>${rupees(Math.max(0, c.balance))}</b>${c.balance < 0 ? ' (' + t('advance') + ' ' + rupees(-c.balance) + ')' : ''}</div>`).join('')}</div></div>
      <div class="actions two">${firstNew ? `<button class="btn primary small" data-act="link-phone" data-id="${firstNew.id}">${t('add_phone_btn')}</button>` : ''}
      <button class="btn ghost small" data-act="undo-entry" data-entry="${ids.join(',')}">${t('undo_btn')}</button></div></div>`);
    speak(touched.map((c) => t('saved_bal', { name: c.display_name, balance: spokenAmount(Math.max(0, c.balance)) })).join(' '));
  }
  async function pickCustomer(pick) {
    const ctx = app.ctx;
    const chosen = { id: pick.id, name: pick.name, score: 1 };
    if (ctx.multi) {
      const ids = (ctx.tx.candidates || []).map((x) => x.id).join();
      for (const tx of ctx.multi.transactions) if (!tx.customer && tx.flags && tx.flags.ambiguous && (tx.candidates || []).map((x) => x.id).join() === ids) {
        if (pick.id === '__new__') { tx.newName = pick.name; tx.flags = Object.assign({}, tx.flags, { ambiguous: false, newCustomer: true }); }
        else { tx.customer = chosen; tx.flags = Object.assign({}, tx.flags, { ambiguous: false }); }
      }
      return startMulti(ctx.multi);
    }
    const r = ctx.base;
    if (pick.id === '__new__') {                 // "naya grahak": keep the spoken name as a new customer
      r.customer = null; r.newName = pick.name; r.flags = Object.assign({}, r.flags, { ambiguous: false, newCustomer: true });
      return startMulti(asMulti(r));
    }
    r.customer = chosen; r.flags.ambiguous = false;
    if (r.intent === 'balance_query') return showBalance(customerById(pick.id));
    if (r.intent === 'reminder') return sendReminder(customerById(pick.id), r.reminderLanguage);
    if (r.intent === 'add_phone') return startPhoneCapture(customerById(pick.id), r.phone);
    if (r.flags.fullPayment) { const c = customerById(pick.id); r.amount = c ? Math.max(0, c.balance) : null; }
    return showEntryCard(r, { picked: true });
  }

  async function showNewCustomerCard(r) {
    return startMulti(asMulti(r));
  }
  async function showNewCustomerCardOld(r) {
    app.ctx = { type: 'newcust', data: r };
    const q = t('new_customer', { name: r.newName });
    renderStage(`<div class="card warn"><div class="kicker">✨ ${t('new_customer_title')}</div>
      <div class="who">${esc(r.newName)}</div>${r.amount != null ? `<div class="tag ${r.intent === 'payment' ? 'payment' : 'credit'}" style="margin-top:8px">${r.intent === 'payment' ? '📗 ' + t('payment_tag') : '📕 ' + t('credit_tag')}</div><div class="amount" style="font-size:40px">${rupees(r.amount)}</div>` : ''}
      ${r.text ? `<div class="heard">${t('heard')}: “${esc(r.text)}”</div>` : ''}
      <div class="actions"><button class="btn yes" data-act="confirm">${t('yes')}</button><button class="btn no" data-act="cancel">${t('no')}</button></div></div>`);
    await speak(q); autoListen();
  }

  async function showAsk(q) {
    renderStage(`<div class="card warn"><div class="msg">${esc(q)}</div><div class="actions"><button class="btn ghost" data-act="cancel">${t('no')}</button></div></div>`);
    await speak(q); autoListen();
  }

  // Money was said but nothing was given or taken ("500 nahi diye", "kal denge", "tel 160 ka hai"):
  // say so plainly and save nothing (invariants 2 and 4). The amount shown is the one the parser heard.
  async function showNotEntry(r) {
    app.ctx = null; app.failures = 0;
    const why = t('ne_' + r.flags.notEntry) !== 'ne_' + r.flags.notEntry ? t('ne_' + r.flags.notEntry) : t('ne_other');
    const said = String(r.text || '').trim();
    const msg = t('not_entry', { text: said });
    const heard = r.spokenAmount != null ? `<div class="sub">${esc(t('heard_amount', { amount: rupees(r.spokenAmount) }))}</div>` : '';
    renderStage(`<div class="card not-entry"><div class="kicker">✋</div><div class="msg">${esc(msg)}</div><div class="msg small">${esc(why)}</div>${heard}</div>`);
    await speak(t('not_entry', { text: said }) + ' ' + why);
  }

  async function showInfo(msg, extraHtml) {
    app.ctx = null;
    renderStage(`<div class="card"><div class="msg">${esc(msg)}</div>${extraHtml || ''}</div>`);
    await speak(msg);
  }

  async function showBalance(c) {
    const msg = c.balance > 0 ? t('balance_is', { name: c.display_name, balance: spokenAmount(c.balance) }) : t('balance_clear', { name: c.display_name });
    app.ctx = null;
    renderStage(`<div class="card ${c.balance > 0 ? 'credit' : 'payment'}"><div class="who">${esc(c.display_name)}</div>
      <div class="amount">${rupees(c.balance)}</div>${c.overdue ? `<span class="badge red">${c.due_days} ${t('days')}</span>` : ''}
      <div class="actions"><button class="btn primary" data-act="remind" data-id="${c.id}">${t('remind')}</button>
      <button class="btn ghost" data-act="open-customer" data-id="${c.id}">${t('history')}</button></div></div>`);
    await speak(msg);
  }

  async function sayAndShowError(msg, showType) {
    renderStage(`<div class="card warn"><div class="msg">🙏 ${esc(msg)}</div></div>`);
    if (showType) { const inp = $('#typeInput'); if (inp) inp.focus(); }
    await speak(msg);
  }

  // ---------------------------------------------------------------------------
  // Confirm / cancel / correct
  // ---------------------------------------------------------------------------
  async function confirmCtx() {
    stopCountdown(); cancelAutoListen();
    const ctx = app.ctx;
    if (!ctx) return;
    if (ctx.type === 'command') return ctx.run();
    if (ctx.type === 'entry') return saveEntry(ctx.data);
    if (ctx.type === 'multi') return saveMulti(ctx.data);
    if (ctx.type === 'newcust') {
      const r = ctx.data;
      const c = await createCustomer(r.newName);
      r.customer = { id: c.id, name: c.display_name, score: 1 };
      app.ctx = null;
      if (r.amount != null) await saveEntry(r, { silent: true });
      return askLinkPhone(c);
    }
    if (ctx.type === 'undo') {
      await api('/api/entries/' + ctx.entry.id, { method: 'DELETE' });
      app.ctx = null; await refresh(); return showInfo(t('undone'));
    }
    if (ctx.type === 'choose') return;
    if (ctx.type === 'dup') return mergeDuplicate();
  }
  async function cancelCtx() {
    stopCountdown(); cancelAutoListen();
    app.ctx = null;
    renderStage(hintHtml());
    await speak(t('cancelled'));
  }
  async function applyCorrection(corr) {
    const ctx = app.ctx;
    const r = ctx.data;
    if (corr.amount != null) r.amount = corr.amount;
    if (corr.customer) { r.customer = Object.assign({ score: 1 }, corr.customer); r.flags.newCustomer = false; r.newName = null; }
    if (corr.candidates) { r.candidates = corr.candidates; r.flags.ambiguous = true; return showChooseCard(r); }
    if (corr.newName) { r.newName = corr.newName; r.customer = null; r.flags.newCustomer = true; return showNewCustomerCard(r); }
    if (!r.customer && r.newName) return showNewCustomerCard(r);
    return showEntryCard(r, { picked: true });
  }

  async function createCustomer(name, extra) {
    const res = await post('/api/customers', Object.assign({ display_name: name, english_name: P.transliterate(name) }, extra || {}));
    app.state = res.state;
    return res.customer;
  }

  async function saveEntry(r, opts) {
    opts = opts || {};
    const audioId = r.audioPromise ? await Promise.race([r.audioPromise, new Promise((res) => setTimeout(() => res(null), 2500))]) : null;
    const payload = {
      client_id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      customer_id: r.customer.id, intent: r.intent, amount: r.amount, items: r.items || [],
      transcript: r.text || '', confidence: r.confidence, audio_id: audioId, created_at: new Date().toISOString()
    };
    app.ctx = null;
    try {
      const res = await post('/api/entries', payload);
      app.state = res.state;
      render();
      const c = res.customer;
      const msg = t('saved_bal', { name: c.display_name, balance: spokenAmount(Math.max(0, c.balance)) });
      if (!opts.silent) {
        const receiptBtn = c.receipts_on && c.phone ? `<button class="btn small primary" data-act="receipt" data-id="${c.id}" data-entry="${res.entry.id}">📲 Receipt</button>` : '';
        renderStage(`<div class="card saved"><div class="saved-row"><div class="tick">✓</div><div><div class="msg">${esc(t('saved'))} — ${esc(c.display_name)}</div>
          <div class="sub">${res.entry.intent === 'payment' ? t('payment_tag') : t('credit_tag')} ${rupees(res.entry.amount)} · ${t('after')} <b>${rupees(Math.max(0, c.balance))}</b></div></div></div>
          <div class="actions two">${receiptBtn}<button class="btn ghost small" data-act="undo-entry" data-entry="${res.entry.id}">${t('undo_btn')}</button></div></div>`);
        speak(msg);
        const v = stageVersion;
        setTimeout(() => { if (!app.ctx && stageVersion === v) renderStage(hintHtml()); }, 6000);
      }
    } catch (e) {
      if (!retryable(e)) { toast(String(e.message)); return; }
      // network down or server/database down: keep it on the phone, send later with the same client_id
      app.queue.push(payload); saveQueue();
      if (!e.status) app.offline = true;
      const note = e.status ? t('server_saved') : t('offline_saved');
      renderStage(`<div class="card warn queued-note"><div class="msg">📶 ${esc(note)}</div></div>`);
      renderOfflineBar();
      speak(note);
    }
  }

  // 4-second rush-hour auto save
  function startCountdown(ms) {
    stopCountdown();
    const bar = $('#cdbar'), label = $('#cdlabel');
    if (!bar) return;
    const end = Date.now() + ms;
    bar.style.transitionDuration = '0ms'; bar.style.width = '100%';
    requestAnimationFrame(() => { bar.style.transitionDuration = ms + 'ms'; bar.style.width = '0%'; });
    const tick = () => { if (label) label.textContent = Math.max(0, Math.ceil((end - Date.now()) / 1000)) + ' ' + t('saving_in'); };
    tick();
    app.countdown = { iv: setInterval(tick, 250), to: setTimeout(() => { stopCountdown(); cancelAutoListen(); confirmCtx(); }, ms) };
  }
  function stopCountdown() {
    if (!app.countdown) return;
    clearInterval(app.countdown.iv); clearTimeout(app.countdown.to); app.countdown = null;
    const bar = $('#cdbar'); if (bar) { bar.parentElement.remove(); }
    const label = $('#cdlabel'); if (label) label.remove();
  }

  // ---------------------------------------------------------------------------
  // Phone numbers: contacts, voice (two halves), keypad, duplicates
  // ---------------------------------------------------------------------------
  const hasContactPicker = () => 'contacts' in navigator && 'select' in navigator.contacts;

  async function askLinkPhone(c) {
    app.ctx = { type: 'link', customer: c };
    const msg = t('link_phone', { name: c.display_name });
    renderStage(`<div class="card warn"><div class="kicker">📱 ${t('link_title')}</div><div class="msg">${esc(msg)}</div>
      <div class="actions">
        ${hasContactPicker() ? `<button class="btn primary" data-act="contact" data-id="${c.id}">${t('from_contact')}</button>` : ''}
        <button class="btn primary" data-act="speak-number" data-id="${c.id}">${t('speak_number')}</button>
        <button class="btn ghost" data-act="keypad-phone" data-id="${c.id}">${t('type_number')}</button>
        <button class="btn ghost" data-act="later">${t('later')}</button>
      </div></div>`);
    await speak(msg);
  }

  async function pickContact(c) {
    try {
      const [contact] = await navigator.contacts.select(['name', 'tel'], { multiple: false });
      if (!contact || !contact.tel || !contact.tel.length) return;
      const v = P.validatePhone(contact.tel[0]);
      if (!v.ok) return startPhoneCapture(c, null, v);
      if (contact.name && contact.name[0] && P.canonical(contact.name[0]) !== P.canonical(c.display_name)) {
        await post('/api/customers/' + c.id, { add_alias: contact.name[0] }, 'PATCH').catch(() => {});
      }
      return savePhone(c, v.phone, 'contact');
    } catch (e) { /* user closed the picker */ }
  }

  async function startPhoneCapture(c, digits, check, selfSpeak) {
    app.ctx = { type: 'phone', customer: c, phone: null, failures: 0, selfSpeak: !!selfSpeak, half: null };
    if (digits) return showPhoneCheck(digits);
    if (check && !check.ok && check.error !== 'none') { app.ctx.failures = 1; return phoneProblem(check); }
    const msg = selfSpeak ? t('customer_speaks_msg') : t('say_number', { name: c.display_name });
    renderPhoneCard('', msg);
    await speak(msg);
    autoListen();
  }

  function renderPhoneCard(digits, msg, ok) {
    const d = digits || '';
    const shown = d.length === 10 ? `${d.slice(0, 5)}<span class="sep">·</span>${d.slice(5)}` : (d || '— — — — —');
    renderStage(`<div class="card ${ok ? 'payment' : 'warn'}"><div class="kicker">📱 ${esc(app.ctx.customer.display_name)}</div>
      <div class="big-digits">${shown}</div><div class="msg">${esc(msg)}</div>
      <div class="actions">
        ${ok ? `<button class="btn yes" data-act="confirm">${t('yes')}</button>
        <button class="btn ghost small" data-act="half" data-half="first">${t('first_wrong')}</button>
        <button class="btn ghost small" data-act="half" data-half="second">${t('second_wrong')}</button>` : ''}
        <button class="btn ghost small" data-act="self-speak">${t('customer_speaks')}</button>
        <button class="btn ghost small" data-act="keypad-phone" data-id="${app.ctx.customer.id}">${t('type_number')}</button>
        <button class="btn no small" data-act="cancel">${t('no')}</button>
      </div></div>`);
  }

  async function showPhoneCheck(digits) {
    const v = P.validatePhone(digits);
    if (!v.ok) { app.ctx.failures++; return phoneProblem(v); }
    app.ctx.phone = v.phone;
    app.ctx.half = null;
    renderPhoneCard(v.phone, uiLang() === 'en' ? 'Is this number correct?' : 'Number sahi hai?', true);
    // read back in two halves, digit by digit
    await speak(P.speakDigits(v.first, uiLang()) + '. ' + P.speakDigits(v.second, uiLang()) + '. ' + (uiLang() === 'en' ? 'Correct?' : 'Sahi?'));
    autoListen();
  }

  async function phoneProblem(v) {
    const ctx = app.ctx;
    if (ctx.failures >= 2) {      // two tries failed: keypad with what we heard
      renderPhoneCard(v.phone, v.message);
      return openKeypad('phone', v.phone || '', (val) => savePhoneFromKeypad(ctx.customer, val));
    }
    renderPhoneCard(v.phone, v.message);
    await speak(v.message);
    autoListen();
  }

  async function phoneUtterance(text) {
    const ctx = app.ctx;
    const r = P.parse(text, { customers: customers() });
    if (ctx.phone && r.isConfirm && !r.isDeny) return savePhone(ctx.customer, ctx.phone, ctx.selfSpeak ? 'voice-customer' : 'voice');
    // "pehla hissa 98756" or answer after tapping a half button
    if (ctx.phone) {
      const half = P.parseHalfCorrection(text, ctx.phone);
      if (half) return showPhoneCheck(half.phone);
      if (ctx.half) {
        const five = P.extractPhoneDigits(text);
        if (five.length === 5) return showPhoneCheck(ctx.half === 'first' ? five + ctx.phone.slice(5) : ctx.phone.slice(0, 5) + five);
      }
    }
    const digits = P.extractPhoneDigits(text);
    if (digits.length >= 5) return showPhoneCheck(digits);
    if (r.isDeny) {
      if (ctx.phone) return askHalf(null);
      return cancelCtx();
    }
    ctx.failures++;
    return phoneProblem(P.validatePhone(digits));
  }

  async function askHalf(which) {
    const ctx = app.ctx;
    ctx.half = which || 'first';
    const msg = which ? t('say_half', { half: which === 'first' ? t('half_first') : t('half_second') }) : (uiLang() === 'en' ? 'Which half is wrong? Say: first half or last half, with the digits.' : 'Kaunsa hissa galat hai? Boliye: pehla hissa ya aakhri hissa, aur ank.');
    renderPhoneCard(ctx.phone, msg, true);
    await speak(msg);
    autoListen();
  }

  async function savePhone(c, phone, source, force) {
    try {
      const res = await post('/api/customers/' + c.id, { phone, phone_source: source, force: !!force }, 'PATCH');
      app.state = res.state;
      app.ctx = null;
      render();
      const msg = t('phone_saved', { name: c.display_name });
      renderStage(`<div class="card payment"><div class="msg">✅ ${esc(msg)}</div><div class="big-digits">${phone.slice(0, 5)}<span class="sep">·</span>${phone.slice(5)}</div>
        <div class="actions"><button class="btn primary" data-act="welcome" data-id="${c.id}">💬 ${t('welcome_wa')}</button></div></div>`);
      await speak(msg);
    } catch (e) {
      if (e.status === 409 && e.body && e.body.duplicate) {
        const other = e.body.duplicate;
        app.ctx = { type: 'dup', customer: c, other, phone, source };
        const msg = t('dup_phone', { other: other.name });
        renderStage(`<div class="card warn"><div class="kicker">⚠️</div><div class="msg">${esc(msg)}</div>
          <div class="actions"><button class="btn yes" data-act="confirm">${t('same_customer')}</button>
          <button class="btn ghost" data-act="dup-different">${t('different')}</button></div></div>`);
        await speak(msg); return autoListen();
      }
      toast(e.message);
    }
  }
  async function mergeDuplicate() {
    const ctx = app.ctx;
    const res = await post('/api/customers/' + ctx.other.id + '/merge', { from_id: ctx.customer.id });
    app.state = res.state; app.ctx = null; render();
    await showInfo(t('merged'));
  }
  function savePhoneFromKeypad(c, val) {
    const v = P.validatePhone(val);
    if (!v.ok) { toast(v.message); return false; }
    savePhone(c, v.phone, 'keypad');
    return true;
  }

  // ---------------------------------------------------------------------------
  // WhatsApp: reminders, receipts, welcome
  // ---------------------------------------------------------------------------
  function upiLink(amount) {
    const s = app.state.shop;
    if (!s.upi_id) return '';
    return `upi://pay?pa=${encodeURIComponent(s.upi_id)}&pn=${encodeURIComponent(s.name)}&am=${Math.max(0, Math.round(amount))}&cu=INR`;
  }
  const withJi = (n) => /(\bji|जी)\s*$/i.test(n) ? n : n + ' ji';
  function waLink(phone, text) { return 'https://wa.me/91' + phone + '?text=' + encodeURIComponent(text); }
  // A tap on a real link always opens WhatsApp; a tab opened by voice alone would be blocked by the browser.
  async function showWhatsApp(c, text, spoken, note) {
    app.ctx = null;
    renderStage(`<div class="card wa"><div class="kicker">💬 ${t('wa_title')} · ${esc(c.display_name)} · ${c.phone.slice(0, 5)} ${c.phone.slice(5)}</div>
      ${note ? `<div class="alert">🌐 ${esc(note)}</div>` : ''}
      <div class="wa-bubble">${esc(text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>')}</div>
      <a class="btn wa-btn" href="${esc(waLink(c.phone, text))}" target="_blank" rel="noopener" data-wa="1">${t('wa_send')}</a>
      <div class="note">${t('wa_hint')}</div></div>`);
    if (spoken) await speak(spoken);
  }
  function openWhatsApp(phone, text) { window.open(waLink(phone, text), '_blank', 'noopener'); }
  function recentCredits(c, n) {
    return app.state.entries.filter((e) => e.customer_id === c.id && e.intent === 'credit').slice(0, n);
  }
  // lang: the language the shopkeeper asked for ("English mein reminder bhejo"); we have message words
  // for Hindi/Hinglish and English only, otherwise the customer's usual language is used and we say so.
  async function sendReminder(c, lang) {
    if (!c.phone) { await speak(t('no_phone', { name: c.display_name })); return askLinkPhone(c); }
    const shop = app.state.shop;
    const usual = !!(c.language && !['hi', 'mr'].includes(c.language));
    const known = { hi: false, mr: false, en: true };
    const en = lang && lang in known ? known[lang] : usual;
    const langName = (code) => { const l = LANGS.find((x) => x.code === code); return l ? l.sub.split(' ')[0] : code; };
    const fallbackNote = lang && !(lang in known) ? t('remind_lang_fallback', { lang: langName(lang), used: langName(en ? 'en' : 'hi') }) : '';
    const fmt = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const recent = app.state.entries.filter((e) => e.customer_id === c.id).slice(0, 4);
    const lines = recent.map((e) => `• ${fmt(e.created_at)}: ${e.intent === 'payment' ? (en ? 'paid' : 'jama') : (en ? 'credit' : 'udhaar')} ${rupees(e.amount)}${itemsText(e.items) ? ' (' + itemsText(e.items) + ')' : ''}`).join('\n');
    const upiId = shop.upi_id;
    if (c.balance <= 0) return showInfo(t('balance_clear', { name: c.display_name }));
    const text = en
      ? `Hello ${c.display_name} 🙏\nThis is a gentle reminder from ${shop.name}.\nYour balance: *${rupees(c.balance)}*\n${lines}${upiId ? '\nPay by UPI to: ' + upiId : ''}\nThank you!`
      : `Namaste ${withJi(c.display_name)} 🙏\n${shop.name} mein aapka *${rupees(c.balance)}* baaki hai.\n${lines}${upiId ? '\nUPI se bhejein: ' + upiId : ''}\nDhanyavaad!`;
    await showWhatsApp(c, text, (fallbackNote ? fallbackNote + ' ' : '') + t('remind_open'), fallbackNote);
  }
  function sendReceipt(c, entryId) {
    const e = app.state.entries.find((x) => x.id === entryId);
    if (!e || !c.phone) return;
    const text = `${app.state.shop.name} 🧾\n${e.intent === 'payment' ? 'Jama mila' : 'Udhaar'}: ${rupees(e.amount)}${itemsText(e.items) ? ' (' + itemsText(e.items) + ')' : ''}\nKul baaki: *${rupees(Math.max(0, c.balance))}*\nDhanyavaad 🙏`;
    showWhatsApp(c, text);
  }
  function sendWelcome(c) {
    const text = `Namaste ${withJi(c.display_name)} 🙏\n${app.state.shop.name} mein aapka khata Bol-Khata par shuru hua. Har udhaar aur jama ka hisaab aapko yahan milega.`;
    showWhatsApp(c, text);
  }

  // ---------------------------------------------------------------------------
  // Keypad (fallback for amount and phone)
  // ---------------------------------------------------------------------------
  function openKeypad(kind, initial, onDone) {
    let val = String(initial || '');
    const ov = $('#overlay');
    const draw = () => {
      const shown = kind === 'phone' && val.length > 5 ? val.slice(0, 5) + ' ' + val.slice(5) : val;
      ov.innerHTML = `<div class="sheet"><h2>${kind === 'phone' ? t('keypad_phone') : t('keypad_amount')}</h2>
        <div class="keypad-display">${kind === 'amount' && val ? '₹' : ''}${esc(shown) || '&nbsp;'}</div>
        <div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'].map((k) => `<button class="key" data-k="${k}">${k}</button>`).join('')}</div>
        <div class="actions"><button class="btn ghost" data-k="close">${t('no')}</button></div></div>`;
    };
    draw();
    ov.classList.remove('hidden');
    ov.onclick = (ev) => {
      const k = ev.target.closest('[data-k]');
      if (!k) { if (ev.target === ov) close(); return; }
      const key = k.dataset.k;
      if (key === 'close') return close();
      if (key === '⌫') val = val.slice(0, -1);
      else if (key === '✓') { if (onDone(val) !== false) close(); return; }
      else if (val.length < (kind === 'phone' ? 10 : 7)) val += key;
      draw();
    };
    function close() { ov.classList.add('hidden'); ov.innerHTML = ''; ov.onclick = null; }
  }

  function confirmInline(btn, question) {
    if (btn.dataset.armed === '1') return true;
    btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = '⚠️ ' + question; btn.classList.add('no');
    setTimeout(() => { btn.dataset.armed = ''; btn.textContent = old; btn.classList.remove('no'); }, 4000);
    return false;
  }
  function openNameEditor(current, onDone) {
    const ov = $('#overlay');
    ov.innerHTML = `<div class="sheet"><h2>${t('name_prompt')}</h2>
      <div class="form" style="box-shadow:none;padding:0;background:none"><input id="nameInput" value="${esc(current || '')}" autocomplete="off"></div>
      <div class="actions two"><button class="btn yes" data-n="ok">${t('done')}</button><button class="btn ghost" data-n="close">${t('no')}</button></div></div>`;
    ov.classList.remove('hidden');
    const inp = $('#nameInput'); inp.focus(); inp.select();
    const close = () => { ov.classList.add('hidden'); ov.innerHTML = ''; ov.onclick = null; };
    ov.onclick = (ev) => {
      const k = ev.target.closest('[data-n]');
      if (!k) { if (ev.target === ov) close(); return; }
      if (k.dataset.n === 'ok') { const v = inp.value.trim(); if (v) { close(); onDone(v); } return; }
      close();
    };
    inp.onkeydown = (ev) => { if (ev.key === 'Enter') { const v = inp.value.trim(); if (v) { close(); onDone(v); } } };
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  function setLive(text) { const el = $('#live'); if (el) el.textContent = text || ''; }
  function setMicState(s) {
    app.listening = s === 'listening';
    const m = $('#mic'), l = $('#micLabel');
    if (!m) return;
    m.classList.toggle('listening', s === 'listening');
    m.classList.toggle('busy', s === 'busy');
    if (l) l.textContent = s === 'listening' ? t('listening') : s === 'busy' ? t('thinking') : t('hold');
  }
  let stageVersion = 0;
  function renderStage(html) { stageVersion++; const st = $('#stage'); if (st) st.innerHTML = html; }
  function hintHtml() {
    const ex = uiLang() === 'en'
      ? [['📕', 'Rakesh Sharma 340 credit'], ['📗', 'Verma ji paid 500'], ['❓', 'How much does Abdul owe']]
      : [['📕', 'Rakesh Sharma, saadhe teen sau udhaar'], ['📗', 'Verma ji ne paanch sau diye'], ['❓', 'Abdul bhai ka kitna baaki hai']];
    return `<div class="hint"><div class="hint-title">${t('examples_title')}</div>
      <div class="examples">${ex.map(([i, e]) => `<button class="example" data-act="example" data-text="${esc(e)}"><span>${i}</span>“${esc(e)}”</button>`).join('')}</div></div>`;
  }
  function renderOfflineBar() {
    const el = $('#offlineBar');
    if (!el) return;
    const n = app.queue.length, lines = [];
    if (app.offline) lines.push(t('offline_mode'));
    if (n) lines.push(!navigator.onLine && !app.offline ? t('offline_bar', { n }) : t(n === 1 ? 'queue_waiting_1' : 'queue_waiting', { n }));
    el.innerHTML = lines.length ? `<div class="offline-bar" role="status">${lines.map((l) => `<div>📶 ${esc(l)}</div>`).join('')}</div>` : '';
  }
  function renderEngineChip() {
    const chip = $('#engineChip');
    if (!chip) return;
    chip.remove();          // the engine is shown in Dukaan settings, not in the header
    return;
    const name = app.config.stt === 'wispr' ? 'Wispr Flow' : app.config.stt === 'sarvam' ? 'Sarvam AI' : 'Browser';
    chip.textContent = '🎙 ' + name + (app.config.llm ? ' + AI' : '');
  }

  function renderLangButton() {
    let b = $('#langBtn');
    if (!b) {
      b = document.createElement('button');
      b.id = 'langBtn'; b.className = 'chip lang-chip'; b.type = 'button';
      b.onclick = () => openLangPicker();
      const bar = document.querySelector('.topbar'); if (bar) bar.appendChild(b);
    }
    const l = LANGS.find((x) => x.code === app.state.shop.language) || LANGS[0];
    b.textContent = '🌐 ' + l.label;
    b.setAttribute('aria-label', 'Language: ' + l.sub);
  }
  function openLangPicker() {
    const ov = $('#overlay');
    const k = app.config.keys || {};
    ov.innerHTML = `<div class="sheet"><h2>${t('lang_title')}</h2><div class="langs">${LANGS.map((l) => {
      const off = l.needsKey && !k.sarvam;
      return `<button class="lang ${l.code === app.state.shop.language ? 'on' : ''}" data-pick-lang="${l.code}" ${off ? 'disabled' : ''}>${l.label}<small>${l.sub}${off ? ' · ' + t('needs_key') : ''}</small></button>`;
    }).join('')}</div><div class="actions"><button class="btn ghost" data-pick-lang="">✕</button></div></div>`;
    ov.classList.remove('hidden');
    ov.onclick = (e) => {
      const btn = e.target.closest('[data-pick-lang]');
      if (!btn && e.target !== ov) return;
      ov.classList.add('hidden'); ov.innerHTML = ''; ov.onclick = null;
      if (btn && btn.dataset.pickLang) setLanguage(btn.dataset.pickLang);
    };
  }
  async function setLanguage(code) {
    const l = LANGS.find((x) => x.code === code);
    if (!l) return;
    if (l.needsKey && !(app.config.keys || {}).sarvam) return showInfo(t('lang_needs_key'));
    app.state = await post('/api/shop', { language: code });
    $('#view').innerHTML = '';
    render();
    renderStage(hintHtml());
    toast('🌐 ' + l.label);
    await speak(code === 'en' ? t('lang_done') : code === 'hi' ? t('lang_done') : l.hello);
  }

  // App commands spoken instead of tapped
  async function runCommand(c) {
    app.failures = 0;
    const st = app.state;
    if (c.cmd === 'set_language') return setLanguage(c.language);
    if (c.cmd === 'help') {
      app.ctx = null;
      renderStage(`<div class="card"><div class="kicker">🎙 ${t('help_title')}</div><ul class="help-list">${t('help_rows').filter((x) => app.config.llm || !/AI/.test(x)).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`);
      return speak(t('help_say'));
    }
    if (c.cmd === 'customer_count') return showInfo(t('count_is', { n: st.customers.length, due: rupees(st.total_due) }));
    if (c.cmd === 'set_shop_name' || c.cmd === 'set_upi') {
      if (c.cmd === 'set_upi' && !c.valid) return showInfo(t('upi_bad'));
      const q = c.cmd === 'set_shop_name' ? t('name_q', { name: c.name }) : t('upi_q', { upi: c.upi });
      app.ctx = { type: 'command', run: async () => {
        app.state = await post('/api/shop', c.cmd === 'set_shop_name' ? { name: c.name } : { upi_id: c.upi });
        app.ctx = null; render();
        return showInfo(c.cmd === 'set_shop_name' ? t('name_done', { name: c.name }) : t('upi_done', { upi: c.upi }));
      } };
      renderStage(`<div class="card"><div class="kicker">${c.cmd === 'set_shop_name' ? '🏪' : '💳'}</div><div class="msg">${esc(q)}</div>
        <div class="actions"><button class="btn yes" data-act="confirm">${t('yes')}</button><button class="btn no" data-act="cancel">${t('no')}</button></div></div>`);
      await speak(q); return autoListen();
    }
  }

  // Any other question about the khata, answered by the AI from the shop's own numbers
  async function askKhata(text) {
    setLive(text + '  · ' + t('thinking_q'));
    try {
      const res = await Promise.race([post('/api/ask', { text, lang: app.state.shop.language }), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 9000))]);
      if (!res || !res.answer) throw new Error('empty');
      app.failures = 0; app.ctx = null; setLive(text);
      renderStage(`<div class="card"><div class="msg">${esc(res.answer)}</div><div class="ai-note">${t('ai_answer').replace('Sarvam AI', app.config.ai === 'sarvam' ? 'Sarvam AI' : 'AI')}</div></div>`);
      return speak(res.answer);
    } catch (e) { return null; }
  }

  function render() {
    if (!app.state) return;
    $('#shopName').textContent = app.state.shop.name;
    document.documentElement.lang = uiLang();
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === app.tab));
    renderEngineChip();
    renderLangButton();
    if (app.tab === 'home') renderHome();
    else if (app.tab === 'customers') app.detailId ? renderDetail(app.detailId) : renderCustomers();
    else renderSettings();
  }

  function renderHome() {
    const v = $('#view');
    const st = app.state;
    if (!$('#stage')) {
      v.innerHTML = `<div id="offlineBar"></div>
        <div class="totals">
          <div class="total credit"><div class="label">${t('today_credit')}</div><div class="value" id="tCredit"></div></div>
          <div class="total pay"><div class="label">${t('today_paid')}</div><div class="value" id="tPaid"></div></div>
          <div class="total"><div class="label">${t('total_due')}</div><div class="value" id="tDue"></div></div>
        </div>
        <section class="stage" id="stage">${hintHtml()}</section>
        <div class="mic-wrap">
          <button class="mic" id="mic" aria-label="${t('hold')}">🎙️</button>
          <div class="mic-label" id="micLabel">${t('hold')}</div>
          <div class="live" id="live"></div>
        </div>
        ${canListen() ? '' : `<div class="note" style="text-align:center">${t('no_mic')}</div>`}
        <form class="typebox" id="typeForm"><input id="typeInput" autocomplete="off" placeholder="${t('type_placeholder')}"><button class="btn primary small" type="submit">${t('send')}</button></form>
        <h3 class="section">${t('history')}</h3><div class="list" id="recent"></div>`;
      bindMic();
      $('#typeForm').onsubmit = (e) => { e.preventDefault(); const val = $('#typeInput').value; $('#typeInput').value = ''; handleUtterance(val, null); };
    }
    $('#tCredit').textContent = rupees(st.today.credit);
    $('#tPaid').textContent = rupees(st.today.payment);
    $('#tDue').textContent = rupees(st.total_due);
    $('#recent').innerHTML = st.entries.slice(0, 8).map(entryRow).join('') || '<div class="row"><div class="sub">—</div></div>';
    renderOfflineBar();
  }

  function entryRow(e) {
    const c = customerById(e.customer_id);
    const when = new Date(e.created_at);
    const time = when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' + when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    const pay = e.intent === 'payment';
    return `<div class="row" data-act="open-customer" data-id="${esc(e.customer_id)}">
      <div class="avatar ${pay ? 'pay' : 'cr'}">${pay ? '📗' : '📕'}</div>
      <div class="main"><div class="title">${esc(nameOf(c))}</div><div class="sub">${pay ? t('payment_tag') : t('credit_tag')} · ${esc(time)}</div></div>
      ${e.audio_id ? `<button class="play" data-act="play" data-audio="${esc(e.audio_id)}" title="${t('play')}">▶</button>` : ''}
      <div class="amt ${pay ? 'clear' : 'due'}">${rupees(e.amount)}</div></div>`;
  }

  function renderCustomers() {
    const v = $('#view');
    v.innerHTML = `<h2>${t('customers_title')}</h2><input class="search" id="search" placeholder="${t('search')}"><div class="list" id="clist"></div>`;
    const draw = (q) => {
      let list = customers();
      if (q) list = list.map((c) => ({ c, s: P.matchCustomer(q.split(/\s+/), [c]).candidates.length ? 1 : (c.display_name + ' ' + c.english_name).toLowerCase().includes(q.toLowerCase()) ? 1 : 0 })).filter((x) => x.s).map((x) => x.c);
      $('#clist').innerHTML = list.map((c) => `<button class="row" data-act="open-customer" data-id="${c.id}">
        <div class="avatar">${esc(c.display_name.charAt(0))}</div>
        <div class="main"><div class="title">${esc(c.display_name)}${c.overdue ? ` <span class="badge red">${c.due_days} ${t('days')}</span>` : ''}</div>
        <div class="sub">${c.phone ? '📱 ' + c.phone.slice(0, 5) + ' ' + c.phone.slice(5) : '📵 ' + t('no_number')}${c.aliases && c.aliases.length ? ' · ' + esc(c.aliases.join(', ')) : ''}</div></div>
        <div class="amt ${c.balance > 0 ? 'due' : 'clear'}">${balText(c.balance)}</div></button>`).join('') || '<div class="row"><div class="sub">—</div></div>';
    };
    draw('');
    $('#search').oninput = (e) => draw(e.target.value.trim());
  }

  function khataHtml(data) {
    const rows = data.entries.slice().reverse();
    const fmtDate = (iso) => { const d = new Date(iso); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + '<br><small>' + d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) + '</small>'; };
    return `<div class="khata-totals">
        <div><span>${t('total_credit')}</span><b class="due">${rupees(data.totals.credit)}</b></div>
        <div><span>${t('total_paid')}</span><b class="clear">${rupees(data.totals.paid)}</b></div>
        <div><span>${t('col_bal')}</span><b class="${data.totals.balance < 0 ? 'clear' : ''}">${balText(data.totals.balance)}</b></div></div>
      <div class="khata"><div class="khata-head"><div>${t('col_date')}</div><div>${t('col_credit')}</div><div>${t('col_paid')}</div><div>${t('col_bal')}</div></div>
      ${rows.map((e) => `<div class="khata-row">
        <div class="kd">${fmtDate(e.created_at)}</div>
        <div class="due">${e.intent === 'credit' ? rupees(e.amount) : ''}</div>
        <div class="clear">${e.intent === 'payment' ? rupees(e.amount) : ''}</div>
        <div class="kb ${e.balance_after < 0 ? 'clear' : ''}">${balText(e.balance_after)}</div>
        ${e.transcript || e.audio_id ? `<div class="ksaid">${e.audio_id ? `<button class="play" data-act="play" data-audio="${esc(e.audio_id)}">▶</button>` : ''}${e.transcript ? '“' + esc(e.transcript) + '”' : ''}${itemsText(e.items) ? ' · 🛒 ' + esc(itemsText(e.items)) : ''}${e.note ? ' · ' + esc(e.note) : ''}</div>` : ''}
      </div>`).join('') || '<div class="khata-row"><div class="kd">—</div></div>'}</div>`;
  }
  async function loadKhata(cid) {
    try { const data = await api('/api/customers/' + cid); const el = $('#khata'); if (el && app.detailId === cid) el.innerHTML = khataHtml(data); }
    catch (e) { /* offline: list below stays */ }
  }
  function renderDetail(cid) {
    const c = customerById(cid);
    if (!c) { app.detailId = null; return renderCustomers(); }
    const entries = app.state.entries.filter((e) => e.customer_id === c.id);
    setTimeout(() => loadKhata(cid), 0);
    $('#view').innerHTML = `<button class="back" data-act="back">${t('back')}</button>
      <div class="detail-head"><div class="name">${esc(c.display_name)}</div>
        <div class="sub">${c.aliases && c.aliases.length ? esc(c.aliases.join(', ')) : ''}</div>
        <div class="balance ${c.balance > 0 ? 'amt due' : 'amt clear'}" style="text-align:left">${balText(c.balance)}</div>
        ${c.overdue ? `<span class="badge red">${c.due_days} ${t('days')}</span>` : ''}
        <div class="sub" style="margin-top:6px">${c.phone ? '📱 ' + c.phone.slice(0, 5) + ' ' + c.phone.slice(5) : '📵 ' + t('no_number')}</div>
        <div class="actions">
          <button class="btn primary" data-act="remind" data-id="${c.id}">${t('remind')}</button>
          <button class="btn ghost" data-act="link-phone" data-id="${c.id}">${c.phone ? t('change_number') : t('add_number')}</button>
        </div>
        <label class="note" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="receipts" ${c.receipts_on ? 'checked' : ''}> ${t('receipts')}</label>
      </div>
      <h3 class="section">${t('history')}</h3><div id="khata"><div class="list">${entries.map(entryRow).join('') || '<div class="row"><div class="sub">—</div></div>'}</div></div>`;
    $('#receipts').onchange = async (e) => { const res = await post('/api/customers/' + c.id, { receipts_on: e.target.checked }, 'PATCH'); app.state = res.state; };
  }

  function renderSettings() {
    const s = app.state.shop;
    const k = app.config.keys || {};
    $('#view').innerHTML = `<h2>${t('shop_settings')}</h2><form class="form" id="shopForm">
      <label>${t('shop_name')}</label><input name="name" value="${esc(s.name)}">
      <label>${t('upi')}</label><input name="upi_id" value="${esc(s.upi_id || '')}" placeholder="dukaan@upi">
      <label>${t('language')}</label><select name="language">${LANGS.map((l) => `<option value="${l.code}" ${s.language === l.code ? 'selected' : ''} ${l.needsKey && !k.sarvam ? 'disabled' : ''}>${l.label} — ${l.sub}${l.needsKey && !k.sarvam ? ' (' + t('needs_key') + ')' : ''}</option>`).join('')}</select>
      <div class="actions"><button class="btn primary" type="submit">${t('save')}</button></div></form>
      <h3 class="section">${t('engine_title')}</h3>
      <div class="engine">
        <div>🎙 Speech-to-text: <b>${app.config.stt === 'wispr' ? 'Wispr Flow API' : app.config.stt === 'sarvam' ? 'Sarvam Saaras' : 'Browser (Chrome)'}</b></div>
        <div>🔊 Voice: <b>${app.config.tts === 'sarvam' ? 'Sarvam Bulbul' : 'Browser'}</b></div>
        <div>🧠 Understanding: <b>${app.config.ai === 'sarvam' ? 'Sarvam-105B AI (every entry) + built-in rules as a safety check' : app.config.llm ? 'AI model (every entry) + built-in rules as a safety check' : 'Built-in Hinglish parser'}</b></div>
        <div class="note">WISPR_API_KEY ${k.wispr ? '✅' : '— key not set'} · SARVAM_API_KEY ${k.sarvam ? '✅' : '— key not set'} · LLM ${k.llm ? '✅' : '— key not set'}</div>
      </div>
      <h3 class="section">${t('reset_title')}</h3>
      <div class="actions two"><button class="btn ghost" data-act="reset-empty">${t('reset_empty')}</button><button class="btn ghost" data-act="reset-demo">${t('reset_demo')}</button></div>`;
    $('#shopForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      app.state = await post('/api/shop', { name: fd.get('name'), upi_id: fd.get('upi_id'), language: fd.get('language') });
      toast('✅ ' + t('saved'));
      render();
    };
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ---------------------------------------------------------------------------
  // Mic button: hold to talk, or tap once to talk until you pause
  // ---------------------------------------------------------------------------
  let session = null, pressAt = 0, tapMode = false, silenceTimer = null;
  function bindMic() {
    const mic = $('#mic');
    const down = async (e) => {
      e.preventDefault();
      if (!canListen()) { toast(t('no_mic')); $('#typeInput').focus(); return; }
      stopSpeaking(); stopCountdown(); cancelAutoListen();
      if (session && tapMode) return up(e, true);   // second tap ends tap-mode
      if (session) return;
      pressAt = Date.now(); tapMode = false;
      setMicState('listening'); setLive('');
      try { session = await startListening((p) => setLive(p)); }
      catch (err) { setMicState('idle'); session = null; toast(t('no_mic')); }
    };
    const up = async (e, force) => {
      if (!session) return;
      if (!force && Date.now() - pressAt < 350) {       // quick tap: keep listening until a pause or a second tap
        tapMode = true;
        const s = session;
        if (s.ended) s.ended.then(() => { if (session === s && tapMode) up(e, true); });
        clearInterval(silenceTimer);
        silenceTimer = setInterval(() => {
          if (session !== s) return clearInterval(silenceTimer);
          const heard = s.heard ? s.heard() : 0;
          if ((heard && Date.now() - heard > 1400) || (!heard && Date.now() - pressAt > 8000)) up(e, true);
        }, 200);
        return;
      }
      const s = session; session = null; tapMode = false;
      clearInterval(silenceTimer);
      setMicState('busy');
      try {
        const { transcript, candidates, blob, error } = await s.stop();
        setMicState('idle');
        await handleUtterance(transcript, blob, candidates, { error });
      } catch (err) { setMicState('idle'); sayAndShowError(t('not_clear')); }
    };
    mic.addEventListener('pointerdown', down);
    mic.addEventListener('pointerup', (e) => up(e));
    mic.addEventListener('pointerleave', (e) => { if (session && !tapMode) up(e); });
    mic.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  // desktop: hold the space bar to talk
  let spaceHeld = false;
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || spaceHeld || app.tab !== 'home' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    spaceHeld = true; e.preventDefault();
    const mic = $('#mic'); if (mic) mic.dispatchEvent(new PointerEvent('pointerdown'));
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !spaceHeld) return;
    spaceHeld = false; e.preventDefault();
    pressAt = 0; const mic = $('#mic'); if (mic) mic.dispatchEvent(new PointerEvent('pointerup'));
  });

  // ---------------------------------------------------------------------------
  // Clicks
  // ---------------------------------------------------------------------------
  document.addEventListener('click', async (e) => {
    const tab = e.target.closest('.tab');
    if (tab) { app.tab = tab.dataset.tab; app.detailId = null; $('#view').innerHTML = ''; return render(); }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const c = b.dataset.id ? customerById(b.dataset.id) : null;
    stopCountdown();
    if (act !== 'example') cancelAutoListen();
    switch (act) {
      case 'confirm': return confirmCtx();
      case 'cancel': return cancelCtx();
      case 'later': app.ctx = null; return renderStage(hintHtml());
      case 'pick': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'choose') return;
        return pickCustomer(ctx.candidates.find((x) => x.id === b.dataset.id));
      }
      case 'edit-tx': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'multi') return;
        const tx = ctx.data.transactions[+b.dataset.i];
        return openKeypad('amount', tx.amount ? String(tx.amount) : '', (val) => { const n = parseInt(val, 10); if (!n) return false; tx.amount = n; tx.breakdown = null; showMultiCard(ctx.data); return true; });
      }
      case 'flip-cash': {
        // the owner says what the cash was for: today's goods (not in the khata) or old dues (jama)
        const ctx = app.ctx; if (!ctx || ctx.type !== 'multi') return;
        stopCountdown();
        const tx = ctx.data.transactions[+b.dataset.i]; if (!tx) return;
        tx.cashForPurchase = !tx.cashForPurchase;
        tx.flags = Object.assign({}, tx.flags, { cashForPurchase: tx.cashForPurchase, assumedCash: false });
        ctx.data.purchaseTotal = ctx.data.transactions.some((x) => x.cashForPurchase) ? ctx.data.transactions.reduce((a, x) => a + (x.amount || 0), 0) : null;
        return showMultiCard(ctx.data);
      }
      case 'edit-name': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'multi') return;
        return openNameEditor(b.dataset.name, (val) => renameNew(val, b.dataset.name));
      }
      case 'example': return handleUtterance(b.dataset.text, null);
      case 'keypad-amount': {
        const ctx = app.ctx; if (!ctx) return;
        return openKeypad('amount', ctx.data.amount ? String(ctx.data.amount) : '', (val) => {
          const n = parseInt(val, 10); if (!n) return false;
          ctx.data.amount = n; ctx.data.confidence = 1; showEntryCard(ctx.data, { picked: true }); return true;
        });
      }
      case 'keypad-phone': {
        const cust = c || (app.ctx && app.ctx.customer);
        if (!cust) return;
        if (!app.ctx || app.ctx.type !== 'phone') app.ctx = { type: 'phone', customer: cust, phone: null, failures: 0 };
        return openKeypad('phone', (app.ctx && app.ctx.phone) || '', (val) => savePhoneFromKeypad(cust, val));
      }
      case 'contact': return pickContact(c);
      case 'speak-number': app.tab = 'home'; return startPhoneCapture(c);
      case 'link-phone': app.tab = 'home'; app.detailId = null; $('#view').innerHTML = ''; render(); return askLinkPhone(c);
      case 'self-speak': return startPhoneCapture(app.ctx.customer, null, null, true);
      case 'half': return askHalf(b.dataset.half);
      case 'dup-different': { const ctx = app.ctx; return savePhone(ctx.customer, ctx.phone, ctx.source, true); }
      case 'remind':
        if (app.tab !== 'home') { app.tab = 'home'; app.detailId = null; $('#view').innerHTML = ''; render(); }
        await sendReminder(c);
        { const st = $('#stage'); if (st) st.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return;
      case 'receipt': return sendReceipt(c, b.dataset.entry);
      case 'undo-entry': {
        let res;
        for (const eid of String(b.dataset.entry).split(',').filter(Boolean)) res = await api('/api/entries/' + eid, { method: 'DELETE' });
        if (res) { app.state = res.state; render(); }
        return showInfo(t('undone'));
      }
      case 'welcome': return sendWelcome(customerById(b.dataset.id));
      case 'open-customer': app.tab = 'customers'; app.detailId = b.dataset.id; $('#view').innerHTML = ''; return render();
      case 'back': app.detailId = null; return render();
      case 'reset-empty':
      case 'reset-demo': {
        if (!confirmInline(b, t('reset_confirm'))) return;
        const shop = app.state.shop;
        app.state = await post('/api/reset', { confirm: 'yes', demo: act === 'reset-demo', name: shop.demo && act === 'reset-empty' ? 'Meri Dukaan' : shop.name, language: shop.language, upi_id: shop.upi_id });
        toast('✅ ' + t('reset_done'));
        $('#view').innerHTML = ''; return render();
      }
      case 'play': { stopSpeaking(); currentAudio = new Audio('/audio/' + b.dataset.audio); currentAudio.play().catch(() => {}); return; }
    }
  });

  // ---------------------------------------------------------------------------
  // First run: choose language, name the shop (30 seconds, no forms)
  // ---------------------------------------------------------------------------
  function maybeSetup() {
    if (localStorage.getItem('bk_setup_done')) return;
    const ov = $('#overlay');
    let lang = app.state.shop.language || 'hi';
    let shopName = app.state.shop.demo ? '' : app.state.shop.name, upi = app.state.shop.demo ? '' : (app.state.shop.upi_id || '');
    const keep = () => { const a = $('#setupShop'), b = $('#setupUpi'); if (a) shopName = a.value; if (b) upi = b.value; };
    let upiAsked = false;
    const draw = () => {
      ov.innerHTML = `<div class="sheet"><h2>${t('setup_title')}</h2><div class="note">${t('setup_lang')}</div>
        <div class="langs">${LANGS.map((l) => `<button class="lang ${l.code === lang ? 'on' : ''}" data-lang="${l.code}" ${l.needsKey && !app.config.keys.sarvam ? 'disabled' : ''}>${l.label}<small>${l.sub}${l.needsKey && !app.config.keys.sarvam ? ' · ' + t('needs_key') : ''}</small></button>`).join('')}</div>
        <div class="form" style="box-shadow:none;background:none;padding:0">
          <label>${t('setup_shop')}</label>
          <div class="typebox" style="margin:0"><input id="setupShop" value="${esc(shopName)}" placeholder="${uiLang() === 'en' ? 'e.g. Sharma General Store' : 'Jaise: Sharma General Store'}" autocomplete="off"><button class="btn small primary" data-setup="speak" type="button">${t('setup_speak')}</button></div>
          <label>${t('setup_upi')}</label>
          <div class="typebox" style="margin:0"><input id="setupUpi" value="${esc(upi)}" placeholder="dukaan@upi" autocomplete="off" inputmode="email"><button class="btn small primary" data-setup="speak-upi" type="button">${t('setup_speak')}</button></div>
        </div>
        <div class="actions two"><button class="btn yes" data-setup="start">${t('setup_start')}</button><button class="btn ghost" data-setup="demo">${t('setup_demo')}</button></div></div>`;
    };
    draw();
    ov.classList.remove('hidden');
    ov.onclick = async (e) => {
      const l = e.target.closest('[data-lang]');
      if (l && !l.disabled) {
        keep();
        lang = l.dataset.lang;
        app.state.shop.language = lang;
        draw();
        speak((LANGS.find((x) => x.code === lang) || {}).hello);
        return;
      }
      const s = e.target.closest('[data-setup]');
      if (!s) return;
      keep();
      if (s.dataset.setup === 'speak' || s.dataset.setup === 'speak-upi') {
        // say the shop name or the UPI ID: tap, speak, it stops on a pause
        const isUpiField = s.dataset.setup === 'speak-upi';
        const field = isUpiField ? '#setupUpi' : '#setupShop';
        s.disabled = true; s.textContent = '…';
        try {
          const sess = await startListening((p) => { const a = $(field); if (a) a.value = isUpiField ? P.normalizeUpi(p) : p; }, { auto: true });
          await Promise.race([sess.ended || new Promise((r) => setTimeout(r, 4000)), new Promise((r) => setTimeout(r, 8000))]);
          const { transcript } = await sess.stop();
          if (transcript) {
            const v = isUpiField ? P.normalizeUpi(transcript) : transcript.replace(/[।.]+$/, '').trim();
            if (isUpiField) upi = v; else shopName = v;
            const a = $(field); if (a) a.value = v;
            if (isUpiField && !P.isUpi(v)) { toast(t('setup_bad_upi')); speak(t('setup_bad_upi')); }
          }
        } catch (err) { toast(t('no_mic')); }
        s.disabled = false; s.textContent = t('setup_speak');
        return;
      }
      const name = shopName.trim();
      if (s.dataset.setup === 'start') {
        const focus = (sel) => { const a = $(sel); if (a) a.focus(); };
        if (!name) { toast(t('setup_need_name')); speak(t('setup_need_name')); focus('#setupShop'); return; }
        upi = P.normalizeUpi(upi);
        if (upi && !P.isUpi(upi)) { toast(t('setup_bad_upi')); speak(t('setup_bad_upi')); focus('#setupUpi'); return; }
        if (!upi && !upiAsked) { upiAsked = true; toast(t('setup_need_upi')); speak(t('setup_need_upi')); focus('#setupUpi'); return; }
        app.state = await post('/api/reset', { confirm: 'yes', demo: false, name, language: lang, upi_id: upi.trim() });
      } else {
        app.state = await post('/api/shop', { language: lang });
      }
      localStorage.setItem('bk_setup_done', '1');
      ov.classList.add('hidden'); ov.innerHTML = ''; ov.onclick = null;
      $('#view').innerHTML = '';
      render();
      if (s.dataset.setup === 'start') speak(t('setup_done', { name }));
    };
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  // Runs once per page load, on every start-up path (online, offline from the saved khata, or no khata yet)
  function startBackground() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    // a newer version was deployed: reload quietly, but never in the middle of an entry or while listening
    const checkUpdate = async () => {
      try {
        const c = await fetch('/api/config', { cache: 'no-store' }).then((r) => r.json());
        // started offline without a config: take this one as the running build (and its keys)
        if (!app.config.build) { Object.assign(app.config, c); fixStt(); return; }
        if (c.build && c.build !== app.config.build && !app.ctx && !app.listening && !document.querySelector('#overlay:not(.hidden)')) location.reload();
      } catch (e) { /* offline: keep going */ }
    };
    setInterval(checkUpdate, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  }
  function fixStt() { if (app.config.stt !== 'browser' && !(navigator.mediaDevices && window.MediaRecorder)) app.config.stt = 'browser'; }

  (async function boot() {
    try { app.config = await api('/api/config'); } catch (e) { /* keyless defaults */ }
    fixStt();
    startBackground();
    try { await refresh(); } catch (e) {
      // no internet / server down: open from the last khata saved on this phone; entries go to the queue
      const cached = retryable(e) ? cachedState() : null;
      if (!cached) {
        $('#view').innerHTML = `<div class="card warn"><div class="msg">${esc(t('no_server'))}</div></div>`;
        // try again in a while (no khata yet, so flushQueue cannot help)
        const retry = setInterval(() => { refresh().then(() => { clearInterval(retry); maybeSetup(); flushQueue(); }).catch(() => {}); }, 15000);
        return;
      }
      app.state = cached; app.offline = true;
      render();
    }
    maybeSetup();
    flushQueue();
  })();

  // for tests / debugging in the console
  window.BolKhata = { app, handleUtterance, parse: (text) => P.parse(text, { customers: customers() }) };
})();
