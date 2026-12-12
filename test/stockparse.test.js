// Stock speech (ADR 003): arrivals, cash sales, questions, recounts, thresholds, order list,
// and item + quantity inside ledger sentences. Written the way Chrome / Sarvam transcribe them.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../public/stockparse.js');
const P = require('../public/parser.js');
const customers = require('../seed.js').seedDemo().customers;

// a shop that already tracks a few items (ids as the stock API would give them)
const KNOWN = [
  { id: 's_cheeni', name: 'Cheeni', names: ['cheeni'], unit_kind: 'weight', display_unit: 'kg' },
  { id: 's_maggi', name: 'Maggi', unit_kind: 'count', display_unit: 'pc', packs: { carton: 96, packet: 1 } },
  { id: 's_tel', name: 'Fortune tel', names: ['tel', 'refined'], unit_kind: 'volume', display_unit: 'l' },
  { id: 's_parle', name: 'Parle-G', names: ['parle g'], unit_kind: 'count', display_unit: 'pc', packs: { peti: 48 } }
];

// expected: { kind, query, reason, needs, items: [{ ref | key | name, qty, unit, ppu, pu, total, isNew }] }
// only the fields given are checked; items length must match when items is given
function check(text, exp, opts) {
  const r = S.classify(text, KNOWN, opts);
  const where = `${JSON.stringify(text)} -> ${JSON.stringify({ kind: r.kind, query: r.query, reason: r.reason, needs: r.needs, items: r.items.map((l) => ({ ref: l.item_ref, key: l.key, qty: l.qty, unit: l.unit, ppu: l.price_per_unit, total: l.total_price })) })}`;
  assert.strictEqual(r.kind, exp.kind, 'kind ' + where);
  if ('query' in exp) assert.strictEqual(r.query, exp.query, 'query ' + where);
  if ('reason' in exp) assert.strictEqual(r.reason, exp.reason, 'reason ' + where);
  if ('needs' in exp) assert.deepStrictEqual(r.needs.slice().sort(), exp.needs.slice().sort(), 'needs ' + where);
  if (exp.items) {
    assert.strictEqual(r.items.length, exp.items.length, 'item count ' + where);
    exp.items.forEach((e, i) => {
      const l = r.items[i];
      if ('ref' in e) assert.strictEqual(l.item_ref, e.ref, `item ${i} ref ` + where);
      if ('key' in e) assert.strictEqual(l.key, e.key, `item ${i} key ` + where);
      if ('name' in e) assert.strictEqual(l.name, e.name, `item ${i} name ` + where);
      if ('isNew' in e) assert.strictEqual(l.isNew, e.isNew, `item ${i} isNew ` + where);
      if ('qty' in e) assert.strictEqual(l.qty, e.qty, `item ${i} qty ` + where);
      if ('unit' in e) assert.strictEqual(l.unit, e.unit, `item ${i} unit ` + where);
      if ('ppu' in e) assert.strictEqual(l.price_per_unit, e.ppu, `item ${i} price/unit ` + where);
      if ('pu' in e) assert.strictEqual(l.price_unit, e.pu, `item ${i} price unit ` + where);
      if ('total' in e) assert.strictEqual(l.total_price, e.total, `item ${i} total ` + where);
    });
  }
  assert.strictEqual(r.autoSave, r.kind ? false : undefined, 'stock cards never auto-save ' + where);
  return r;
}

const CHEENI = { ref: 's_cheeni', key: 'cheeni' };
const MAGGI = { ref: 's_maggi', key: 'maggi' };
const TEL = { ref: 's_tel', key: 'tel' };
const PARLE = { ref: 's_parle', key: 'parle_g' };
const it = (base, more) => Object.assign({}, base, more);

