/* Bol-Khata front end. One conversation at a time: the owner speaks, the app
 * shows a card and reads it back, the owner says haan / nahi / a correction. */
(function () {
  'use strict';
  const P = window.BolParser;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupees = (n) => (Number(n) < 0 ? '−' : '') + '₹' + Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  // a balance below zero means the customer has paid in advance
  const balText = (n) => (Number(n) < 0 ? t('advance') + ' ' + rupees(-n) : rupees(n));

  // ---------------------------------------------------------------------------
  // Words the app says and shows (Hindi/Hinglish default, English option)
  // ---------------------------------------------------------------------------
  const T = {
    hi: {
      tab_home: 'बोलो', tab_customers: 'ग्राहक', tab_settings: 'दुकान',
      today_credit: 'आज उधार दिया', today_paid: 'आज पैसे मिले', total_due: 'कुल बाकी',
      credit_tag: 'उधार दिया', payment_tag: 'पैसे मिले', before: 'पहले बाकी', after: 'अब बाकी', advance: 'एडवांस',
      you_said: 'आपने बोला', right: '✓ सही है', wrong: '✗ ग़लत है', change_amt: '✎ रकम बदलो', undo_btn: '↩ ग़लती हुई? हटाओ',
      examples_title: 'ऐसे बोलिए', col_date: 'तारीख़', col_credit: 'उधार दिया', col_paid: 'जमा मिला', col_bal: 'बाकी',
      total_credit: 'कुल उधार दिया', total_paid: 'कुल जमा मिला', entries_n: 'एंट्री',
      edit_name: '✎ नाम बदलो', name_prompt: 'ग्राहक का पूरा नाम', new_tag: 'नया ग्राहक', add_phone_btn: '📱 नंबर जोड़ें',
      multi_mile: '{amount} मिले', multi_udhaar: '{amount} उधार', multi_now: 'अब बाकी {balance}', no_due: '{name} का कोई बाकी नहीं है।',
      which_row: 'रकम बदलने के लिए उस लाइन का ✎ दबाइए।', full_pay: 'पूरा हिसाब',
      cash_tag: 'कैश मिला', cash_note: 'खाते में नहीं जुड़ता', flip_to_old: '↔ यह पुराने हिसाब का पैसा था', flip_to_cash: '↔ यह आज के सामान का कैश था', purchase_line: 'सामान {total} = {cash} कैश + {credit} उधार',
      multi_cash: '{amount} कैश मिले', multi_saman: 'सामान {amount}',
      all_cash: 'पूरा पैसा कैश मिला — उधार नहीं', implied: 'बाकी का उधार', old_due: 'पुराने बाकी में',
      mismatch: 'हिसाब मेल नहीं खा रहा: सामान {total}, कैश {paid}, उधार {credit}। रकम जाँचिए।',
      hint_title: 'माइक दबाइए और बोलिए', hint_sub: 'जैसे आप ग्राहक से बात करते हैं',
      hold: 'दबाकर बोलिए, फिर छोड़िए', listening: 'सुन रहा हूँ…', thinking: 'समझ रहा हूँ…', ai_fixed: '🤖 Sarvam AI ने समझा', ai_agree: '🤖 Sarvam AI से जाँचा', ai_unsure: '🤖 Sarvam AI पक्का नहीं — देखकर "सही है" बोलिए',
      type_placeholder: 'या यहाँ लिखिए…', send: 'भेजो',
      credit: 'उधार', payment: 'जमा', yes: '✓ हाँ', no: '✗ नहीं', edit: '✎ बदलें',
      heard: 'सुना', saving_in: 'सेकंड में सेव होगा — रोकने के लिए "नहीं" बोलिए',
      readback_credit: '{name}, {amount} उधार। ठीक?', readback_payment: '{name} ने {amount} दिए। ठीक?', readback_ok: 'ठीक?', or: ' या ',
      saved: 'सेव हो गया', saved_bal: 'सेव। {name} का अब {balance} बाकी।', cancelled: 'ठीक है, कैंसल।',
      not_clear: 'आवाज़ साफ़ नहीं आई, फिर बोलिए।', not_understood: 'समझ नहीं आया। ऐसे बोलिए: शर्मा जी 340 उधार। या "मदद" बोलिए।',
      lang_title: 'भाषा चुनिए', lang_done: 'अब मैं हिंदी में बात करूँगा।', lang_needs_key: 'यह भाषा जल्द आ रही है। अभी हिंदी या English चुनिए।',
      name_q: 'दुकान का नाम "{name}" रखें?', name_done: 'दुकान का नाम अब {name} है।', upi_q: 'UPI ID "{upi}" रखें?', upi_done: 'UPI ID सेव हो गई: {upi}', upi_bad: 'UPI ID समझ नहीं आई। दुकान टैब में लिख दीजिए।',
      count_is: 'आपके {n} ग्राहक हैं। कुल बाकी {due}।', thinking_q: 'खाता देख रहा हूँ…', ai_answer: '🤖 Sarvam AI ने खाते से बताया',
      help_title: 'आप यह बोल सकते हैं', help_say: 'आप उधार, जमा, हिसाब, याद दिलाना, नंबर जोड़ना और भाषा बदलना, सब बोलकर कर सकते हैं।',
      help_rows: ['📕 राकेश 350 उधार', '📗 वर्मा जी ने 500 दिए', '🛒 400 का सामान, 200 दिए', '❓ अब्दुल भाई का कितना बाकी है', '📊 आज का हिसाब · कितने ग्राहक हैं', '💬 वर्मा जी को याद दिलाओ', '📱 पिंकी का नंबर जोड़ो', '↩ पिछली एंट्री हटाओ', '🌐 English mein baat karo', '🏪 दुकान का नाम शर्मा स्टोर रखो', '🤖 इस हफ़्ते कितना पैसा आया? (Sarvam AI)'],
      ask_amount: 'कितने रुपये?', ask_customer: 'किसके खाते में?', which: '{a} या {b}?', which_title: 'कौनसे ग्राहक?',
      new_customer: 'नया ग्राहक: {name}। सेव करें?', new_customer_title: 'नया ग्राहक',
      link_phone: '{name} का नंबर जोड़ें? कॉन्टैक्ट से चुनिए या नंबर बोलिए।', link_phone_nc: '{name} का नंबर जोड़ें? नंबर बोलिए या लिखिए।', link_title: 'नंबर जोड़ें',
      from_contact: '📇 कॉन्टैक्ट से', speak_number: '🎙 नंबर बोलिए', type_number: '⌨️ लिखिए', later: 'बाद में',
      say_number: '{name} का नंबर बोलिए।', customer_speaks: 'ग्राहक ख़ुद बोलेगा', customer_speaks_msg: 'ग्राहक जी, अपना मोबाइल नंबर बोलिए।',
      number_check: 'नंबर: {digits}। सही?', first_wrong: 'पहला हिस्सा ग़लत', second_wrong: 'दूसरा हिस्सा ग़लत',
      number_ok_q: 'नंबर सही है?', correct_q: 'सही?', which_half: 'कौनसा हिस्सा ग़लत है? बोलिए: पहला हिस्सा या आख़िरी हिस्सा, और अंक।',
      say_half: '{half} पाँच अंक बोलिए।', half_first: 'पहले', half_second: 'आख़िरी',
      phone_saved: '{name} का नंबर सेव हो गया।', dup_phone: 'यह नंबर {other} का है। क्या दोनों एक ही ग्राहक हैं?',
      same_customer: 'हाँ, एक ही हैं', different: 'नहीं, अलग हैं', merged: 'दोनों खाते जोड़ दिए।',
      welcome_wa: 'Welcome मैसेज भेजें (नंबर जाँचें)',
      balance_is: '{name} का {balance} बाकी है।', balance_clear: '{name} का कोई बाकी नहीं।',
      today_is: 'आज {credit} उधार गया, {paid} जमा हुआ।', top_is: 'सबसे ज़्यादा बाकी: {list}।',
      summary_is: 'आज का हिसाब: {count} एंट्री। उधार {credit}, जमा {paid}। कुल बाकी {due}।',
      undo_q: 'पिछली एंट्री हटाएँ? {name}, {amount}।', undone: 'एंट्री हटा दी।', nothing_undo: 'हटाने के लिए कोई एंट्री नहीं।',
      remind: '📲 याद दिलाओ', remind_open: 'WhatsApp खुल रहा है। भेजने के लिए Send दबाइए।', no_phone: '{name} का नंबर नहीं है। पहले नंबर जोड़िए।',
      big_amount: 'यह {name} के आम उधार से बहुत ज़्यादा है। अंक: {digits}। पक्का?',
      offline_saved: 'इंटरनेट नहीं है। फ़ोन में सेव है — इंटरनेट आते ही भेज देंगे।', offline_bar: 'ऑफ़लाइन — {n} एंट्री भेजनी बाकी', offline_bar_1: 'ऑफ़लाइन — 1 एंट्री भेजनी बाकी',
      server_saved: 'सर्वर अभी जवाब नहीं दे रहा। फ़ोन में सेव है — थोड़ी देर में भेज देंगे।',
      queued_entry: '✅ {name} {amount} लिख लिया।', pending: '⏳ भेजना बाकी',
      offline_mode: 'ऑफ़लाइन — पिछला खाता दिख रहा है। एंट्री बोलिए, फ़ोन में सेव होगी।',
      queue_waiting: '{n} एंट्री भेजनी बाकी — फ़ोन में सेव है',
      queue_waiting_1: '1 एंट्री भेजनी बाकी — फ़ोन में सेव है',
      queue_dropped: 'यह एंट्री सर्वर ने नहीं मानी: “{text}”। कृपया दोबारा बोलिए।',
      no_server: 'सर्वर से कनेक्ट नहीं हो पाया। इंटरनेट चालू करके दोबारा खोलिए।',
      not_entry: 'ठीक है, कुछ नहीं लिखा — आपने “{text}” कहा।', heard_amount: 'सुना: {amount} — खाते में नहीं गया',
      ne_negated: 'पैसे नहीं दिए/लिए, इसलिए एंट्री नहीं।', ne_future: 'यह बाद की बात है — जब पैसे लें या दें, तब बोलिए।',
      ne_conditional: 'यह “अगर” वाली बात है — जब सच में हो, तब बोलिए।', ne_question: 'यह सवाल लगा, एंट्री नहीं।',
      ne_price: 'यह दाम (रेट) लगा, किसी का उधार नहीं।', ne_shopMoney: 'यह दुकान का ख़र्चा लगा, ग्राहक का हिसाब नहीं।',
      ne_alreadyWritten: 'यह पहले से लिखा है, दोबारा नहीं लिखा।', ne_other: 'इसमें कोई लेन-देन नहीं लगा।',
      remind_lang_fallback: '{lang} में मैसेज अभी नहीं है — {used} में बना दिया।',
      keypad_amount: 'रकम लिखिए', keypad_phone: 'मोबाइल नंबर', done: 'ठीक', keypad_for_credit: '{name} — उधार की रकम', keypad_for_payment: '{name} — जमा की रकम',
      remind_all_btn: 'सबको याद दिलाओ', remind_all_head: '{n} ग्राहकों का {due} बाकी है — एक-एक करके भेजें', remind_all_send: '📲 भेजें ➜', remind_all_skip: 'छोड़ें',
      remind_all_stop: 'बस, रोक दो', remind_all_done: 'हो गया — {n} ग्राहकों को याद दिलाया।', remind_all_none: 'किसी का कोई बाकी नहीं।',
      cash_sale_line: '{amount} का सामान — नकद', plan_sale_cash: 'सामान {total} · पूरा नकद', plan_old_due_same: 'पुराना बाकी वही {due}',
      fab_label: 'कुछ भी पूछिए या बोलिए', fab_title: 'पूछिए', fab_more: 'और पूछिए', fab_prompt: 'बोलिए — जैसे “सबसे ज़्यादा बाकी किसका?”', close: 'बंद करें',
      ob_skip: 'छोड़ें', ob_next: 'आगे', ob_start: 'शुरू करें', ob_example: 'उदाहरण',
      ob1_title: 'बोलिए,', ob1_em: 'लिखिए मत', ob1_raw: 'verma ji ne paanch sau diye', ob1_paid: 'मिले', chip_name: 'नाम पहचाना', chip_amount: 'रकम समझी',
      ob1_stat: 'टाइप करने में 30 सेकंड · बोलने में 3',
      ob2_title: 'कुछ भी', ob2_em: 'पूछिए', ob2_q: 'सबसे ज़्यादा बाकी किसका?', ob2_a: 'Verma ji का — ₹1,270, 17 दिन से।',
      ob3_title: 'पैसे', ob3_em: 'याद दिलाइए', ob3_msg: 'Namaste Verma ji 🙏\nKul baaki: ₹1,270\nSeedha pay karein: UPI link',
      lang_step_title: 'अपनी भाषा चुनिए', setup_owner: 'आपका नाम?', owner_ph: 'जैसे: रमेश',
      done_title: 'नमस्ते {name}! 🙏', done_title_noname: 'नमस्ते! 🙏', done_sub: 'आपकी दुकान तैयार है। माइक दबाइए और पहली एंट्री बोलिए।',
      owner_line: '{name} की दुकान', greet_morning: 'शुभ प्रभात', greet_day: 'नमस्ते', greet_evening: 'शुभ संध्या',
      greet_fact_today: 'आज अब तक {credit} उधार, {paid} जमा।', greet_fact_due: 'कुल बाकी {due}।',
      stock_demo: 'डेमो स्टॉक जोड़ें', stock_demo_confirm: 'डेमो स्टॉक जोड़ें? (खाता नहीं बदलेगा)', stock_demo_replace: 'पुराना स्टॉक बदलें?', stock_demo_done: 'डेमो स्टॉक जुड़ गया।',
      plus_benefits: ['स्टॉक की समझ', 'हर वाक्य पर AI', 'कई फ़ोन पर एक खाता', 'क्लाउड बैकअप'], plus_price: '₹49/महीना', plus_on_btn: 'Plus चालू करें (डेमो)',
      plus_demo_note: 'डेमो: कोई पैसा नहीं लिया जाएगा।', plus_on_toast: 'Plus चालू — डेमो के लिए मुफ़्त', plus_locked_say: 'यह Plus में है।',
      ins_title: 'स्टॉक की समझ', ins_top: 'सबसे ज़्यादा बिकने वाले', ins_soon: 'जल्दी ख़त्म होंगे', ins_days: '{n} दिन में', ins_dead: 'पड़ा हुआ माल', ins_locked: 'फँसा',
      ins_reorder: 'मँगवाने की सूची', ins_send_supplier: 'सप्लायर को भेजें', ins_value: 'कुल स्टॉक की कीमत', ins_none: 'अभी स्टॉक की समझ के लिए बिक्री कम है।',
      stock_last_in: 'आया {date}', stock_last_sale: 'बिका {date}',
      plan_total: 'कुल {amount}', plan_paid: '{amount} मिले', plan_credit: '{amount} उधार', plan_edit: 'एंट्री बदलें', plan_delete: 'एंट्री हटाएँ',
      plan_new_customer: 'नया ग्राहक', plan_customer_update: 'ग्राहक बदलें', plan_stock_out: 'माल गया', plan_threshold: 'कम होने की सीमा',
      plan_supplier_order: 'सप्लायर को ऑर्डर', plan_setting: 'सेटिंग', plan_saved: 'सेव', plan_drop: 'यह मत करो',
      tab_stock: 'स्टॉक', stock_in_tag: 'माल आया', stock_sale_tag: 'माल बिका (कैश)', stock_recount_tag: 'गिनती', stock_new_item: 'नई चीज़',
      stock_qty: 'कितना?', stock_qty_q: 'कितना? मात्रा बोलिए या ✎ दबाइए।', stock_card_say: 'स्टॉक में लिखें? सही है दबाइए।', stock_ledger_note: 'यह सिर्फ़ स्टॉक है — किसी के खाते में नहीं जुड़ेगा।',
      stock_saved: 'स्टॉक में लिख लिया।', stock_low_say: '{name} कम है: {qty}।', stock_have: '{name}: {qty} बचा है।', stock_not_listed: '{name} स्टॉक की लिस्ट में नहीं है।',
      stock_nothing_low: 'अभी कुछ कम नहीं है।', stock_reorder: 'मँगवाने की लिस्ट', stock_reorder_say: '{n} चीज़ें मँगवानी हैं। WhatsApp पर भेजिए।', stock_threshold_tab: 'कम होने की सीमा स्टॉक टैब में बदलिए।',
      stock_low: 'कम है', stock_on_hand: 'लगभग बचा', stock_empty: 'अभी स्टॉक में कुछ नहीं। बोलिए: “10 किलो चीनी आई”', stock_paused_note: 'स्टॉक रुका हुआ है।',
      stock_on: 'स्टॉक चालू', stock_pause: 'स्टॉक थोड़ी देर रोकें', stock_alerts: 'कम होने पर बोलकर बताएँ', stock_distributor: 'सप्लायर का WhatsApp नंबर',
      stock_export: 'CSV फ़ाइल', stock_reset: 'स्टॉक मिटाएँ', stock_reset_confirm: 'पूरा स्टॉक मिटेगा (खाता नहीं)। पक्का?',
      consent_title: 'आपका हिसाब, आपकी मर्ज़ी', consent_text: 'हम आपकी दुकान का खाता (ग्राहकों के नाम, नंबर, उधार-जमा और आपकी आवाज़ की रिकॉर्डिंग) भारत (मुंबई) के सर्वर पर रखते हैं। आवाज़ समझने के लिए Sarvam AI और Google का इस्तेमाल होता है। आप कभी भी सब मिटा सकते हैं।',
      consent_privacy: 'पूरी जानकारी (Privacy)', consent_line: 'शुरू करके आप मानते हैं कि हम आपका खाता भारत में रखेंगे और आवाज़ समझने के लिए AI इस्तेमाल करेंगे।',
      btn_google: 'सहमत हूँ — Google से लॉगिन करें', btn_guest: 'सहमत हूँ — बिना लॉगिन के चलाएँ', btn_google_short: 'Google से लॉगिन करें', btn_google_again: 'Google से दोबारा लॉगिन करें',
      signin_again: 'दोबारा लॉगिन करें', signin_again_note: 'आपकी बिना भेजी एंट्री फ़ोन में सुरक्षित हैं। लॉगिन करते ही भेज देंगे।', signin_failed: 'लॉगिन नहीं हो पाया। दोबारा कोशिश करें।',
      start_fresh: '🔄 नए सिरे से शुरू करें', start_fresh_confirm: 'इस फ़ोन से यह खाता हट जाएगा। पक्का?', start_fresh_hint: 'सर्वर से कुछ नहीं मिटता; नई दुकान शुरू होगी।',
      account: 'खाता (लॉगिन)', logout: 'लॉग आउट', guest_line: 'बिना लॉगिन — यह खाता सिर्फ़ इसी फ़ोन पर है।',
      logout_queue_warn: '{n} एंट्री अभी भेजी नहीं गईं। लॉग आउट करने पर मिट जाएँगी। फिर भी लॉग आउट करें?', merged_toast: 'दोनों फ़ोन का हिसाब जोड़ दिया ({n} एंट्री)।',
      play_failed: 'यह आवाज़ अभी नहीं चल पाई।', kept_on_phone: 'एंट्री फ़ोन में सेव है, बाद में भेज देंगे।',
      no_mic: 'इस ब्राउज़र में माइक नहीं चलता। नीचे लिखिए, या Chrome खोलिए।',
      customers_title: 'ग्राहक', search: 'नाम से ढूँढिए…', days: 'दिन', days_due: '{n} दिन से बाकी', list_summary: '{n} ग्राहक · {due} बाकी · सबसे ज़्यादा बाकी ऊपर',
      no_number: 'नंबर नहीं', add_number: '+ नंबर जोड़ें', change_number: '✎ नंबर बदलें',
      history: 'हिसाब', back: '← वापस', receipts: 'हर एंट्री पर WhatsApp रसीद', play: 'आवाज़ सुनिए', receipt_btn: '📲 रसीद',
      edit_entry: 'रकम बदलें', delete_entry: 'एंट्री हटाएँ', delete_confirm: 'पक्का हटाएँ?', entry_changed: 'रकम बदल दी: {amount}',
      empty_home: 'अभी कोई हिसाब नहीं। माइक दबाइए और बोलिए: “रामू 100 उधार”',
      shop_settings: 'दुकान', shop_name: 'दुकान का नाम', upi: 'UPI ID', language: 'भाषा', save: 'सेव करें',
      engine_title: 'आवाज़', voice_line: 'आवाज़: ✅ चल रही है · {engine}', voice_off: 'आवाज़: ⚠️ इस ब्राउज़र में माइक नहीं — Chrome खोलिए',
      setup_title: 'अपनी दुकान शुरू करें', setup_lang: 'अपनी भाषा चुनिए', more_langs: 'और भाषाएँ जल्द आ रही हैं',
      setup_shop: 'दुकान का नाम?', setup_start: 'मेरी दुकान शुरू करें', setup_demo: 'पहले डेमो देखें',
      setup_start_noupi: 'UPI बाद में — दुकान शुरू करें',
      setup_upi: 'UPI ID (पैसे लेने के लिए, ज़रूरी नहीं)', setup_need_name: 'दुकान का नाम बोलिए या लिखिए।', setup_speak: '🎙 बोलिए',
      setup_need_upi: 'UPI ID बोलिए या लिखिए, ताकि ग्राहक सीधे पैसे भेज सकें। नहीं है तो नीचे "UPI बाद में" दबाइए।',
      setup_bad_upi: 'UPI ID ग़लत लग रही है — जैसे sharma@okaxis। बोलकर भी दे सकते हैं: "sharma at the rate okaxis"।',
      setup_done: '{name} का खाता तैयार है। माइक दबाइए और पहली एंट्री बोलिए।', wa_title: 'WhatsApp मैसेज तैयार', wa_send: '📲 WhatsApp पर भेजें',
      wa_hint: 'बटन दबाइए, WhatsApp खुलेगा। वहाँ Send दबाइए।', reset_title: 'डेमो', reset_empty: 'सारा हिसाब मिटाकर ख़ाली खाता शुरू करें', reset_demo: 'डेमो डेटा वापस लाएँ',
      danger_title: 'ख़तरा — सब मिट जाएगा',
      reset_confirm: 'सारा हिसाब मिट जाएगा। पक्का?', reset_done: 'हो गया।', upi_label: 'UPI ID',
      needs_key: 'जल्द आ रही है'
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
      cash_tag: 'Cash paid', cash_note: 'Not added to the khata', flip_to_old: '↔ This paid old dues', flip_to_cash: '↔ This was cash for today’s goods', purchase_line: 'Goods {total} = {cash} cash + {credit} credit',
      multi_cash: '{amount} paid in cash', multi_saman: 'Goods {amount}',
      all_cash: 'Paid fully in cash — no credit', implied: 'the rest, on credit', old_due: 'towards old dues',
      mismatch: 'The numbers do not add up: goods {total}, cash {paid}, credit {credit}. Please check.',
      hint_title: 'Hold the mic and speak', hint_sub: 'The way you talk to customers',
      hold: 'Hold, speak, release', listening: 'Listening…', thinking: 'Understanding…', ai_fixed: '🤖 Understood by Sarvam AI', ai_agree: '🤖 Checked by Sarvam AI', ai_unsure: '🤖 Sarvam AI is not sure — check and say "Correct"',
      type_placeholder: 'Or type here…', send: 'Send',
      credit: 'Credit', payment: 'Paid', yes: '✓ Yes', no: '✗ No', edit: '✎ Edit',
      heard: 'Heard', saving_in: 's to auto-save — say "no" to stop',
      readback_credit: '{name}, {amount} on credit. Correct?', readback_payment: '{name} paid {amount}. Correct?', readback_ok: 'Correct?', or: ' or ',
      saved: 'Saved', saved_bal: 'Saved. {name} now owes {balance}.', cancelled: 'Okay, cancelled.',
      not_clear: 'I could not hear clearly, please say it again.', not_understood: 'Sorry, try: Sharma ji 340 credit. Or say "help".',
      lang_title: 'Choose a language', lang_done: 'Okay, I will speak English now.', lang_needs_key: 'This language needs the Sarvam key. Please choose Hindi or English for now.',
      name_q: 'Rename the shop to "{name}"?', name_done: 'The shop is now called {name}.', upi_q: 'Set the UPI ID to "{upi}"?', upi_done: 'UPI ID saved: {upi}', upi_bad: 'I could not get the UPI ID. Please type it in the Shop tab.',
      count_is: 'You have {n} customers. Total due {due}.', thinking_q: 'Checking the khata…', ai_answer: '🤖 Answered by Sarvam AI from your khata',
      help_title: 'You can say', help_say: 'You can record credit and payments, ask balances, send reminders, add numbers and change the language, all by voice.',
      help_rows: ['📕 Rakesh 350 credit', '📗 Verma ji paid 500', '🛒 Goods worth 400, paid 200', '❓ What is Abdul bhai\'s balance', '📊 Today\'s total · How many customers', '💬 Remind Verma ji', '📱 Add Pinky\'s number', '↩ Undo the last entry', '🌐 Hindi mein baat karo', '🏪 Change shop name to Sharma Store', '🤖 How much came in this week? (Sarvam AI)'],
      ask_amount: 'How much?', ask_customer: 'Which customer?', which: '{a} or {b}?', which_title: 'Which customer?',
      new_customer: 'New customer: {name}. Save?', new_customer_title: 'New customer',
      link_phone: 'Add {name}\'s number? Pick a contact or say the number.', link_phone_nc: 'Add {name}\'s number? Say it or type it.', link_title: 'Add number',
      from_contact: '📇 From contacts', speak_number: '🎙 Say number', type_number: '⌨️ Type it', later: 'Later',
      say_number: 'Say {name}\'s number.', customer_speaks: 'Customer will say it', customer_speaks_msg: 'Please say your mobile number.',
      number_check: 'Number: {digits}. Correct?', number_ok_q: 'Is this number correct?', correct_q: 'Correct?', which_half: 'Which half is wrong? Say: first half or last half, with the digits.', first_wrong: 'First half wrong', second_wrong: 'Second half wrong',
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
      offline_saved: 'No internet. Saved on this phone — will sync when back online.', offline_bar: 'Offline — {n} entries waiting', offline_bar_1: 'Offline — 1 entry waiting',
      server_saved: 'Server is not answering. Saved on this phone — will sync shortly.',
      queued_entry: '✅ Saved {name} {amount}.', pending: '⏳ Not sent yet',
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
      keypad_amount: 'Enter amount', keypad_phone: 'Mobile number', done: 'Done', keypad_for_credit: '{name} — credit amount', keypad_for_payment: '{name} — amount paid',
      remind_all_btn: 'Remind everyone', remind_all_head: '{n} customers owe {due} — send one by one', remind_all_send: '📲 Send ➜', remind_all_skip: 'Skip',
      remind_all_stop: 'Stop here', remind_all_done: 'Done — reminded {n} customers.', remind_all_none: 'Nobody owes anything.',
      cash_sale_line: '{amount} goods — paid cash', plan_sale_cash: 'Goods {total} · paid fully in cash', plan_old_due_same: 'old balance stays {due}',
      fab_label: 'Ask or say anything', fab_title: 'Ask', fab_more: 'Ask more', fab_prompt: 'Speak — e.g. “Who owes me the most?”', close: 'Close',
      ob_skip: 'Skip', ob_next: 'Next', ob_start: 'Get started', ob_example: 'Example',
      ob1_title: 'Speak,', ob1_em: 'don’t type', ob1_raw: 'verma ji paid five hundred', ob1_paid: 'received', chip_name: 'name found', chip_amount: 'amount understood',
      ob1_stat: 'Typing: 30 seconds · Speaking: 3',
      ob2_title: 'Ask', ob2_em: 'anything', ob2_q: 'Who owes me the most?', ob2_a: 'Verma ji — ₹1,270, for 17 days.',
      ob3_title: 'Get paid', ob3_em: 'with reminders', ob3_msg: 'Hello Verma ji 🙏\nBalance due: ₹1,270\nTap to pay: UPI link',
      lang_step_title: 'Choose your language', setup_owner: 'Your name?', owner_ph: 'e.g. Ramesh',
      done_title: 'Welcome, {name}! 🙏', done_title_noname: 'Welcome! 🙏', done_sub: 'Your shop is ready. Hold the mic and say your first entry.',
      owner_line: '{name}’s shop', greet_morning: 'Good morning', greet_day: 'Hello', greet_evening: 'Good evening',
      greet_fact_today: 'Today so far: {credit} credit, {paid} received.', greet_fact_due: 'Total due {due}.',
      stock_demo: 'Add demo stock', stock_demo_confirm: 'Add demo stock? (the khata does not change)', stock_demo_replace: 'Replace the current stock?', stock_demo_done: 'Demo stock added.',
      plus_benefits: ['Stock insights', 'AI on every sentence', 'One khata on many phones', 'Cloud backup'], plus_price: '₹49/month', plus_on_btn: 'Turn on Plus (demo)',
      plus_demo_note: 'Demo: no money will be taken.', plus_on_toast: 'Plus on — free for the demo', plus_locked_say: 'This is part of Plus.',
      ins_title: 'Stock insights', ins_top: 'Top sellers', ins_soon: 'Running out soon', ins_days: 'in {n} days', ins_dead: 'Idle stock', ins_locked: 'locked',
      ins_reorder: 'Order list', ins_send_supplier: 'Send to supplier', ins_value: 'Total stock value', ins_none: 'Not enough sales yet for stock insights.',
      stock_last_in: 'in {date}', stock_last_sale: 'sold {date}',
      plan_total: 'total {amount}', plan_paid: '{amount} paid', plan_credit: '{amount} credit', plan_edit: 'Change entry', plan_delete: 'Remove entry',
      plan_new_customer: 'New customer', plan_customer_update: 'Update customer', plan_stock_out: 'Stock out', plan_threshold: 'Low-stock level',
      plan_supplier_order: 'Order to supplier', plan_setting: 'Setting', plan_saved: 'saved', plan_drop: 'Do not do this',
      tab_stock: 'Stock', stock_in_tag: 'Stock in', stock_sale_tag: 'Sold (cash)', stock_recount_tag: 'Count', stock_new_item: 'New item',
      stock_qty: 'How much?', stock_qty_q: 'How much? Say the quantity or tap ✎.', stock_card_say: 'Add to stock? Tap Correct.', stock_ledger_note: 'Stock only — not added to anyone\'s khata.',
      stock_saved: 'Stock updated.', stock_low_say: '{name} is low: {qty}.', stock_have: '{name}: {qty} left.', stock_not_listed: '{name} is not in the stock list.',
      stock_nothing_low: 'Nothing is running low.', stock_reorder: 'Order list', stock_reorder_say: '{n} items to order. Send on WhatsApp.', stock_threshold_tab: 'Change the low-stock level in the Stock tab.',
      stock_low: 'low', stock_on_hand: 'about this much left', stock_empty: 'No stock yet. Say: “10 kilo sugar came”', stock_paused_note: 'Stock is paused.',
      stock_on: 'Stock on', stock_pause: 'Pause stock for a while', stock_alerts: 'Say it out loud when something runs low', stock_distributor: 'Supplier\'s WhatsApp number',
      stock_export: 'CSV file', stock_reset: 'Erase stock', stock_reset_confirm: 'All stock will be erased (not the khata). Sure?',
      consent_title: 'Your khata, your choice', consent_text: 'We keep your shop\'s khata (customer names, numbers, credit and payments, and your voice recordings) on servers in India (Mumbai). Sarvam AI and Google are used to understand speech. You can erase everything at any time.',
      consent_privacy: 'Full details (Privacy)', consent_line: 'By starting you agree that we keep your khata in India and use AI to understand speech.',
      btn_google: 'I agree — sign in with Google', btn_guest: 'I agree — use without sign-in', btn_google_short: 'Sign in with Google', btn_google_again: 'Sign in with Google again',
      signin_again: 'Please sign in again', signin_again_note: 'Your unsent entries are safe on this phone. They are sent as soon as you sign in.', signin_failed: 'Sign-in did not work. Please try again.',
      start_fresh: '🔄 Start fresh on this phone', start_fresh_confirm: 'This khata will be removed from this phone. Sure?', start_fresh_hint: 'Nothing is deleted on the server; a new shop starts.',
      account: 'Account (sign-in)', logout: 'Log out', guest_line: 'Not signed in — this khata is only on this phone.',
      logout_queue_warn: '{n} entries are not sent yet. Logging out deletes them. Log out anyway?', merged_toast: 'Both phones\' khatas were joined ({n} entries).',
      play_failed: 'Could not play this voice clip right now.', kept_on_phone: 'The entry is saved on this phone and will be sent later.',
      no_mic: 'This browser has no speech input. Type below, or open in Chrome.',
      customers_title: 'Customers', search: 'Search by name…', days: 'days', days_due: 'due {n} days', list_summary: '{n} customers · {due} due · highest first', no_number: 'no number', add_number: '+ Add number', change_number: '✎ Change number',
      history: 'History', back: '← Back', receipts: 'WhatsApp receipt on every entry', play: 'Play voice', receipt_btn: '📲 Receipt',
      edit_entry: 'Change amount', delete_entry: 'Remove entry', delete_confirm: 'Remove for sure?', entry_changed: 'Amount changed: {amount}',
      empty_home: 'No entries yet. Hold the mic and say: “Ramu 100 credit”',
      shop_settings: 'Shop', shop_name: 'Shop name', upi: 'UPI ID', language: 'Language', save: 'Save',
      engine_title: 'Voice', voice_line: 'Voice: ✅ working · {engine}', voice_off: 'Voice: ⚠️ no mic in this browser — open Chrome',
      setup_title: 'Set up your shop', setup_lang: 'Choose your language', more_langs: 'More languages coming soon',
      setup_shop: 'Shop name?', setup_start: 'Start my shop', setup_demo: 'See the demo first', setup_start_noupi: 'Add UPI later — start my shop',
      setup_upi: 'UPI ID (to receive payments, optional)', setup_need_name: 'Please say or type your shop name.', setup_speak: '🎙 Speak',
      setup_need_upi: 'Say or type your UPI ID, so customers can pay you directly. No UPI ID? Tap "Add UPI later" below.',
      setup_bad_upi: 'This UPI ID looks wrong — e.g. sharma@okaxis. You can also say: "sharma at the rate okaxis".',
      setup_done: 'The khata for {name} is ready. Hold the mic and say your first entry.', wa_title: 'WhatsApp message ready', wa_send: '📲 Send on WhatsApp',
      wa_hint: 'Tap the button, WhatsApp opens, then press Send there.', reset_title: 'Demo', reset_empty: 'Wipe everything and start an empty khata', reset_demo: 'Bring back demo data',
      danger_title: 'Danger — deletes everything',
      reset_confirm: 'All entries will be deleted. Sure?', reset_done: 'Done.', upi_label: 'UPI ID',
      needs_key: 'coming soon'
    },
    // Regional languages (need the Sarvam key for speech): core screens. Missing keys fall back to
    // Hindi for Marathi (same script) and to English for Tamil, Bengali and Gujarati.
    mr: {
      tab_home: 'बोला', tab_customers: 'ग्राहक', tab_settings: 'दुकान', tab_stock: 'स्टॉक',
      today_credit: 'आज उधार दिले', today_paid: 'आज पैसे मिळाले', total_due: 'एकूण बाकी',
      credit_tag: 'उधार दिले', payment_tag: 'पैसे मिळाले', before: 'आधी बाकी', after: 'आता बाकी',
      you_said: 'तुम्ही म्हणालात', right: '✓ बरोबर आहे', wrong: '✗ चूक आहे', change_amt: '✎ रक्कम बदला', undo_btn: '↩ चूक झाली? काढा',
      examples_title: 'असे बोला', hold: 'दाबून बोला, मग सोडा', listening: 'ऐकतोय…', thinking: 'समजून घेतोय…',
      type_placeholder: 'किंवा इथे लिहा…', send: 'पाठवा', yes: '✓ हो', no: '✗ नाही',
      saved: 'सेव्ह झाले', saved_bal: 'सेव्ह. {name} चे आता {balance} बाकी.', cancelled: 'ठीक आहे, रद्द.', not_clear: 'आवाज स्पष्ट आला नाही, पुन्हा बोला.',
      ask_amount: 'किती रुपये?', ask_customer: 'कोणाच्या खात्यात?', new_tag: 'नवीन ग्राहक',
      history: 'हिशोब', back: '← मागे', customers_title: 'ग्राहक', search: 'नावाने शोधा…', no_number: 'नंबर नाही', remind: '📲 आठवण करून द्या',
      shop_settings: 'दुकान', shop_name: 'दुकानाचे नाव', language: 'भाषा', save: 'सेव्ह करा', voice_line: 'आवाज: ✅ चालू आहे · {engine}',
      readback_credit: '{name}, {amount} उधार. बरोबर?', readback_payment: '{name} ने {amount} दिले. बरोबर?', readback_ok: 'बरोबर?',
      col_date: 'तारीख', col_credit: 'उधार', col_paid: 'जमा', col_bal: 'बाकी', total_credit: 'एकूण उधार', total_paid: 'एकूण जमा',
      wa_send: '📲 WhatsApp वर पाठवा', wa_title: 'WhatsApp संदेश तयार', balance_is: '{name} चे {balance} बाकी आहे.', balance_clear: '{name} चे काही बाकी नाही.',
      lang_title: 'भाषा निवडा', lang_done: 'आता मी मराठीत बोलेन.', empty_home: 'अजून काही हिशोब नाही. माइक दाबा आणि बोला: “रामू 100 उधार”',
      plan_saved: 'सेव्ह', saving_in: 'सेकंदात सेव्ह होईल — थांबवण्यासाठी "नाही" म्हणा', remind_all_btn: 'सर्वांना आठवण करा', add_phone_btn: '📱 नंबर जोडा'
    },
    ta: {
      tab_home: 'பேசு', tab_customers: 'வாடிக்கையாளர்', tab_settings: 'கடை', tab_stock: 'சரக்கு',
      today_credit: 'இன்று கடன் கொடுத்தது', today_paid: 'இன்று கிடைத்த பணம்', total_due: 'மொத்த பாக்கி',
      credit_tag: 'கடன் கொடுத்தது', payment_tag: 'பணம் கிடைத்தது', before: 'முன் பாக்கி', after: 'இப்போது பாக்கி',
      you_said: 'நீங்கள் சொன்னது', right: '✓ சரி', wrong: '✗ தவறு', change_amt: '✎ தொகையை மாற்று', undo_btn: '↩ தவறா? நீக்கு',
      examples_title: 'இப்படிச் சொல்லுங்கள்', hold: 'அழுத்திப் பேசுங்கள், பின் விடுங்கள்', listening: 'கேட்கிறேன்…', thinking: 'புரிந்துகொள்கிறேன்…',
      type_placeholder: 'அல்லது இங்கே எழுதுங்கள்…', send: 'அனுப்பு', yes: '✓ ஆம்', no: '✗ இல்லை',
      saved: 'சேமிக்கப்பட்டது', saved_bal: 'சேமித்தது. {name} இப்போது {balance} பாக்கி.', cancelled: 'சரி, ரத்து.', not_clear: 'குரல் தெளிவாக இல்லை, மீண்டும் சொல்லுங்கள்.',
      ask_amount: 'எத்தனை ரூபாய்?', ask_customer: 'யாருடைய கணக்கில்?', new_tag: 'புதிய வாடிக்கையாளர்',
      history: 'கணக்கு', back: '← பின்', customers_title: 'வாடிக்கையாளர்கள்', search: 'பெயரால் தேடு…', no_number: 'எண் இல்லை', remind: '📲 நினைவூட்டு',
      shop_settings: 'கடை', shop_name: 'கடையின் பெயர்', language: 'மொழி', save: 'சேமி', voice_line: 'குரல்: ✅ இயங்குகிறது · {engine}',
      readback_credit: '{name}, {amount} கடன். சரியா?', readback_payment: '{name} {amount} கொடுத்தார். சரியா?', readback_ok: 'சரியா?',
      col_date: 'தேதி', col_credit: 'கடன்', col_paid: 'வரவு', col_bal: 'பாக்கி', total_credit: 'மொத்த கடன்', total_paid: 'மொத்த வரவு',
      wa_send: '📲 WhatsApp-ல் அனுப்பு', wa_title: 'WhatsApp செய்தி தயார்', balance_is: '{name} {balance} பாக்கி.', balance_clear: '{name} பாக்கி இல்லை.',
      lang_title: 'மொழியைத் தேர்ந்தெடுங்கள்', lang_done: 'இனி நான் தமிழில் பேசுவேன்.', empty_home: 'இன்னும் கணக்கு இல்லை. மைக்கை அழுத்தி சொல்லுங்கள்: “ராமு 100 கடன்”',
      plan_saved: 'சேமித்தது', saving_in: 'வினாடியில் சேமிக்கப்படும் — நிறுத்த "இல்லை" சொல்லுங்கள்', remind_all_btn: 'எல்லோருக்கும் நினைவூட்டு', add_phone_btn: '📱 எண் சேர்'
    },
    bn: {
      tab_home: 'বলুন', tab_customers: 'গ্রাহক', tab_settings: 'দোকান', tab_stock: 'স্টক',
      today_credit: 'আজ ধার দেওয়া', today_paid: 'আজ টাকা পাওয়া', total_due: 'মোট বাকি',
      credit_tag: 'ধার দেওয়া', payment_tag: 'টাকা পাওয়া', before: 'আগের বাকি', after: 'এখন বাকি',
      you_said: 'আপনি বললেন', right: '✓ ঠিক আছে', wrong: '✗ ভুল', change_amt: '✎ টাকা বদলান', undo_btn: '↩ ভুল হয়েছে? মুছুন',
      examples_title: 'এভাবে বলুন', hold: 'চেপে ধরে বলুন, তারপর ছাড়ুন', listening: 'শুনছি…', thinking: 'বুঝছি…',
      type_placeholder: 'অথবা এখানে লিখুন…', send: 'পাঠান', yes: '✓ হ্যাঁ', no: '✗ না',
      saved: 'সেভ হয়েছে', saved_bal: 'সেভ। {name} এর এখন {balance} বাকি।', cancelled: 'ঠিক আছে, বাতিল।', not_clear: 'আওয়াজ পরিষ্কার নয়, আবার বলুন।',
      ask_amount: 'কত টাকা?', ask_customer: 'কার খাতায়?', new_tag: 'নতুন গ্রাহক',
      history: 'হিসাব', back: '← ফিরে যান', customers_title: 'গ্রাহক', search: 'নাম দিয়ে খুঁজুন…', no_number: 'নম্বর নেই', remind: '📲 মনে করান',
      shop_settings: 'দোকান', shop_name: 'দোকানের নাম', language: 'ভাষা', save: 'সেভ করুন', voice_line: 'আওয়াজ: ✅ চালু · {engine}',
      readback_credit: '{name}, {amount} ধার। ঠিক?', readback_payment: '{name} {amount} দিলেন। ঠিক?', readback_ok: 'ঠিক?',
      col_date: 'তারিখ', col_credit: 'ধার', col_paid: 'জমা', col_bal: 'বাকি', total_credit: 'মোট ধার', total_paid: 'মোট জমা',
      wa_send: '📲 WhatsApp-এ পাঠান', wa_title: 'WhatsApp বার্তা তৈরি', balance_is: '{name} এর {balance} বাকি।', balance_clear: '{name} এর কোনো বাকি নেই।',
      lang_title: 'ভাষা বেছে নিন', lang_done: 'এখন থেকে আমি বাংলায় কথা বলব।', empty_home: 'এখনও কোনো হিসাব নেই। মাইক চেপে বলুন: “রামু 100 ধার”',
      plan_saved: 'সেভ', saving_in: 'সেকেন্ডে সেভ হবে — থামাতে "না" বলুন', remind_all_btn: 'সবাইকে মনে করান', add_phone_btn: '📱 নম্বর যোগ করুন'
    },
    gu: {
      tab_home: 'બોલો', tab_customers: 'ગ્રાહક', tab_settings: 'દુકાન', tab_stock: 'સ્ટોક',
      today_credit: 'આજે ઉધાર આપ્યું', today_paid: 'આજે પૈસા મળ્યા', total_due: 'કુલ બાકી',
      credit_tag: 'ઉધાર આપ્યું', payment_tag: 'પૈસા મળ્યા', before: 'પહેલાં બાકી', after: 'હવે બાકી',
      you_said: 'તમે કહ્યું', right: '✓ સાચું છે', wrong: '✗ ખોટું છે', change_amt: '✎ રકમ બદલો', undo_btn: '↩ ભૂલ થઈ? હટાવો',
      examples_title: 'આ રીતે બોલો', hold: 'દબાવીને બોલો, પછી છોડો', listening: 'સાંભળું છું…', thinking: 'સમજું છું…',
      type_placeholder: 'અથવા અહીં લખો…', send: 'મોકલો', yes: '✓ હા', no: '✗ ના',
      saved: 'સેવ થયું', saved_bal: 'સેવ. {name} ના હવે {balance} બાકી.', cancelled: 'ઠીક છે, રદ.', not_clear: 'અવાજ સ્પષ્ટ નથી, ફરી બોલો.',
      ask_amount: 'કેટલા રૂપિયા?', ask_customer: 'કોના ખાતામાં?', new_tag: 'નવો ગ્રાહક',
      history: 'હિસાબ', back: '← પાછા', customers_title: 'ગ્રાહકો', search: 'નામથી શોધો…', no_number: 'નંબર નથી', remind: '📲 યાદ અપાવો',
      shop_settings: 'દુકાન', shop_name: 'દુકાનનું નામ', language: 'ભાષા', save: 'સેવ કરો', voice_line: 'અવાજ: ✅ ચાલુ છે · {engine}',
      readback_credit: '{name}, {amount} ઉધાર. બરાબર?', readback_payment: '{name} એ {amount} આપ્યા. બરાબર?', readback_ok: 'બરાબર?',
      col_date: 'તારીખ', col_credit: 'ઉધાર', col_paid: 'જમા', col_bal: 'બાકી', total_credit: 'કુલ ઉધાર', total_paid: 'કુલ જમા',
      wa_send: '📲 WhatsApp પર મોકલો', wa_title: 'WhatsApp સંદેશ તૈયાર', balance_is: '{name} ના {balance} બાકી છે.', balance_clear: '{name} નું કંઈ બાકી નથી.',
      lang_title: 'ભાષા પસંદ કરો', lang_done: 'હવે હું ગુજરાતીમાં વાત કરીશ.', empty_home: 'હજી કોઈ હિસાબ નથી. માઇક દબાવીને બોલો: “રામુ 100 ઉધાર”',
      plan_saved: 'સેવ', saving_in: 'સેકંડમાં સેવ થશે — રોકવા "ના" બોલો', remind_all_btn: 'બધાને યાદ અપાવો', add_phone_btn: '📱 નંબર ઉમેરો'
    }
  };
  const LANGS = [
    { code: 'hi', label: 'हिन्दी', sub: 'Hindi / Hinglish', bcp: 'hi-IN', hello: 'नमस्ते, हिंदी चुनी गई' },
    { code: 'en', label: 'English', sub: 'English (India)', bcp: 'en-IN', hello: 'English selected' },
    { code: 'mr', label: 'मराठी', sub: 'Marathi', bcp: 'mr-IN', hello: 'नमस्कार, मराठी निवडली', needsKey: true },
    { code: 'ta', label: 'தமிழ்', sub: 'Tamil', bcp: 'ta-IN', hello: 'வணக்கம், தமிழ் தேர்ந்தெடுக்கப்பட்டது', needsKey: true },
    { code: 'bn', label: 'বাংলা', sub: 'Bengali', bcp: 'bn-IN', hello: 'নমস্কার, বাংলা বেছে নেওয়া হলো', needsKey: true },
    { code: 'gu', label: 'ગુજરાતી', sub: 'Gujarati', bcp: 'gu-IN', hello: 'નમસ્તે, ગુજરાતી પસંદ કરી', needsKey: true }
  ];

  // ---------------------------------------------------------------------------
  // App state
  // ---------------------------------------------------------------------------
  const app = {
    state: null, config: { stt: 'browser', tts: 'browser', llm: false, keys: {} },
    tab: 'home', detailId: null, ctx: null, failures: 0, listening: false, countdown: null,
    queue: JSON.parse(localStorage.getItem('bk_queue') || '[]')
  };
  // the screen language: hi, en, or a regional one with its own table (mr, ta, bn, gu)
  const uiLang = () => { const l = app.state && app.state.shop.language; return l && T[l] ? l : 'hi'; };
  function t(key, vars) {
    const l = uiLang(), fb = l === 'mr' || l === 'hi' ? T.hi : T.en;
    let s = (T[l][key] != null ? T[l][key] : fb[key] != null ? fb[key] : T.hi[key]) || key;
    for (const k in vars || {}) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }
  const speechLang = () => (LANGS.find((l) => l.code === (app.state ? app.state.shop.language : 'hi')) || LANGS[0]).bcp;
  const customers = () => (app.state ? app.state.customers : []);
  const customerById = (id) => customers().find((c) => c.id === id);
  const nameOf = (c) => (c ? c.display_name : '');
  const spokenAmount = (n) => (uiLang() === 'en' ? n + ' rupees' : n + ' रुपये');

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
  const Auth = window.BolAuth || null;
  const authCfg = () => (app.config && app.config.auth) || null;
  const signedIn = () => !!(Auth && authCfg() && Auth.isSignedIn());
  // Every /api/ call carries this phone's khata id, and the sign-in token when signed in (ADR 004).
  // A dead session never throws here: the server's 401 keeps queued entries on the phone.
  window.fetch = async (u, o) => {
    if (typeof u === 'string' && u.startsWith('/api/')) {
      o = Object.assign({}, o);
      let auth = {};
      if (signedIn()) {
        try { auth = await Auth.getAuthHeader(authCfg()); }
        catch (e) { if (e && e.code === 'session_dead') showSignInAgain(); }
      }
      o.headers = Object.assign({}, o.headers, { 'X-Khata': KHATA }, auth);
      const res = await rawFetch(u, o);
      if (res.status === 401 && signedIn()) {
        const body = await res.clone().json().catch(() => null);
        const code = body && body.error;
        if (code === 'auth_expired') {
          // one silent refresh, then the same request once more
          try { await Auth.refresh(authCfg()); const again = await Auth.getAuthHeader(authCfg()); o.headers = Object.assign({}, o.headers, again); return rawFetch(u, o); }
          catch (e) { showSignInAgain(); }
        } else if (code === 'sign_in_required' || code === 'session_dead' || code === 'auth_invalid') showSignInAgain();
      }
      return res;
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

  // State paging: GET /api/state carries the last 90 days (entries_from, has_older). The answer to a
  // save carries only the newest entries (entries_partial): keep the older ones this phone already has.
  // Only entries older than the oldest one sent are kept, so a deleted recent entry never comes back.
  const PARTIAL_N = 60;
  function setState(s) {
    if (!s) return app.state;
    const old = app.state;
    if (s.entries_partial && old && Array.isArray(old.entries) && (Number(old.gen) || 0) === (Number(s.gen) || 0)) {
      const sent = s.entries || [];
      const oldest = sent.length >= PARTIAL_N ? sent[sent.length - 1].created_at : null;
      const ids = new Set(sent.map((e) => e.id));
      const keep = oldest ? old.entries.filter((e) => !ids.has(e.id) && e.created_at < oldest) : [];
      // fewer than the page size = the server sent every entry there is: nothing older exists
      s = Object.assign({}, s, { entries: sent.concat(keep), entries_partial: false, entries_from: oldest ? old.entries_from : null, has_older: oldest ? old.has_older : false });
    }
    app.state = s;
    return s;
  }
  // Older months for shop answers ("pichle mahine kitna udhaar"): GET /api/entries?month=YYYY-MM.
  // fromDay null = everything. Offline: answer from what the phone has.
  async function ensureEntriesFrom(fromDay) {
    const st = app.state;
    if (!st || !st.has_older || !st.entries_from) return;
    let month = st.entries_from.slice(0, 7), more = true;
    const ids = new Set(st.entries.map((e) => e.id));
    for (let i = 0; i < 36 && more && (fromDay == null || month >= fromDay.slice(0, 7)); i++) {
      let res;
      try { res = await api('/api/entries?month=' + month); } catch (e) { return; }
      for (const e of res.entries || []) if (!ids.has(e.id)) { ids.add(e.id); st.entries.push(e); }
      more = !!res.has_older;
      const [y, m] = month.split('-').map(Number);
      month = m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0');
    }
    st.entries_from = fromDay && more ? (month + '-01') : null;
    st.has_older = more && fromDay != null;
  }

  // "Keep it on the phone and retry" errors: no answer at all (network down) or the server/database is
  // down (5xx). A 4xx means the request itself was rejected, so retrying the same thing will not help.
  // Kept on the phone and retried: no answer at all, server/database down (5xx incl. 507 disk_full),
  // 401 (khata/sign-in), 408 and 429 (limits). Any other 4xx refuses that one request for good, so it is
  // dropped (with the shopkeeper's own words shown) and the rest of the queue keeps flowing.
  const retryable = (e) => !e || !e.status || e.status >= 500 || [401, 408, 429].includes(e.status);
  // The server's own words for an error (message_hi / message_en), in the UI language
  const srvMsg = (body) => { if (!body) return ''; const l = uiLang(); return body['message_' + l] || (l === 'hi' || l === 'mr' ? body.message_hi : body.message_en) || ''; };
  const errMsg = (e) => srvMsg(e && e.body) || String((e && e.message) || e);

  // Speech/AI limits (rate_limited, ai_budget_exceeded, ai_failed): carry on with Chrome speech + the
  // rules parser, which is the zero-key path that always works. `until` = when to try the keys again.
  let keyedConfig = null, keylessTimer = null;
  function goKeyless(body, untilMs) {
    if (!keyedConfig) keyedConfig = { stt: app.config.stt, tts: app.config.tts, llm: app.config.llm, ai: app.config.ai };
    if (SR) app.config.stt = 'browser';
    app.config.tts = 'browser'; app.config.llm = false; app.config.ai = null;
    app.keylessNote = srvMsg(body) || app.keylessNote || '';
    clearTimeout(keylessTimer);
    if (untilMs) keylessTimer = setTimeout(() => { if (keyedConfig && !(app.config.budget && app.config.budget.over)) { Object.assign(app.config, keyedConfig); fixStt(); } keyedConfig = null; app.keylessNote = ''; renderOfflineBar(); }, untilMs);
    renderOfflineBar();
  }
  // a JSON error body from a raw fetch() response (speech/AI routes), or null
  async function errBody(res) { try { return await res.json(); } catch (e) { return null; } }
  function handleAiError(status, body) {
    const code = body && body.error;
    if (status === 503 && code === 'ai_budget_exceeded') { app.config.budget = { over: true, message_hi: body.message_hi, message_en: body.message_en }; goKeyless(body); return true; }
    if (status === 429 && code === 'rate_limited') { goKeyless(body, Math.min(3600, Math.max(30, Number(body.retry_after) || 60)) * 1000); return true; }
    if (status === 502 && body && body.fallback === 'browser') { goKeyless(body, 60000); return true; }
    // paid routes before the shop is set up: the phone's own speech + rules until setup is done
    if (status === 403 && code === 'khata_not_saved') { goKeyless(body, 60000); return true; }
    return false;
  }

  // The last khata the server sent, kept on this phone so the app can open with no internet (F34).
  // Stored per khata id, so another khata's numbers can never appear here.
  const STATE_KEY = 'bk_state_' + KHATA;
  function cacheState() {
    if (!app.state || app.offline || app.signingOut) return;     // never write the khata back after sign-out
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

  function saveQueue() { if (app.signingOut) return; try { localStorage.setItem('bk_queue', JSON.stringify(app.queue)); } catch (e) { /* storage full */ } }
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
    if (uiLang() !== 'hi') return s;               // Roman → Devanagari only helps the Hindi voice
    return s.replace(/[A-Za-z]+/g, (w) => DEVA[w.toLowerCase()] || w);
  }
  function pickVoice(lang) {
    const voices = speechSynthesis.getVoices();
    const want = voices.filter((x) => x.lang === lang || (x.lang && x.lang.replace('_', '-') === lang));
    return want.find((x) => /google/i.test(x.name)) || want[0] || voices.find((x) => x.lang && x.lang.startsWith(lang.slice(0, 2)));
  }
  // blob: URLs hold the audio in memory until revoked; cheap phones run out quickly
  // Phones only let a page play sound from an <audio> element that was "unlocked" by a tap. The AI's voice
  // arrives after a network wait (no longer inside the tap), so we unlock ONE shared element on the first
  // touch and reuse it for every reply.
  const sharedAudio = new Audio();
  let audioUnlocked = false;
  const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    try { sharedAudio.src = SILENT_WAV; const p = sharedAudio.play(); if (p && p.catch) p.catch(() => { audioUnlocked = false; }); } catch (e) { audioUnlocked = false; }
    try { if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch (e) { /* ignore */ }
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
  function playBlob(blob) {
    const url = URL.createObjectURL(blob);
    const a = sharedAudio;
    a.onended = null; a.onerror = null;
    a.src = url;
    let freed = false;
    a.free = () => { if (!freed) { freed = true; URL.revokeObjectURL(url); } };
    return a;
  }
  function stopSpeaking() {
    if (window.speechSynthesis) speechSynthesis.cancel();
    if (currentAudio) { currentAudio.pause(); if (currentAudio.free) currentAudio.free(); currentAudio = null; }
  }
  // Automated test browsers (navigator.webdriver; never set on a real phone) must not talk through the
  // computer's speakers: same timing and the same lastSpoken / window.BolKhata.spoken record, no sound.
  const silent = !!navigator.webdriver;
  const spokenLog = [];
  async function quietPause() { speakingUntil = Date.now() + 300; await new Promise((r) => setTimeout(r, 300)); speakingUntil = Date.now(); }
  async function speak(text) {
    stopSpeaking();
    if (!text) return;
    lastSpoken = text;
    spokenLog.push(text); if (spokenLog.length > 50) spokenLog.shift();
    if (app.config.tts === 'sarvam') {
      try {
        const res = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: app.state.shop.language }) });
        if (!res.ok) handleAiError(res.status, await errBody(res));
        if (res.ok) {
          const blob = await res.blob();
          if (silent) { await quietPause(); return; }
          const a = currentAudio = playBlob(blob);
          speakingUntil = Date.now() + 15000;
          // played = true only if the phone actually allowed the sound; otherwise fall back to the phone's own voice
          const played = await new Promise((resolve) => { a.onended = () => resolve(true); a.onerror = () => resolve(false); const p = a.play(); if (p && p.catch) p.catch(() => resolve(false)); });
          a.free();
          speakingUntil = Date.now();
          if (played) return;
        }
      } catch (e) { /* fall through to browser voice */ }
    }
    if (!window.speechSynthesis) return;
    if (silent) { await quietPause(); return; }
    speakingUntil = Date.now() + 15000;
    await new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(spokenForm(text));
      const lang = speechLang();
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
        app.micOpenAt = Date.now();     // the recording really started (tests wait for this)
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
          // with AI on, one call hears AND reads the sentence (ADR 002); else speech-to-text only
          const route = app.config.understand ? '/api/understand' : '/api/stt';
          const res = await fetch(route + '?lang=' + app.state.shop.language, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
          if (!res.ok) {
            const body = await errBody(res);
            if (res.status === 413 || res.status === 415) return { transcript: '', blob, serverError: srvMsg(body) };
            if (!handleAiError(res.status, body) && SR) goKeyless(body, 60000);
            const m = srvMsg(body); if (m) toast(m);
            return { transcript: '', blob };
          }
          const j = await res.json();
          if (j.fallback_reason === 'budget' && j.message_hi) handleAiError(503, Object.assign({ error: 'ai_budget_exceeded' }, j));
          return { transcript: j.transcript || '', blob, aiRead: j.ai && j.ai.result ? j.ai.result : null };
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
      const { transcript, candidates, blob, serverError, aiRead } = await autoSession.stop();
      autoSession = null;
      setMicState('idle');
      if (serverError && !transcript) { toast(serverError); return; }   // keep the card; just say why
      if (!transcript || app.ctx !== ctxAtStart || soundsLikeUs(transcript)) return;
      handleUtterance(transcript, blob, candidates, { auto: true, aiRead });
    } catch (e) { autoSession = null; setMicState('idle'); }
  }
  function cancelAutoListen() { if (autoSession) { const s = autoSession; autoSession = null; s.stop().catch(() => {}); } }

  // ---------------------------------------------------------------------------
  // The conversation: every utterance goes through here
  // ---------------------------------------------------------------------------
  const MIC_ERRORS = {
    'not-allowed': { hi: 'माइक की अनुमति दीजिए: ऊपर पते वाली पट्टी में माइक का निशान दबाइए।', en: 'Please allow the microphone: click the mic icon in the address bar.' },
    'service-not-allowed': { hi: 'माइक की अनुमति दीजिए: ऊपर पते वाली पट्टी में माइक का निशान दबाइए।', en: 'Please allow the microphone: click the mic icon in the address bar.' },
    'audio-capture': { hi: 'माइक नहीं मिला। माइक जोड़िए या दूसरा माइक चुनिए।', en: 'No microphone found. Connect or choose a microphone.' },
    'network': { hi: 'इंटरनेट धीमा है। फिर बोलिए।', en: 'The internet is slow. Please say it again.' }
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
    // anything said ends a "remind everyone" run, except answers to its own add-number step
    if (app.remindAll && !(ctx && (ctx.type === 'phone' || ctx.type === 'link'))) app.remindAll = null;
    if (!text || !text.trim()) return opts.auto ? null : sayAndShowError(t('not_clear'));

    // "English mein baat karo" / "madad" work even while a card is open
    const early = P.parseCommand(text);
    if (early && ['set_language', 'help'].includes(early.cmd)) { stopCountdown(); cancelAutoListen(); app.ctx = null; return runCommand(early); }

    // the assistant asked a follow-up ("क्या-क्या मँगवाना है?"): the reply continues the same conversation
    if (ctx && ctx.type === 'ask') {
      const plan = await askAssistant(text);
      if (plan) return showPlan(plan, text);
      app.ctx = null;
      if (opts.auto) return;
    }
    // a plan waiting for its one tap: "haan" / "nahi" work too
    if (ctx && ctx.type === 'plan') {
      const pr = P.parse(text, { customers: customers() });
      if (pr.isConfirm && !pr.isDeny) return confirmCtx();
      if (pr.isDeny) return cancelCtx();
      if (opts.auto) return;
    }
    // a card is waiting for an answer
    if (ctx && ctx.type !== 'ask' && ctx.type !== 'plan') {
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
    if (app.config.stock && app.stock && app.stock.enabled && STOCK_REPORT_RE.test(text)) return showInsightsByVoice();
    // ADR 005: with AI on, the shop assistant reads every sentence first; rules only as the fallback
    if (useAssistant()) {
      const plan = await askAssistant(text, blob);
      if (plan) { app.failures = 0; return showPlan(plan, text); }
    }
    const cmd = P.parseCommand(text);
    if (cmd) return runCommand(cmd);
    let r = P.parse(text, { customers: customers() });

    // With a key, the AI reads every money sentence (any language). The rules answer is the
    // fallback, and the AI's answer is only used after P.decideAi() checks it.
    const money = ['credit', 'payment', 'multi', 'unknown'].includes(r.intent) || r.confidence < 0.85 || (r.intent === 'balance_query' && !r.customer);
    if (app.config.llm && money && r.intent !== 'add_phone' && !r.isConfirm && !r.isDeny && !(r.flags && r.flags.notEntry)) {
      setLive(text + '  · ' + t('thinking'));
      // ADR 002: the AI reads the sentence; P.decideAi checks every rupee and name against what was said
      // and decides (rules card on any doubt; auto-save only for the rules' own confident entry).
      const mode = app.config.ai_mode === 'ai_first' || app.config.ai_mode === 'first' ? 'ai_first' : 'assist';
      const reads = [];
      const a1 = opts.aiRead || await askAi(text);
      if (a1) reads.push(a1);
      let d = P.decideAi(r, reads, text, customers(), { mode });
      if (d.needSecondRead) { const a2 = await askAi(text); if (a2) { reads.push(a2); d = P.decideAi(r, reads, text, customers(), { mode }); } }
      // "kitna baaki" with nobody named is really a shop question when the AI says so (decideAi only
      // treats unknown / no-amount entries as "no entry"; reported to voice-nlu)
      if (r.intent === 'balance_query' && !r.customer && !(r.flags && r.flags.ambiguous) && a1 && a1.intent === 'question') d = { result: Object.assign({}, r, { intent: 'question' }), autoSave: false };
      setLive(text);                               // drop the "· समझ रहा हूँ…" part once the AI has answered (or not)
      if (reads.length) {
        r = d.result;
        if (!d.autoSave && r.confidence != null) r.confidence = Math.min(r.confidence, 0.8);
      }
    }
    // no customer in it and stock is on: "10 kilo cheeni aayi" is a stock sentence (classify returns null
    // for anything with udhaar / jama / diye or a known customer, so the ledger keeps those)
    if (stockOn() && !r.customer && r.intent !== 'multi' && r.intent !== 'command' && !(r.flags && r.flags.ambiguous)) {
      let c = null;
      try { c = Stock.classify(text, stockItems()); } catch (e) { c = null; }
      if (c && c.kind) return showStockCard(c, text);
    }
    if (unsureHeard && r.confidence != null) r.confidence = Math.min(r.confidence, 0.6);   // the guesses disagreed: show the card
    r.blob = blob;
    r.audioPromise = blob && blob.size > 1500 ? uploadAudio(blob) : null;
    await runIntent(r);
  }

  async function askAi(text) {
    try {
      const call = app.config.understand ? post('/api/understand', { text }) : post('/api/parse', { text });
      const res = await Promise.race([call, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4500))]);
      if (app.config.understand) {
        if (res && res.message_hi && res.fallback_reason === 'budget') handleAiError(503, Object.assign({ error: 'ai_budget_exceeded' }, res));
        return res && res.ai && res.ai.result ? res.ai.result : null;
      }
      return res && res.result ? res.result : null;
    } catch (e) { if (e && e.status) handleAiError(e.status, e.body); return null; }   // the rules card is shown instead
  }

  async function uploadAudio(blob) {
    try {
      // a webm from MediaRecorder may say "audio/webm;codecs=opus": the server wants audio/*
      const res = await fetch('/api/audio', { method: 'POST', headers: { 'Content-Type': /^audio\//.test(blob.type) ? blob.type : 'audio/webm' }, body: blob });
      if (!res.ok) {
        // the entry is saved anyway, only the voice clip is not kept: say so once, quietly
        const body = await errBody(res);
        if (res.status === 507 || res.status === 413) { const m = srvMsg(body); if (m) toast(m); }
        return null;
      }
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
      case 'remind_all':
        app.failures = 0;
        return startRemindAll(r.min_due != null ? r.min_due : r.minDue, r.reminderLanguage, !!r.strict);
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
      case 'shop_query': {
        // P0-5: shop questions ("kal kitna udhaar diya", "sabse zyada baaki kiska") answered on the phone
        // from the khata's own entries; no AI, no network. Devanagari for the Hindi UI.
        // balances need every entry; a period total needs that period: fetch older months if the phone lacks them
        const q = r.query || {};
        const whole = ['total_due', 'top_due', 'longest_unpaid'].includes(q.metric);
        const period = q.period || (whole ? 'all' : 'today');
        const range = window.BolAnswers.periodRange(period, new Date());
        await ensureEntriesFrom(whole || period === 'all' ? null : range.from);
        const ans = window.BolAnswers.answerShopQuery(r.query, { customers: app.state.customers, entries: app.state.entries }, new Date());
        app.failures = 0;
        return showInfo(uiLang() === 'en' ? ans.en : (ans.hi_deva || ans.hi));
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
      ${r.intent === 'credit' ? stockLineHtml(stockLinesFor(r.text)) : ''}
      ${balanceLine(before, r.amount, r.intent)}
      ${alert ? `<div class="alert">⚠️ ${esc(alert)}</div>` : ''}
      ${r.text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(r.text)}”</div>` : ''}
      ${r.aiNote && r.aiNote !== 'not_entry' ? `<div class="ai-note ${r.aiNote}">${t(r.aiNote === 'fixed' || r.aiNote === 'ai' ? 'ai_fixed' : r.aiNote === 'unsure' ? 'ai_unsure' : 'ai_agree').replace('Sarvam AI', app.config.ai === 'sarvam' ? 'Sarvam AI' : 'AI')}</div>` : ''}
      ${auto ? `<div class="countdown"><div id="cdbar"></div></div><div class="countdown-label" id="cdlabel"></div>` : ''}
      <button class="btn link" data-act="keypad-amount">${t('change_amt')}</button>
      <div class="actions two card-actions">
        <button class="btn yes" data-act="confirm" ${r.amount == null ? 'disabled' : ''}>${t('right')}</button>
        <button class="btn no" data-act="cancel">${t('wrong')}</button>
      </div></div>`;
  }

  async function showChooseCard(r, link) {
    app.ctx = { type: 'choose', candidates: r.candidates, base: r, multi: link && link.multi, tx: link && link.tx };
    const names = r.candidates.map((c) => (c.isNew ? t('new_tag') + ' ' + c.name : c.name));
    const q = t('which', { a: names[0], b: names.slice(1).join(t('or')) || '' });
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
  // inPurchase: the "goods = cash + udhaar" banner above already says the cash is not in the khata
  function txRowHtml(tx, inPurchase) {
    if (tx.cashForPurchase) {
      return `<div class="tx-row cash"><div class="tag cash">💵 ${t('cash_tag')}</div>
        <div class="tx-amt">${rupees(tx.amount || 0)}</div>
        <button class="tx-edit" data-act="edit-tx" data-i="${tx.i}" aria-label="${t('change_amt')}">✎</button>
        ${inPurchase ? '' : `<div class="tx-items">${t('cash_note')}</div>`}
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
    return parts.join(' ') + ' ' + t('readback_ok');
  }
  async function showMultiCard(r) {
    app.ctx = { type: 'multi', data: r };
    const groups = multiGroups(r);
    const missing = r.transactions.some((tx) => tx.amount == null);
    renderStage(`<div class="card entry ${groups.length === 1 && groups[0].rows.every((x) => x.intent === 'payment' && !x.cashForPurchase) ? 'payment' : 'credit'}">
      ${groups.map((g) => `<div class="tx-group">
        ${g.isNew ? `<div class="tag new">✨ ${t('new_tag')}</div>` : ''}
        <div class="who-row"><div class="who">${esc(g.name)}</div>${g.isNew ? `<button class="btn link inline" data-act="edit-name" data-name="${esc(g.name)}">${t('edit_name')}</button>` : ''}</div>
        ${purchaseLine(g, r)}${g.rows.map((tx) => txRowHtml(tx, !!purchaseLine(g, r))).join('')}
        ${balanceLineRaw(g.before, g.after)}
      </div>`).join('')}
      ${stockLineHtml(stockLinesFor(r.text))}
      ${r.mismatch ? `<div class="alert">⚠️ ${esc(t('mismatch', { total: rupees(r.mismatch.total), paid: rupees(r.mismatch.paid), credit: rupees(r.mismatch.credit) }))}</div>` : ''}
      ${r.text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(r.text)}”</div>` : ''}
      ${r.aiNote && r.aiNote !== 'not_entry' ? `<div class="ai-note ${r.aiNote}">${t(r.aiNote === 'fixed' || r.aiNote === 'ai' ? 'ai_fixed' : r.aiNote === 'unsure' ? 'ai_unsure' : 'ai_agree').replace('Sarvam AI', app.config.ai === 'sarvam' ? 'Sarvam AI' : 'AI')}</div>` : ''}
      <div class="actions two card-actions">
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
          amount: tx.amount, items: (tx.items && tx.items.length ? tx.items : (cashTx && cashTx.items) || []), note, transcript: r.text || '', confidence: r.confidence, audio_id: audioId, created_at: new Date().toISOString(), gen: Number(app.state.gen) || 0
        });
        ids.push(res.entry.id);
        if (tx.intent === 'credit' && !r._saleDone) { r._saleDone = true; recordSale(res.entry, r.text); }
        setState(res.state);
      }
    } catch (e) { toast(errMsg(e)); }
    render();
    setLive('');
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
    app.ctx = null; app.failures = 0; setLive('');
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
      <div class="amount">${rupees(c.balance)}</div>${c.overdue ? `<span class="badge red">${t('days_due', { n: c.due_days })}</span>` : ''}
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
    if (ctx.type === 'stock') return saveStock(ctx);
    if (ctx.type === 'plan') return confirmPlan(ctx);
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
    app.ctx = null; app.remindAll = null; setLive('');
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
    setState(res.state);
    return res.customer;
  }

  async function saveEntry(r, opts) {
    opts = opts || {};
    const audioId = r.audioPromise ? await Promise.race([r.audioPromise, new Promise((res) => setTimeout(() => res(null), 2500))]) : null;
    const payload = {
      client_id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      customer_id: r.customer.id, intent: r.intent, amount: r.amount, items: r.items || [],
      transcript: r.text || '', confidence: r.confidence, audio_id: audioId, created_at: new Date().toISOString(),
      gen: Number(app.state.gen) || 0     // a queued entry from before a reset must not land in the new khata (409 khata_reset)
    };
    app.ctx = null;
    try {
      const res = await post('/api/entries', payload);
      setState(res.state);
      render();
      setLive('');
      if (res.entry && res.entry.intent === 'credit') recordSale(res.entry, r.text);
      const c = res.customer;
      const msg = t('saved_bal', { name: c.display_name, balance: spokenAmount(Math.max(0, c.balance)) });
      if (!opts.silent) {
        const receiptBtn = c.receipts_on && c.phone ? `<button class="btn small primary" data-act="receipt" data-id="${c.id}" data-entry="${res.entry.id}">${t('receipt_btn')}</button>` : '';
        renderStage(`<div class="card saved"><div class="saved-row"><div class="tick">✓</div><div><div class="msg">${esc(t('saved'))} — ${esc(c.display_name)}</div>
          <div class="sub">${res.entry.intent === 'payment' ? t('payment_tag') : t('credit_tag')} ${rupees(res.entry.amount)} · ${t('after')} <b>${rupees(Math.max(0, c.balance))}</b></div></div></div>
          <div class="actions two">${receiptBtn}<button class="btn ghost small" data-act="undo-entry" data-entry="${res.entry.id}">${t('undo_btn')}</button></div></div>`);
        speak(msg);
        const v = stageVersion;
        setTimeout(() => { if (!app.ctx && stageVersion === v) renderStage(hintHtml()); }, 6000);
      }
    } catch (e) {
      if (!retryable(e)) { sayAndShowError(errMsg(e)); return; }
      // network down or server/database down: keep it on the phone, send later with the same client_id
      app.queue.push(payload); saveQueue();
      if (!e.status) app.offline = true;
      // 401 / 429: the server said why in its own words; otherwise network or server down
      setLive('');
      const note = (e.status === 401 || e.status === 429) && srvMsg(e.body) ? srvMsg(e.body) + ' ' + t('kept_on_phone') : e.status ? t('server_saved') : t('offline_saved');
      const c = customerById(payload.customer_id);
      render();                                    // the entry shows in today's totals and history as pending
      renderStage(`<div class="card warn queued-note"><div class="msg">${esc(t('queued_entry', { name: nameOf(c), amount: rupees(payload.amount) }))}</div><div class="msg small">📶 ${esc(note)}</div></div>`);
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
    // only talk about contacts when this phone can actually open them (many cannot)
    const contacts = hasContactPicker();
    const msg = t(contacts ? 'link_phone' : 'link_phone_nc', { name: c.display_name });
    renderStage(`<div class="card warn"><div class="kicker">📱 ${t('link_title')}</div><div class="msg">${esc(msg)}</div>
      <div class="actions one">
        <button class="btn primary" data-act="speak-number" data-id="${c.id}">${t('speak_number')}</button>
        ${contacts ? `<button class="btn primary" data-act="contact" data-id="${c.id}">${t('from_contact')}</button>` : ''}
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
    renderPhoneCard(v.phone, t('number_ok_q'), true);
    // read back in two halves, digit by digit
    await speak(P.speakDigits(v.first, uiLang()) + '. ' + P.speakDigits(v.second, uiLang()) + '. ' + t('correct_q'));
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
    const msg = which ? t('say_half', { half: which === 'first' ? t('half_first') : t('half_second') }) : t('which_half');
    renderPhoneCard(ctx.phone, msg, true);
    await speak(msg);
    autoListen();
  }

  async function savePhone(c, phone, source, force) {
    try {
      const res = await post('/api/customers/' + c.id, { phone, phone_source: source, force: !!force }, 'PATCH');
      setState(res.state);
      app.ctx = null;
      render();
      const msg = t('phone_saved', { name: c.display_name });
      if (app.remindAll) { toast('✅ ' + msg); return renderRemindAll(); }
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
    app.remindAll = null;
    const res = await post('/api/customers/' + ctx.other.id + '/merge', { from_id: ctx.customer.id });
    setState(res.state); app.ctx = null; render();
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
    // the exact amount owed, paise included (₹12.50 stays 12.50)
    return `upi://pay?pa=${encodeURIComponent(s.upi_id)}&pn=${encodeURIComponent(s.name)}&am=${Math.max(0, Number(amount) || 0).toFixed(2)}&cu=INR`;
  }
  const withJi = (n) => /(\bji|जी)\s*$/i.test(n) ? n : n + ' ji';
  function waLink(phone, text) { return 'https://wa.me/91' + phone + '?text=' + encodeURIComponent(text); }
  // any stored/spoken number ("98765 43210", "+91 98765…", "098765…") -> wa.me/91<10 digits>; none -> WhatsApp's own chooser
  function waAny(phone, text) {
    const d = String(phone || '').replace(/\D/g, '');
    return d.length >= 10 ? waLink(d.slice(-10), text) : 'https://wa.me/?text=' + encodeURIComponent(text);
  }
  // a link the server built is used only if it is a plain wa.me link
  const serverWa = (a) => (a && a.whatsapp && typeof a.whatsapp.url === 'string' && /^https:\/\/wa\.me\/\d*\?text=/.test(a.whatsapp.url) ? a.whatsapp.url : null);
  // A tap on a real link always opens WhatsApp; a tab opened by voice alone would be blocked by the browser.
  async function showWhatsApp(c, text, spoken, note) {
    app.ctx = null;
    renderStage(`<div class="card wa"><div class="kicker">💬 ${t('wa_title')}</div>
      <div class="wa-name">${esc(c.display_name)}</div><div class="wa-phone">📱 ${c.phone.slice(0, 5)} ${c.phone.slice(5)}</div>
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
    if (c.balance <= 0) return showInfo(t('balance_clear', { name: c.display_name }));
    const { text, fallbackNote } = reminderText(c, lang);
    await showWhatsApp(c, text, (fallbackNote ? fallbackNote + ' ' : '') + t('remind_open'), fallbackNote);
  }
  // The WhatsApp reminder for one customer (same words for one reminder or "remind everyone")
  function reminderText(c, lang) {
    const shop = app.state.shop;
    const usual = !!(c.language && !['hi', 'mr'].includes(c.language));
    const known = { hi: false, mr: false, en: true };
    const en = lang && lang in known ? known[lang] : usual;
    const langName = (code) => { const l = LANGS.find((x) => x.code === code); return l ? l.sub.split(' ')[0] : code; };
    const fallbackNote = lang && !(lang in known) ? t('remind_lang_fallback', { lang: langName(lang), used: langName(en ? 'en' : 'hi') }) : '';
    const fmt = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    // the last 30 days, oldest first, like a paper statement (at most 12 lines; else the last 4 entries)
    const since = Date.now() - 30 * 86400000;
    const mine = app.state.entries.filter((e) => e.customer_id === c.id);
    let recent = mine.filter((e) => new Date(e.created_at).getTime() >= since).slice(0, 12);
    if (!recent.length) recent = mine.slice(0, 4);
    recent = recent.slice().reverse();
    const lines = recent.map((e) => `• ${fmt(e.created_at)}: ${e.intent === 'payment' ? (en ? 'paid' : 'jama') : e.intent === 'cash_sale' ? (en ? 'goods, paid cash' : 'saman, nakad') : (en ? 'credit' : 'udhaar')} ${rupees(e.amount)}${itemsText(e.items) ? ' (' + itemsText(e.items) + ')' : ''}`).join('\n');
    const upiId = shop.upi_id;
    // F27: a upi://pay link with the due amount filled in; on the customer's phone a tap opens their UPI app
    const pay = upiId ? upiLink(c.balance) : '';
    const text = en
      ? `Hello ${c.display_name} 🙏\nThis is a gentle reminder from ${shop.name}.\nLast 30 days:\n${lines}\nBalance due: *${rupees(c.balance)}*${upiId ? '\nPay by UPI to: ' + upiId + '\nTap to pay: ' + pay : ''}\nThank you!`
      : `Namaste ${withJi(c.display_name)} 🙏\n${shop.name} ka pichhle 30 din ka hisaab:\n${lines}\nKul baaki: *${rupees(c.balance)}*${upiId ? '\nUPI se bhejein: ' + upiId + '\nSeedha pay karein: ' + pay : ''}\nDhanyavaad!`;
    return { text, fallbackNote };
  }

  // "Sabko yaad dilao": one customer at a time, oldest dues first. Each "भेजें ➜" is a real link tap
  // (a browser only lets a tap open WhatsApp), then the next customer comes up.
  // strict ("500 se zyada"): more than min_due; otherwise at least min_due; no minimum: anyone who owes
  async function startRemindAll(minDue, lang, strict) {
    const min = Number(minDue) > 0 ? Number(minDue) : 0;
    const list = customers().filter((c) => c.balance > 0 && (min ? (strict ? c.balance > min : c.balance >= min) : true)).sort((a, b) => (b.due_days || 0) - (a.due_days || 0) || b.balance - a.balance).map((c) => c.id);
    if (!list.length) return showInfo(t('remind_all_none'));
    app.remindAll = { list, i: 0, sent: 0, lang: lang || null };
    const total = list.reduce((a, id) => a + Math.max(0, (customerById(id) || {}).balance || 0), 0);
    const msg = t('remind_all_head', { n: list.length, due: rupees(total) });
    renderRemindAll(msg);
    await speak(msg);
  }
  function renderRemindAll(head) {
    const q = app.remindAll;
    if (!q) return;
    app.ctx = { type: 'remind_all' };
    if (q.i >= q.list.length) {
      const done = t('remind_all_done', { n: q.sent });
      app.remindAll = null; app.ctx = null;
      renderStage(`<div class="card saved"><div class="saved-row"><div class="tick">✓</div><div class="msg">${esc(done)}</div></div></div>`);
      return speak(done);
    }
    const c = customerById(q.list[q.i]);
    if (!c) { q.i++; return renderRemindAll(head); }
    const total = q.list.reduce((a, id) => a + Math.max(0, (customerById(id) || {}).balance || 0), 0);
    head = head || t('remind_all_head', { n: q.list.length, due: rupees(total) });
    const send = c.phone ? `<a class="btn wa-btn" href="${esc(waLink(c.phone, reminderText(c, q.lang).text))}" target="_blank" rel="noopener" data-wa="1" data-act="remind-all-sent">${t('remind_all_send')}</a>`
      : `<button class="btn primary" data-act="remind-all-phone" data-id="${c.id}">${t('add_phone_btn')}</button>`;
    renderStage(`<div class="card wa remind-all"><div class="kicker">📲 ${esc(head)}</div>
      <div class="ra-progress" aria-label="progress">${q.i + 1} / ${q.list.length}</div>
      <div class="wa-name">${esc(c.display_name)}</div>
      <div class="amount due">${rupees(c.balance)}</div>
      ${c.overdue ? `<span class="badge red">${t('days_due', { n: c.due_days })}</span>` : ''}
      <div class="wa-phone">${c.phone ? '📱 ' + c.phone.slice(0, 5) + ' ' + c.phone.slice(5) : '📵 ' + t('no_number')}</div>
      <div class="actions one">${send}
        <button class="btn ghost" data-act="remind-all-skip">${t('remind_all_skip')}</button>
        <button class="btn link" data-act="remind-all-stop">${t('remind_all_stop')}</button></div></div>`);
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
  // title: say whose amount it is ("Verma ji — udhaar ki rakam"), so a slow reader knows what he is changing
  function openKeypad(kind, initial, onDone, title) {
    let val = String(initial || '');
    const ov = $('#overlay');
    const draw = () => {
      const shown = kind === 'phone' && val.length > 5 ? val.slice(0, 5) + ' ' + val.slice(5) : val;
      ov.innerHTML = `<div class="sheet"><h2>${esc(title || (kind === 'phone' ? t('keypad_phone') : t('keypad_amount')))}</h2>
        <div class="keypad-display">${kind === 'amount' && val ? '₹' : ''}${esc(shown) || '&nbsp;'}</div>
        <div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'].map((k) => `<button class="key${k === '✓' ? ' ok' : ''}" data-k="${k}" aria-label="${k === '✓' ? t('done') : k}">${k}</button>`).join('')}</div>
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

  const keypadTitle = (name, intent) => (name ? t(intent === 'payment' ? 'keypad_for_payment' : 'keypad_for_credit', { name }) : null);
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
      ? [['📕', 'Rakesh Sharma 340 credit'], ['📗', 'Verma ji paid 500'], ['❓', 'What is Abdul bhai\'s balance']]
      : [['📕', 'राकेश शर्मा, साढ़े तीन सौ उधार'], ['📗', 'वर्मा जी ने पाँच सौ दिए'], ['❓', 'अब्दुल भाई का कितना बाकी है']];
    // a brand-new shop has none of these customers: show sentences that start a first khata instead
    if (!customers().length) ex.splice(0, 3, ['📕', uiLang() === 'en' ? 'Ramu 100 credit' : 'रामू 100 उधार'], ['📗', uiLang() === 'en' ? 'Ramu paid 50' : 'रामू ने 50 दिए']);
    return `<div class="hint"><div class="hint-title">${t('examples_title')}</div>
      <div class="examples">${ex.map(([i, e]) => `<button class="example" data-act="example" data-text="${esc(e)}"><span>${i}</span>“${esc(e)}”</button>`).join('')}</div></div>`;
  }
  function renderOfflineBar() {
    const el = $('#offlineBar');
    if (!el) return;
    const n = app.queue.length, lines = [];
    if (app.offline) lines.push(t('offline_mode'));
    const calm = app.keylessNote ? `<div class="keyless-note" role="status">ℹ️ ${esc(app.keylessNote)}</div>` : '';
    if (n) lines.push(!navigator.onLine && !app.offline ? t(n === 1 ? 'offline_bar_1' : 'offline_bar', { n }) : t(n === 1 ? 'queue_waiting_1' : 'queue_waiting', { n }));
    el.innerHTML = (lines.length ? `<div class="offline-bar" role="status">${lines.map((l) => `<div>📶 ${esc(l)}</div>`).join('')}</div>` : '') + calm;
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
    ov.innerHTML = `<div class="sheet"><h2>${t('lang_title')}</h2><div class="langs">${usableLangs().map((l) =>
      `<button class="lang ${l.code === app.state.shop.language ? 'on' : ''}" data-pick-lang="${l.code}">${l.label}<small>${l.sub}</small></button>`).join('')}</div>
      ${moreLangsHtml()}<div class="actions"><button class="btn ghost" data-pick-lang="">✕</button></div></div>`;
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
    setState(await post('/api/shop', { language: code }));
    $('#view').innerHTML = '';
    render();
    renderStage(hintHtml());
    toast('🌐 ' + l.label);
    await speak(t('lang_done'));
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
        setState(await post('/api/shop', c.cmd === 'set_shop_name' ? { name: c.name } : { upi_id: c.upi }));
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
    } catch (e) { if (e && e.status) handleAiError(e.status, e.body); return null; }
  }

  function render() {
    if (!app.state) return;
    // before setup is finished the khata may still hold the demo shop: do not show its name behind the sheet
    $('#shopName').textContent = localStorage.getItem('bk_setup_done') ? app.state.shop.name : '';
    const ol = $('#ownerLine');
    if (ol) ol.textContent = localStorage.getItem('bk_setup_done') && app.state.shop.owner_name && !app.state.shop.demo ? t('owner_line', { name: honor(app.state.shop.owner_name) }) : '';
    document.documentElement.lang = uiLang();
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === app.tab));
    renderEngineChip();
    renderLangButton();
    renderStockTab();
    renderFab();
    if (app.tab === 'home') renderHome();
    else if (app.tab === 'customers') app.detailId ? renderDetail(app.detailId) : renderCustomers();
    else if (app.tab === 'stock') {
      $('#view').innerHTML = stockViewHtml();
      Promise.all([loadStock(), loadInsights()]).then(() => { if (app.tab === 'stock') $('#view').innerHTML = stockViewHtml(); });
    }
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
    // entries said offline are not on the server yet, but the shopkeeper said them: count them, marked ⏳
    const pend = pendingToday();
    $('#tCredit').textContent = rupees(st.today.credit + pend.credit);
    $('#tPaid').textContent = rupees(st.today.payment + pend.payment);
    $('#tDue').textContent = rupees(st.total_due + pend.due);
    const queued = app.queue.slice().reverse().map((q) => entryRow(q, true));
    $('#recent').innerHTML = queued.concat(st.entries.slice(0, 8).map((e) => entryRow(e))).join('') || `<div class="row empty"><div class="sub">${esc(t('empty_home'))}</div></div>`;
    renderOfflineBar();
  }

  // IST calendar day of a timestamp (days close in IST, invariant 6)
  const istDay = (iso) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
  // queued entries: today's go in the today tiles; every one of them changes the total due
  function pendingToday() {
    const today = istDay(new Date().toISOString()), out = { credit: 0, payment: 0, due: 0 };
    for (const q of app.queue) {
      const a = Number(q.amount) || 0;
      if (q.intent === 'credit') out.due += a; else if (q.intent === 'payment') out.due -= a; else continue;
      if (q.created_at && istDay(q.created_at) === today) out[q.intent] += a;
    }
    return out;
  }
  function entryRow(e, pending) {
    const c = customerById(e.customer_id);
    const when = new Date(e.created_at);
    const time = when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' + when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    const pay = e.intent === 'payment';
    // cash_sale: goods paid for on the spot — in the history, never in the balance or today's totals
    if (e.intent === 'cash_sale') {
      return `<div class="row cash-sale${pending ? ' pending' : ''}" data-act="open-customer" data-id="${esc(e.customer_id)}">
        <div class="avatar">🛒</div>
        <div class="main"><div class="title">${esc(nameOf(c))}</div><div class="sub">${esc(t('cash_sale_line', { amount: rupees(e.amount) }))}${itemsText(e.items) ? ' (' + esc(itemsText(e.items)) + ')' : ''} · ${esc(time)}</div></div>
        <div class="amt muted">${rupees(e.amount)}</div></div>`;
    }
    return `<div class="row${pending ? ' pending' : ''}" data-act="open-customer" data-id="${esc(e.customer_id)}">
      <div class="avatar ${pay ? 'pay' : 'cr'}">${pay ? '📗' : '📕'}</div>
      <div class="main"><div class="title">${esc(nameOf(c))}</div><div class="sub">${pending ? `<b class="pending-tag">${t('pending')}</b> · ` : ''}${pay ? t('payment_tag') : t('credit_tag')} · ${esc(time)}</div></div>
      ${e.audio_id ? `<button class="play" data-act="play" data-audio="${esc(e.audio_id)}" title="${t('play')}">▶</button>` : ''}
      <div class="amt ${pay ? 'clear' : 'due'}">${rupees(e.amount)}</div></div>`;
  }

  function renderCustomers() {
    const v = $('#view');
    const all = customers();
    v.innerHTML = `<h2>${t('customers_title')}</h2><div class="list-summary">${esc(t('list_summary', { n: all.length, due: rupees(app.state.total_due) }))}</div>
      ${all.some((c) => c.balance > 0) ? `<button class="btn primary wide remind-all-btn" data-act="remind-all-start">📲 ${t('remind_all_btn')}</button>` : ''}
      <input class="search" id="search" placeholder="${t('search')}"><div class="list" id="clist"></div>`;
    const draw = (q) => {
      let list = customers();
      if (q) list = list.map((c) => ({ c, s: P.matchCustomer(q.split(/\s+/), [c]).candidates.length ? 1 : (c.display_name + ' ' + c.english_name).toLowerCase().includes(q.toLowerCase()) ? 1 : 0 })).filter((x) => x.s).map((x) => x.c);
      $('#clist').innerHTML = list.map((c) => `<button class="row" data-act="open-customer" data-id="${c.id}">
        <div class="avatar">${esc(c.display_name.charAt(0))}</div>
        <div class="main"><div class="title">${esc(c.display_name)}${c.overdue ? ` <span class="badge red">${t('days_due', { n: c.due_days })}</span>` : ''}</div>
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
      ${rows.map((e) => `<div class="khata-row" data-entry="${esc(e.id)}">
        <div class="kd">${fmtDate(e.created_at)}</div>
        ${e.intent === 'cash_sale' ? `<div class="kcash">🛒 ${esc(t('cash_sale_line', { amount: rupees(e.amount) }))}${itemsText(e.items) ? ' · ' + esc(itemsText(e.items)) : ''}</div>` : ''}
        ${e.intent === 'cash_sale' ? '' : `<div class="due">${e.intent === 'credit' ? rupees(e.amount) : ''}</div>
        <div class="clear">${e.intent === 'payment' ? rupees(e.amount) : ''}</div>`}
        <div class="kb ${e.balance_after < 0 ? 'clear' : ''}">${balText(e.balance_after)}</div>
        ${e.transcript || e.audio_id ? `<div class="ksaid">${e.audio_id ? `<button class="play" data-act="play" data-audio="${esc(e.audio_id)}">▶</button>` : ''}${e.transcript ? '“' + esc(e.transcript) + '”' : ''}${itemsText(e.items) ? ' · 🛒 ' + esc(itemsText(e.items)) : ''}${e.note ? ' · ' + esc(e.note) : ''}</div>` : ''}
        <div class="kact"><button class="btn ghost small" data-act="edit-entry" data-entry="${esc(e.id)}" data-amount="${esc(e.amount)}" data-intent="${esc(e.intent)}" aria-label="${t('edit_entry')}">✎ ${t('edit_entry')}</button>
          <button class="btn no small" data-act="delete-entry" data-entry="${esc(e.id)}" aria-label="${t('delete_entry')}">🗑 ${t('delete_entry')}</button></div>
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
        ${c.overdue ? `<span class="badge red">${t('days_due', { n: c.due_days })}</span>` : ''}
        <div class="sub" style="margin-top:6px">${c.phone ? '📱 ' + c.phone.slice(0, 5) + ' ' + c.phone.slice(5) : '📵 ' + t('no_number')}</div>
        <div class="actions">
          <button class="btn primary" data-act="remind" data-id="${c.id}">${t('remind')}</button>
          <button class="btn ghost" data-act="link-phone" data-id="${c.id}">${c.phone ? t('change_number') : t('add_number')}</button>
        </div>
        <label class="receipts-row"><input type="checkbox" id="receipts" ${c.receipts_on ? 'checked' : ''}><span>${t('receipts')}</span></label>
      </div>
      <h3 class="section">${t('history')}</h3><div id="khata"><div class="list">${entries.map((e) => entryRow(e)).join('') || '<div class="row"><div class="sub">—</div></div>'}</div></div>`;
    $('#receipts').onchange = async (e) => { const res = await post('/api/customers/' + c.id, { receipts_on: e.target.checked }, 'PATCH'); setState(res.state); };
  }

  // Languages the shopkeeper can pick right now: the others need the Sarvam key, so they are hidden
  // (one "coming soon" line instead) rather than shown greyed out with developer words.
  const usableLangs = () => LANGS.filter((l) => !l.needsKey || (app.config.keys || {}).sarvam);
  const moreLangsHtml = () => (usableLangs().length < LANGS.length ? `<div class="note more-langs">${t('more_langs')}</div>` : '');
  const debugMode = () => /[?&]debug=1\b/.test(location.search);

  function renderSettings() {
    const s = app.state.shop;
    const k = app.config.keys || {};
    const engine = app.config.stt === 'wispr' ? 'Wispr Flow' : app.config.stt === 'sarvam' ? 'Sarvam AI' : 'Chrome';
    // the shopkeeper sees one plain line; key names and engine details only with ?debug=1
    const debug = debugMode() ? `<div class="engine">
        <div>🎙 Speech-to-text: <b>${app.config.stt === 'wispr' ? 'Wispr Flow API' : app.config.stt === 'sarvam' ? 'Sarvam Saaras' : 'Browser (Chrome)'}</b></div>
        <div>🔊 Voice: <b>${app.config.tts === 'sarvam' ? 'Sarvam Bulbul' : 'Browser'}</b></div>
        <div>🧠 Understanding: <b>${app.config.ai === 'sarvam' ? 'Sarvam-105B AI (every entry) + built-in rules as a safety check' : app.config.llm ? 'AI model (every entry) + built-in rules as a safety check' : 'Built-in Hinglish parser'}</b></div>
        <div class="note">caps: ${esc(JSON.stringify(app.config.caps || {}))} · ai_mode ${esc(app.config.ai_mode || '-')} · WISPR_API_KEY ${k.wispr ? '✅' : '—'}</div>
      </div>` : '';
    $('#view').innerHTML = `<h2>${t('shop_settings')}</h2><form class="form" id="shopForm">
      <label>${t('shop_name')}</label><input name="name" value="${esc(s.name)}">
      <label>${t('upi')}</label><input name="upi_id" value="${esc(s.upi_id || '')}" placeholder="dukaan@upi" inputmode="email">
      <label>${t('language')}</label><select name="language">${usableLangs().map((l) => `<option value="${l.code}" ${s.language === l.code ? 'selected' : ''}>${l.label} — ${l.sub}</option>`).join('')}</select>
      ${moreLangsHtml()}
      <div class="actions"><button class="btn primary" type="submit">${t('save')}</button></div></form>
      <div class="voice-status">${canListen() ? t('voice_line', { engine }) : t('voice_off')}
        ${app.keylessNote ? `<div class="note">ℹ️ ${esc(app.keylessNote)}</div>` : ''}</div>
      ${debug}
      ${stockSettingsHtml()}
      ${accountHtml()}
      <h3 class="section">${t('reset_title')}</h3>
      <div class="actions"><button class="btn ghost" data-act="reset-demo">${t('reset_demo')}</button></div>
      <div class="danger"><h3 class="section">⚠️ ${t('danger_title')}</h3>
        <div class="actions"><button class="btn danger-btn" data-act="reset-empty">${t('reset_empty')}</button></div></div>`;
    $('#shopForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      setState(await post('/api/shop', { name: fd.get('name'), upi_id: fd.get('upi_id'), language: fd.get('language') }));
      toast('✅ ' + t('saved'));
      render();
    };
    bindStockSettings();
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ---------------------------------------------------------------------------
  // Mic button: hold to talk, or tap once to talk until you pause
  // ---------------------------------------------------------------------------
  let session = null, pressAt = 0, tapMode = false, silenceTimer = null, releasedEarly = false;
  function bindMic() {
    const mic = $('#mic');
    const down = async (e) => {
      e.preventDefault();
      if (!canListen()) { toast(t('no_mic')); $('#typeInput').focus(); return; }
      stopSpeaking(); stopCountdown(); cancelAutoListen();
      if (session && tapMode) return up(e, true);   // second tap ends tap-mode
      if (session) return;
      pressAt = Date.now(); tapMode = false; releasedEarly = false;
      setMicState('listening'); setLive('');
      try { session = await startListening((p) => setLive(p)); }
      catch (err) { setMicState('idle'); session = null; toast(t('no_mic')); return; }
      // the finger came up while the mic was still opening (slow phones): handle that release now
      if (releasedEarly) { releasedEarly = false; up(e); }
    };
    const up = async (e, force) => {
      if (!session) { if (app.listening) releasedEarly = true; return; }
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
        const { transcript, candidates, blob, error, serverError, aiRead } = await s.stop();
        setMicState('idle');
        if (serverError && !transcript) return sayAndShowError(serverError);   // e.g. 413 "recording too long"
        await handleUtterance(transcript, blob, candidates, { error, aiRead });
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
    if (tab) { app.remindAll = null; app.tab = tab.dataset.tab; app.detailId = null; $('#view').innerHTML = ''; return render(); }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const c = b.dataset.id ? customerById(b.dataset.id) : null;
    stopCountdown();
    if (act !== 'example') cancelAutoListen();
    switch (act) {
      case 'confirm': return confirmCtx();
      case 'cancel': return cancelCtx();
      case 'later': app.ctx = null; if (app.remindAll) { app.remindAll.i++; return renderRemindAll(); } return renderStage(hintHtml());
      case 'remind-all-sent': if (app.remindAll) { app.remindAll.sent++; app.remindAll.i++; setTimeout(() => renderRemindAll(), 300); } return;
      case 'remind-all-skip': if (app.remindAll) { app.remindAll.i++; renderRemindAll(); } return;
      case 'remind-all-stop': app.remindAll = null; app.ctx = null; return renderStage(hintHtml());
      case 'remind-all-phone': return askLinkPhone(c);
      case 'remind-all-start':
        if (app.tab !== 'home') { app.tab = 'home'; app.detailId = null; $('#view').innerHTML = ''; render(); }
        return startRemindAll(null);
      case 'pick': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'choose') return;
        return pickCustomer(ctx.candidates.find((x) => x.id === b.dataset.id));
      }
      case 'edit-tx': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'multi') return;
        const tx = ctx.data.transactions[+b.dataset.i];
        const who = tx.customer ? nameOf(customerById(tx.customer.id)) : tx.newName;
        return openKeypad('amount', tx.amount ? String(tx.amount) : '', (val) => { const n = parseInt(val, 10); if (!n) return false; tx.amount = n; tx.breakdown = null; showMultiCard(ctx.data); return true; }, keypadTitle(who, tx.intent));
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
        }, ctx.data.customer ? keypadTitle(nameOf(customerById(ctx.data.customer.id)), ctx.data.intent) : null);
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
        if (res) { setState(res.state); render(); }
        return showInfo(t('undone'));
      }
      case 'edit-entry': {
        // F32: change an old entry's amount with the keypad (balances are recomputed from entries)
        const eid = b.dataset.entry, cust = customerById(app.detailId);
        return openKeypad('amount', String(Math.round(Number(b.dataset.amount) || 0)), (val) => {
          const n = parseInt(val, 10); if (!n) return false;
          post('/api/entries/' + eid, { amount: n }, 'PATCH')
            .then((res) => { setState(res.state); render(); refresh().catch(() => {}); toast('✅ ' + t('entry_changed', { amount: rupees(n) })); })
            .catch((err) => toast(errMsg(err)));
          return true;
        }, keypadTitle(nameOf(cust), b.dataset.intent));
      }
      case 'delete-entry': {
        // F32: soft delete (the server marks it deleted); a second tap within 4 s is the "are you sure"
        if (!confirmInline(b, t('delete_confirm'))) return;
        try { const res = await api('/api/entries/' + b.dataset.entry, { method: 'DELETE' }); setState(res.state); render(); refresh().catch(() => {}); toast('✅ ' + t('undone')); }
        catch (err) { toast(errMsg(err)); }
        return;
      }
      case 'plan-drop': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'plan') return;
        const i = +b.dataset.i;
        if (ctx.dropped.has(i)) ctx.dropped.delete(i); else ctx.dropped.add(i);
        return drawPlan();
      }
      case 'remind-all-plan': return startRemindAll(b.dataset.min || null, null, !!b.dataset.strict);
      case 'stock-reorder': app.tab = 'home'; $('#view').innerHTML = ''; render(); return renderStockReorder();
      case 'stock-qty': {
        const ctx = app.ctx; if (!ctx || ctx.type !== 'stock') return;
        const l = ctx.data.items[+b.dataset.i];
        return openKeypad('amount', l.qty != null ? String(l.qty) : '', (val) => { const n = parseInt(val, 10); if (isNaN(n)) return false; l.qty = n; if (!l.unit) l.unit = l.unit_kind === 'weight' ? 'kg' : l.unit_kind === 'volume' ? 'l' : 'pc'; showStockCard(ctx.data, ctx.text); return true; }, itemName(l) + ' — ' + t('stock_qty'));
      }
      case 'stock-dist': {
        const v = P.validatePhone(($('#stockDist') || {}).value || '');
        if (!v.ok) return toast(v.message);
        try { app.stock = await post('/api/stock/settings', { distributor: { name: '', phone: v.phone } }, 'PUT'); toast('✅ ' + t('saved')); } catch (err) { toast(errMsg(err)); }
        return;
      }
      case 'plus-demo': {
        try { localStorage.setItem('bk_plus_demo', '1'); } catch (err) { /* private mode: unlock for this visit only */ }
        app.plusDemo = true;
        toast('🎉 ' + t('plus_on_toast'));
        const slot = $('#insightsSlot');
        if (slot) slot.innerHTML = insightsHtml(app.insights || await loadInsights());
        return;
      }
      case 'stock-demo': {
        // demo items with 3 weeks of history; if the shop has items, a second question before replacing
        const replace = b.dataset.replace === '1';
        if (!confirmInline(b, replace ? t('stock_demo_replace') : t('stock_demo_confirm'))) return;
        try {
          const res = await post('/api/stock/demo', { confirm: 'yes', replace });
          if (res && res.stock) app.stock = res.stock;
          await loadStock(); app.insights = null;
          toast('✅ ' + t('stock_demo_done'));
          return renderSettings();
        } catch (err) {
          if (err.status === 409) { b.dataset.replace = '1'; b.dataset.armed = ''; b.textContent = '⚠️ ' + t('stock_demo_replace'); b.classList.add('no'); b.dataset.armed = '1'; return; }
          return toast(errMsg(err));
        }
      }
      case 'stock-export': {
        try {
          const res = await fetch('/api/stock/export.csv');
          if (!res.ok) throw new Error(srvMsg(await errBody(res)) || String(res.status));
          const url = URL.createObjectURL(await res.blob());
          const a = document.createElement('a'); a.href = url; a.download = 'stock.csv'; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        } catch (err) { toast(errMsg(err)); }
        return;
      }
      case 'stock-reset': {
        if (!confirmInline(b, t('stock_reset_confirm'))) return;
        try { app.stock = await api('/api/stock', { method: 'DELETE', body: JSON.stringify({ confirm: 'yes' }) }); toast('✅ ' + t('reset_done')); } catch (err) { toast(errMsg(err)); }
        renderStockTab(); return renderSettings();
      }
      case 'logout': return signOut();
      case 'start-fresh': if (!confirmInline(b, t('start_fresh_confirm'))) return; return startFresh();
      case 'login': recordConsent('tap_google'); return Auth.startGoogle(authCfg(), KHATA);
      case 'welcome': return sendWelcome(customerById(b.dataset.id));
      case 'open-customer': app.tab = 'customers'; app.detailId = b.dataset.id; $('#view').innerHTML = ''; return render();
      case 'back': app.detailId = null; return render();
      case 'reset-empty':
      case 'reset-demo': {
        if (!confirmInline(b, t('reset_confirm'))) return;
        const shop = app.state.shop;
        setState(await post('/api/reset', { confirm: 'yes', demo: act === 'reset-demo', name: shop.demo && act === 'reset-empty' ? 'Meri Dukaan' : shop.name, language: shop.language, upi_id: shop.upi_id }));
        toast('✅ ' + t('reset_done'));
        $('#view').innerHTML = ''; return render();
      }
      case 'play': {
        // clips are private to this khata: fetch with the X-Khata header, play as a blob URL
        stopSpeaking();
        try {
          const res = await fetch('/api/audio/' + encodeURIComponent(b.dataset.audio));
          if (!res.ok) throw new Error(srvMsg(await errBody(res)) || String(res.status));
          const a = currentAudio = playBlob(await res.blob());
          a.play().catch(() => a.free());
        } catch (err) { toast(t('play_failed')); }
        return;
      }
    }
  });

  // ---------------------------------------------------------------------------
  // First run: choose language, name the shop (30 seconds, no forms)
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // Onboarding (fresh phone): 3 welcome slides → language → (sign-in when offered) → your name + shop
  // → a "ready" card. Returning phone: a short greeting splash that never blocks a tap.
  // ---------------------------------------------------------------------------
  // the owner's name said with respect in each language ("Ramesh ji"; English: plain name)
  function honor(name) {
    name = String(name || '').trim();
    if (!name) return '';
    const l = uiLang();
    if ((l === 'hi' || l === 'mr') && !/(\bji|जी)$/i.test(name)) return name + ' जी';
    return name;
  }
  function showWelcomeSlides(done) {
    const ov = $('#overlay');
    let i = 0;
    const slides = [
      `<div class="ob-hero"><h1>${t('ob1_title')}<br><em>${t('ob1_em')}</em></h1>
        <div class="ob-demo"><div class="ob-ex">${t('ob_example')}</div>
          <div class="ob-raw">🎙 “${esc(t('ob1_raw'))}”</div>
          <div class="ob-chips"><span class="chip-s">✓ ${t('chip_name')}</span><span class="chip-s">✓ ${t('chip_amount')}</span></div>
          <div class="ob-card"><b>Verma ji</b><span class="clear">₹500 ${t('ob1_paid')} ✓</span></div></div>
        <div class="ob-stat">${t('ob1_stat')}</div></div>`,
      `<div class="ob-hero"><h1>${t('ob2_title')}<br><em>${t('ob2_em')}</em></h1>
        <div class="ob-demo"><div class="ob-ex">${t('ob_example')}</div><div class="ob-raw">🎙 “${esc(t('ob2_q'))}”</div>
          <div class="ob-bubble">${esc(t('ob2_a'))}</div></div></div>`,
      `<div class="ob-hero"><h1>${t('ob3_title')}<br><em>${t('ob3_em')}</em></h1>
        <div class="ob-demo"><div class="ob-ex">${t('ob_example')}</div><div class="wa-bubble ob-wa">${esc(t('ob3_msg')).replace(/\n/g, '<br>')}</div>
          <div class="btn wa-btn ob-wa-btn">${t('wa_send')}</div></div></div>`
    ];
    const draw = () => {
      ov.innerHTML = `<div class="sheet onboard"><div class="ob-track" style="transform:translateX(${-i * 100}%)">${slides.map((h, k) => `<section class="ob-slide${k === i ? ' on' : ''}" aria-hidden="${k !== i}">${h}</section>`).join('')}</div>
        <div class="ob-dots">${slides.map((_, k) => `<button class="ob-dot${k === i ? ' on' : ''}" data-ob="go" data-i="${k}" aria-label="${k + 1}"></button>`).join('')}</div>
        <div class="ob-foot"><button class="btn link ob-skip" data-ob="skip">${t('ob_skip')}</button>
          <button class="btn yes pill" data-ob="next">${i === slides.length - 1 ? t('ob_start') : t('ob_next') + ' →'}</button></div></div>`;
    };
    const finish = () => { try { localStorage.setItem('bk_ob', '1'); } catch (e) { /* ignore */ } ov.onclick = null; done(); };
    draw();
    ov.classList.remove('hidden');
    ov.onclick = (e) => {
      const b = e.target.closest('[data-ob]');
      if (!b) return;
      if (b.dataset.ob === 'skip') return finish();
      if (b.dataset.ob === 'go') { i = +b.dataset.i; return draw(); }
      if (i >= slides.length - 1) return finish();
      i++; draw();
    };
    // swipe left / right
    let x0 = null;
    ov.onpointerdown = (e) => { x0 = e.clientX; };
    ov.onpointerup = (e) => {
      if (x0 == null || !$('.onboard')) return;
      const dx = e.clientX - x0; x0 = null;
      if (Math.abs(dx) < 50) return;
      i = Math.max(0, Math.min(slides.length - 1, i + (dx < 0 ? 1 : -1))); draw();
    };
  }
  function showLangStep(done) {
    const ov = $('#overlay');
    ov.onpointerdown = ov.onpointerup = null;
    ov.innerHTML = `<div class="sheet setup lang-step"><div class="setup-body"><h2>${t('lang_step_title')}</h2>
      <div class="langs big">${usableLangs().map((l) => `<button class="lang ${l.code === uiLang() ? 'on' : ''}" data-lang="${l.code}">${l.label}<small>${l.sub}</small></button>`).join('')}</div>
      ${moreLangsHtml()}</div></div>`;
    ov.classList.remove('hidden');
    ov.onclick = (e) => {
      const l = e.target.closest('[data-lang]');
      if (!l) return;
      app.state.shop.language = l.dataset.lang;
      $('#view').innerHTML = ''; render();                    // the screen behind and the header chip follow
      speak((LANGS.find((x) => x.code === l.dataset.lang) || {}).hello);
      ov.onclick = null;
      done();
    };
  }
  // after setup: a big friendly "ready" card on the home screen (never blocks the app)
  function showReady(owner) {
    const who = honor(owner);
    const title = who ? t('done_title', { name: who }) : t('done_title_noname');
    renderStage(`<div class="card ready"><div class="ready-title">${esc(title)}</div><div class="msg">${esc(t('done_sub'))}</div></div>`);
    speak(title + ' ' + t('done_sub'));
  }
  // Returning phone: "शुभ प्रभात, Ramesh जी" + one fact (GET /api/greeting, else from today's numbers).
  // Shown ~1.8 s, never catches a tap (pointer-events: none), any tap hides it; spoken once a day.
  function greetWord() {
    const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
    return t(h < 12 ? 'greet_morning' : h < 17 ? 'greet_day' : 'greet_evening');
  }
  async function showGreeting() {
    if (!app.state || !localStorage.getItem('bk_setup_done')) return;
    const owner = app.state.shop.owner_name;
    let hello = greetWord() + (owner ? ', ' + honor(owner) : ''), fact = '';
    try {
      // the server says "शुभ प्रभात Ramesh जी! …fact…" (name and greeting included)
      const res = await Promise.race([api('/api/greeting?lang=' + encodeURIComponent(app.state.shop.language || 'hi')), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 1200))]);
      const text = (res && (res.text || (uiLang() === 'en' ? res.en : res.hi))) || '';
      const cut = text.indexOf('! ');
      if (cut > 0 && cut < 60) { hello = text.slice(0, cut); fact = text.slice(cut + 2); } else fact = text;
    } catch (e) { fact = ''; }
    if (!fact) {
      const st = app.state;
      fact = st.today && (st.today.credit || st.today.payment) ? t('greet_fact_today', { credit: rupees(st.today.credit), paid: rupees(st.today.payment) }) : t('greet_fact_due', { due: rupees(st.total_due) });
    }
    let el = $('#splash');
    if (!el) { el = document.createElement('div'); el.id = 'splash'; document.body.appendChild(el); }
    el.className = 'splash';
    el.innerHTML = `<div class="splash-in"><div class="splash-hello">${esc(hello)} 🙏</div><div class="splash-fact">${esc(fact)}</div></div>`;
    const hide = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); document.removeEventListener('pointerdown', hide, true); };
    document.addEventListener('pointerdown', hide, true);
    setTimeout(hide, 1900);
    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    if (localStorage.getItem('bk_greet_day') !== day) { try { localStorage.setItem('bk_greet_day', day); } catch (e) { /* ignore */ } speak(hello + '. ' + fact); }
  }

  function maybeSetup(step) {
    if (localStorage.getItem('bk_setup_done')) { sendConsent(); return; }
    // slides and language once per phone (back from Google sign-in starts at the name step)
    if (!step) step = localStorage.getItem('bk_ob') ? 'first' : 'slides';
    if (step === 'slides') return showWelcomeSlides(() => maybeSetup('lang'));
    if (step === 'lang') return showLangStep(() => maybeSetup('first'));
    if (step === 'first' && Auth && authCfg() && authCfg().google && !signedIn() && !localStorage.getItem('bk_consent')) return showFirstScreen(() => maybeSetup('setup'));
    const ov = $('#overlay');
    ov.onpointerdown = ov.onpointerup = null;
    let owner = app.state.shop.demo ? '' : (app.state.shop.owner_name || '');
    let lang = app.state.shop.language || 'hi';
    if (!usableLangs().some((l) => l.code === lang)) lang = 'hi';
    let shopName = app.state.shop.demo ? '' : app.state.shop.name, upi = app.state.shop.demo ? '' : (app.state.shop.upi_id || '');
    // errors stay under their field until that field changes (a 2.6 s toast was gone before a slow reader finished)
    let errName = '', errUpi = '', upiAsked = false;
    const keep = () => { const a = $('#setupShop'), b = $('#setupUpi'), o = $('#setupOwner'); if (a) shopName = a.value; if (b) upi = b.value; if (o) owner = o.value; };
    const errHtml = (idName, msg, info) => `<div class="field-error${info ? ' info' : ''}" id="${idName}" role="alert" ${msg ? '' : 'hidden'}>${esc(msg)}</div>`;
    const draw = () => {
      ov.innerHTML = `<div class="sheet setup"><div class="setup-body"><h2>${t('setup_title')}</h2>
        <div class="form" style="box-shadow:none;background:none;padding:0">
          <label for="setupOwner">${t('setup_owner')}</label>
          <div class="typebox" style="margin:0"><input id="setupOwner" value="${esc(owner)}" placeholder="${t('owner_ph')}" autocomplete="name"><button class="btn small primary" data-setup="speak-owner" type="button">${t('setup_speak')}</button></div>
          <label for="setupShop">${t('setup_shop')}</label>
          <div class="typebox" style="margin:0"><input id="setupShop" class="${errName ? 'bad' : ''}" value="${esc(shopName)}" placeholder="${uiLang() === 'en' ? 'e.g. Sharma General Store' : 'जैसे: शर्मा जनरल स्टोर'}" autocomplete="off"><button class="btn small primary" data-setup="speak" type="button">${t('setup_speak')}</button></div>
          ${errHtml('setupShopErr', errName)}
          <label for="setupUpi">${t('setup_upi')}</label>
          <div class="typebox" style="margin:0"><input id="setupUpi" class="${errUpi && !upiAsked ? 'bad' : ''}" value="${esc(upi)}" placeholder="dukaan@upi" autocomplete="off" inputmode="email"><button class="btn small primary" data-setup="speak-upi" type="button">${t('setup_speak')}</button></div>
          ${errHtml('setupUpiErr', errUpi, upiAsked && !P.normalizeUpi(upi))}
        </div></div>
        ${localStorage.getItem('bk_consent') ? '' : `<div class="note consent-line">${t('consent_line')} </div>`}
        <div class="setup-foot"><button class="btn yes wide" data-setup="start">${upiAsked && !P.normalizeUpi(upi) ? t('setup_start_noupi') : t('setup_start')}</button>
          <button class="btn link" data-setup="demo">${t('setup_demo')}</button></div></div>`;
      // typing in a field clears its error (and the "UPI later" label once a UPI is typed)
      $('#setupShop').oninput = () => { if (errName) { errName = ''; const e = $('#setupShopErr'); e.hidden = true; $('#setupShop').classList.remove('bad'); } };
      $('#setupUpi').oninput = () => {
        if (errUpi) { errUpi = ''; const e = $('#setupUpiErr'); e.hidden = true; $('#setupUpi').classList.remove('bad'); }
        const st = $('[data-setup="start"]'); if (st) st.textContent = upiAsked && !P.normalizeUpi($('#setupUpi').value) ? t('setup_start_noupi') : t('setup_start');
      };
    };
    const showErr = (field, msg) => {
      keep();
      if (field === 'name') errName = msg; else errUpi = msg;
      draw();
      const el = $(field === 'name' ? '#setupShop' : '#setupUpi'); if (el) el.focus();
      speak(msg);
    };
    draw();
    ov.classList.remove('hidden');
    ov.onclick = async (e) => {
      const s = e.target.closest('[data-setup]');
      if (!s) return;
      keep();
      if (s.dataset.setup === 'speak' || s.dataset.setup === 'speak-upi' || s.dataset.setup === 'speak-owner') {
        // say your name, the shop name or the UPI ID: tap, speak, it stops on a pause
        const isUpiField = s.dataset.setup === 'speak-upi';
        const field = isUpiField ? '#setupUpi' : s.dataset.setup === 'speak-owner' ? '#setupOwner' : '#setupShop';
        s.disabled = true; s.textContent = '…';
        try {
          const sess = await startListening((p) => { const a = $(field); if (a) a.value = isUpiField ? P.normalizeUpi(p) : p; }, { auto: true });
          await Promise.race([sess.ended || new Promise((r) => setTimeout(r, 4000)), new Promise((r) => setTimeout(r, 8000))]);
          const { transcript } = await sess.stop();
          if (transcript) {
            const v = isUpiField ? P.normalizeUpi(transcript) : transcript.replace(/[।.]+$/, '').trim();
            if (isUpiField) upi = v; else if (field === '#setupOwner') owner = v; else shopName = v;
            const a = $(field); if (a) { a.value = v; a.dispatchEvent(new Event('input')); }
            if (isUpiField && !P.isUpi(v)) { upiAsked = false; return showErr('upi', t('setup_bad_upi')); }
          }
        } catch (err) { toast(t('no_mic')); }
        s.disabled = false; s.textContent = t('setup_speak');
        return;
      }
      const name = shopName.trim();
      if (s.dataset.setup === 'start') {
        if (!name) return showErr('name', t('setup_need_name'));
        upi = P.normalizeUpi(upi);
        if (upi && !P.isUpi(upi)) { upiAsked = false; return showErr('upi', t('setup_bad_upi')); }
        if (!upi && !upiAsked) { upiAsked = true; return showErr('upi', t('setup_need_upi')); }
        try { setState(await post('/api/reset', { confirm: 'yes', demo: false, name, language: lang, upi_id: upi.trim() })); }
        catch (err) { return showErr('name', errMsg(err)); }     // e.g. 429 too_many_new_khatas
      } else {
        try { setState(await post('/api/shop', { language: lang })); }
        catch (err) { return showErr('name', errMsg(err)); }
      }
      // the owner's name (optional): used to greet them, said with respect ("Ramesh ji")
      const who = owner.trim().slice(0, 40);
      if (who) { try { setState(await post('/api/shop', { owner_name: who })); } catch (err) { /* not fatal */ } }
      localStorage.setItem('bk_setup_done', '1');
      // starting = agreeing to the notice shown on this sheet (guest path without sign-in)
      if (!localStorage.getItem('bk_consent')) recordConsent(s.dataset.setup === 'start' ? 'tap_guest' : 'tap_demo');
      sendConsent();
      ov.classList.add('hidden'); ov.innerHTML = ''; ov.onclick = null;
      $('#view').innerHTML = '';
      render();
      if (s.dataset.setup === 'start') showReady(who);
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
        if (!app.config.build) { Object.assign(app.config, useConfig(c)); fixStt(); applyBudget(); return; }
        if (c.budget && c.budget.over && !(app.config.budget && app.config.budget.over)) { app.config.budget = c.budget; goKeyless(c.budget); }
        if (c.build && c.build !== app.config.build && !app.ctx && !app.listening && !document.querySelector('#overlay:not(.hidden)')) location.reload();
      } catch (e) { /* offline: keep going */ }
    };
    setInterval(checkUpdate, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  }
  // the server is over today's AI budget: it already answers keyless; tell the owner calmly why
  function applyBudget() {
    const b = app.config.budget;
    if (b && b.over) { app.keylessNote = srvMsg(b); renderOfflineBar(); }
  }
  // /api/config.caps says what the phone can do without naming keys (audit L4). The rest of the app reads
  // the short internal fields below; the old stt/tts/ai/keys fields are only a fallback until the server drops them.
  function useConfig(c) {
    c = Object.assign({}, c || {});
    const caps = c.caps || {};
    c.stt = caps.server_stt ? 'sarvam' : (c.stt || 'browser');
    c.tts = caps.server_tts ? 'sarvam' : (c.tts || 'browser');
    c.llm = !!(caps.ai || c.llm);
    c.ai = c.llm ? 'sarvam' : null;
    c.keys = Object.assign({}, c.keys, { sarvam: !!(caps.regional_languages || (c.keys && c.keys.sarvam)) });
    c.understand = !!caps.ai;        // the server's one-call AI route (POST /api/understand)
    return c;
  }
  function fixStt() { if (app.config.stt !== 'browser' && !(navigator.mediaDevices && window.MediaRecorder)) app.config.stt = 'browser'; }

  (async function boot() {
    try { app.config = useConfig(await api('/api/config')); } catch (e) { /* keyless defaults */ }
    // back from Google (?code=): finish sign-in before anything else touches the khata
    if (Auth && authCfg()) { const done = await finishSignIn(); if (done) return; }
    fixStt();
    applyBudget();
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
    if (localStorage.getItem('bk_setup_done')) showGreeting();
    maybeSetup();
    flushQueue();
    loadStock();
    try { const f = JSON.parse(sessionStorage.getItem('bk_flash') || 'null'); if (f) { sessionStorage.removeItem('bk_flash'); toast(t(f.k, { n: f.n })); } } catch (e) { /* ignore */ }
    // signed in on two phones: re-read the khata every 30 s while idle
    if (signedIn()) setInterval(() => { if (!app.ctx && !app.listening && !app.queue.length && document.visibilityState === 'visible') refresh().catch(() => {}); }, 30000);
  })();

  // ---------------------------------------------------------------------------
  // Shop assistant (ADR 005): with AI on, every sentence goes to POST /api/assistant first. The server
  // returns a plan { say, ask, actions[] }; 'auto' actions are already done (amounts verified against the
  // words), 'confirm' actions wait for one tap here. Rules are the fallback (offline, no AI, timeout 4.5 s).
  // ---------------------------------------------------------------------------
  const useAssistant = () => !!(app.config.understand && navigator.onLine && !app.offline);
  async function askAssistant(text, blob) {
    setLive(text + '  · ' + t('thinking'));
    try {
      // the voice clip is kept with every entry the assistant saves (▶ in history); wait at most 1.2 s for it
      let audioId = null;
      if (blob && blob.size > 1500) audioId = await Promise.race([uploadAudio(blob), new Promise((r) => setTimeout(() => r(null), 1200))]).catch(() => null);
      const call = post('/api/assistant', { text, conversation_id: app.conv || null, lang: app.state.shop.language, audio_id: audioId || undefined });
      const res = await Promise.race([call, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4500))]);
      setLive(text);
      if (!res || res.fallback === 'rules' || res.fallback) return null;
      return res;
    } catch (e) {
      setLive(text);
      if (e && e.status) handleAiError(e.status, e.body);
      return null;                                 // the rules card takes over
    }
  }
  const ACT_ICON = { 'ledger.sale': '🧾', 'ledger.payment': '💵', 'ledger.edit': '✎', 'ledger.delete': '🗑', 'customer.add': '👤', 'customer.update': '👤',
    'stock.in': '📦', 'stock.out': '📦', 'stock.recount': '📦', 'stock.threshold': '📦', 'reminder.customer': '📲', 'reminder.all': '📲',
    'supplier.order': '🚚', 'supplier.set': '🚚', 'settings.set': '⚙️' };
  const custName = (cu) => (cu ? (cu.id && customerById(cu.id) ? customerById(cu.id).display_name : (cu.new_name || cu.name || '')) : '');
  const itemsLine = (items) => (items || []).map((i) => [i.name, i.qty != null ? qtyText(i.qty, i.unit) : ''].filter(Boolean).join(' ') + (i.price != null ? ' ₹' + i.price : '')).join(', ');
  // one line of words per action: only numbers that are in the plan, never computed here
  function actionText(a) {
    switch (a.type) {
      case 'ledger.sale': {
        if (!a.credit && a.total != null) {
          const c = a.customer && a.customer.id ? customerById(a.customer.id) : null;
          const line = t('plan_sale_cash', { total: rupees(a.total) }) + (c ? ' · ' + t('plan_old_due_same', { due: rupees(Math.max(0, c.balance)) }) : '');
          return `<b>${esc(custName(a.customer))}</b> · ${esc(line)}${a.items && a.items.length ? `<div class="sub">🛒 ${esc(itemsLine(a.items))}</div>` : ''}`;
        }
        const parts = [];
        if (a.total != null) parts.push(t('plan_total', { amount: rupees(a.total) }));
        if (a.paid) parts.push(t('plan_paid', { amount: rupees(a.paid) }));
        if (a.credit) parts.push(t('plan_credit', { amount: rupees(a.credit) }));
        return `<b>${esc(custName(a.customer))}</b> · ${parts.join(' · ')}${a.items && a.items.length ? `<div class="sub">🛒 ${esc(itemsLine(a.items))}</div>` : ''}`;
      }
      case 'ledger.payment': return `<b>${esc(custName(a.customer))}</b> · ${t('plan_paid', { amount: rupees(a.amount) })}`;
      case 'ledger.edit': return t('plan_edit') + (a.amount != null ? ' → ' + rupees(a.amount) : '');
      case 'ledger.delete': return t('plan_delete');
      case 'customer.add': return t('plan_new_customer') + ': <b>' + esc(a.name) + '</b>' + (a.phone ? ' · 📱 ' + esc(a.phone) : '');
      case 'customer.update': return t('plan_customer_update') + ': <b>' + esc(custName({ id: a.id }) || a.name || '') + '</b>' + (a.phone ? ' · 📱 ' + esc(a.phone) : '');
      case 'stock.in': return t('stock_in_tag') + ': ' + esc(itemsLine(a.items));
      case 'stock.out': return t('plan_stock_out') + ': ' + esc(itemsLine(a.items));
      case 'stock.recount': return t('stock_recount_tag') + ': ' + esc(itemsLine([Object.assign({ name: a.item }, a)]));
      case 'stock.threshold': return t('plan_threshold') + ': ' + esc(itemsLine([Object.assign({ name: a.item }, a)]));
      case 'reminder.customer': return t('remind') + ': <b>' + esc(custName({ id: a.customer_id })) + '</b>';
      case 'reminder.all': return t('remind_all_btn') + (a.min_due ? ' (≥ ' + rupees(a.min_due) + ')' : '');
      case 'supplier.order': return t('plan_supplier_order') + ': ' + esc(itemsLine(a.items));
      case 'supplier.set': return t('stock_distributor') + ': ' + esc([a.name, a.phone].filter(Boolean).join(' · '));
      case 'settings.set': return t('plan_setting') + ': ' + esc(Object.keys(a).filter((k) => !['type', 'spoken', 'status', 'id', 'result'].includes(k)).map((k) => k + ' = ' + a[k]).join(', '));
      default: return esc(a.type);
    }
  }
  const isDone = (a) => a.status === 'auto' || a.status === 'done';
  // a WhatsApp button for actions that send something (statement text comes from the server when it has it)
  function actionLink(a) {
    if (a.type === 'reminder.customer') {
      const c = customerById(a.customer_id);
      if (!c) return '';
      if (!c.phone) return `<button class="btn ghost small" data-act="link-phone" data-id="${c.id}">${t('add_phone_btn')}</button>`;
      const text = (a.whatsapp && a.whatsapp.text) || reminderText(c).text;
      return `<a class="btn wa-btn small" href="${esc(serverWa(a) || waAny(c.phone, text))}" target="_blank" rel="noopener" data-wa="1">${t('wa_send')}</a>`;
    }
    if (a.type === 'reminder.all') return `<button class="btn primary small" data-act="remind-all-plan" data-min="${esc(a.min_due || '')}" data-strict="${a.strict ? 1 : ''}">📲 ${t('remind_all_btn')}</button>`;
    if (a.type === 'supplier.order') {
      const d = app.stock && app.stock.settings && app.stock.settings.distributor;
      const text = (a.whatsapp && a.whatsapp.text) || supplierText(a.items);
      const phone = (a.whatsapp && a.whatsapp.phone) || (d && d.phone) || '';
      const href = serverWa(a) || waAny(phone, text);
      return `<a class="btn wa-btn small" href="${esc(href)}" target="_blank" rel="noopener" data-wa="1">${t('wa_send')}</a>`;
    }
    return '';
  }
  function supplierText(items) {
    const shop = app.state.shop.name;
    const en = uiLang() === 'en';
    return [`*${shop} - ${en ? 'To order' : 'Mangwana hai'}*`].concat((items || []).map((i, n) => `${n + 1}. ${i.name}${i.qty != null ? ' - ' + qtyText(i.qty, i.unit) : ''}`)).join('\n');
  }
  async function showPlan(plan, text) {
    app.conv = plan.conversation_id || app.conv || null;
    app.lastPlan = plan;
    if (plan.state) { setState(plan.state); render(); }
    const acts = (plan.actions || []).map((a, i) => Object.assign({ _i: i }, a));
    const answers = acts.filter((a) => a.type === 'answer');
    const rows = acts.filter((a) => a.type !== 'answer');
    const pending = rows.filter((a) => a.status === 'confirm');
    const say = plan.ask || plan.say || (answers[0] && answers[0].text) || '';
    if (plan.ask) app.ctx = { type: 'ask', plan };
    else if (pending.length) app.ctx = { type: 'plan', plan, rows, dropped: new Set() };
    else app.ctx = null;
    if (!rows.length && !plan.ask) {
      // a question: a clean text card
      renderStage(`<div class="card answer"><div class="msg">${esc(plan.say || '')}</div>${answers.filter((a) => a.text && a.text !== plan.say).map((a) => `<div class="msg">${esc(a.text)}</div>`).join('')}</div>`);
      await speak(say);
      return;
    }
    drawPlan(text);
    await speak(say);
    if (plan.ask) { const inp = $('#typeInput'); if (inp && !canListen()) inp.focus(); return autoListen(); }
  }
  function drawPlan(text) {
    const ctx = app.ctx;
    const plan = ctx && ctx.plan ? ctx.plan : app.lastPlan;
    if (!plan) return;
    app.lastPlan = plan;
    const dropped = (ctx && ctx.dropped) || new Set();
    const rows = (plan.actions || []).map((a, i) => Object.assign({ _i: i }, a)).filter((a) => a.type !== 'answer');
    const pending = rows.filter((a) => a.status === 'confirm' && !dropped.has(a._i));
    renderStage(`<div class="card plan">
      ${plan.say ? `<div class="msg">${esc(plan.say)}</div>` : ''}
      ${plan.ask ? `<div class="alert ask">❓ ${esc(plan.ask)}</div>` : ''}
      <div class="plan-rows">${rows.map((a) => `<div class="plan-row ${isDone(a) ? 'done' : dropped.has(a._i) ? 'dropped' : 'pending'}">
        <div class="plan-icon">${ACT_ICON[a.type] || '•'}</div><div class="plan-main">${actionText(a)}</div>
        ${isDone(a) ? `<div class="plan-ok">✓ ${t('plan_saved')}</div>` : a.status === 'confirm' ? `<button class="plan-x" data-act="plan-drop" data-i="${a._i}" aria-label="${t('plan_drop')}">${dropped.has(a._i) ? '↩' : '✕'}</button>` : ''}
        ${actionLink(a) ? `<div class="plan-link">${actionLink(a)}</div>` : ''}</div>`).join('')}</div>
      ${text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(text)}”</div>` : ''}
      ${app.ctx && app.ctx.type === 'plan' ? `<div class="actions two card-actions"><button class="btn yes" data-act="confirm" ${pending.length ? '' : 'disabled'}>${t('right')}</button>
        <button class="btn no" data-act="cancel">${t('wrong')}</button></div>` : ''}</div>`);
  }
  async function confirmPlan(ctx) {
    const ids = ctx.rows.filter((a) => a.status === 'confirm' && !ctx.dropped.has(a._i)).map((a) => (a.id != null ? a.id : a._i));
    app.ctx = null;
    try {
      const res = await post('/api/assistant/confirm', { plan_id: ctx.plan.plan_id, conversation_id: app.conv, action_ids: ids });
      if (res && res.state) { setState(res.state); render(); }
      for (const a of ctx.plan.actions || []) if (a.status === 'confirm') a.status = ids.includes(a.id != null ? a.id : (ctx.plan.actions.indexOf(a))) ? 'done' : 'dropped';
      ctx.plan.ask = null;
      drawPlan();
      setLive('');
      await speak(t('saved'));
      loadStock();
    } catch (e) { sayAndShowError(errMsg(e)); }
  }

  // ---------------------------------------------------------------------------
  // Ask from anywhere: a floating 🎙 on every tab except Bolo (which has the big mic). The answer opens in a
  // bottom sheet with the assistant's own words (say), spoken as is; "और पूछिए" keeps the conversation.
  // Without AI (or offline) the sentence goes to the Bolo screen and the rules handle it there.
  // ---------------------------------------------------------------------------
  function renderFab() {
    const f = $('#fab');
    if (!f) return;
    const show = !!(app.state && localStorage.getItem('bk_setup_done') && app.tab !== 'home');
    f.classList.toggle('hidden', !show);
    f.setAttribute('aria-label', t('fab_label'));
    if (!show) closeSheet();
  }
  function sheetHtml(inner) {
    return `<div class="as-card"><div class="as-head"><b>🎙 ${t('fab_title')}</b><button class="as-x" data-as="close" aria-label="${t('close')}">✕</button></div>
      <div class="as-body">${inner}</div>
      <form class="typebox as-type" id="asForm"><input id="asInput" autocomplete="off" placeholder="${t('type_placeholder')}"><button class="btn primary small" type="submit">${t('send')}</button></form>
      <div class="actions"><button class="btn yes pill" data-as="more">🎙 ${t('fab_more')}</button></div></div>`;
  }
  function openSheet(inner) {
    const el = $('#assistSheet');
    el.innerHTML = sheetHtml(inner);
    el.classList.remove('hidden');
    $('#asForm').onsubmit = (e) => { e.preventDefault(); const v = $('#asInput').value.trim(); $('#asInput').value = ''; if (v) askFromAnywhere(v); };
  }
  function closeSheet() { const el = $('#assistSheet'); if (el) { el.classList.add('hidden'); el.innerHTML = ''; } if (app.ctx && app.ctx.sheet) app.ctx = null; }
  async function askFromAnywhere(text) {
    if (!text) return;
    if (!useAssistant()) {
      // no AI right now: the rules on the Bolo screen understand it (same as saying it there)
      closeSheet(); app.tab = 'home'; app.detailId = null; $('#view').innerHTML = ''; render();
      return handleUtterance(text, null);
    }
    openSheet(`<div class="heard">🎙 “${esc(text)}”</div><div class="msg">${t('thinking')}</div>`);
    // a follow-up keeps the same conversation; a pending plan in the sheet can be answered by voice too
    const plan = await askAssistant(text);
    if (!plan) { closeSheet(); app.tab = 'home'; $('#view').innerHTML = ''; render(); return handleUtterance(text, null); }
    return showSheetPlan(plan, text);
  }
  async function showSheetPlan(plan, text) {
    app.conv = plan.conversation_id || app.conv || null;
    if (plan.state) { setState(plan.state); render(); }
    const acts = (plan.actions || []).map((a, i) => Object.assign({ _i: i }, a));
    const rows = acts.filter((a) => a.type !== 'answer');
    const answers = acts.filter((a) => a.type === 'answer' && a.text && a.text !== plan.say);
    const pending = rows.filter((a) => a.status === 'confirm');
    app.ctx = pending.length ? { type: 'plan', plan, rows, dropped: new Set(), sheet: true } : plan.ask ? { type: 'ask', plan, sheet: true } : null;
    app.lastPlan = plan;
    const say = plan.ask || plan.say || (answers[0] && answers[0].text) || '';
    openSheet(`<div class="heard">🎙 “${esc(text)}”</div>
      ${plan.say ? `<div class="msg as-say">${esc(plan.say)}</div>` : ''}
      ${plan.ask ? `<div class="alert ask">❓ ${esc(plan.ask)}</div>` : ''}
      ${answers.map((a) => `<div class="msg">${esc(a.text)}</div>`).join('')}
      ${rows.length ? `<div class="plan-rows">${rows.map((a) => `<div class="plan-row ${isDone(a) ? 'done' : 'pending'}"><div class="plan-icon">${ACT_ICON[a.type] || '•'}</div><div class="plan-main">${actionText(a)}</div>${isDone(a) ? `<div class="plan-ok">✓ ${t('plan_saved')}</div>` : ''}${actionLink(a) ? `<div class="plan-link">${actionLink(a)}</div>` : ''}</div>`).join('')}</div>` : ''}
      ${pending.length ? `<div class="actions two"><button class="btn yes" data-as="confirm">${t('right')}</button><button class="btn no" data-as="cancel">${t('wrong')}</button></div>` : ''}`);
    await speak(say);                                  // the assistant's own words, as they came
    if (plan.ask) sheetListen();
  }
  // tap = talk until a pause; hold = talk until release (the same mic code as the big button)
  let sheetSession = null;
  async function sheetListen(holdStart) {
    if (!canListen() || sheetSession) { const i = $('#asInput'); if (i) i.focus(); return; }
    const f = $('#fab'); if (f) f.classList.add('listening');
    try {
      sheetSession = await startListening((p) => { const i = $('#asInput'); if (i) i.placeholder = p || t('listening'); }, { auto: !holdStart });
      if (!holdStart) await Promise.race([sheetSession.ended || new Promise((r) => setTimeout(r, 6000)), new Promise((r) => setTimeout(r, 9000))]);
      else { const s0 = sheetSession; await new Promise((r) => { s0._release = () => { s0._release = null; r(); }; setTimeout(r, 15000); }); }
      const s = sheetSession; sheetSession = null;
      const { transcript } = await s.stop();
      if (f) f.classList.remove('listening');
      if (transcript) askFromAnywhere(transcript);
    } catch (e) { sheetSession = null; if (f) f.classList.remove('listening'); }
  }
  (function bindFab() {
    const f = $('#fab');
    if (!f) return;
    let downAt = 0;
    f.addEventListener('pointerdown', (e) => {
      e.preventDefault(); stopSpeaking(); downAt = Date.now();
      if (!$('#assistSheet').innerHTML) openSheet(`<div class="msg">${t('fab_prompt')}</div>`);
      sheetListen(true);
    });
    f.addEventListener('pointerup', () => {
      // a quick tap keeps listening until a pause; a hold ends on release
      const s = sheetSession;
      if (!s || !s._release) return;
      if (Date.now() - downAt >= 400) return s._release();
      // quick tap: keep listening until the speaker pauses (or nobody speaks for 8 s)
      const iv = setInterval(() => {
        const heard = s.heard ? s.heard() : 0;
        if (!s._release) return clearInterval(iv);
        if ((heard && Date.now() - heard > 1400) || (!heard && Date.now() - downAt > 8000)) { clearInterval(iv); s._release(); }
      }, 200);
    });
    f.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-as]');
      if (!b) return;
      const a = b.dataset.as;
      if (a === 'close') return closeSheet();
      if (a === 'more') { stopSpeaking(); return sheetListen(false); }
      if (a === 'confirm' && app.ctx && app.ctx.type === 'plan') { const ctx = app.ctx; return confirmPlan(ctx).then(() => { const body = $('#assistSheet .as-body'); if (body) body.insertAdjacentHTML('beforeend', `<div class="plan-ok">✓ ${t('saved')}</div>`); }); }
      if (a === 'cancel') { app.ctx = null; return closeSheet(); }
    });
  })();

  // ---------------------------------------------------------------------------
  // Stock (ADR 003): optional, its own document on the server; it never writes the ledger.
  // Stock cards always wait for a tap (never auto-save); quantities only as spoken.
  // ---------------------------------------------------------------------------
  const Stock = window.BolStock || null;
  const stockOn = () => !!(Stock && app.config.stock && app.stock && app.stock.enabled && !app.stock.paused);
  const shortDate = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const stockItems = () => (app.stock && app.stock.items) || [];
  const cid = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  async function loadStock() {
    if (!Stock || !app.config.stock) return;
    try { app.stock = await api('/api/stock'); } catch (e) { /* offline: keep what we had */ }
    renderStockTab();
  }
  function renderStockTab() {
    const b = document.querySelector('.tab[data-tab="stock"]');
    if (b) b.classList.toggle('hidden', !(app.config.stock && app.stock && app.stock.enabled));
  }
  const qtyText = (q, unit) => (q == null ? '?' : String(q).replace(/\.0+$/, '') + ' ' + (unit || ''));
  const itemName = (l) => (uiLang() === 'en' ? (l.name_en || l.name) : (l.name_hi || l.name));
  // "Cheeni −2 kg" lines for a ledger card (what this sale takes out of stock)
  function stockLinesFor(text) {
    if (!stockOn() || !text) return [];
    try { return Stock.extractItems(text, stockItems(), { customers: customers() }).filter((l) => l.item_ref && l.qty != null); } catch (e) { return []; }
  }
  const stockLineHtml = (lines) => (lines.length ? `<div class="stock-line">📦 ${lines.map((l) => esc(itemName(l)) + ' −' + esc(qtyText(l.qty, l.unit))).join(', ')}</div>` : '');
  // after a ledger entry is saved: record the matching stock sale (best effort, never blocks the khata)
  function recordSale(entry, text) {
    const lines = stockLinesFor(text);
    for (const l of lines) {
      post('/api/stock/movements', { client_id: cid(), item_id: l.item_ref, kind: 'sale', entry_id: entry.id, qty: l.qty, unit: l.unit, source: 'voice', transcript: text })
        .then((res) => { if (res && res.stock) app.stock = res.stock; speakAlerts(res && res.alerts); }).catch(() => {});
    }
  }
  function speakAlerts(alerts) {
    if (!alerts || !alerts.length || !app.stock || !app.stock.settings || app.stock.settings.speak_alerts === false) return;
    const msg = alerts.map((a) => t('stock_low_say', { name: a.name, qty: uiLang() === 'en' ? a.on_hand_display : a.on_hand_display_hi })).join(' ');
    toast('⚠️ ' + msg); speak(msg);
  }
  // A stock sentence from the shopkeeper -> a card (or an answer for questions)
  async function showStockCard(c, text) {
    if (c.kind === 'stock_query' || c.kind === 'reorder') return stockAnswer(c);
    if (c.kind === 'threshold') return showInfo(t('stock_threshold_tab'));
    app.ctx = { type: 'stock', data: c, text };
    const tag = { stock_in: '📦 ' + t('stock_in_tag'), sale: '🛒 ' + t('stock_sale_tag'), recount: '🔢 ' + t('stock_recount_tag') }[c.kind] || '📦';
    const missing = c.items.some((l) => l.qty == null) || !c.items.length;
    renderStage(`<div class="card entry stock"><div class="tag stock">${tag}</div>
      ${c.items.map((l, i) => `<div class="tx-row stock-row"><div class="who">${esc(itemName(l))}${l.isNew ? ` <span class="badge orange">${t('stock_new_item')}</span>` : ''}</div>
        <div class="tx-amt">${esc(qtyText(l.qty, l.unit))}</div>
        <button class="tx-edit" data-act="stock-qty" data-i="${i}" aria-label="${t('stock_qty')}">✎</button>
        ${l.price_per_unit != null ? `<div class="tx-items">₹${esc(l.price_per_unit)} / ${esc(l.price_unit || l.unit || '')}</div>` : ''}</div>`).join('')}
      ${text ? `<div class="heard">🎙 ${t('you_said')}: “${esc(text)}”</div>` : ''}
      <div class="note">${t('stock_ledger_note')}</div>
      <div class="actions two card-actions"><button class="btn yes" data-act="confirm" ${missing ? 'disabled' : ''}>${t('right')}</button>
        <button class="btn no" data-act="cancel">${t('wrong')}</button></div></div>`);
    await speak(missing ? t('stock_qty_q') : t('stock_card_say', { n: c.items.length }));
  }
  async function stockAnswer(c) {
    app.ctx = null;
    const st = app.stock || { items: [], reorder: [] };
    if (c.kind === 'reorder' || !c.items.length) return renderStockReorder();
    const lines = c.items.map((l) => {
      const it = st.items.find((x) => x.id === l.item_ref);
      return it ? t('stock_have', { name: it.name, qty: uiLang() === 'en' ? it.on_hand_display : it.on_hand_display_hi }) : t('stock_not_listed', { name: itemName(l) });
    });
    return showInfo(lines.join(' '));
  }
  function renderStockReorder() {
    const st = app.stock || { reorder: [] };
    // the stock view's own order list, else the one from insights (same server numbers)
    const insList = (fromReport(app.insights) || {}).reorder || [];
    const list = st.reorder && st.reorder.length ? st.reorder : insList;
    if (!list.length) return showInfo(t('stock_nothing_low'));
    const text = (st.reorder && st.reorder.length ? (st.reorder_text && (uiLang() === 'en' ? st.reorder_text.en : st.reorder_text.hi)) : '')
      || supplierText(list.map((r) => ({ name: r.name, qty: null, unit: '', _d: pick(r, 'qty_display') })).map((r) => ({ name: r._d ? r.name + ' - ' + r._d : r.name })));
    const d = st.settings && st.settings.distributor;
    const href = waAny(d && d.phone, text);
    app.ctx = null;
    renderStage(`<div class="card wa"><div class="kicker">📦 ${t('stock_reorder')}</div><div class="wa-bubble">${esc(text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>')}</div>
      <a class="btn wa-btn" href="${esc(href)}" target="_blank" rel="noopener" data-wa="1">${t('wa_send')}</a></div>`);
    return speak(t('stock_reorder_say', { n: list.length }));
  }
  async function saveStock(ctx) {
    app.ctx = null;
    const c = ctx.data;
    const kind = c.kind === 'sale' ? 'cash_sale' : c.kind;   // no customer named: a cash sale (ledger untouched)
    let last = null, alerts = [];
    try {
      for (const l of c.items) {
        // Keep client ids on the line so a retry after a failed save never creates a duplicate item or movement.
        l._itemCid = l._itemCid || cid();
        l._moveCid = l._moveCid || cid();
        let itemId = l.item_ref;
        if (!itemId) {
          const made = await post('/api/stock/items', { client_id: l._itemCid, name: l.name, names: [l.name_as_spoken, l.name_en, l.name_hi].filter(Boolean), unit_kind: l.unit_kind || 'count', display_unit: l.unit || undefined, buy_price: l.price_per_unit != null ? l.price_per_unit : undefined, source: 'voice' });
          itemId = made.item.id;
          l.item_ref = itemId;
        }
        last = await post('/api/stock/movements', { client_id: l._moveCid, item_id: itemId, kind, qty: l.qty, unit: l.unit, price_per_unit: l.price_per_unit != null ? l.price_per_unit : undefined, source: 'voice', transcript: ctx.text || '' });
        if (last && last.alerts) alerts = alerts.concat(last.alerts);
      }
      if (last && last.stock) app.stock = last.stock;
      renderStage(`<div class="card saved"><div class="saved-row"><div class="tick">✓</div><div><div class="msg">${esc(t('stock_saved'))}</div>
        ${c.items.map((l) => { const it = (app.stock.items || []).find((x) => x.name === l.name || x.id === l.item_ref); return it ? `<div class="sub">${esc(it.name)} ${esc(uiLang() === 'en' ? it.on_hand_display : it.on_hand_display_hi)}</div>` : ''; }).join('')}</div></div></div>`);
      await speak(t('stock_saved'));
      speakAlerts(alerts);
    } catch (e) { sayAndShowError(errMsg(e)); }
  }
  // Stock insights (open to every shop): top sellers, running out, idle stock, order list, value.
  // Every number shown comes from GET /api/stock/insights (or the stock view); nothing is computed here.
  async function loadInsights() {
    try { app.insights = await api('/api/stock/insights'); }
    catch (e) { app.insights = e && e.body && (e.body.preview || e.body.insights) ? e.body : null; }
    return app.insights;
  }
  const L = (o) => (o == null ? '' : typeof o === 'string' ? o : (o[uiLang()] || (uiLang() === 'en' ? o.en : o.hi) || o.en || o.hi || ''));
  const pick = (r, key) => (uiLang() === 'en' ? r[key] : (r[key + '_hi'] || r[key]));
  // DEMO paywall (Sahil, finale): insights sit behind a pretend "Plus". No payment of any kind: one tap
  // unlocks on this phone (bk_plus_demo, cleared with every other bk_* key on sign-out / start fresh).
  const plusOn = () => { if (app.plusDemo) return true; try { return localStorage.getItem('bk_plus_demo') === '1'; } catch (e) { return false; } };
  function paywallHtml(ins) {
    const preview = ins ? insightsBody(ins, true) : `<div class="ins-row"><b>████</b><span>██</span></div><div class="ins-row"><b>██████</b><span>███</span></div>`;
    return `<div class="card insights paywall" id="insightsCard"><div class="kicker">📊 ${t('ins_title')} · Bol-Khata Plus</div>
      <div class="pw-preview" aria-hidden="true">${preview}</div>
      <ul class="pw-list">${t('plus_benefits').map((x) => `<li>✓ ${esc(x)}</li>`).join('')}</ul>
      <div class="pw-price">${t('plus_price')}</div>
      <button class="btn yes wide" data-act="plus-demo">✨ ${t('plus_on_btn')}</button>
      <div class="note pw-note">${t('plus_demo_note')}</div></div>`;
  }
  function insightsHtml(ins) {
    if (!plusOn()) return paywallHtml(ins);
    if (!ins) return '';
    return `<div class="card insights" id="insightsCard"><div class="kicker">📊 ${t('ins_title')}</div>${insightsBody(ins)}</div>`;
  }
  // server shape: { insights, plan, report: { total_value, top_7d, top_21d, cover, reorder, slow, dead, margins, lines, summary_hi, summary_en } }
  function fromReport(ins) {
    const r = ins && ins.report;
    if (!r) return ins;
    return {
      summary: { hi: r.summary_hi, en: r.summary_en },
      top_sellers: (r.top_7d && r.top_7d.length ? r.top_7d : r.top_21d || []),
      runs_out: (r.cover || []).filter((x) => x.runs_out_days != null && x.runs_out_days <= 7),
      dead: (r.dead || []).concat((r.slow || []).filter((x) => x.value_locked > 0)),
      reorder: r.reorder || [], stock_value: r.total_value, reorder_text: ins.reorder_text
    };
  }
  function insightsBody(ins, preview) {
    ins = fromReport(ins);
    const st = app.stock || {};
    const sum = L(ins.summary) || L(ins.summary_text);
    const top = ins.top_sellers || ins.top || [];
    const soon = ins.runs_out || ins.running_out || ins.low_soon || [];
    const dead = ins.dead || ins.dead_stock || ins.slow || [];
    const reorder = ins.reorder || st.reorder || [];
    const lines = Array.isArray(ins.insights) ? ins.insights : [];
    const rowsOf = (list, fmt) => list.map((r) => `<div class="ins-row">${r.text ? esc(L(r.text)) : fmt(r)}</div>`).join('');
    const sec = (icon, title, body) => (body ? `<div class="ins-sec"><div class="ins-title">${icon} ${esc(title)}</div>${body}</div>` : '');
    const value = ins.stock_value != null ? (typeof ins.stock_value === 'object' ? ins.stock_value.value : ins.stock_value) : null;
    return `${sum ? `<div class="msg">${esc(sum)}</div>` : ''}
      ${sec('🔥', t('ins_top'), rowsOf(top.slice(0, 5), (r) => `<b>${esc(r.name)}</b><span>${esc(pick(r, 'sold_display') || pick(r, 'qty_display') || '')}${r.revenue ? ' · ' + rupees(r.revenue) : ''}</span>`))}
      ${sec('⚠️', t('ins_soon'), rowsOf(soon.slice(0, 5), (r) => `<b>${esc(r.name)}</b><span class="due">${esc((r.runs_out_days != null ? t('ins_days', { n: r.runs_out_days }) : r.days != null ? t('ins_days', { n: r.days }) : '') || pick(r, 'on_hand_display') || '')}</span>`))}
      ${sec('💤', t('ins_dead'), rowsOf(dead.slice(0, 5), (r) => `<b>${esc(r.name)}</b><span>${(r.value_locked != null ? r.value_locked : r.value) != null ? rupees(r.value_locked != null ? r.value_locked : r.value) + ' ' + t('ins_locked') : esc(pick(r, 'on_hand_display') || '')}</span>`))}
      ${sec('🛒', t('ins_reorder'), reorder.length ? rowsOf(reorder.slice(0, 8), (r) => `<b>${esc(r.name)}</b><span>${esc(pick(r, 'qty_display') || '')}</span>`) + (preview ? '' : `<div class="actions"><button class="btn wa-btn wide" data-act="stock-reorder">📲 ${t('ins_send_supplier')}</button></div>`) : '')}
      ${lines.length && !top.length && !soon.length && !dead.length ? lines.map((x) => `<div class="ins-row">${esc(L(x.text || x))}</div>`).join('') : ''}
      ${value != null ? `<div class="ins-value">${t('ins_value')}: <b>${rupees(value)}</b></div>` : ''}`;
  }
  // "stock ka hisaab batao": open the Stock tab with the insights and say the one-line summary
  async function showInsightsByVoice() {
    app.tab = 'stock'; app.detailId = null; $('#view').innerHTML = ''; render();
    const ins = await loadInsights();
    const st = $('#insightsSlot'); if (st) st.innerHTML = insightsHtml(ins);
    if (!plusOn()) return speak(t('plus_locked_say'));
    const v = fromReport(ins);
    const sum = v && (L(v.summary) || L(v.summary_text));
    await speak(sum || t('ins_none'));
  }
  const STOCK_REPORT_RE = /(stock|स्टॉक|maal|माल).*(hisaab|hisab|हिसाब|samajh|समझ|insight|report|रिपोर्ट|kaisa|कैसा)|stock insights?/i;

  function stockViewHtml() {
    const st = app.stock || { items: [] };
    const items = (st.items || []).filter((i) => !i.archived);
    return `<h2>${t('tab_stock')}</h2>
      <div id="insightsSlot">${insightsHtml(app.insights)}</div>
      ${st.paused ? `<div class="keyless-note">⏸ ${t('stock_paused_note')}</div>` : ''}
      <div class="list" id="slist">${items.map((i) => `<div class="row"><div class="avatar">📦</div>
        <div class="main"><div class="title">${esc(i.name)}${i.low ? ` <span class="badge red">${t('stock_low')}</span>` : ''}</div>
        <div class="sub">${t('stock_on_hand')}${i.last_in_at ? ' · ' + t('stock_last_in', { date: shortDate(i.last_in_at) }) : ''}${i.last_sale_at ? ' · ' + t('stock_last_sale', { date: shortDate(i.last_sale_at) }) : ''}</div></div><div class="amt ${i.low ? 'due' : ''}">${esc(uiLang() === 'en' ? i.on_hand_display : i.on_hand_display_hi)}</div></div>`).join('') || `<div class="row empty"><div class="sub">${t('stock_empty')}</div></div>`}</div>
      ${(st.reorder || []).length ? `<div class="actions"><button class="btn primary" data-act="stock-reorder">📲 ${t('stock_reorder')} (${st.reorder.length})</button></div>` : ''}`;
  }
  function stockSettingsHtml() {
    if (!Stock || !app.config.stock) return '';
    const st = app.stock || { enabled: false, settings: {} };
    const s = st.settings || {};
    const d = s.distributor || {};
    return `<h3 class="section">📦 ${t('tab_stock')}</h3><div class="panel stock-settings">
      <label class="receipts-row"><input type="checkbox" id="stockOn" ${st.enabled ? 'checked' : ''}><span>${t('stock_on')}</span></label>
      ${st.enabled ? `<label class="receipts-row"><input type="checkbox" id="stockPause" ${st.paused ? 'checked' : ''}><span>${t('stock_pause')}</span></label>
      <label class="receipts-row"><input type="checkbox" id="stockAlerts" ${s.speak_alerts !== false ? 'checked' : ''}><span>${t('stock_alerts')}</span></label>
      <div class="form" style="box-shadow:none;padding:0;background:none"><label>${t('stock_distributor')}</label>
        <div class="typebox" style="margin:0"><input id="stockDist" inputmode="tel" value="${esc((d.phone || '').replace(/^\+91/, ''))}" placeholder="98xxxxxxxx"><button class="btn small primary" data-act="stock-dist" type="button">${t('save')}</button></div></div>
      <div class="actions"><button class="btn ghost" data-act="stock-demo">📦 ${t('stock_demo')}</button></div>
      <div class="actions two"><button class="btn ghost" data-act="stock-export">⬇️ ${t('stock_export')}</button><button class="btn danger-btn" data-act="stock-reset">${t('stock_reset')}</button></div>` : ''}</div>`;
  }
  function bindStockSettings() {
    const put = async (body) => { try { app.stock = await post('/api/stock/settings', body, 'PUT'); } catch (e) { toast(errMsg(e)); } renderStockTab(); renderSettings(); };
    const on = $('#stockOn'); if (on) on.onchange = (e) => put({ enabled: e.target.checked });
    const pa = $('#stockPause'); if (pa) pa.onchange = (e) => put({ paused: e.target.checked });
    const al = $('#stockAlerts'); if (al) al.onchange = (e) => put({ speak_alerts: e.target.checked });
  }

  // ---------------------------------------------------------------------------
  // Sign-in (ADR 004) and the DPDP consent notice (§3.7)
  // ---------------------------------------------------------------------------
  const CONSENT_V = '2026-12-v1';
  function recordConsent(how) {
    const rec = { v: CONSENT_V, at: new Date().toISOString(), lang: uiLang(), how };
    try { localStorage.setItem('bk_consent', JSON.stringify(rec)); } catch (e) { /* storage full */ }
    return rec;
  }
  // guests send the consent as soon as the khata exists (kept on the phone until the server has it)
  async function sendConsent() {
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem('bk_consent') || 'null'); } catch (e) { rec = null; }
    if (!rec || rec.sent) return;
    try { await post('/api/consent', rec); localStorage.setItem('bk_consent', JSON.stringify(Object.assign(rec, { sent: true }))); } catch (e) { /* later */ }
  }
  async function finishSignIn() {
    let r;
    try { r = await Auth.finishFromUrl(authCfg()); } catch (e) { r = { ok: false, error: 'auth_error' }; }
    if (!r) return false;
    if (!r.ok) { console.warn('[signin]', r.error, r.status || ''); setTimeout(() => toast(t('signin_failed')), 800); return false; }
    // the guest's unsent entries go to the guest khata first, then the server adopts or merges it
    try { await refresh(); } catch (e) { /* offline: the queue stays */ }
    await flushQueue();
    let consent = null;
    try { consent = JSON.parse(localStorage.getItem('bk_consent') || 'null'); } catch (e) { consent = null; }
    try {
      const res = await post('/api/session', { guest_khata: r.guest || KHATA, consent: consent ? { v: consent.v, at: consent.at, lang: consent.lang, how: consent.how } : recordConsent('tap_google') });
      const oldState = 'bk_state_' + KHATA;
      localStorage.setItem('bk_khata', res.khata_id);
      if (res.khata_id !== KHATA) localStorage.removeItem(oldState);
      if (res.setup_done) localStorage.setItem('bk_setup_done', '1');
      localStorage.removeItem('bk_consent');
      if (res.outcome === 'merged') sessionStorage.setItem('bk_flash', JSON.stringify({ k: 'merged_toast', n: (res.merged && res.merged.entries) || 0 }));
      location.replace('/');
      return true;
    } catch (e) { toast(errMsg(e)); return false; }
  }
  // "Dobara login karein": the session died; queue and cached khata stay on the phone
  let signInShown = false;
  function showSignInAgain() {
    if (signInShown || !Auth || !authCfg()) return;
    signInShown = true;
    const ov = $('#overlay');
    ov.innerHTML = `<div class="sheet"><h2>${t('signin_again')}</h2><div class="note">${t('signin_again_note')}</div>
      <div class="actions one"><button class="btn yes wide" data-auth="google">${t('btn_google_again')}</button></div></div>`;
    ov.classList.remove('hidden');
    ov.onclick = (e) => { if (e.target.closest('[data-auth="google"]')) Auth.startGoogle(authCfg(), KHATA); };
  }
  // First screen when Google sign-in is offered: the notice + two big "I agree" buttons
  function showFirstScreen(onGuest) {
    const ov = $('#overlay');
    const draw = () => {
      ov.innerHTML = `<div class="sheet setup"><div class="setup-body"><h2>${t('setup_title')}</h2>
        <div class="consent"><b>${t('consent_title')}</b><p>${t('consent_text')}</p></div></div>
        <div class="setup-foot"><button class="btn yes wide" data-auth="google">${t('btn_google')}</button>
          <button class="btn ghost wide guest-btn" data-auth="guest">${t('btn_guest')}</button></div></div>`;
    };
    draw();
    ov.classList.remove('hidden');
    ov.onclick = (e) => {
      const l = e.target.closest('[data-flang]');
      if (l) { app.state.shop.language = l.dataset.flang; draw(); $('#view').innerHTML = ''; render(); return; }
      const b = e.target.closest('[data-auth]');
      if (!b) return;
      if (b.dataset.auth === 'google') { recordConsent('tap_google'); Auth.startGoogle(authCfg(), KHATA); return; }
      recordConsent('tap_guest');
      ov.onclick = null;
      onGuest();
    };
  }
  async function signOut() {
    if (app.queue.length && !confirm(t('logout_queue_warn', { n: app.queue.length }))) return;
    // stop every local write first: a late cache save (on page hide) would put the khata back on the phone
    app.signingOut = true; clearTimeout(cacheTimer); cacheTimer = null;
    await Auth.signOut(authCfg());
  }
  function accountHtml() {
    const u = signedIn() ? Auth.getUser() : null;
    if (u) return `<h3 class="section">${t('account')}</h3><div class="panel account">👤 ${esc(u.email || u.name || '')}
      <div class="actions"><button class="btn ghost" data-act="logout">${t('logout')}</button></div></div>`;
    // guest: sign in (when offered), or start a new shop on this phone (the server keeps the old one)
    return `<h3 class="section">${t('account')}</h3><div class="panel account">${t('guest_line')}
      ${Auth && authCfg() ? `<div class="actions"><button class="btn primary" data-act="login">${t('btn_google_short')}</button></div>` : ''}
      <div class="actions"><button class="btn danger-btn" data-act="start-fresh">${t('start_fresh')}</button></div>
      <div class="note">${t('start_fresh_hint')}</div></div>`;
  }
  // "Start fresh on this phone" (guests): forget this khata on the phone only, like sign-out
  async function startFresh() {
    if (app.queue.length && !confirm(t('logout_queue_warn', { n: app.queue.length }))) return;
    app.signingOut = true; clearTimeout(cacheTimer); cacheTimer = null;
    if (Auth) return Auth.signOut(authCfg());       // no session: clears every bk_* key, purges caches, reloads
    for (const store of [localStorage, sessionStorage]) {
      try { Object.keys(store).filter((k) => k.indexOf('bk_') === 0).forEach((k) => store.removeItem(k)); } catch (e) { /* ignore */ }
    }
    location.replace('/');
  }

  // for tests / debugging in the console
  window.BolKhata = { app, askFromAnywhere, handleUtterance, spoken: spokenLog, setState, parse: (text) => P.parse(text, { customers: customers() }) };
})();
