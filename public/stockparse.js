/*
 * Bol-Khata stock parser (ADR 003). Turns a spoken stock sentence (Hindi, Hinglish
 * or English, Devanagari or Roman) into a structured stock action. Rules only,
 * no keys, no network. Uses the ledger parser (parser.js) for tokens, number words
 * and spelling-tolerant matching, so load parser.js first in the browser.
 *
 *   classify("10 kilo cheeni aayi 42 rupaye kilo", knownItems)
 *   -> { kind: 'stock_in', items: [{ key: 'cheeni', qty: 10, unit: 'kg', price_per_unit: 42, ... }], ... }
 *
 * Contract for the app (same spirit as invariants 2 and 4):
 *   - kind: 'stock_in' | 'sale' | 'stock_query' | 'recount' | 'threshold' | 'reorder' | null.
 *     null = not a stock sentence (or a ledger one): fall back to the ledger / ask.
 *   - A quantity is NEVER invented: qty is null unless a number (or "aadha", "sava kilo",
 *     "khatam" = 0) was spoken for that item. needs: ['qty'] tells the card to ask.
 *   - A price is only set when a number was spoken next to rupaye / ka / rate / per.
 *   - If a known customer is named, or ledger words (udhaar, khate, jama, diye) are said,
 *     the ledger owns the sentence: kind null, reason 'customer' | 'ledger'.
 *     Use extractItems() to add the "Cheeni -2 kg" line to a ledger card.
 *   - Negated / future / questions never become stock_in, sale or recount.
 *   - Stock cards never auto-save (ADR 003 5.5): always show the card.
 *
 * Line shape (same for rules and the validated AI read, see validateAi):
 *   { kind?, item_ref, key, name, name_en, name_hi, name_as_spoken, isNew, unit_kind,
 *     qty, qty_spoken, unit, unit_spoken, price_per_unit, price_unit, total_price, price_spoken }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'));
  else root.BolStock = factory(root.BolParser);
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  // canonical / skeleton / similarity are the hot path: remember answers (bounded) so a phone stays fast
  function memo(fn, max) {
    let m = new Map();
    return (a, b) => {
      const k = b === undefined ? a : a + '\u0001' + b;
      let v = m.get(k);
      if (v === undefined) { if (m.size > max) m = new Map(); v = fn(a, b); m.set(k, v); }
      return v;
    };
  }
  const C = memo((w) => P.canonical(w), 5000);
  const SK = memo((w) => P.skeleton(w), 5000);
  const SIM = memo((a, b) => P.similarity(a, b), 20000);
  // keyword sets compare by canonical spelling, and by skeleton (no 'a') for longer words so
  // Devanagari's extra vowel still matches: "गिनती" -> "ginati" == "ginti", "खत्म" == "khatam"
  const setOf = (words) => {
    const canon = new Set(words.map(C));
    const skel = new Set(words.map((w) => SK(w)).filter((k) => k.length >= 3));
    return { has: (c) => !!c && (canon.has(c) || (c.length >= 4 && skel.has(SK(c)))) };
  };

  // ---------------------------------------------------------------------------
  // 1. Common kirana items (key | English | Hindi | unit kind | names people say)
  //    A shop's own items (knownItems) are matched first; these fill the gaps.
  // ---------------------------------------------------------------------------
  const CATALOG_SRC = [
    ['cheeni', 'Sugar', 'चीनी', 'weight', 'cheeni|chini|chinni|shakkar|shakar|sakkar|sugar|चीनी|चिनी|शक्कर|शकर'],
    ['atta', 'Atta', 'आटा', 'weight', 'atta|aata|ata|gehun atta|gehu atta|wheat flour|flour|आटा'],
    ['maida', 'Maida', 'मैदा', 'weight', 'maida|maidaa|मैदा'],
    ['sooji', 'Sooji', 'सूजी', 'weight', 'sooji|suji|rava|rawa|semolina|सूजी'],
    ['besan', 'Besan', 'बेसन', 'weight', 'besan|gram flour|बेसन'],
    ['chawal', 'Rice', 'चावल', 'weight', 'chawal|chaawal|chaval|rice|basmati|चावल'],
    ['poha', 'Poha', 'पोहा', 'weight', 'poha|chiwda|chivda|पोहा'],
    ['tel', 'Oil', 'तेल', 'volume', 'tel|teil|oil|refined|refind|sarson tel|sarso tel|sarson ka tel|mustard oil|sunflower oil|fortune|saffola|तेल|सरसों तेल'],
    ['ghee', 'Ghee', 'घी', 'weight', 'ghee|ghi|desi ghee|घी'],
    ['toor_dal', 'Toor dal', 'तुअर दाल', 'weight', 'toor dal|tuar dal|toor|tuar|arhar dal|arhar|अरहर|तुअर|अरहर दाल|तुअर दाल'],
    ['moong_dal', 'Moong dal', 'मूंग दाल', 'weight', 'moong dal|mung dal|moong|मूंग|मूंग दाल'],
    ['chana_dal', 'Chana dal', 'चना दाल', 'weight', 'chana dal|चना दाल'],
    ['masoor_dal', 'Masoor dal', 'मसूर दाल', 'weight', 'masoor dal|masur dal|masoor|मसूर|मसूर दाल'],
    ['urad_dal', 'Urad dal', 'उड़द दाल', 'weight', 'urad dal|urad|udad|उड़द|उड़द दाल'],
    ['dal', 'Dal', 'दाल', 'weight', 'dal|daal|dhal|pulses|दाल'],
    ['rajma', 'Rajma', 'राजमा', 'weight', 'rajma|rajmah|kidney beans|राजमा'],
    ['chhole', 'Kabuli chana', 'छोले', 'weight', 'chhole|chole|kabuli chana|kabuli|छोले'],
    ['chana', 'Chana', 'चना', 'weight', 'chana|channa|kala chana|चना'],
    ['namak', 'Salt', 'नमक', 'weight', 'namak|salt|tata namak|नमक'],
    ['haldi', 'Haldi', 'हल्दी', 'weight', 'haldi|turmeric|हल्दी'],
    ['mirchi', 'Chilli powder', 'मिर्च', 'weight', 'mirchi|mirch|lal mirch|chilli|chili|मिर्च|मिर्ची|लाल मिर्च'],
    ['dhaniya', 'Dhaniya', 'धनिया', 'weight', 'dhaniya|dhania|coriander|धनिया'],
    ['jeera', 'Jeera', 'जीरा', 'weight', 'jeera|jira|cumin|जीरा'],
    ['masala', 'Masala', 'मसाला', 'count', 'masala|garam masala|मसाला|गरम मसाला'],
    ['chai', 'Tea', 'चाय पत्ती', 'weight', 'chai patti|chaipatti|chai pati|patti|chai|chaay|tea|tata tea|red label|taaza|चाय|चाय पत्ती|चायपत्ती'],
    ['coffee', 'Coffee', 'कॉफ़ी', 'count', 'coffee|kofi|nescafe|कॉफी|कॉफ़ी'],
    ['doodh', 'Milk', 'दूध', 'volume', 'doodh|dudh|milk|amul doodh|दूध'],
    ['dahi', 'Curd', 'दही', 'weight', 'dahi|curd|दही'],
    ['paneer', 'Paneer', 'पनीर', 'weight', 'paneer|panir|पनीर'],
    ['butter', 'Butter', 'मक्खन', 'count', 'makhan|makkhan|butter|amul butter|मक्खन'],
    ['anda', 'Eggs', 'अंडे', 'count', 'anda|ande|anday|egg|eggs|अंडा|अंडे'],
    ['bread', 'Bread', 'ब्रेड', 'count', 'bread|double roti|dabal roti|pav bread|ब्रेड'],
    ['maggi', 'Maggi', 'मैगी', 'count', 'maggi|magi|maigi|meggi|maggie|noodles|मैगी|मैग्गी|मेगी'],
    ['parle_g', 'Parle-G', 'पारले-जी', 'count', 'parle g|parleg|parle ji|parle gee|parle|paarle|parley g|पारले|पार्ले|पारले जी|पार्ले जी'],
    ['biscuit', 'Biscuit', 'बिस्कुट', 'count', 'biscuit|biscuits|biskut|biskit|biscut|बिस्कुट|बिस्किट'],
    ['sabun', 'Soap', 'साबुन', 'count', 'sabun|saabun|soap|lux|lifebuoy|santoor|dettol sabun|साबुन'],
    ['surf', 'Detergent', 'सर्फ़', 'count', 'surf|surf excel|nirma|tide|ariel|wheel|detergent|washing powder|सर्फ|सर्फ़'],
    ['vim', 'Dishwash bar', 'विम', 'count', 'vim|vim bar|bartan sabun|विम'],
    ['shampoo', 'Shampoo', 'शैम्पू', 'count', 'shampoo|shampu|शैम्पू|शैंपू'],
    ['colgate', 'Toothpaste', 'टूथपेस्ट', 'count', 'colgate|toothpaste|tooth paste|manjan|pepsodent|कोलगेट|टूथपेस्ट'],
    ['chips', 'Chips', 'चिप्स', 'count', 'chips|lays|uncle chips|चिप्स'],
    ['kurkure', 'Kurkure', 'कुरकुरे', 'count', 'kurkure|kurkurey|कुरकुरे'],
    ['namkeen', 'Namkeen', 'नमकीन', 'count', 'namkeen|namkin|bhujia|haldiram|नमकीन|भुजिया'],
    ['cold_drink', 'Cold drink', 'कोल्ड ड्रिंक', 'count', 'cold drink|colddrink|thanda|pepsi|coke|coca cola|thums up|thumsup|sprite|limca|frooti|maaza|कोल्ड ड्रिंक'],
    ['pyaaz', 'Onion', 'प्याज़', 'weight', 'pyaaz|pyaz|piyaz|kanda|onion|onions|प्याज|प्याज़|कांदा'],
    ['aloo', 'Potato', 'आलू', 'weight', 'aloo|alu|aalu|batata|potato|potatoes|आलू'],
    ['tamatar', 'Tomato', 'टमाटर', 'weight', 'tamatar|tamater|tomato|tomatoes|टमाटर'],
    ['adrak', 'Ginger', 'अदरक', 'weight', 'adrak|ginger|अदरक'],
    ['lahsun', 'Garlic', 'लहसुन', 'weight', 'lahsun|lehsun|lasun|garlic|लहसुन'],
    ['machis', 'Matchbox', 'माचिस', 'count', 'machis|maachis|matchbox|match box|माचिस'],
    ['agarbatti', 'Agarbatti', 'अगरबत्ती', 'count', 'agarbatti|agarbati|incense|अगरबत्ती'],
    ['mombatti', 'Candle', 'मोमबत्ती', 'count', 'mombatti|candle|candles|मोमबत्ती'],
    ['battery', 'Battery', 'बैटरी', 'count', 'battery|batteries|cell|बैटरी'],
    ['cigarette', 'Cigarette', 'सिगरेट', 'count', 'cigarette|cigarettes|sigret|cigrette|सिगरेट'],
    ['bidi', 'Bidi', 'बीड़ी', 'count', 'bidi|beedi|बीड़ी|बीडी'],
    ['gud', 'Jaggery', 'गुड़', 'weight', 'gud|gur|jaggery|गुड़|गुड'],
    ['kaju', 'Cashew', 'काजू', 'weight', 'kaju|cashew|काजू'],
    ['badam', 'Almond', 'बादाम', 'weight', 'badam|almond|almonds|बादाम'],
    ['makhana', 'Makhana', 'मखाना', 'weight', 'makhana|makhane|fox nuts|मखाना|मखाने'],
    ['good_day', 'Good Day', 'गुड डे', 'count', 'good day|goodday|गुड डे'],
    ['kishmish', 'Raisins', 'किशमिश', 'weight', 'kishmish|raisins|किशमिश'],
    ['sewai', 'Sewai', 'सेवई', 'weight', 'sewai|seviyan|semiya|vermicelli|सेवई|सेवइयां'],
    ['soyabean', 'Soya chunks', 'सोयाबीन', 'weight', 'soyabean|soya|soya chunks|nutrela|सोयाबीन'],
    ['oats', 'Oats', 'ओट्स', 'count', 'oats|ओट्स'],
    ['sauce', 'Ketchup', 'सॉस', 'count', 'sauce|ketchup|kissan|सॉस'],
    ['jam', 'Jam', 'जैम', 'count', 'jam|जैम'],
    ['pani', 'Water bottle', 'पानी', 'count', 'pani bottle|water bottle|bisleri|mineral water|बिसलेरी'],
    ['gas', 'Gas cylinder', 'गैस', 'count', 'gas cylinder|cylinder|सिलेंडर']
  ];
  const CATALOG = CATALOG_SRC.map(([key, en, hi, unitKind, names]) => ({
    key, name_en: en, name_hi: hi, unit_kind: unitKind,
    name: key.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(key === 'parle_g' ? '-' : ' '),
    names: names.split('|')
  }));
  CATALOG.find((c) => c.key === 'parle_g').name = 'Parle-G';

  // ---------------------------------------------------------------------------
  // 2. Units. Base units: g (weight), ml (volume), pc (count). Packs need the item's size.
  // ---------------------------------------------------------------------------
  const UNIT_SRC = {
    kg: ['kilo', 'kilos', 'kg', 'kgs', 'kilogram', 'kilograms', 'kilu', 'keelo', 'किलो', 'केजी'],
    g: ['gram', 'grams', 'gm', 'gms', 'gr', 'g', 'graam', 'ग्राम'],
    quintal: ['quintal', 'kuintal', 'kwintal', 'क्विंटल'],
    pao: ['pao', 'paav', 'pav', 'pau', 'paw', 'पाव'],
    l: ['litre', 'litres', 'liter', 'liters', 'ltr', 'ltrs', 'lt', 'l', 'litar', 'leetar', 'lita', 'लीटर', 'लिटर'],
    ml: ['ml', 'millilitre', 'milliliter', 'mili', 'एमएल'],
    pc: ['piece', 'pieces', 'pc', 'pcs', 'pis', 'pees', 'nag', 'adad', 'पीस', 'नग'],
    dozen: ['dozen', 'darjan', 'darjen', 'darzan', 'dajan', 'दर्जन'],
    packet: ['packet', 'packets', 'pkt', 'pkts', 'paket', 'pakit', 'packit', 'packat', 'pouch', 'thaili', 'पैकेट', 'पाकेट', 'थैली'],
    bottle: ['bottle', 'bottles', 'botal', 'bottal', 'botel', 'बोतल'],
    dabba: ['dabba', 'dabbe', 'dibba', 'dibbe', 'dabbi', 'dibbi', 'box', 'boxes', 'tin', 'डब्बा', 'डिब्बा', 'डिब्बे', 'डब्बे'],
    bori: ['bori', 'bora', 'boriya', 'bori', 'sack', 'sacks', 'bag', 'bags', 'बोरी', 'बोरा'],
    peti: ['peti', 'petti', 'pethi', 'case', 'cases', 'crate', 'पेटी'],
    carton: ['carton', 'cartons', 'cartoon', 'kartan', 'कार्टन']
  };
  const UNIT_KIND = { quintal: 'weight', kg: 'weight', g: 'weight', pao: 'weight', l: 'volume', ml: 'volume', pc: 'count', dozen: 'count',
    packet: 'pack', bottle: 'pack', dabba: 'pack', bori: 'pack', peti: 'pack', carton: 'pack' };
  const UNIT_BASE = { quintal: 100000, kg: 1000, g: 1, pao: 250, l: 1000, ml: 1, pc: 1, dozen: 12 };
  const UNIT_MAP = new Map();
  for (const [u, words] of Object.entries(UNIT_SRC)) for (const w of words) UNIT_MAP.set(C(w), u);
  // single letters are units only right after a number ("100 g", "2 l"), never "Parle G"
  const LETTER_UNITS = setOf(['g', 'l', 'gr', 'lt']);

  // ---------------------------------------------------------------------------
  // 3. Word lists (compared by canonical spelling)
  // ---------------------------------------------------------------------------
  const IN_VERBS = setOf(['aaya', 'aayi', 'aaye', 'aai', 'aae', 'aya', 'ayi', 'aye', 'aagaya', 'agaya', 'aaee', 'aayaa',
    'mangaya', 'mangaye', 'mangayi', 'mangwaya', 'mangwaye', 'mangwayi', 'mangvaya', 'mangvaye', 'mangvayi', 'manga', 'mangai',
    'laya', 'laye', 'layi', 'laaya', 'laaye', 'laaee', 'lae', 'lai',
    'kharida', 'kharidi', 'kharide', 'khareeda', 'khareedi', 'khareede', 'kharid',
    'bhara', 'bhari', 'bhare', 'utra', 'utri', 'utre', 'utara', 'utari', 'utare', 'bheja', 'bheji', 'bheje', 'pahuncha', 'pahunchi', 'pahunche', 'pohncha',
    'jodo', 'jod', 'jodna', 'add', 'received', 'receive', 'arrived', 'arrive', 'came', 'come', 'bought', 'purchased', 'restock', 'restocked',
    'delivered', 'delivery', 'stockin']);
  const SALE_VERBS = setOf(['becha', 'bechi', 'beche', 'bech', 'bechaa', 'bechdiya', 'bechdi', 'bika', 'biki', 'bike', 'bik', 'bikaa',
    'sold', 'sell', 'sale', 'sales', 'nikla', 'nikli', 'nikle', 'nikal', 'gaya', 'gayi', 'gaye', 'gya', 'gyi', 'gai', 'gae', 'legaye']);
  const WEAK_SALE = setOf(['gaya', 'gayi', 'gaye', 'gya', 'gyi', 'gai', 'gae', 'nikla', 'nikli', 'nikle', 'nikal', 'legaye']);
  const GAYA = setOf(['gaya', 'gayi', 'gaye', 'gya', 'gyi', 'gai', 'gae', 'chuka', 'chuki', 'chuke']);
  const NOT_SALE_BEFORE_GAYA = setOf(['ho', 'reh', 'rah', 'reha', 'raha', 'bach', 'khatam', 'kam', 'aa', 'a', 'chala', 'chali', 'bhool', 'bhul']);
  const FUTURE = setOf(['aayega', 'aayegi', 'aayenge', 'aaega', 'aaegi', 'aaenge', 'aayengi', 'ayega', 'ayegi', 'ayenge', 'aane', 'aanewala', 'aanevala',
    'bechenge', 'bechunga', 'bechungi', 'bechna', 'bikega', 'bikegi', 'bikenge', 'laayega', 'layega', 'laega', 'launga', 'will', 'tomorrow', 'kalko']);
  const NEG = setOf(['nahi', 'nahin', 'nai', 'nhi', 'not', 'no', 'mat', 'never', 'didnt', 'nahee']);
  const QUESTION = setOf(['kitna', 'kitni', 'kitne', 'kitana', 'kitani', 'kitane', 'kitnaa', 'kya', 'kyaa', 'kaun', 'kaunsa', 'kaunsi', 'konsa', 'konsi', 'kon',
    'kis', 'kisko', 'which', 'what', 'how', 'whats', 'kab', 'when', 'does', 'kahan']);
  const QUESTION_STRONG = setOf(['kitna', 'kitni', 'kitne', 'kitana', 'kitani', 'kitane', 'kitnaa', 'how']);
  const LOW = setOf(['kam', 'kum', 'kami', 'low', 'short', 'shortage', 'running', 'khatam', 'khalas', 'finish', 'finishing']);
  const ENDING = setOf(['raha', 'rahi', 'rahe', 'hone', 'wala', 'wali', 'wale', 'vala', 'vali', 'vale', 'jayega', 'jayegi', 'jaega', 'jaegi', 'running']);
  const ZERO = setOf(['khatam', 'khalas', 'khaali', 'khali', 'finished', 'over', 'zero', 'nil', 'outofstock']);
  const RECOUNT_WORDS = setOf(['gino', 'gin', 'ginti', 'ginna', 'gintee', 'ginke', 'ginkar', 'count', 'recount', 'counting', 'ginlo', 'ginlijiye', 'giniye']);
  const STATE = setOf(['hai', 'he', 'hain', 'hei', 'h', 'hay', 'bachi', 'bacha', 'bache', 'padi', 'pada', 'pade', 'rakhi', 'rakha', 'rakhe', 'baki', 'baaki',
    'left', 'remaining', 'have', 'has', 'is', 'are', 'there', 'now', 'abhi', 'sirf', 'only', 'bas', 'reh', 'rah', 'stock', 'shelf', 'godown']);
  const REMAIN = setOf(['bache', 'bachi', 'bacha', 'bachega', 'bachegi', 'reh', 'rah', 'rahe', 'reha']);
  const KAM_WORDS = setOf(['kam', 'kum', 'less', 'below', 'under', 'neeche', 'niche', 'nichhe', 'lower']);
  const MIN_WORDS = setOf(['minimum', 'min', 'limit', 'kamse', 'threshold', 'alertlevel']);
  const NOTIFY_RAW = /\btell\b/i;
  const NOTIFY = setOf(['batana', 'bataana', 'bata', 'batao', 'bataiye', 'bataye', 'batado', 'yaad', 'alert', 'remind', 'reminder', 'notify', 'warn',
    'warning', 'inform', 'awaz', 'awaaz', 'sunana', 'dilana', 'dilao']);
  const COND = setOf(['jab', 'agar', 'when', 'if', 'once', 'jaise']);
  const COND_TO = setOf(['to', 'toh', 'tab', 'then']);
  const BEFORE_COND_TO = setOf(['ho', 'hone', 'jaye', 'jae', 'jaaye', 'jayen', 'bache', 'bachi', 'bacha', 'rahe', 'reh', 'rah', 'pahunche', 'aaye', 'kam', 'hojaye', 'hojae']);
  const ORDER = setOf(['order', 'ordar', 'aarder', 'ordr', 'reorder', 'mangwana', 'mangwani', 'mangwane', 'mangana', 'mangane', 'mangani', 'mangvana',
    'mangvani', 'mangvane', 'mangwalo', 'kharidna', 'kharidni', 'kharidne', 'lana', 'lani', 'lane', 'shopping', 'purchaselist']);
  const ORDER_STRONG = setOf(['order', 'ordar', 'aarder', 'ordr', 'reorder', 'shopping', 'purchaselist']);
  const LIST = setOf(['list', 'lisht', 'suchi', 'parchi', 'parcha']);
  const SHOW = setOf(['batao', 'bata', 'bataiye', 'dikhao', 'dikha', 'dikhaiye', 'show', 'check', 'dekho', 'sunao', 'list']);
  const STOCK_WORDS = setOf(['stock', 'stok', 'istock', 'maal', 'mal', 'saman', 'samaan', 'inventory', 'godown', 'cheez', 'cheezen', 'cheeze', 'item', 'items', 'saamaan']);
  const MONEY = setOf(['rupaye', 'rupaiye', 'rupay', 'rupaya', 'rupiya', 'rupya', 'rupees', 'rupee', 'rs', 'rupe', 'ruppe', 'inr', 'rupaiya', 'rupiye', 'rupaye']);
  const PER = setOf(['per', 'prati', 'har', 'ek', 'a', 'an', 'each', 'every', 'ka', 'ki', 'ke', 'wala', 'wali', 'vala', 'vali']);
  const RATE = setOf(['rate', 'ret', 'bhav', 'bhaav', 'daam', 'dam', 'price', 'mrp', 'keemat', 'kimat', 'at']);
  const TOTAL = setOf(['total', 'kul', 'bill', 'poora', 'pura', 'milake']);
  const KA = setOf(['ka', 'ki', 'ke', 'me', 'mein', 'mai', 'main']);
  // ledger words: the khata owns these sentences ("Pinky 2 kilo cheeni 90 udhaar")
  const LEDGER = setOf(['udhaar', 'udhar', 'udhari', 'udaar', 'udhaari', 'khate', 'khata', 'likho', 'likh', 'likhna', 'likhdo', 'jama', 'diye', 'diya', 'chukaye',
    'chukaya', 'credit', 'paid', 'payment', 'owes', 'owe', 'baqaya', 'bakaya', 'hisaab', 'hisab']);
  const PRONOUN_SUBJECT = setOf(['maine', 'mene', 'humne', 'hamne', 'hum', 'main', 'mai', 'i', 'we', 'aaj', 'abhi', 'wale', 'wala', 'vale', 'vala', 'distributor',
    'dealer', 'supplier', 'wholesaler', 'agency', 'company', 'mandi', 'gaadi', 'gadi', 'truck', 'tempo', 'seth', 'sethji', 'bhaiya']);
  // words that are never an item name or a customer name
  const STOP = setOf(['hai', 'he', 'hain', 'h', 'tha', 'thi', 'the', 'abhi', 'aaj', 'aj', 'kal', 'ne', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'mai', 'main', 'par', 'pe',
    'aur', 'and', 'or', 'ho', 'hua', 'hui', 'hue', 'raha', 'rahi', 'rahe', 'reh', 'rah', 'jaye', 'jae', 'to', 'toh', 'tab', 'jab', 'agar', 'bhi', 'sirf', 'only',
    'bas', 'ek', 'kya', 'maal', 'mal', 'saman', 'samaan', 'stock', 'order', 'list', 'total', 'kul', 'dukaan', 'dukan', 'shop', 'mera', 'meri', 'mere', 'hamara',
    'hamari', 'hamare', 'ji', 'jee', 'bhai', 'bhaiya', 'wala', 'wali', 'wale', 'vala', 'vali', 'vale', 'a', 'an', 'of', 'for', 'is', 'are', 'have', 'has', 'we', 'i',
    'my', 'our', 'in', 'on', 'at', 'now', 'left', 'remaining', 'aa', 'chuka', 'chuki', 'gayi', 'gaya', 'gaye', 'gai', 'gae', 'kar', 'karo', 'kardo', 'do', 'de',
    'dena', 'diya', 'lo', 'le', 'liya', 'please', 'plz', 'acha', 'accha', 'achha', 'arre', 'suno', 'haan', 'han', 'ok', 'okay', 'naya', 'nayi', 'naye', 'new',
    'purana', 'purani', 'sab', 'sara', 'saara', 'pura', 'poora', 'cash', 'nakad', 'nagad', 'customer', 'grahak', 'koi', 'kisi', 'kuch', 'wo', 'woh', 'vo',
    'ye', 'yeh', 'jo', 'jitna', 'utna', 'bahut', 'thoda', 'zyada', 'jyada', 'aadha', 'adha', 'half', 'aadhi', 'adhi', 'sava', 'paune', 'sadhe', 'saadhe',
    'rate', 'bhav', 'daam', 'price', 'per', 'prati', 'har', 'each', 'the', 'it', 'this', 'that', 'from', 'with', 'got', 'today', 'yesterday', 'sold', 'more',
    'some', 'shelf', 'godown', 'gaadi', 'gadi', 'truck', 'distributor', 'dealer', 'supplier', 'company', 'mandi', 'wholesale', 'cheez', 'item', 'items',
    'phir', 'fir', 'baad', 'pehle', 'baki', 'baaki', 'jaldi', 'turant', 'bill', 'bana', 'banao', 'banaiye', 'bhejo', 'bhej', 'whatsapp', 'yaar', 'matlab',
    'there', 'only', 'just', 'also', 'still', 'all', 'any', 'how', 'much', 'many', 'what', 'which', 'when', 'if', 'then', 'dozen']);

  const isSet = (set, tok) => !!tok && set.has(tok.c);

  // ---------------------------------------------------------------------------
  // 4. Item matching (shop items first, then the catalogue)
  // ---------------------------------------------------------------------------
  const joinC = (s) => String(s).split(/[\s\-.]+/).map(C).join('');
  const nameWordCount = (s) => P.transliterate(String(s)).split(/[\s\-.]+/).filter(Boolean).length;

  // one entry per thing we can match: { item, cat, names:[{c, n}] }. Catalogue spellings are
  // worked out once; a shop's list is cached per array so each sentence is cheap on a phone.
  const nameRec = (n) => ({ c: joinC(n), n: nameWordCount(n) });
  CATALOG.forEach((cat) => { cat._names = cat.names.map(nameRec); cat._set = new Set(cat._names.map((x) => x.c)); });
  const lexCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  function buildLexicon(knownItems) {
    const list = Array.isArray(knownItems) ? knownItems : [];
    if (lexCache && lexCache.has(list)) return lexCache.get(list);
    const lex = [];
    const usedKeys = new Set();
    for (const it of list) {
      if (!it || it.archived) continue;
      const own = [it.name].concat(it.names || []).filter(Boolean).map(nameRec);
      // link to a catalogue entry so "shakkar" finds the shop's "Cheeni"
      const cat = it.key ? CATALOG.find((c) => c.key === it.key) : CATALOG.find((c) => own.some((x) => c._set.has(x.c)));
      if (cat) usedKeys.add(cat.key);
      lex.push({ item: it, cat, names: own.concat(cat ? cat._names : []) });
    }
    for (const cat of CATALOG) if (!usedKeys.has(cat.key)) lex.push({ item: null, cat, names: cat._names });
    if (lexCache) lexCache.set(list, lex);
    return lex;
  }

  // English "tell" spells like "tel" (oil) once canonical; it is only ever the verb
  function blocked(tok) { return !!tok.role || /^tell$/i.test(tok.raw) || STOP.has(tok.c) || isKeyword(tok); }
  function isKeyword(tok) {
    return IN_VERBS.has(tok.c) || SALE_VERBS.has(tok.c) || QUESTION.has(tok.c) || LOW.has(tok.c) || RECOUNT_WORDS.has(tok.c) || NOTIFY.has(tok.c) ||
      ORDER.has(tok.c) || MONEY.has(tok.c) || LEDGER.has(tok.c) || FUTURE.has(tok.c) || NEG.has(tok.c) || STATE.has(tok.c) || KAM_WORDS.has(tok.c) ||
      MIN_WORDS.has(tok.c) || LIST.has(tok.c) || SHOW.has(tok.c) || RATE.has(tok.c) || UNIT_MAP.has(tok.c) || STOCK_WORDS.has(tok.c);
  }

  // finds item mentions: longest window (3..1 words) first, exact spelling first, then fuzzy single words
  function findItems(tokens, lex) {
    const found = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].role) continue;
      let hit = null;
      for (let n = 3; n >= 1 && !hit; n--) {
        if (i + n > tokens.length) continue;
        const win = tokens.slice(i, i + n);
        // a window may hold stop words only inside it ("sarson ka tel"), never at its edges
        if (win.some((t) => t.role) || (n > 1 && (blocked(win[0]) || blocked(win[n - 1])))) continue;
        if (n === 1 && blocked(win[0])) continue;
        const jc = win.map((t) => t.c).join('');
        for (const e of lex) if (e.names.some((x) => x.c === jc)) { hit = { e, start: i, end: i + n - 1, score: 1 }; break; }
      }
      if (!hit && !blocked(tokens[i]) && tokens[i].c.length >= 4) {
        // one wrong letter from STT ("shakar", "magi") is fine for longer words
        let best = null, bestS = 0;
        for (const e of lex) for (const x of e.names) {
          if (x.n !== 1 || x.c.length < 4 || Math.abs(x.c.length - tokens[i].c.length) > 2) continue;
          const s = SIM(tokens[i].raw, x.c);
          if (s > bestS) { bestS = s; best = e; }
        }
        if (best && bestS >= 0.85) hit = { e: best, start: i, end: i, score: bestS };
      }
      if (hit) {
        for (let k = hit.start; k <= hit.end; k++) tokens[k].role = 'item';
        hit.spoken = tokens.slice(hit.start, hit.end + 1).map((t) => t.raw).join(' ');
        found.push(hit);
        i = hit.end;
      }
    }
    return found;
  }

  function itemFields(hit) {
    if (hit.isNew) return { item_ref: null, key: null, name: hit.spoken, name_en: null, name_hi: null, name_as_spoken: hit.spoken, isNew: true, unit_kind: null };
    const { item, cat } = hit.e;
    return {
      item_ref: item ? item.id : null,
      key: cat ? cat.key : (item && item.key) || null,
      name: item ? item.name : cat.name,
      name_en: cat ? cat.name_en : null,
      name_hi: cat ? cat.name_hi : null,
      name_as_spoken: hit.spoken,
      isNew: !item,
      unit_kind: (item && item.unit_kind) || (cat && cat.unit_kind) || null
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Numbers, units and prices
  // ---------------------------------------------------------------------------
  const HALF = setOf(['aadha', 'adha', 'aadhi', 'adhi', 'aadhe', 'adhe', 'half']);
  const FRAC = new Map([['sava', 1.25], ['sawa', 1.25], ['paune', 0.75], ['pone', 0.75], ['saadhe', 1.5], ['sadhe', 1.5]].map(([w, v]) => [C(w), v]));
  const AFTER_DO_NOT_NUMBER = setOf(['bata', 'de', 'kar', 'likh', 'gin', 'bhej', 'dikha', 'sun', 'jod', 'mangwa', 'manga', 'rakh', 'hata', 'bhej']);

  function unitAt(tokens, k, afterNumber) {
    const t = tokens[k];
    if (!t || t.role === 'item') return null;
    const u = UNIT_MAP.get(t.c);
    if (!u) return null;
    if (LETTER_UNITS.has(t.c) && !afterNumber) return null;
    // "pav" alone is bread; it is a unit (quarter kilo) only after a number or before "kilo"
    if (u === 'pao' && !afterNumber && !(tokens[k + 1] && UNIT_MAP.get(tokens[k + 1].c) === 'kg')) return null;
    return u;
  }

  // numbers with where they are and what they were spoken as
  function findNumbers(tokens) {
    const nums = [];
    for (const g of P.numberGroups(tokens)) {
      // "bata do" / "gin do": imperative, not 2
      if (g.start === g.end && tokens[g.start].c === 'do' && g.start > 0 && AFTER_DO_NOT_NUMBER.has(tokens[g.start - 1].c)) continue;
      // a lone "do" at the end with no unit/item after it is the imperative ("list bana do")
      if (g.start === g.end && tokens[g.start].c === 'do' && g.end === tokens.length - 1) continue;
      nums.push({ start: g.start, end: g.end, value: g.value });
    }
    const inNum = (k) => nums.some((n) => k >= n.start && k <= n.end);
    for (let k = 0; k < tokens.length; k++) {
      if (inNum(k)) continue;
      const t = tokens[k];
      if (HALF.has(t.c)) nums.push({ start: k, end: k, value: 0.5 });
      else if (FRAC.has(t.c) && unitAt(tokens, k + 1, true)) nums.push({ start: k, end: k, value: FRAC.get(t.c) });
      // "paav kilo" = a quarter kilo
      else if (UNIT_MAP.get(t.c) === 'pao' && tokens[k + 1] && UNIT_MAP.get(tokens[k + 1].c) === 'kg' && !inNum(k - 1)) nums.push({ start: k, end: k, value: 0.25 });
    }
    nums.sort((a, b) => a.start - b.start);
    for (const n of nums) {
      n.spoken = tokens.slice(n.start, n.end + 1).map((t) => t.raw).join(' ');
      for (let k = n.start; k <= n.end; k++) tokens[k].role = 'num';
    }
    return nums;
  }

  // decides what each number is: a quantity (with unit), a price per unit, or a total price
  function readNumbers(tokens, nums, opts) {
    const out = [];
    const isItemStart = (k) => tokens[k] && tokens[k].role === 'item' && (!tokens[k - 1] || tokens[k - 1].role !== 'item');
    for (const n of nums) {
      const prev = tokens[n.start - 1], prev2 = tokens[n.start - 2];
      let k = n.end + 1;
      const next = tokens[k];
      const r = { start: n.start, end: n.end, value: n.value, spoken: n.spoken };
      const moneyBefore = isSet(MONEY, prev) || (isSet(TOTAL, prev));
      const unitNext = unitAt(tokens, k, true);
      if (isSet(MONEY, next) || isSet(MONEY, prev)) {
        // "42 rupaye kilo", "42 rupaye ka ek kilo", "₹42/kg", "rs 42 per kilo"
        let j = isSet(MONEY, next) ? k + 1 : k;
        while (tokens[j] && PER.has(tokens[j].c) && tokens[j].role !== 'num') j++;
        const u = unitAt(tokens, j, true);
        const each = tokens[j - 1] && ['wala', 'wali', 'wale', 'vala', 'vali', 'vale', 'each'].includes(tokens[j - 1].c);
        if (u) { r.role = 'unit_price'; r.unit = u; } else if (each && !isSet(TOTAL, prev2)) { r.role = 'unit_price'; r.unit = null; } else r.role = 'total';
      } else if (isSet(RATE, prev) || (prev && prev.c === 'at')) {
        r.role = 'unit_price'; r.unit = unitNext || null;
      } else if (moneyBefore) {
        r.role = 'total';
      } else if (unitNext) {
        // "2 kilo ka 90": still a quantity; "kilo gram" is one unit
        r.role = 'qty'; r.unit = unitNext; r.unitEnd = k;
        if (unitNext === 'kg' && tokens[k + 1] && UNIT_MAP.get(tokens[k + 1].c) === 'g') r.unitEnd = k + 1;
        r.unit_spoken = tokens.slice(k, r.unitEnd + 1).map((t) => t.raw).join(' ');
        for (let q = k; q <= r.unitEnd; q++) tokens[q].role = 'unit';
      } else if (isSet(KA, next) && (n.end + 1 < tokens.length)) {
        // "42 ka kilo" = rate; "1200 ka maal" = total
        let j = k + 1;
        while (tokens[j] && PER.has(tokens[j].c) && tokens[j].role !== 'num') j++;
        const u = unitAt(tokens, j, true);
        if (u && !isItemStart(j)) { r.role = 'unit_price'; r.unit = u; } else if (next.c === 'me' || next.c === 'mein' || next.c === 'mai' || next.c === 'main') { r.role = isItemStart(n.end + 2) || isItemStart(n.end + 1) ? 'qty' : 'total'; } else r.role = 'total';
      } else if (prev && prev.role === 'unit_word_alone') {
        r.role = 'unit_price';
      } else if (isItemStart(n.end + 1) && !tokens[n.end].brk) {
        r.role = 'qty'; r.unit = null;                     // "2 Maggi", "ek tel"
      } else if (prev && UNIT_MAP.has(prev.c) && prev.role !== 'unit' && !LETTER_UNITS.has(prev.c)) {
        r.role = 'unit_price'; r.unit = UNIT_MAP.get(prev.c); // "kilo 42"
      } else if (opts.bareAfterItem && prev && prev.role === 'item' && !(next && (LEDGER.has(next.c) || MONEY.has(next.c)))) {
        r.role = 'qty'; r.unit = null;                     // "Maggi 5 aaye"
      } else {
        r.role = 'unknown';
      }
      out.push(r);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 6. Lines: give each quantity / price to the nearest item
  // ---------------------------------------------------------------------------
  function segmentsOf(tokens) {
    // break at commas, "aur", "and", "tatha", "plus"
    const segs = [];
    let cur = { start: 0 };
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      const joiner = ['aur', 'and', 'tatha', 'plus', 'evam'].includes(t.c) && t.role !== 'item';
      if (joiner) { cur.end = k - 1; segs.push(cur); cur = { start: k + 1 }; continue; }
      if (t.brk && k < tokens.length - 1) { cur.end = k; segs.push(cur); cur = { start: k + 1 }; }
    }
    cur.end = tokens.length - 1;
    segs.push(cur);
    return segs.filter((s) => s.end >= s.start);
  }

  function newItemNear(tokens, q) {
    // "10 kilo makhana aaya": the word after the unit is the item when nothing matched
    const pick = (from, dir) => {
      const words = [];
      for (let k = from; k >= 0 && k < tokens.length && words.length < 2; k += dir) {
        const t = tokens[k];
        if (t.role || blocked(t) || t.c.length < 2 || /^\d/.test(t.raw)) break;
        words.push(k);
      }
      return words.length ? words.sort((a, b) => a - b) : null;
    };
    const after = pick((q.unitEnd != null ? q.unitEnd : q.end) + 1, 1);
    const before = !after && q.start > 0 ? pick(q.start - 1, -1) : null;
    const w = after || before;
    if (!w) return null;
    for (const k of w) tokens[k].role = 'item';
    const spoken = w.map((k) => tokens[k].raw).join(' ');
    return { isNew: true, start: w[0], end: w[w.length - 1], spoken, score: 0.5 };
  }

  function buildLines(tokens, hits, reads, opts) {
    const segs = segmentsOf(tokens);
    const inSeg = (s, k) => k >= s.start && k <= s.end;
    // segments without an item belong to the one before ("10 kilo cheeni aayi, 42 rupaye kilo")
    const groups = [];
    for (const s of segs) {
      const hasItem = hits.some((h) => inSeg(s, h.start));
      if (!hasItem && groups.length) groups[groups.length - 1].segs.push(s);
      else groups.push({ segs: [s] });
    }
    // a leading item-less segment joins the next one
    if (groups.length > 1 && !hits.some((h) => groups[0].segs.some((s) => inSeg(s, h.start)))) {
      groups[1].segs = groups[0].segs.concat(groups[1].segs); groups.shift();
    }
    const lines = [];
    for (const g of groups) {
      const within = (k) => g.segs.some((s) => inSeg(s, k));
      let gHits = hits.filter((h) => within(h.start));
      const gReads = reads.filter((r) => within(r.start));
      if (!gHits.length && opts.allowNew) {
        const q = gReads.find((r) => r.role === 'qty' && r.unit);
        const fresh = q && newItemNear(tokens, q);
        if (fresh) gHits = [fresh];
      }
      if (!gHits.length) continue;
      const gl = gHits.map((h) => Object.assign(itemFields(h), {
        qty: null, qty_spoken: null, unit: null, unit_spoken: null,
        price_per_unit: null, price_unit: null, total_price: null, price_spoken: null, _h: h
      }));
      const nearest = (r) => {
        // a number right before an item (or before its unit) is that item's; else the closest item before it, else after
        const after = gl.filter((l) => l._h.start > r.end).sort((a, b) => a._h.start - b._h.start)[0];
        const gap = after ? after._h.start - ((r.unitEnd != null ? r.unitEnd : r.end) + 1) : 99;
        if (after && gap <= 1) return after;
        const before = gl.filter((l) => l._h.end < r.start).sort((a, b) => b._h.end - a._h.end)[0];
        return before || after || gl[0];
      };
      for (const r of gReads) {
        if (r.role === 'qty') {
          let l = nearest(r);
          if (l.qty != null) l = gl.find((x) => x.qty == null) || null;
          if (!l) continue;
          l.qty = r.value; l.unit = r.unit || null; l.qty_spoken = r.spoken;
          l.unit_spoken = r.unit_spoken || null;
        }
      }
      for (const r of gReads) {
        if (r.role !== 'unit_price' && r.role !== 'total') continue;
        const l = gl.length === 1 ? gl[0] : nearest(r);
        if (r.role === 'unit_price') { l.price_per_unit = r.value; l.price_unit = r.unit || l.unit || null; } else l.total_price = r.value;
        l.price_spoken = r.spoken;
      }
      for (const l of gl) {
        l._seg = g;
        lines.push(l);
      }
    }
    return lines;
  }

  // ---------------------------------------------------------------------------
  // 7. Public helpers
  // ---------------------------------------------------------------------------
  function prepare(text) {
    const t = String(text || '')
      .replace(/@\s*/g, ' rate ')
      .replace(/\bout\s+of\s+stock\b/gi, ' outofstock ')
      .replace(/\bstock\s+in\b/gi, ' stockin ')
      .replace(/\bpurchase\s+list\b/gi, ' purchaselist ');
    return P.tokenize(t);
  }

  function analyse(text, knownItems, opts) {
    const tokens = prepare(text);
    const lex = buildLexicon(knownItems);
    const nums = findNumbers(tokens);
    const hits = findItems(tokens, lex);
    const reads = readNumbers(tokens, nums, opts);
    const lines = buildLines(tokens, hits, reads, opts);
    return { tokens, nums, hits, reads, lines };
  }

  function unitFits(unit, line) {
    if (!unit || !line || !line.unit_kind) return true;
    const k = UNIT_KIND[unit];
    if (k === 'pack') return true;
    if (line.unit_kind === 'count') return k === 'count';
    return k === line.unit_kind;
  }

  // qty in base units (g / ml / pc), or null when it cannot be known without asking
  function toBase(qty, unit, item) {
    if (qty == null || !isFinite(qty)) return null;
    const kind = item && (item.unit_kind || null);
    if (!unit) return kind === 'count' ? qty : null;
    if (UNIT_KIND[unit] === 'pack') {
      // same rule as stock.js: a named pack size, else a small pack is pack_base (or 1 piece of a count item)
      const small = ['packet', 'dabba', 'bottle'].includes(unit);
      const size = item && ((item.packs && item.packs[unit]) || (small && (item.pack_base || (item.unit_kind === 'count' ? 1 : null))));
      return size ? qty * size : null;
    }
    if (kind && !unitFits(unit, { unit_kind: kind })) return null;
    return Math.round(qty * UNIT_BASE[unit] * 1000) / 1000;
  }

  function clean(l) {
    const o = Object.assign({}, l);
    delete o._h; delete o._seg;
    return o;
  }

  // ---------------------------------------------------------------------------
  // 8. extractItems: quantity + item inside a ledger sentence
  //    "Pinky 2 kilo cheeni 90 udhaar" -> [{ key: 'cheeni', qty: 2, unit: 'kg' }]
  //    Money amounts are never read as quantities; a bare number after an item is a price.
  // ---------------------------------------------------------------------------
  function extractItems(text, knownItems, opts) {
    const a = analyse(text, knownItems, { bareAfterItem: false, allowNew: false });
    const customers = (opts && opts.customers) || [];
    return a.lines
      .filter((l) => !customers.length || !looksLikeCustomer(l.name_as_spoken, customers))
      .map((l) => {
        const o = clean(l);
        // a ledger sentence's money is the entry's amount; only keep explicit rates
        o.total_price = null;
        if (o.price_per_unit == null) o.price_spoken = null;
        return o;
      });
  }

  function customerWords(c) {
    return [c.display_name, c.english_name, c.name].concat(c.aliases || []).filter(Boolean)
      .flatMap((s) => P.transliterate(String(s)).split(/[\s.\-]+/)).filter((w) => C(w).length >= 3 && !STOP.has(C(w)));
  }
  function looksLikeCustomer(word, customers) {
    return customers.some((c) => customerWords(c).some((w) => SIM(word, w) >= 0.85));
  }

  // ---------------------------------------------------------------------------
  // 9. classify: what kind of stock sentence is this?
  // ---------------------------------------------------------------------------
  function classify(text, knownItems, opts) {
    opts = opts || {};
    const raw = String(text || '');
    const a = analyse(raw, knownItems, { bareAfterItem: true, allowNew: true });
    const { tokens, lines } = a;
    const has = (set) => tokens.some((t) => set.has(t.c) && t.role !== 'item');
    const idx = (set) => tokens.findIndex((t) => set.has(t.c) && t.role !== 'item');
    const base = { kind: null, items: [], query: null, confidence: 0, needs: [], source: 'rules' };
    const done = (kind, extra) => finish(Object.assign(base, { kind }, extra || {}), lines, opts);
    if (!tokens.length) return base;

    // the ledger owns sentences with udhaar/jama/diye or a known customer
    if (has(LEDGER)) return Object.assign(base, { reason: 'ledger' });
    const customers = opts.customers || [];
    if (customers.length) {
      const free = tokens.filter((t) => !t.role && !blocked(t) && t.c.length >= 3);
      if (free.some((t) => looksLikeCustomer(t.raw, customers))) return Object.assign(base, { reason: 'customer' });
    }
    // "Pinky ne cheeni kharidi" / "Pinky ko Maggi di": someone else's purchase, the ledger's job
    for (let k = 1; k < tokens.length; k++) {
      const t = tokens[k], p = tokens[k - 1];
      if ((t.c === 'ne' || t.c === 'ko') && !p.role && !blocked(p) && !PRONOUN_SUBJECT.has(p.c) && p.c.length >= 3) return Object.assign(base, { reason: 'customer' });
    }

    const question = /[?？]/.test(raw) || has(QUESTION);
    const strongQ = /[?？]/.test(raw) || has(QUESTION_STRONG);

    // verbs: "aa gaya" / "आ गई" is an arrival; "khatam ho gaya" / "reh gaya" is not a sale
    let inV = false, saleV = false, weakSale = false;
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.role === 'item') continue;
      if ((t.c === 'a' || t.c === 'aa') && GAYA.has((tokens[k + 1] || {}).c)) { inV = true; k++; continue; }
      if (IN_VERBS.has(t.c)) { inV = true; continue; }
      if (SALE_VERBS.has(t.c)) {
        if (WEAK_SALE.has(t.c)) {
          const p = tokens[k - 1];
          if (p && (NOT_SALE_BEFORE_GAYA.has(p.c) || ZERO.has(p.c))) continue;
          weakSale = true;
        } else saleV = true;
      }
    }
    const future = has(FUTURE) || tokens.some((t, k) => (t.c === 'a' || t.c === 'aa') && ['jayega', 'jayegi', 'jaega', 'jaegi', 'jayenge'].includes((tokens[k + 1] || {}).c));
    const negIdx = idx(NEG);
    const neg = negIdx >= 0;
    const hasItem = lines.length > 0;

    // 1. not said as done: "cheeni nahi aayi", "kal maal aayega"
    if ((inV || saleV || weakSale) && neg) return Object.assign(base, { reason: 'negated', notEntry: 'negated', items: lines.map(clean) });
    if (future && !has(ORDER)) return Object.assign(base, { reason: 'future', notEntry: 'future', items: lines.map(clean) });

    // 2. reorder list: "order list banao", "kya mangwana hai"
    const orderWord = has(ORDER);
    if ((has(ORDER_STRONG) && !inV) || (orderWord && !inV && !saleV)) {
      return done('reorder', { query: hasItem ? 'items' : 'all' });
    }
    if (has(LIST) && has(STOCK_WORDS) && (has(KAM_WORDS) || orderWord)) return done('reorder', { query: 'all' });

    // 3. threshold: "cheeni 2 kilo se kam ho to batana", "jab 2 packet Maggi bache to batana"
    const condTo = tokens.some((t, k) => COND_TO.has(t.c) && k > 0 && BEFORE_COND_TO.has(tokens[k - 1].c));
    const cond = has(COND) || condTo;
    const kam = has(KAM_WORDS);
    if (hasItem && !strongQ && (has(MIN_WORDS) || ((kam || has(REMAIN)) && cond) || (kam && (has(NOTIFY) || NOTIFY_RAW.test(raw)) && !question))) {
      return done('threshold');
    }

    // 4. questions are never entries (invariant 4)
    const lowWord = tokens.some((t, k) => LOW.has(t.c) && t.role !== 'item' && !(ZERO.has(t.c) && isDone(tokens, k)));
    if (question) {
      if (hasItem) return done('stock_query', { query: 'item' });
      if (has(LOW) || kam) return done('stock_query', { query: 'low' });
      if (has(STOCK_WORDS)) return done('stock_query', { query: 'all' });
      return Object.assign(base, { reason: 'question' });
    }

    // 5. "cheeni khatam ho rahi hai" (running out) / "low stock dikhao"
    const zeroIdx = tokens.findIndex((t, k) => ZERO.has(t.c) && t.role !== 'item' && (t.c !== 'khatam' && t.c !== 'khalas' || isDone(tokens, k)));
    if (lowWord && zeroIdx < 0) {
      if (hasItem) return done('stock_query', { query: 'item', observation: 'low' });
      return done('stock_query', { query: 'low' });
    }

    // 6. recount: "cheeni gino", "stock ginti karo"
    if (has(RECOUNT_WORDS)) return done('recount');

    // 7. "cheeni khatam ho gayi", "Maggi nahi hai", "tel out of stock": on hand is 0
    const noneLeft = neg && !inV && !saleV && has(STATE);
    if (hasItem && (zeroIdx >= 0 || noneLeft) && !inV && !saleV) {
      for (const l of lines) if (l.qty == null) { l.qty = 0; l.qty_spoken = zeroIdx >= 0 ? tokens[zeroIdx].raw : tokens[negIdx].raw; l.zero = true; }
      return done('recount');
    }

    // 8. movement verbs
    if (inV && !saleV && (hasItem || has(STOCK_WORDS))) return done('stock_in');
    if (saleV) return done('sale');
    if (weakSale && hasItem) return done('sale');
    if (inV && (has(STOCK_WORDS) || hasItem)) return done('stock_in');
    if (inV && !hasItem && !has(STOCK_WORDS)) return Object.assign(base, { reason: 'not_stock' });

    // 9. "cheeni abhi 6 kilo hai", "sirf 2 packet Maggi bache"
    if (hasItem && lines.some((l) => l.qty != null) && (has(STATE) || opts.mode === 'recount')) return done('recount');

    // 10. "stock dikhao", "pura stock batao"
    if (has(STOCK_WORDS) && has(SHOW)) return done('stock_query', { query: 'all' });

    return Object.assign(base, { reason: hasItem ? 'no_verb' : 'not_stock', items: lines.map(clean) });
  }

  // "khatam ho gaya / hai / ho chuka" (finished) vs "khatam ho raha / hone wala" (running out)
  function isDone(tokens, k) {
    for (let j = k + 1; j < Math.min(tokens.length, k + 4); j++) if (ENDING.has(tokens[j].c)) return false;
    return true;
  }

  function finish(res, lines, opts) {
    res.items = lines.map(clean);
    const needs = new Set();
    const moving = ['stock_in', 'sale', 'recount', 'threshold'].includes(res.kind);
    if (moving && !res.items.length && res.kind !== 'recount') needs.add('item');
    for (const l of res.items) {
      if (moving && l.qty == null && !(res.kind === 'recount' && !lines.some((x) => x.qty != null))) needs.add('qty');
      if (l.unit && !unitFits(l.unit, l)) { needs.add('unit'); l.unitMismatch = true; }
      if (l.isNew && !l.key) needs.add('item');
    }
    // a recount without numbers ("cheeni gino") just starts counting those items
    if (res.kind === 'recount' && !lines.some((x) => x.qty != null)) res.start = true;
    res.needs = Array.from(needs);
    let conf = 0.9;
    if (res.needs.length) conf = 0.6;
    if (res.items.some((l) => l.isNew && !l.key)) conf = Math.min(conf, 0.5);
    if (res.kind === 'stock_query' || res.kind === 'reorder') conf = 0.9;
    res.confidence = conf;
    res.autoSave = false; // ADR 003: stock cards always wait for a tap
    return res;
  }

  // ---------------------------------------------------------------------------
  // 10. validateAi: check an AI "stock" array (ADR 003 6.4) against what was said.
  //     Same rule as money: qty and price must be spoken numbers (unit changes allowed:
  //     "500 gram" may come back as 0.5 kg). Unknown item_ref -> "naya item?".
  // ---------------------------------------------------------------------------
  const AI_KINDS = { stock_in: 'stock_in', cash_sale: 'sale', sale: 'sale', recount: 'recount', query: 'stock_query', stock_query: 'stock_query', threshold: 'threshold', reorder: 'reorder' };
  function normUnit(u) { if (!u) return null; if (UNIT_KIND[u]) return u; return UNIT_MAP.get(C(u)) || null; }

  function validateAi(aiLines, text, knownItems) {
    const a = analyse(text, knownItems, { bareAfterItem: true, allowNew: true });
    const spoken = a.nums.map((n) => n.value);
    const spokenQty = a.reads.filter((r) => r.role === 'qty');
    const known = new Map((knownItems || []).map((it) => [it.id, it]));
    const lex = buildLexicon(knownItems);
    const words = a.tokens.map((t) => t.raw);
    const near = (x, y) => Math.abs(x - y) < 1e-6;
    const heard = (name) => {
      if (!name) return false;
      const jc = joinC(name);
      for (let i = 0; i < words.length; i++) for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const w = a.tokens.slice(i, i + n).map((t) => t.c).join('');
        if (w === jc || (n === 1 && SIM(words[i], name) >= 0.8)) return true;
      }
      return false;
    };
    const out = [];
    let unsure = false;
    for (const ai of Array.isArray(aiLines) ? aiLines : []) {
      if (!ai || typeof ai !== 'object') { unsure = true; continue; }
      const kind = AI_KINDS[ai.kind] || null;
      const line = { kind, item_ref: null, key: null, name: null, name_en: null, name_hi: null, name_as_spoken: null, isNew: true, unit_kind: null,
        qty: null, qty_spoken: null, unit: null, unit_spoken: null, price_per_unit: null, price_unit: null, total_price: null, price_spoken: null, unsure: false, problems: [] };
      if (!kind) { line.unsure = true; line.problems.push('kind'); }
      // the item must be one the shop has, or a word that was actually said
      const it = ai.item_ref ? known.get(ai.item_ref) : null;
      const said = typeof ai.name_as_spoken === 'string' && heard(ai.name_as_spoken) ? ai.name_as_spoken : null;
      if (ai.item_ref && !it) line.problems.push('item_ref');
      if (it && (said || [it.name].concat(it.names || []).some(heard))) {
        const e = lex.find((x) => x.item === it);
        Object.assign(line, itemFields({ e, spoken: said || it.name, start: 0, end: 0 }));
      } else if (said) {
        const tokens = prepare(said);
        const hit = findItems(tokens, lex)[0];
        Object.assign(line, hit ? itemFields(Object.assign(hit, { spoken: said })) : itemFields({ isNew: true, spoken: said }));
      } else { line.unsure = true; line.problems.push('item'); }
      // quantity: a spoken number, maybe in another unit
      const unit = normUnit(ai.unit);
      if (ai.qty != null) {
        const q = Number(ai.qty);
        const direct = spoken.some((v) => near(v, q));
        const converted = unit && UNIT_BASE[unit] && spokenQty.some((r) => r.unit && UNIT_BASE[r.unit] && UNIT_KIND[r.unit] === UNIT_KIND[unit] && near(r.value * UNIT_BASE[r.unit], q * UNIT_BASE[unit]));
        if (isFinite(q) && q >= 0 && (direct || converted)) { line.qty = q; line.unit = unit; line.qty_spoken = ai.qty_spoken || String(q); }
        else { line.unsure = true; line.problems.push('qty'); line.unit = unit; }
      } else line.unit = unit;
      const price = ai.price_per_unit != null ? Number(ai.price_per_unit) : null;
      if (price != null) {
        if (isFinite(price) && price > 0 && spoken.some((v) => near(v, price))) { line.price_per_unit = price; line.price_unit = normUnit(ai.price_unit) || unit; line.price_spoken = ai.price_spoken || String(price); }
        else { line.unsure = true; line.problems.push('price'); }
      }
      const total = ai.total_price != null ? Number(ai.total_price) : null;
      if (total != null) {
        if (isFinite(total) && total > 0 && spoken.some((v) => near(v, total))) line.total_price = total;
        else { line.unsure = true; line.problems.push('total_price'); }
      }
      if (line.unit && !unitFits(line.unit, line)) { line.unsure = true; line.problems.push('unit'); }
      if (line.unsure) unsure = true;
      out.push(line);
    }
    return { lines: out, unsure, autoSave: false };
  }

  return {
    classify, extractItems, validateAi, toBase, unitFits, normUnit,
    CATALOG, UNIT_KIND, UNIT_BASE
  };
});