const CASES = [
  // ---------------- stock arrival (stock_in) ----------------
  ['10 kilo cheeni aayi 42 rupaye kilo', { kind: 'stock_in', needs: [], items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42, pu: 'kg', total: null })] }],
  ['10 kilo cheeni aayi, 42 rupaye kilo', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42, pu: 'kg' })] }],
  ['10 kg cheeni aayi 42 rs kilo', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42 })] }],
  ['das kilo cheeni aayi bayalis rupaye kilo', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42 })] }],
  ['चीनी 10 किलो आई', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: null })] }],
  ['चीनी दस किलो आई 42 रुपये किलो', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42 })] }],
  ['१० किलो चीनी आ गई', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg' })] }],
  ['5 peti Parle-G aaye', { kind: 'stock_in', items: [it(PARLE, { qty: 5, unit: 'peti' })] }],
  ['paanch peti parle ji aaye', { kind: 'stock_in', items: [it(PARLE, { qty: 5, unit: 'peti' })] }],
  ['Parle G ki 3 peti aayi 1200 ki', { kind: 'stock_in', items: [it(PARLE, { qty: 3, unit: 'peti', total: 1200, ppu: null })] }],
  ['पारले जी की 5 पेटी आई', { kind: 'stock_in', items: [it(PARLE, { qty: 5, unit: 'peti' })] }],
  ['shakkar 10 kilo aa gayi', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg' })] }],
  ['shakar 10 kilo aayi', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg' })] }],
  ['10 kilo sugar aaya', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg' })] }],
  ['chini 25 kilo mangayi', { kind: 'stock_in', items: [it(CHEENI, { qty: 25, unit: 'kg' })] }],
  ['maal aa gaya, 2 bori atta aur 1 bori cheeni', { kind: 'stock_in', items: [{ key: 'atta', ref: null, qty: 2, unit: 'bori' }, it(CHEENI, { qty: 1, unit: 'bori' })] }],
  ['10 kilo cheeni aur 5 litre tel aaya', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg' }), it(TEL, { qty: 5, unit: 'l' })] }],
  ['10 kilo cheeni, 5 litre tel, 2 carton maggi aaye', { kind: 'stock_in', items: [it(CHEENI, { qty: 10 }), it(TEL, { qty: 5, unit: 'l' }), it(MAGGI, { qty: 2, unit: 'carton' })] }],
  ['तेल 5 लीटर आया 150 रुपये लीटर', { kind: 'stock_in', items: [it(TEL, { qty: 5, unit: 'l', ppu: 150, pu: 'l' })] }],
  ['sarson tel 15 litre aaya', { kind: 'stock_in', items: [it(TEL, { qty: 15, unit: 'l' })] }],
  ['refined 2 peti aaya', { kind: 'stock_in', items: [it(TEL, { qty: 2, unit: 'peti' })] }],
  ['2 carton Maggi aaye', { kind: 'stock_in', items: [it(MAGGI, { qty: 2, unit: 'carton' })] }],
  ['मैगी के 2 कार्टन आए', { kind: 'stock_in', items: [it(MAGGI, { qty: 2, unit: 'carton' })] }],
  ['Maggi 5 aaye', { kind: 'stock_in', items: [it(MAGGI, { qty: 5, unit: null })] }],
  ['magi 10 packet aaye', { kind: 'stock_in', items: [it(MAGGI, { qty: 10, unit: 'packet' })] }],
  ['das kilo atta aaya', { kind: 'stock_in', items: [{ key: 'atta', ref: null, isNew: true, qty: 10, unit: 'kg' }] }],
  ['aata 50 kilo ki bori aayi', { kind: 'stock_in', items: [{ key: 'atta', qty: 50, unit: 'kg' }] }],
  ['pachas kilo chawal ki bori aayi', { kind: 'stock_in', items: [{ key: 'chawal', qty: 50, unit: 'kg' }] }],
  ['maine 2 bori atta kharida 1400 ki', { kind: 'stock_in', items: [{ key: 'atta', qty: 2, unit: 'bori', total: 1400 }] }],
  ['mandi se 20 kilo pyaaz laya', { kind: 'stock_in', items: [{ key: 'pyaaz', qty: 20, unit: 'kg' }] }],
  ['20 kilo kanda aaya', { kind: 'stock_in', items: [{ key: 'pyaaz', qty: 20, unit: 'kg' }] }],
  ['15 kilo batata aaya', { kind: 'stock_in', items: [{ key: 'aloo', qty: 15, unit: 'kg' }] }],
  ['500 gram haldi aayi', { kind: 'stock_in', items: [{ key: 'haldi', qty: 500, unit: 'g' }] }],
  ['पांच सौ ग्राम हल्दी आई', { kind: 'stock_in', items: [{ key: 'haldi', qty: 500, unit: 'g' }] }],
  ['2 dozen ande aaye 6 rupaye piece', { kind: 'stock_in', items: [{ key: 'anda', qty: 2, unit: 'dozen', ppu: 6, pu: 'pc' }] }],
  ['ek darjan ande aaye', { kind: 'stock_in', items: [{ key: 'anda', qty: 1, unit: 'dozen' }] }],
  ['received 20 kg sugar at 40 per kg', { kind: 'stock_in', items: [it(CHEENI, { qty: 20, unit: 'kg', ppu: 40, pu: 'kg' })] }],
  ['20 kg sugar arrived @ 40/kg', { kind: 'stock_in', items: [it(CHEENI, { qty: 20, unit: 'kg', ppu: 40 })] }],
  ['bought 5 litre oil', { kind: 'stock_in', items: [it(TEL, { qty: 5, unit: 'l' })] }],
  ['₹42/kg cheeni 10 kg aayi', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42 })] }],
  ['cheeni 42 ka kilo aayi 10 kilo', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42, pu: 'kg' })] }],
  ['cheeni aayi 10 kilo rate 42', { kind: 'stock_in', items: [it(CHEENI, { qty: 10, unit: 'kg', ppu: 42 })] }],
  ['dedh quintal nahi, dedh kilo jeera aaya', { kind: null }], // a "nahi" next to an arrival: never saved
  ['ek quintal gehun aaya', { kind: 'stock_in', items: [{ name: 'gehun', isNew: true, qty: 1, unit: 'quintal' }] }],
  ['dhai kilo jeera aaya', { kind: 'stock_in', items: [{ key: 'jeera', qty: 2.5, unit: 'kg' }] }],
  ['sava kilo elaichi aayi', { kind: 'stock_in', items: [{ name: 'elaichi', isNew: true, qty: 1.25, unit: 'kg' }] }],
  ['5 peti Good Day aaye', { kind: 'stock_in', items: [{ key: 'good_day', qty: 5, unit: 'peti' }] }],
  ['10 kilo makhana aaya', { kind: 'stock_in', items: [{ key: 'makhana', qty: 10, unit: 'kg' }] }],
  // an item not in the catalogue: keep the spoken word, ask before creating it
  ['10 kilo kalonji aaya', { kind: 'stock_in', needs: ['item'], items: [{ name: 'kalonji', isNew: true, key: null, qty: 10, unit: 'kg' }] }],
  ['5 peti Frooti aayi', { kind: 'stock_in', items: [{ key: 'cold_drink', qty: 5, unit: 'peti' }] }],
  // no quantity said: qty stays null and the card asks
  ['cheeni aayi', { kind: 'stock_in', needs: ['qty'], items: [it(CHEENI, { qty: null, unit: null })] }],
  ['Maggi aa gayi', { kind: 'stock_in', needs: ['qty'], items: [it(MAGGI, { qty: null })] }],
  ['cheeni aayi 42 rupaye kilo', { kind: 'stock_in', needs: ['qty'], items: [it(CHEENI, { qty: null, ppu: 42 })] }],
  ['maal aa gaya', { kind: 'stock_in', needs: ['item'], items: [] }],
  ['1200 ka maal aaya', { kind: 'stock_in', needs: ['item'], items: [] }],
  ['stock aaya hai', { kind: 'stock_in', items: [] }],
  ['तेल आया', { kind: 'stock_in', needs: ['qty'], items: [it(TEL, { qty: null })] }],
  // a unit that does not fit the item: the card asks
  ['10 litre cheeni aayi', { kind: 'stock_in', needs: ['unit'], items: [it(CHEENI, { qty: 10, unit: 'l' })] }],
  ['5 kilo maggi aayi', { kind: 'stock_in', needs: ['unit'], items: [it(MAGGI, { qty: 5, unit: 'kg' })] }],

  // ---------------- cash sale ----------------
  ['2 kilo cheeni becha', { kind: 'sale', needs: [], items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['do kilo chini bechi', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['ek Maggi gaya', { kind: 'sale', items: [it(MAGGI, { qty: 1, unit: null })] }],
  ['ek maggi gayi', { kind: 'sale', items: [it(MAGGI, { qty: 1 })] }],
  ['2 Maggi bik gaye', { kind: 'sale', items: [it(MAGGI, { qty: 2 })] }],
  ['2 Maggi bik gaye 14 rupaye wala', { kind: 'sale', items: [it(MAGGI, { qty: 2, ppu: 14, total: null })] }],
  ['मैगी के 2 पैकेट बिके', { kind: 'sale', items: [it(MAGGI, { qty: 2, unit: 'packet' })] }],
  ['2 किलो चीनी बेची', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['सवा किलो चीनी बिकी', { kind: 'sale', items: [it(CHEENI, { qty: 1.25, unit: 'kg' })] }],
  ['sava kilo cheeni bik gayi', { kind: 'sale', items: [it(CHEENI, { qty: 1.25, unit: 'kg' })] }],
  ['aadha kilo cheeni becha', { kind: 'sale', items: [it(CHEENI, { qty: 0.5, unit: 'kg' })] }],
  ['आधा किलो चीनी बेची', { kind: 'sale', items: [it(CHEENI, { qty: 0.5, unit: 'kg' })] }],
  ['paune do kilo cheeni bechi', { kind: 'sale', items: [it(CHEENI, { qty: 1.75, unit: 'kg' })] }],
  ['paav kilo jeera becha', { kind: 'sale', items: [{ key: 'jeera', qty: 0.25, unit: 'kg' }] }],
  ['ek pao cheeni bechi', { kind: 'sale', items: [it(CHEENI, { qty: 1, unit: 'pao' })] }],
  ['dedh kilo dal becha', { kind: 'sale', items: [{ key: 'dal', qty: 1.5, unit: 'kg' }] }],
  ['1.5 kilo dal becha', { kind: 'sale', items: [{ key: 'dal', qty: 1.5, unit: 'kg' }] }],
  ['aadha litre tel becha', { kind: 'sale', items: [it(TEL, { qty: 0.5, unit: 'l' })] }],
  ['3 litre doodh nikla', { kind: 'sale', items: [{ key: 'doodh', qty: 3, unit: 'l' }] }],
  ['sold 3 maggi', { kind: 'sale', items: [it(MAGGI, { qty: 3 })] }],
  ['sold 2 kg sugar for 90', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['2 kilo cheeni becha 90 rupaye', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg', total: 90, ppu: null })] }],
  ['cash mein 2 kilo cheeni becha', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['2 kilo cheeni aur 1 litre tel becha', { kind: 'sale', items: [it(CHEENI, { qty: 2, unit: 'kg' }), it(TEL, { qty: 1, unit: 'l' })] }],
  ['5 parle g bike', { kind: 'sale', items: [it(PARLE, { qty: 5 })] }],
  ['ek sabun bika', { kind: 'sale', items: [{ key: 'sabun', qty: 1 }] }],
  ['teen Maggi le gaya koi', { kind: 'sale', items: [it(MAGGI, { qty: 3 })] }],
  ['cheeni bechi', { kind: 'sale', needs: ['qty'], items: [it(CHEENI, { qty: null })] }],
  ['Maggi bik gayi', { kind: 'sale', needs: ['qty'], items: [it(MAGGI, { qty: null })] }],
  ['do pyaaz kilo bika', { kind: 'sale' }],
  ['100 g jeera becha', { kind: 'sale', items: [{ key: 'jeera', qty: 100, unit: 'g' }] }],

  // ---------------- stock questions (never an entry) ----------------
  ['cheeni kitni bachi', { kind: 'stock_query', query: 'item', items: [it(CHEENI, { qty: null })] }],
  ['cheeni kitni bachi hai?', { kind: 'stock_query', query: 'item' }],
  ['चीनी कितनी बची है', { kind: 'stock_query', query: 'item', items: [CHEENI] }],
  ['cheeni ka stock kitna hai', { kind: 'stock_query', query: 'item', items: [CHEENI] }],
  ['kitni maggi bachi hai', { kind: 'stock_query', query: 'item', items: [MAGGI] }],
  ['tel kitna hai', { kind: 'stock_query', query: 'item', items: [TEL] }],
  ['how much sugar is left', { kind: 'stock_query', query: 'item', items: [CHEENI] }],
  ['how many maggi left', { kind: 'stock_query', query: 'item', items: [MAGGI] }],
  ['cheeni hai kya?', { kind: 'stock_query', query: 'item' }],
  ['10 kilo cheeni aayi kya', { kind: 'stock_query', query: 'item' }],
  ['kya cheeni bik gayi?', { kind: 'stock_query', query: 'item' }],
  ['kya khatam ho raha hai', { kind: 'stock_query', query: 'low', items: [] }],
  ['kya kya khatam ho gaya', { kind: 'stock_query', query: 'low' }],
  ['kya kam hai', { kind: 'stock_query', query: 'low' }],
  ['कौन सा माल खत्म होने वाला है', { kind: 'stock_query', query: 'low' }],
  ['क्या खत्म हो रहा है', { kind: 'stock_query', query: 'low' }],
  ['what is running low', { kind: 'stock_query', query: 'low' }],
  ['low stock', { kind: 'stock_query', query: 'low' }],
  ['kam stock wale items dikhao', { kind: 'stock_query', query: 'low' }],
  ['kitna maal bacha hai', { kind: 'stock_query', query: 'all' }],
  ['stock dikhao', { kind: 'stock_query', query: 'all' }],
  ['sab stock batao', { kind: 'stock_query', query: 'all' }],
  ['स्टॉक दिखाओ', { kind: 'stock_query', query: 'all' }],
  ['cheeni khatam ho rahi hai', { kind: 'stock_query', query: 'item', items: [CHEENI] }],
  ['चीनी कम हो रही है', { kind: 'stock_query', query: 'item', items: [CHEENI] }],

  // ---------------- recount ----------------
  ['cheeni abhi 6 kilo hai', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['cheeni 6 kilo bachi hai', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['चीनी अभी 6 किलो है', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['abhi 6 kilo cheeni bachi', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['sirf 2 packet Maggi bache', { kind: 'recount', items: [it(MAGGI, { qty: 2, unit: 'packet' })] }],
  ['tel 3 litre bacha hai', { kind: 'recount', items: [it(TEL, { qty: 3, unit: 'l' })] }],
  ['shelf pe 12 maggi hai', { kind: 'recount', items: [it(MAGGI, { qty: 12 })] }],
  ['we have 6 kg sugar now', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['cheeni to 6 kilo bachi', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' })] }],
  ['cheeni 6 kilo, tel 3 litre hai', { kind: 'recount', items: [it(CHEENI, { qty: 6, unit: 'kg' }), it(TEL, { qty: 3, unit: 'l' })] }],
  ['cheeni khatam ho gayi', { kind: 'recount', items: [it(CHEENI, { qty: 0 })] }],
  ['चीनी खत्म हो गई', { kind: 'recount', items: [it(CHEENI, { qty: 0 })] }],
  ['maggi khatam', { kind: 'recount', items: [it(MAGGI, { qty: 0 })] }],
  ['tel nahi hai', { kind: 'recount', items: [it(TEL, { qty: 0 })] }],
  ['sugar is out of stock', { kind: 'recount', items: [it(CHEENI, { qty: 0 })] }],
  ['cheeni gino', { kind: 'recount', items: [it(CHEENI, { qty: null })] }],
  ['stock ginti karo', { kind: 'recount', items: [] }],
  ['गिनती करो', { kind: 'recount', items: [] }],
  ['count stock', { kind: 'recount', items: [] }],
  // a bare "cheeni 6 kilo" only counts as a recount in recount mode
  ['cheeni 6 kilo', { kind: null, reason: 'no_verb' }],

  // ---------------- threshold ----------------
  ['cheeni 2 kilo se kam ho to batana', { kind: 'threshold', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['चीनी 2 किलो से कम हो तो बताना', { kind: 'threshold', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['jab 2 packet Maggi bache to batana', { kind: 'threshold', items: [it(MAGGI, { qty: 2, unit: 'packet' })] }],
  ['cheeni ka minimum 5 kilo rakho', { kind: 'threshold', items: [it(CHEENI, { qty: 5, unit: 'kg' })] }],
  ['sugar 2 kg se kam ho to alert karna', { kind: 'threshold', items: [it(CHEENI, { qty: 2, unit: 'kg' })] }],
  ['agar tel 2 litre se kam ho jaye to bata dena', { kind: 'threshold', items: [it(TEL, { qty: 2, unit: 'l' })] }],
  ['tell me when sugar is below 3 kg', { kind: 'threshold', items: [it(CHEENI, { qty: 3, unit: 'kg' })] }],
  ['maggi 10 se kam ho to yaad dilana', { kind: 'threshold', items: [it(MAGGI, { qty: 10 })] }],
  ['cheeni kam ho to batana', { kind: 'threshold', needs: ['qty'], items: [it(CHEENI, { qty: null })] }],

  // ---------------- reorder list ----------------
  ['order list banao', { kind: 'reorder', query: 'all' }],
  ['kya mangwana hai', { kind: 'reorder' }],
  ['kya kya mangana hai', { kind: 'reorder' }],
  ['mangwane ki list bhejo', { kind: 'reorder' }],
  ['ऑर्डर लिस्ट बनाओ', { kind: 'reorder' }],
  ['क्या मंगवाना है', { kind: 'reorder' }],
  ['make the order list', { kind: 'reorder' }],
  ['reorder list', { kind: 'reorder' }],
  ['distributor ko order bhejo', { kind: 'reorder' }],
  ['cheeni aur tel mangwana hai', { kind: 'reorder', query: 'items', items: [CHEENI, TEL] }],
  ['order aa gaya, 5 peti parle g', { kind: 'stock_in', items: [it(PARLE, { qty: 5, unit: 'peti' })] }],

  // ---------------- not done / not stock: never saved ----------------
  ['cheeni nahi aayi', { kind: null, reason: 'negated' }],
  ['maal abhi nahi aaya', { kind: null, reason: 'negated' }],
  ['Maggi nahi biki', { kind: null, reason: 'negated' }],
  ['kal maal aayega', { kind: null, reason: 'future' }],
  ['cheeni kal aayegi', { kind: null, reason: 'future' }],
  ['10 kilo cheeni aane wali hai', { kind: null, reason: 'future' }],
  ['500 aaye', { kind: null }],
  ['500 aa gaye', { kind: null }],
  ['haan', { kind: null }],
  ['', { kind: null }],
  ['aaj ka total kitna hai', { kind: null }],
  ['kisne sabse zyada udhaar liya', { kind: null }]
];

// the ledger owns these: a customer or udhaar/jama/diye is named
const LEDGER_CASES = [
  'Pinky 2 kilo cheeni 90 udhaar',
  'पिंकी 2 किलो चीनी 90 उधार',
  'Verma ji ne 500 diye',
  'Rakesh ne 2 Maggi liye 30 khate mein likho',
  'Sharma ji, do kilo cheeni, ek tel, saadhe teen sau udhaar',
  'Pinky ko 2 kilo cheeni di',
  'Abdul ne cheeni kharidi',
  'Sunita didi ne 200 jama kiye',
  'Khushi ka purana hisaab clear',
  'Rakesh ki 2 Maggi',
  'Pinky ne maggi le gayi',
  'Verma ji 300 ki cheeni le gaye',
  'Rakesh bhai 1 kilo tel'
];

test('classify: stock sentences in Hinglish, Devanagari and English', () => {
  // collect every miss so one run shows them all
  const misses = [];
  for (const [text, exp] of CASES) { try { check(text, exp); } catch (e) { misses.push(e.message.split('\n')[0]); } }
  assert.deepStrictEqual(misses, []);
});

test('classify: the ledger owns sentences with a customer or udhaar/jama/diye', () => {
  const misses = [];
  for (const text of LEDGER_CASES) {
    const r = S.classify(text, KNOWN, { customers });
    if (r.kind !== null || !['ledger', 'customer', 'no_verb'].includes(r.reason)) misses.push(`${text} -> ${r.kind} (${r.reason})`);
  }
  assert.deepStrictEqual(misses, []);
});

test('classify: recount mode reads a bare "cheeni 8 kilo"', () => {
  check('cheeni 8 kilo', { kind: 'recount', items: [it(CHEENI, { qty: 8, unit: 'kg' })] }, { mode: 'recount' });
  check('maggi 40', { kind: 'recount', items: [it(MAGGI, { qty: 40 })] }, { mode: 'recount' });
});

test('classify: works with no shop items (catalogue only)', () => {
  const r = S.classify('10 kilo cheeni aayi', []);
  assert.strictEqual(r.kind, 'stock_in');
  assert.strictEqual(r.items[0].key, 'cheeni');
  assert.strictEqual(r.items[0].item_ref, null);
  assert.strictEqual(r.items[0].isNew, true);
  assert.strictEqual(r.items[0].name_hi, 'चीनी');
  assert.strictEqual(r.items[0].name_en, 'Sugar');
});

test('classify: a shop name for an item links to the catalogue ("shakkar" finds "Meethi")', () => {
  const shop = [{ id: 's_x', name: 'Meethi', names: ['sugar'], unit_kind: 'weight' }];
  const r = S.classify('shakkar 5 kilo aayi', shop);
  assert.strictEqual(r.items[0].item_ref, 's_x');
  assert.strictEqual(r.items[0].name, 'Meethi');
  // archived items are not matched
  const r2 = S.classify('shakkar 5 kilo aayi', [{ id: 's_x', name: 'Meethi', names: ['sugar'], archived: true }]);
  assert.strictEqual(r2.items[0].item_ref, null);
});

// invariant 2 for stock: every quantity and price must be a number that was said
test('never invents: every qty and price is a spoken number', () => {
  const SPECIAL = { 0.25: /pa+v|pao|पाव/i, 0.5: /a+dh|half|आध/i, 1.25: /sa[wv]a|सवा/i, 0.75: /paune|पौने/i };
  for (const [text] of CASES) {
    const r = S.classify(text, KNOWN);
    const said = P.numberGroups(P.tokenize(text)).map((g) => g.value);
    for (const l of r.items) {
      for (const v of [l.qty, l.price_per_unit, l.total_price]) {
        if (v == null) continue;
        if (v === 0) { assert.ok(l.zero, `${text}: qty 0 only from "khatam/nahi hai"`); continue; }
        const ok = said.includes(v) || (SPECIAL[v] && SPECIAL[v].test(text));
        assert.ok(ok, `${text}: ${v} was not said (heard ${said})`);
      }
    }
  }
});

test('questions and negations never become stock_in, sale or recount', () => {
  const qs = ['cheeni aayi kya?', '10 kilo cheeni aayi?', 'kitni cheeni bechi', 'kya Maggi bik gayi', 'cheeni nahi bechi', 'tel nahi aaya abhi', 'kal 10 kilo cheeni aayegi'];
  for (const q of qs) {
    const r = S.classify(q, KNOWN);
    assert.ok(!['stock_in', 'sale', 'recount'].includes(r.kind), `${q} -> ${r.kind}`);
  }
});

// ---------------- extractItems: the stock line on a ledger card ----------------
const EXTRACT = [
  ['Pinky 2 kilo cheeni 90 udhaar', [{ key: 'cheeni', qty: 2, unit: 'kg' }]],
  ['पिंकी 2 किलो चीनी 90 उधार', [{ key: 'cheeni', qty: 2, unit: 'kg' }]],
  ['Pinky cheeni 90 udhaar', [{ key: 'cheeni', qty: null, unit: null }]],
  ['Pinky cheeni 2 kilo 90 udhaar', [{ key: 'cheeni', qty: 2, unit: 'kg' }]],
  ['Sharma ji, do kilo cheeni, ek tel, saadhe teen sau udhaar', [{ key: 'cheeni', qty: 2, unit: 'kg' }, { key: 'tel', qty: 1, unit: null }]],
  ['Rakesh ne 2 Maggi aur 1 litre doodh liya 80 udhaar', [{ key: 'maggi', qty: 2, unit: null }, { key: 'doodh', qty: 1, unit: 'l' }]],
  ['Abdul biscuit 20, sabun 35 khate mein', [{ key: 'biscuit', qty: null }, { key: 'sabun', qty: null }]],
  ['Sharma ji aadha kilo ghee 300 udhaar', [{ key: 'ghee', qty: 0.5, unit: 'kg' }]],
  ['Khushi 5 kilo atta 42 rupaye kilo khate mein', [{ key: 'atta', qty: 5, unit: 'kg', ppu: 42 }]],
  ['Verma ji ne 500 diye', []],
  ['Verma ji ne 500 diye aur 200 udhaar', []],
  ['Pinky 50 udhaar', []],
  ['Sunita ne dedh kilo dal aur paav kilo jeera liya 210 udhaar', [{ key: 'dal', qty: 1.5, unit: 'kg' }, { key: 'jeera', qty: 0.25, unit: 'kg' }]],
  ['Rakesh 1 kilo cheeni 45, 1 litre tel 140, total 185 udhaar', [{ key: 'cheeni', qty: 1, unit: 'kg' }, { key: 'tel', qty: 1, unit: 'l' }]],
  ['Pinky ne 3 Maggi aur ek Parle-G liya 50 rupaye udhaar', [{ key: 'maggi', qty: 3 }, { key: 'parle_g', qty: 1 }]],
  ['Rakesh shakkar 5 kilo 225 khate mein likho', [{ key: 'cheeni', qty: 5, unit: 'kg' }]],
  ['Pinky ne 2 dozen ande liye 120 udhaar', [{ key: 'anda', qty: 2, unit: 'dozen' }]],
  ['Pinky 200 ka saman', []]
];

test('extractItems: quantity + item from ledger sentences, money never becomes a quantity', () => {
  for (const [text, exp] of EXTRACT) {
    const got = S.extractItems(text, KNOWN);
    const where = `${text} -> ${JSON.stringify(got.map((l) => [l.key, l.qty, l.unit, l.price_per_unit]))}`;
    assert.strictEqual(got.length, exp.length, where);
    exp.forEach((e, i) => {
      assert.strictEqual(got[i].key, e.key, where);
      if ('qty' in e) assert.strictEqual(got[i].qty, e.qty, where);
      if ('unit' in e) assert.strictEqual(got[i].unit, e.unit, where);
      if ('ppu' in e) assert.strictEqual(got[i].price_per_unit, e.ppu, where);
      assert.strictEqual(got[i].total_price, null, 'the ledger amount is not a stock price: ' + where);
    });
  }
});

test('extractItems: known shop items come back with their id', () => {
  const got = S.extractItems('Pinky 2 kilo shakkar 90 udhaar', KNOWN);
  assert.strictEqual(got[0].item_ref, 's_cheeni');
  assert.strictEqual(got[0].name, 'Cheeni');
});

// ---------------- validateAi: the keyed path is checked like money ----------------
test('validateAi: spoken qty/price kept, unit changes allowed, invented ones flagged', () => {
  const text = '10 kilo cheeni aayi 42 rupaye kilo, 500 gram cheeni bechi';
  const v = S.validateAi([
    { kind: 'stock_in', item_ref: 's_cheeni', name_as_spoken: 'cheeni', qty: 10, unit: 'kg', price_per_unit: 42 },
    { kind: 'cash_sale', item_ref: 's_cheeni', name_as_spoken: 'cheeni', qty: 0.5, unit: 'kg' }
  ], text, KNOWN);
  assert.strictEqual(v.unsure, false);
  assert.strictEqual(v.autoSave, false);
  assert.strictEqual(v.lines[0].kind, 'stock_in');
  assert.strictEqual(v.lines[0].qty, 10);
  assert.strictEqual(v.lines[0].price_per_unit, 42);
  assert.strictEqual(v.lines[1].kind, 'sale');
  assert.strictEqual(v.lines[1].qty, 0.5);
});

test('validateAi: rejects quantities, prices and items that were not said', () => {
  const text = '10 kilo cheeni aayi';
  const bad = S.validateAi([
    { kind: 'stock_in', item_ref: 's_cheeni', name_as_spoken: 'cheeni', qty: 12, unit: 'kg' },          // 12 not said
    { kind: 'stock_in', item_ref: 's_cheeni', name_as_spoken: 'cheeni', qty: 10, unit: 'kg', price_per_unit: 40 }, // price not said
    { kind: 'stock_in', name_as_spoken: 'tel', qty: 10, unit: 'l' },                                  // tel not said
    { kind: 'stock_in', item_ref: 's_ghost', name_as_spoken: 'cheeni', qty: 10, unit: 'kg' },          // unknown id
    { kind: 'stock_in', item_ref: 's_cheeni', name_as_spoken: 'cheeni', qty: 10, unit: 'l' },          // litres of cheeni
    { kind: 'party', name_as_spoken: 'cheeni', qty: 10, unit: 'kg' }                                   // unknown kind
  ], text, KNOWN);
  assert.strictEqual(bad.unsure, true);
  assert.strictEqual(bad.lines[0].qty, null);
  assert.ok(bad.lines[0].problems.includes('qty'));
  assert.strictEqual(bad.lines[1].price_per_unit, null);
  assert.ok(bad.lines[1].problems.includes('price'));
  assert.ok(bad.lines[2].problems.includes('item'));
  assert.ok(bad.lines[3].problems.includes('item_ref'));
  assert.strictEqual(bad.lines[3].item_ref, 's_cheeni', 'falls back to the spoken name');
  assert.ok(bad.lines[4].problems.includes('unit'));
  assert.ok(bad.lines[5].problems.includes('kind'));
  assert.deepStrictEqual(S.validateAi(null, text, KNOWN).lines, []);
});

test('validateAi: a new item the AI heard is kept as "naya item?"', () => {
  const v = S.validateAi([{ kind: 'stock_in', item_ref: null, name_as_spoken: 'kalonji', qty: 2, unit: 'kg' }], '2 kilo kalonji aaya', KNOWN);
  assert.strictEqual(v.lines[0].isNew, true);
  assert.strictEqual(v.lines[0].name_as_spoken, 'kalonji');
  assert.strictEqual(v.lines[0].qty, 2);
  assert.strictEqual(v.unsure, false);
});

// ---------------- units ----------------
test('toBase: units to grams / ml / pieces, packs only when the size is known', () => {
  const cheeni = { unit_kind: 'weight' }, tel = { unit_kind: 'volume' }, maggi = { unit_kind: 'count', packs: { carton: 96 } };
  assert.strictEqual(S.toBase(10, 'kg', cheeni), 10000);
  assert.strictEqual(S.toBase(1.25, 'kg', cheeni), 1250);
  assert.strictEqual(S.toBase(2, 'pao', cheeni), 500);
  assert.strictEqual(S.toBase(500, 'g', cheeni), 500);
  assert.strictEqual(S.toBase(0.5, 'l', tel), 500);
  assert.strictEqual(S.toBase(2, 'dozen', { unit_kind: 'count' }), 24);
  assert.strictEqual(S.toBase(3, null, maggi), 3);
  assert.strictEqual(S.toBase(2, 'carton', maggi), 192);
  assert.strictEqual(S.toBase(2, 'peti', maggi), null, 'pack size unknown: ask');
  assert.strictEqual(S.toBase(3, null, cheeni), null, '3 of cheeni with no unit: ask');
  assert.strictEqual(S.toBase(10, 'l', cheeni), null, 'litres of cheeni: ask');
  assert.strictEqual(S.toBase(null, 'kg', cheeni), null);
  assert.strictEqual(S.toBase(2, 'packet', maggi), 2, 'a packet of a count item is one piece (as stock.js)');
  assert.strictEqual(S.toBase(1, 'quintal', cheeni), 100000);
  assert.strictEqual(S.normUnit('किलो'), 'kg');
  assert.strictEqual(S.normUnit('litre'), 'l');
});
