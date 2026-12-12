/*
 * Bol-Khata parser
 * Turns a spoken kirana sentence (Hindi, Hinglish or English, Devanagari or
 * Roman script) into a structured ledger action. Runs in the browser and in
 * Node (for tests and server-side fallback). No API keys, no network.
 *
 *   parse("Sharma ji, do kilo cheeni, ek tel, saadhe teen sau udhaar", { customers })
 *   -> { intent: "credit", customer: {...}, amount: 350, items: [...], confidence: 0.95 }
 *
 * Result contract for the app (invariants 2 and 4):
 *   - notEntry: money was SAID but not GIVEN ("500 nahi diye", "kal denge", "95 na?", "dukaan ka kiraya").
 *     intent = 'unknown', amount = null, result.notEntry = flags.notEntry = reason
 *     ('negated' | 'future' | 'question' | 'conditional' | 'alreadyWritten' | 'price' | 'shopMoney'),
 *     spokenAmount = what was heard. Show a short note, NEVER a save card, never auto-save.
 *   - caution: a real entry said next to a no / promise / question / unused correction
 *     ("500 diye, baaki kal denge"). intent stays credit/payment, flags.caution = true,
 *     confidence <= 0.6: show the card and wait for a tap.
 *   - auto-save only when intent is credit/payment, a customer is matched, an amount is set,
 *     confidence >= 0.85 and nothing is ambiguous. 'multi' always shows a card.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BolParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Devanagari -> Roman transliteration (enough for matching, not for print)
  // ---------------------------------------------------------------------------
  const DV_VOWELS = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e' };
  const DV_MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
  const DV_CONS = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
    'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y'
  };
  const NUKTA_BASE = { 'क': 'क़', 'ख': 'ख़', 'ग': 'ग़', 'ज': 'ज़', 'ड': 'ड़', 'ढ': 'ढ़', 'फ': 'फ़', 'य': 'य़' };
  const DV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

  function hasDevanagari(s) { return /[ऀ-ॿ]/.test(s); }

  function transliterate(input) {
    if (!hasDevanagari(input)) return input;
    // fold base + nukta into single precomposed consonant
    const chars = [];
    for (const ch of input.normalize('NFC')) {
      if (ch === '़' && chars.length && NUKTA_BASE[chars[chars.length - 1]]) chars[chars.length - 1] = NUKTA_BASE[chars[chars.length - 1]];
      else chars.push(ch);
    }
    let out = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i], next = chars[i + 1];
      if (DV_CONS[ch]) {
        out += DV_CONS[ch];
        if (next === '्') { i++; continue; }          // virama: no vowel
        if (DV_MATRAS[next]) { out += DV_MATRAS[next]; i++; continue; }
        // inherent 'a', dropped at end of word (schwa deletion)
        const endOfWord = !next || !/[ऀ-ॿ]/.test(next) || next === 'ं' || next === 'ँ';
        if (!endOfWord || next === 'ं' || next === 'ँ') out += 'a';
      } else if (DV_VOWELS[ch]) out += DV_VOWELS[ch];
      else if (DV_MATRAS[ch]) out += DV_MATRAS[ch];
      else if (ch === 'ं' || ch === 'ँ') out += 'n';
      else if (ch === 'ः') out += 'h';
      else if (DV_DIGITS[ch]) out += DV_DIGITS[ch];
      else if (ch === '।') out += ' ';
      else out += ch;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 2. Spelling-tolerant comparison
  // ---------------------------------------------------------------------------
  // canonical: collapse the many ways Hinglish is spelt (aa/a, ee/i, w/v, z/j...)
  function canonical(word) {
    let w = transliterate(String(word)).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    w = w.replace(/[^a-z0-9]/g, '');
    w = w.replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/ck/g, 'k')
      .replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/aa+/g, 'a')
      .replace(/([bcdfghjklmnprstvxy])\1/g, '$1')   // double consonants
      .replace(/y$/, 'i');
    return w;
  }
  // skeleton: also drops the vowel 'a' (except first letter) so "kitana"=="kitna"
  function skeleton(word) {
    const c = canonical(word);
    return c.length <= 1 ? c : c[0] + c.slice(1).replace(/a/g, '');
  }
  function lev(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }
  // consonants only: "वरमा" (varama) and "Verma" are both v-r-m
  function consonants(word) { const c = canonical(word); return c.length <= 1 ? c : c[0] + c.slice(1).replace(/[aeiouy]/g, '').replace(/h/g, ''); }
  function similarity(a, b) {
    const sa = skeleton(a), sb = skeleton(b);
    if (!sa || !sb) return 0;
    if (sa === sb) return 1;
    const ka = consonants(a), kb = consonants(b);
    if (ka.length >= 3 && ka === kb) return 0.9;
    const ca = canonical(a), cb = canonical(b);
    const s1 = 1 - lev(sa, sb) / Math.max(sa.length, sb.length);
    const s2 = 1 - lev(ca, cb) / Math.max(ca.length, cb.length);
    return Math.max(s1, s2);
  }

  // keyword sets are compared by skeleton; long words tolerate one typo
  // fuzzy=true lets long keywords survive one wrong letter ("udhaar" ~ "udhar")
  function makeSet(words, fuzzy) {
    const set = new Set(words.map(skeleton));
    const canon = new Set(words.map(canonical));
    return {
      has(token) {
        const s = skeleton(token);
        if (!s) return false;
        if (canon.has(canonical(token))) return true;
        if (s.length >= 3 && set.has(s)) return true;
        if (!fuzzy || s.length < 5) return false;
        for (const k of set) if (k.length >= 5 && Math.abs(k.length - s.length) <= 1 && lev(k, s) <= 1) return true;
        return false;
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Vocabulary
  // ---------------------------------------------------------------------------
  const HINDI_NUMBERS = [
    ['shunya', 0], ['sifar', 0], ['zero', 0], ['ek', 1], ['do', 2], ['teen', 3], ['tin', 3], ['char', 4], ['chaar', 4],
    ['paanch', 5], ['panch', 5], ['chhe', 6], ['chhah', 6], ['che', 6], ['chah', 6], ['saat', 7], ['sat', 7],
    ['aath', 8], ['aat', 8], ['nau', 9], ['das', 10], ['gyarah', 11], ['gyara', 11], ['barah', 12], ['bara', 12],
    ['terah', 13], ['tera', 13], ['chaudah', 14], ['chauda', 14], ['pandrah', 15], ['pandra', 15], ['solah', 16], ['sola', 16],
    ['satrah', 17], ['satra', 17], ['atharah', 18], ['athara', 18], ['attharah', 18], ['unnis', 19], ['unnees', 19],
    ['bees', 20], ['ikkis', 21], ['bais', 22], ['baais', 22], ['teis', 23],['chaubis', 24], ['chaubees', 24],
    ['pachchis', 25], ['pachis', 25], ['pachees', 25], ['chhabbis', 26], ['chabbis', 26], ['sattais', 27], ['sattaees', 27],
    ['atthais', 28], ['athais', 28], ['untis', 29], ['untees', 29], ['tees', 30], ['iktis', 31], ['ikattis', 31],
    ['battis', 32], ['taintis', 33], ['tetis', 33], ['chautis', 34], ['paintis', 35], ['chhattis', 36], ['saintis', 37],
    ['adtis', 38], ['artis', 38], ['untalis', 39], ['chalis', 40], ['chaalis', 40], ['iktalis', 41], ['bayalis', 42],
    ['taintalis', 43], ['chavalis', 44], ['chauvalis', 44], ['paintalis', 45], ['chhiyalis', 46], ['saintalis', 47],
    ['adtalis', 48], ['unchas', 49], ['pachas', 50], ['pachaas', 50], ['ikyavan', 51], ['bavan', 52], ['baavan', 52],
    ['tirpan', 53], ['chauvan', 54], ['pachpan', 55], ['chhappan', 56], ['sattavan', 57], ['atthavan', 58], ['unsath', 59],
    ['saath', 60], ['ikasath', 61], ['basath', 62], ['tirsath', 63], ['chausath', 64], ['painsath', 65], ['chhiyasath', 66],
    ['sadsath', 67], ['adsath', 68], ['unhattar', 69], ['sattar', 70], ['ikhattar', 71], ['bahattar', 72], ['tihattar', 73],
    ['chauhattar', 74], ['pachhattar', 75], ['chhihattar', 76], ['satattar', 77], ['athattar', 78], ['unasi', 79],
    ['assi', 80], ['ikyasi', 81], ['bayasi', 82], ['tirasi', 83], ['chaurasi', 84], ['pachasi', 85], ['chhiyasi', 86],
    ['sattasi', 87], ['athasi', 88], ['navasi', 89], ['nabbe', 90], ['ikyanve', 91], ['banave', 92], ['tiranave', 93],
    ['chauranave', 94], ['pachanave', 95], ['chhiyanave', 96], ['sattanave', 97], ['atthanave', 98], ['ninyanave', 99],
    // other Indian languages a shop mixes in: Marathi "shambhar" = 100
    ['shambhar', 100], ['shanbhar', 100]
  ];
  const EN_NUMBERS = [
    ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9],
    ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15], ['sixteen', 16],
    ['seventeen', 17], ['eighteen', 18], ['nineteen', 19], ['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50],
    ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90]
  ];
  const EN_NUMBER_SET = new Set(EN_NUMBERS.map(([w]) => canonical(w)));
  const NUMBER_WORDS = new Map();
  for (const [w, n] of HINDI_NUMBERS.concat(EN_NUMBERS)) {
    const c = canonical(w);
    if (c && !NUMBER_WORDS.has(c)) NUMBER_WORDS.set(c, n);
  }
  const MULTIPLIERS = new Map([['sau', 100], ['so', 100], ['sho', 100], ['hundred', 100], ['hajar', 1000], ['hjar', 1000], ['thousand', 1000], ['lakh', 100000], ['lac', 100000], ['lack', 100000]].map(([w, n]) => [canonical(w), n]));
  // fractions that modify the number that follows: saadhe teen = 3.5, sava do = 2.25, paune paanch = 4.75
  const FRACTION_PREFIX = new Map([['sadhe', 0.5], ['sarhe', 0.5], ['sade', 0.5], ['sava', 0.25], ['sauva', 0.25], ['paune', -0.25], ['pone', -0.25]].map(([w, n]) => [canonical(w), n]));
  // fractions that are numbers on their own
  const FRACTION_WORDS = new Map([['dedh', 1.5], ['derh', 1.5], ['dodh', 1.5], ['dhai', 2.5], ['adhai', 2.5], ['dhaai', 2.5]].map(([w, n]) => [canonical(w), n]));

  const UNITS = makeSet(['kilo', 'kg', 'kilogram', 'gram', 'gm', 'grams', 'litre', 'liter', 'ltr', 'litar', 'packet', 'paket', 'paiket', 'pack', 'dozen', 'darjan', 'piece', 'pcs', 'pis', 'peti', 'bori', 'bottle', 'botal', 'dibba', 'dabba', 'box'], true);
  const MONEY = makeSet(['rupaye', 'rupay', 'rupiya', 'rupees', 'rupee', 'rs', 'rupe', 'rupaiya'], true);
  const KW = {
    credit: makeSet(['udhaar', 'udhar', 'udhari', 'credit', 'khate', 'khata', 'likho', 'likh', 'likhna', 'likhiye', 'liya', 'liye', 'lekar', 'legaye', 'baki', 'baaki', 'loan', 'borrowed', 'owes', 'owe', 'owed', 'took', 'due', 'dues', 'pending', 'outstanding'], true),
    payment: makeSet(['diye', 'diya', 'die', 'dia', 'jama', 'paid', 'payment', 'mile', 'mila', 'chukaya', 'chukaye', 'chuka', 'vapas', 'wapas', 'lautaye', 'aaye', 'received', 'bhare', 'bhara', 'gave', 'given', 'returned', 'repaid', 'chukta', 'clear', 'cleared', 'bheje', 'bheja', 'bhejaa', 'bhejo', 'transfer', 'transferred', 'sent', 'mila', 'aaya', 'aaye', 'aya', 'pays', 'paying', 'gives', 'deposited', 'settled',
      // UPI apps and "aa gaya": money came in. 'pay' alone ("200 pay kiye"), 'got 500 from'
      'pay', 'paytm', 'gpay', 'phonepe', 'phonpe', 'fonpe', 'bhim', 'aagaya'], true),
    query: makeSet(['kitna', 'kitne', 'kitni', 'kiska', 'kiske', 'kiski', 'kaun', 'balance', 'bakaya', 'bacha', 'batao', 'bataiye', 'much', 'many']),
    reminder: makeSet(['yaad', 'yad', 'remind', 'reminder', 'remainder', 'rimaindar', 'rimainder', 'riminder', 'tagada', 'takaja'], true),
    undo: makeSet(['hatao', 'hata', 'hatado', 'mitao', 'mita', 'delete', 'galti', 'pichla', 'pichli', 'pichhla'], true),
    summary: makeSet(['hisaab', 'hisab', 'summary', 'report'], true),
    phone: makeSet(['number', 'nambar', 'nanbar', 'nambr', 'nmbr', 'phone', 'fone', 'fon', 'phon', 'mobile', 'mobail', 'mobaail', 'contact'], true),
    top: makeSet(['sabse', 'sabsay', 'most', 'jyada', 'zyada', 'jada']),
    today: makeSet(['aaj', 'aj', 'today']),
    total: makeSet(['kul', 'total', 'milake', 'milakar', 'jodkar', 'sab milake']),
    full: makeSet(['pura', 'poora', 'pure', 'poore', 'sara', 'saara', 'full', 'clear', 'cleared', 'settled', 'chukta', 'khatam', 'sab', 'everything', 'entire', 'whole'])
  };
  const CONFIRM = makeSet(['haan', 'han', 'ha', 'haa', 'hn', 'theek', 'thik', 'sahi', 'ok', 'okay', 'yes', 'bilkul', 'correct', 'right', 'save', 'done', 'hanji', 'ji']);
  const DENY = makeSet(['nahi', 'nahin', 'nai', 'na', 'no', 'galat', 'cancel', 'mat', 'ruko', 'wrong', 'nope']);
  const HONORIFICS = makeSet(['ji', 'jee', 'bhai', 'bhaiya', 'bhaiyya', 'sahab', 'saab', 'sahib', 'uncle', 'aunty', 'anti', 'didi', 'madam', 'mam', 'sir', 'bhabhi', 'chacha', 'chachi', 'dada', 'dadi', 'beta', 'babu', 'shri', 'shrimati', 'mr', 'mrs']);
  const PARTICLES = makeSet(['ne', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'mai', 'par', 'pe', 'aur', 'and', 'hai', 'he', 'tha', 'the', 'is', 'ye', 'yeh', 'vo', 'woh', 'unka', 'unke', 'unki', 'please', 'plz', 'gaye', 'gaya', 'gayi', 'diya', 'kar', 'karo', 'kardo', 'kijiye', 'to', 'toh', 'bhi', 'abhi', 'kal', 'subah', 'sham', 'aaj', 'aj', 'today', 'wala', 'vala', 'wali', 'wale', 'vale', 'ek',
    // pronouns, helper verbs and linking words: never part of a name
    'jiske', 'jiska', 'jiski', 'jisne', 'jisme', 'usne', 'unhone', 'isne', 'inhone', 'uske', 'uski', 'uska', 'iske', 'iski', 'inke', 'unko', 'usko',
    'maine', 'mene', 'humne', 'hamne', 'mujhe', 'phir', 'fir', 'baad', 'pehle', 'tab', 'jab', 'lekin', 'par', 'magar', 'or', 'aur', 'saath', 'sath',
    'hue', 'hua', 'huye', 'hui', 'huyi', 'hoga', 'hogi', 'honge', 'rahe', 'raha', 'rahi', 'reh', 'rah', 'bache', 'bacha', 'bachi', 'gai', 'gae',
    'kiye', 'kiya', 'ki', 'kar', 'karke', 'diye', 'liye', 'wapas', 'abhi', 'turant', 'nakad', 'cash', 'online', 'upi', 'paytm', 'gpay', 'phonepe',
    'kharidi', 'kharida', 'kharide', 'khareedi', 'khareeda', 'khareede', 'kharid', 'liya', 'li', 'le', 'lekar', 'mangaya', 'mangwaya', 'becha', 'diya',
    // fillers people start sentences with
    'acha', 'accha', 'achha', 'achchha', 'chalo', 'suno', 'sun', 'suniye', 'sunie', 'suniyo', 'yaar', 'yar', 'kya', 'agar', 'okay', 'got', 'google', 'sorry', 'oops', 'arre', 'are', 'dekho', 'bas', 'ab', 'haanji', 'hmm', 'umm', 'matlab', 'yani', 'yaani', 'likhna', 'note', 'lijiye',
    // English: commands, pronouns, helpers and linking words
    'give', 'add', 'put', 'write', 'mark', 'enter', 'record', 'take', 'make', 'for', 'from', 'of', 'on', 'at', 'in', 'into', 'a', 'an', 'it', 'its', 'that', 'this', 'with', 'by', 'as', 'so', 'then', 'which', 'who', 'what',
    'i', 'me', 'my', 'he', 'she', 'his', 'her', 'him', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'has', 'have', 'had', 'was', 'were', 'will', 'would', 'should', 'just', 'also', 'still', 'now', 'yesterday', 'kindly',
    'account', 'worth', 'more', 'rest', 'remaining', 'left', 'balance', 'total', 'amount', 'money', 'items', 'goods', 'groceries', 'stuff', 'things', 'today',
    // English questions and requests: "How much does Abdul owe", "send reminder to Verma ji"
    'how', 'much', 'many', 'does', 'did', 'when', 'where', 'why', 'whom', 'whose', 'send', 'show', 'check', 'please']);
  // Pronouns in all their forms (जिसमें, जिसने, उसने, उनको, इसमें, आपने ...): generated, so none slips through
  const FUNCTION = (() => {
    const bases = ['jis', 'jin', 'jinh', 'kis', 'kin', 'kinh', 'us', 'un', 'unh', 'is', 'in', 'inh', 'mujh', 'tujh', 'ham', 'hum', 'tum', 'aap', 'ap', 'mai', 'main', 'mein', 'me', 'wah', 'vah', 'woh', 'voh', 'vo', 'wo', 'yah', 'yeh', 'ye', 'koi', 'kuch', 'sab', 'apn', 'mer', 'ter', 'hamar', 'tumhar', 'uss', 'iss', 'jiss', 'kiss'];
    const ends = ['', 'a', 'e', 'i', 'o', 'ne', 'ane', 'ka', 'aka', 'ki', 'aki', 'ke', 'ake', 'ko', 'ako', 'me', 'men', 'mein', 'amen', 'amein', 'ame', 'se', 'ase', 'par', 'apar', 'pe', 'ape', 'hi', 'ahi', 'nhe', 'nhone', 'hone', 'ahone', 'hen', 'hein', 'hain', 'he', 'en', 'ein', 'nhen', 'nhein', 'ahen', 'ko', 'nko', 'nka', 'nki', 'nke', 'nse', 'nmen', 'nme'];
    const set = new Set();
    for (const b of bases) for (const e of ends) set.add(canonical(b + e));
    return set;
  })();
  const isFunctionWord = (t) => FUNCTION.has(t.c);
  const CASE_MARKERS = ['ne', 'ko', 'ka', 'ki', 'ke'];
  // words that mark a purchase: "500 ka saman kharida", "cheeni khareedi"
  const PURCHASE = makeSet(['billbana', 'kharidi', 'kharida', 'kharide', 'khareedi', 'khareeda', 'khareede', 'kharid', 'bought', 'purchase', 'purchased', 'saman', 'samaan', 'sauda', 'goods', 'groceries', 'items', 'stuff']);
  // English: "owes 500 more", "500 is pending", "rest on credit": what is left of today's purchase
  const MSG_WORDS = makeSet(['message', 'msg', 'maisej', 'mesej', 'messej', 'whatsapp', 'whatsap', 'watsapp', 'vatsap', 'vhatsap', 'watsap', 'sms'], true);
  const OLD_DUES = makeSet(['purana', 'purane', 'purani', 'pichla', 'pichle', 'pichhle', 'pichhla', 'old', 'previous', 'jama', 'chukaya', 'chukaye', 'chuka', 'chukta', 'wapas', 'vapas', 'lautaye', 'dues', 'hisaab', 'hisab', 'baqaya', 'bakaya'], true);
  const SEQUENCE = makeSet(['baad', 'phir', 'fir', 'then', 'later', 'after', 'dobara'], true);
  const REMAINDER = makeSet(['more', 'pending', 'remaining', 'left', 'balance', 'rest', 'outstanding', 'still']);
  // English verbs put the amount AFTER them ("paid 500"); Hindi puts it before ("500 diye")
  const AMOUNT_AFTER = makeSet(['paid', 'pays', 'paying', 'gave', 'gives', 'given', 'owes', 'owe', 'owed', 'bought', 'purchased', 'took', 'received', 'returned', 'repaid', 'sent', 'transferred', 'deposited', 'borrowed']);
  // "300 udhaar hue / ho gaye / baaki rahe": the rest of a purchase became credit
  const BECAME = makeSet(['hue', 'hua', 'huye', 'hui', 'huyi', 'hoga', 'rahe', 'raha', 'rahi', 'bache', 'bacha', 'bachi', 'reh', 'gaye', 'gaya']);
  // verbs after which "do" means "give/do it", not the number 2
  const DO_VERBS = makeSet(['likh', 'kar', 'hata', 'de', 'bata', 'jod', 'bhej', 'mita', 'dal', 'daal', 'rakh', 'save', 'chadha', 'charha', 'chadh', 'charh', 'jama']);
  // everyday kirana goods: never part of a customer's name
  const GOODS = makeSet(['cheeni', 'chini', 'shakkar', 'sugar', 'tel', 'oil', 'atta', 'aata', 'chawal', 'rice', 'dal', 'daal', 'doodh', 'milk', 'dahi',
    'maggi', 'biscuit', 'biskut', 'sabun', 'soap', 'chai', 'chaipatti', 'patti', 'namak', 'salt', 'masala', 'haldi', 'mirchi', 'ghee', 'bread', 'pav',
    'anda', 'ande', 'egg', 'eggs', 'paneer', 'makhan', 'butter', 'shampoo', 'surf', 'detergent', 'colgate', 'toothpaste', 'parle', 'chips', 'kurkure',
    'namkeen', 'cold', 'drink', 'pepsi', 'coke', 'thums', 'sooji', 'suji', 'besan', 'maida', 'poha', 'saman', 'samaan', 'sabzi', 'aloo', 'pyaz', 'pyaaz',
    'tamatar', 'cigarette', 'bidi', 'gutka', 'pan', 'paan', 'match', 'machis', 'candle', 'agarbatti', 'battery', 'recharge', 'cylinder', 'gas'], false);
  const FIRST_HALF = makeSet(['pehla', 'pehle', 'pahla', 'pahle', 'first', 'shuru', 'shuruvat']);
  const SECOND_HALF = makeSet(['aakhri', 'akhri', 'antim', 'doosra', 'dusra', 'second', 'last', 'baad', 'baki', 'baaki']);

  // ---------------------------------------------------------------------------
  // 4. Tokenising and number groups
  // ---------------------------------------------------------------------------
  function tokenize(text) {
    const t = transliterate(String(text || ''))
      .replace(/([A-Za-z])['’]s\b/g, '$1')        // Rakesh's -> Rakesh
      .replace(/₹\s*/g, ' rs ')
      .replace(/(\d),(?=\d)/g, '$1')          // 1,200 -> 1200
      .replace(/(\d)\s*\/-/g, '$1')            // 340/- -> 340
      .replace(/(\d)\.(\d)/g, '$1_$2')         // 1.5 / 2.5 stay one number (the '.' is a word break below)
      .replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/(\d)([a-zA-Z])/g, '$1 $2')
      .replace(/\ble\s+(gaye|gaya|gayi|gae|gai|liya|liye|lia)\b/gi, 'legaye')
      // "500 aa gaya" / "आ गए": money came in (a payment), not "aa" + "gaya"
      .replace(/\baa\s+(gaya|gaye|gayi|gae|gai|gye|gya)\b/gi, 'aagaya')
      .replace(/\bgoogle\s+pay\b/gi, 'gpay')
      // "Got 500 from Pinky" is a payment; "Got it, Pinky 50 udhaar" is not
      .replace(/\bgot\b(?=[^,.;!?]*\bfrom\b)/gi, 'received')
      // "900 ka bill bana": the price of today's goods (like "900 ka saman liya")
      .replace(/\bbill\s+(bana|banaa|banaya|bani|bna)\b/gi, 'billbana');
    // split, remembering where a comma / full stop was: "biscuit 20, sabun 35" -> 20 is a price, not 20 sabun
    const parts = t.split(/([\s,.;:!?()"'“”‘’\-–—\/]+)/);
    const out = [];
    for (let k = 0; k < parts.length; k += 2) {
      const w = parts[k];
      if (!w) continue;
      const tok = { raw: w.replace(/(\d)_(\d)/g, '$1.$2'), c: canonical(w.replace(/_/g, '')), i: out.length };
      if (/[,.;:!?।]/.test(parts[k + 1] || '')) tok.brk = true;
      out.push(tok);
    }
    return out;
  }

  function numberValueOf(tok) {
    if (/^\d+(\.\d+)?$/.test(tok.raw)) return { kind: 'num', v: parseFloat(tok.raw) };
    if (NUMBER_WORDS.has(tok.c)) return { kind: 'num', v: NUMBER_WORDS.get(tok.c) };
    if (FRACTION_WORDS.has(tok.c)) return { kind: 'num', v: FRACTION_WORDS.get(tok.c) };
    if (MULTIPLIERS.has(tok.c)) return { kind: 'mul', v: MULTIPLIERS.get(tok.c) };
    if (FRACTION_PREFIX.has(tok.c)) return { kind: 'frac', v: FRACTION_PREFIX.get(tok.c) };
    return null;
  }

  // Finds runs like "saadhe teen sau", "do hazaar paanch sau", "340", "dedh sau"
  function numberGroups(tokens) {
    const groups = [];
    let g = null;
    const flush = (endIdx) => {
      if (g && g.hasNum) {
        const value = Math.round((g.total + g.current) * 100) / 100;
        groups.push({ start: g.start, end: endIdx, value, digits: g.digits });
      }
      g = null;
    };
    for (let k = 0; k < tokens.length; k++) {
      const tok = tokens[k];
      let nv = numberValueOf(tok);
      // "likh do" / "kar do": imperative, not the number 2
      if (nv && tok.c === 'do' && k > 0 && DO_VERBS.has(tokens[k - 1].raw)) nv = null;
      // English "how much do / what do / why do / where do": the helper verb, not the number 2
      if (nv && tok.c === 'do' && k > 0 && ['much', 'many', 'what', 'why', 'where', 'when', 'how', 'i', 'you', 'they', 'we'].includes(tokens[k - 1].raw.toLowerCase())) nv = null;
      // "ok so Rakesh ..." / "2k": 'so' and 'k' only multiply a number said just before them
      if (!nv && tok.c === 'k' && g && g.hasNum && g.current) nv = { kind: 'mul', v: 1000 };
      // (Bengali "panch sho" = 500 follows the same rule)
      if (nv && nv.kind === 'mul' && (tok.c === 'so' || tok.c === 'sho') && !(g && g.hasNum && g.current)) nv = null;
      // English "one fifty" = 150, "two twenty five" = 225
      if (nv && nv.kind === 'num' && g && g.enDigit && g.current >= 1 && g.current <= 9 && EN_NUMBER_SET.has(tok.c) && nv.v >= 10 && nv.v < 100) {
        g.current = g.current * 100 + nv.v; g.enDigit = false; g.digits += String(nv.v);
        continue;
      }
      if (g) g.enDigit = false;
      // "ek" right before a non-number word inside a name span is still a number ("ek tel"), keep it
      if (!nv) { flush(k - 1); continue; }
      if (!g) g = { start: k, total: 0, current: 0, frac: 0, hasNum: false, digits: '' };
      if (nv.kind === 'frac') { g.frac = nv.v; continue; }
      if (nv.kind === 'num') {
        let v = nv.v;
        if (g.frac) {
          // "paune 300" = 275 and "sava 2000" = 2250: the fraction is of the hundred/thousand, not of 1
          const unit = v >= 1000 && v % 1000 === 0 ? 1000 : v >= 100 && v % 100 === 0 ? 100 : 1;
          v = v + g.frac * unit; g.frac = 0;
        }
        // two bare numbers in a row ("2 340") are separate groups
        // "pachas paanch" can be 55, but digits "90 1" or a comma between ("90, 1 kilo") never join
        const joins = g.current >= 20 && v < 10 && g.current % 10 === 0 && !/^\d/.test(tok.raw) && !(k > 0 && tokens[k - 1].brk);
        if (g.hasNum && g.current !== 0 && !joins) {
          flush(k - 1); g = { start: k, total: 0, current: 0, frac: 0, hasNum: false, digits: '' };
        }
        g.current += v; g.hasNum = true;
        g.digits += /^\d+$/.test(tok.raw) ? tok.raw : String(nv.v);
        g.enDigit = EN_NUMBER_SET.has(tok.c) && nv.v >= 1 && nv.v <= 9 && g.current === v && !g.total;
        continue;
      }
      if (nv.kind === 'mul') {
        if (!g.hasNum) { g.current = 1 + (g.frac || 0); g.frac = 0; g.hasNum = true; }
        g.total += g.current * nv.v; g.current = 0;
      }
    }
    flush(tokens.length - 1);
    return groups;
  }

  // ---------------------------------------------------------------------------
  // 5. Phone numbers ("nau aath double five ...", "98765 43210", "+91 ...")
  // ---------------------------------------------------------------------------
  const PHONE_DIGIT = new Map();
  [['shunya', 0], ['sifar', 0], ['zero', 0], ['o', 0], ['oh', 0], ['ek', 1], ['one', 1], ['do', 2], ['two', 2], ['teen', 3], ['three', 3],
   ['char', 4], ['chaar', 4], ['four', 4], ['for', 4], ['paanch', 5], ['panch', 5], ['five', 5], ['chhe', 6], ['che', 6], ['chah', 6], ['six', 6],
   ['saat', 7], ['seven', 7], ['aath', 8], ['aat', 8], ['eight', 8], ['nau', 9], ['nine', 9],
   // how Sarvam writes them in Devanagari: शून्य, जीरो, छः, and English digits (नाइन एट टू सिक्स ...)
   ['shuni', 0], ['suni', 0], ['sunya', 0], ['jiro', 0], ['ziro', 0], ['van', 1], ['wan', 1], ['tu', 2], ['thri', 3], ['tri', 3], ['faiv', 5], ['fiv', 5],
   ['siks', 6], ['chhah', 6], ['chha', 6], ['sevan', 7], ['et', 8], ['ait', 8], ['nain', 9]].forEach(([w, d]) => PHONE_DIGIT.set(canonical(w), String(d)));
  // spelling-tolerant two-digit words for phone numbers only ("पचपन" -> pachapan -> 55)
  let _numSkel = null;
  function phoneTwoDigit(tok) {
    if (!_numSkel) {
      _numSkel = new Map();
      for (const [w, v] of NUMBER_WORDS) if (v >= 11 && v <= 99) { const k = skeleton(w); _numSkel.set(k, _numSkel.has(k) && _numSkel.get(k) !== v ? -1 : v); }
    }
    if (tok.c.length < 4) return null;
    const v = _numSkel.get(skeleton(tok.raw));
    return v > 0 ? v : null;
  }
  const REPEAT = new Map([['double', 2], ['dabal', 2], ['dubble', 2], ['dubal', 2], ['triple', 3], ['tripal', 3], ['tribal', 3]].map(([w, n]) => [canonical(w), n]));

  function extractPhoneDigits(text) {
    const tokens = tokenize(String(text).replace(/\+\s*9\s*1/g, ' '));
    let out = '';
    let repeat = 1;
    for (let k = 0; k < tokens.length; k++) {
      const tok = tokens[k];
      if (REPEAT.has(tok.c)) { repeat = REPEAT.get(tok.c); continue; }
      let piece = null;
      if (/^\d+$/.test(tok.raw)) piece = tok.raw;
      else if (PHONE_DIGIT.has(tok.c)) piece = PHONE_DIGIT.get(tok.c);
      else if (NUMBER_WORDS.has(tok.c) && NUMBER_WORDS.get(tok.c) >= 10) {
        let v = NUMBER_WORDS.get(tok.c);
        // "ninety eight" -> 98
        const nx = tokens[k + 1];
        if (v % 10 === 0 && v >= 20 && nx && NUMBER_WORDS.has(nx.c) && NUMBER_WORDS.get(nx.c) > 0 && NUMBER_WORDS.get(nx.c) < 10) { v += NUMBER_WORDS.get(nx.c); k++; }
        piece = String(v);
      } else if (phoneTwoDigit(tok)) piece = String(phoneTwoDigit(tok));
      if (piece === null) { repeat = 1; continue; }
      if (repeat > 1 && piece.length === 1) piece = piece.repeat(repeat);
      repeat = 1;
      out += piece;
    }
    return out;
  }

  function validatePhone(digits) {
    let d = String(digits || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    if (d.length === 10 && /^[6-9]/.test(d)) return { ok: true, phone: d, first: d.slice(0, 5), second: d.slice(5) };
    if (d.length === 0) return { ok: false, phone: d, error: 'none', message: 'Number sunai nahi diya, phir boliye.' };
    if (d.length < 10) return { ok: false, phone: d, error: 'short', message: `Sirf ${d.length} ank mile, 10 chahiye. Phir boliye.` };
    if (d.length > 10) return { ok: false, phone: d, error: 'long', message: `${d.length} ank mile, 10 chahiye. Phir boliye.` };
    return { ok: false, phone: d, error: 'prefix', message: 'Mobile number 6, 7, 8 ya 9 se shuru hota hai. Phir boliye.' };
  }

  // "pehla hissa 98756" -> replace the first five digits only
  function parseHalfCorrection(text, currentPhone) {
    const tokens = tokenize(text);
    let half = null;
    for (const t of tokens) {
      if (FIRST_HALF.has(t.raw)) { half = 'first'; break; }
      if (SECOND_HALF.has(t.raw)) { half = 'second'; break; }
    }
    let digits = extractPhoneDigits(text);
    // "aakhri paanch 43219": the word "paanch" means "last five", not the digit 5
    if (digits.length === 6 && /^(5)/.test(digits) && tokens.some((t) => ['panch', 'five'].includes(t.c))) digits = digits.slice(1);
    if (!half || digits.length !== 5 || !currentPhone || currentPhone.length !== 10) return null;
    const phone = half === 'first' ? digits + currentPhone.slice(5) : currentPhone.slice(0, 5) + digits;
    return { half, digits, phone };
  }

  // speak digits one by one: "9 8 7 6 5" in Hindi words
  const DIGIT_SPEECH = { hi: ['shoonya', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhah', 'saat', 'aath', 'nau'], en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] };
  function speakDigits(digits, lang) {
    const words = DIGIT_SPEECH[lang === 'en' ? 'en' : 'hi'];
    return String(digits).split('').map((d) => words[+d] || d).join(', ');
  }

  // ---------------------------------------------------------------------------
  // 6. Customer matching (nicknames, spelling, script)
  // ---------------------------------------------------------------------------
  function nameStrings(c) {
    const arr = [c.english_name, c.display_name].concat(c.aliases || []).filter(Boolean);
    return arr.map((s) => transliterate(s));
  }
  function wordsOf(s) { return transliterate(s).split(/[\s.\-]+/).filter((w) => canonical(w).length >= 2); }

  function scoreCustomer(spanWords, customer) {
    let best = 0;
    const spanJoined = spanWords.join(' ');
    for (const ns of nameStrings(customer)) {
      if (canonical(ns) === canonical(spanJoined)) return 1;
      const nWords = wordsOf(ns).filter((w) => !HONORIFICS.has(w));
      if (!nWords.length) continue;
      const full = similarity(spanWords.join(''), nWords.join(''));
      let sum = 0;
      for (const sw of spanWords) {
        let m = 0;
        for (const nw of nWords) m = Math.max(m, similarity(sw, nw));
        sum += m;
      }
      const tokenAvg = sum / spanWords.length;
      best = Math.max(best, full, tokenAvg * 0.97);
    }
    return best;
  }

  function matchCustomer(spanWords, customers) {
    if (!spanWords.length || !customers || !customers.length) return { best: null, candidates: [], ambiguous: false };
    const scored = customers.map((c) => ({ customer: c, score: scoreCustomer(spanWords, c) }))
      .filter((s) => s.score >= 0.72).sort((a, b) => b.score - a.score);
    if (!scored.length) return { best: null, candidates: [], ambiguous: false };
    const top = scored[0];
    const close = scored.filter((s) => top.score - s.score < 0.06);
    const ambiguous = close.length > 1;
    return { best: top.score >= 0.86 && !ambiguous ? top : null, candidates: (ambiguous ? close : scored).slice(0, 3), ambiguous };
  }

  // ---------------------------------------------------------------------------
  // 7. The main parse
  // ---------------------------------------------------------------------------
  function isKeyword(tokRaw) {
    for (const k in KW) if (KW[k].has(tokRaw)) return true;
    return MONEY.has(tokRaw) || UNITS.has(tokRaw);
  }
  // the original-script word for a token: "गुड्डू" rather than its transliteration "guddoo"
  function originalWords(text) {
    return String(text).split(/[\s,.;:!?()"'“”‘’\-–—\/।]+/).filter(Boolean);
  }
  function displayWord(tokRaw, text) {
    if (!hasDevanagari(text)) return tokRaw;
    const c = canonical(tokRaw);
    const hit = originalWords(text).find((w) => hasDevanagari(w) && canonical(w) === c);
    return hit || tokRaw.replace(/ee$/, 'i').replace(/aa$/, 'a');
  }
  function titleCase(words) { return words.map((w) => (hasDevanagari(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' '); }

  // ---------------------------------------------------------------------------
  // 6b. Shop-level questions (BACKLOG P0-5), answered from the shop's own entries with no AI:
  //     "aaj kitna udhaar diya", "is mahine kitna paisa aaya", "kul kitna baaki", "sabse zyada baaki kiska",
  //     "kisne sabse lambe samay se nahi diya", "How much money came in this week?"
  //     -> result.intent 'shop_query', result.query = { metric, period } (see the contract at the top).
  // ---------------------------------------------------------------------------
  const WEEKDAYS = ['somvar', 'somvaar', 'mangalvar', 'mangalvaar', 'mangalwar', 'budhvar', 'budhvaar', 'budhwar', 'guruvar', 'guruvaar', 'brihaspativar', 'shukravar', 'shukravaar',
    'shukrawar', 'shanivar', 'shanivaar', 'shaniwar', 'ravivar', 'ravivaar', 'raviwar', 'itvar', 'itwar', 'etvaar',
    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const SQ = {
    ask: makeSet(['kitna', 'kitne', 'kitni', 'kitana', 'how', 'much', 'what', 'batao', 'bataiye', 'bataao', 'bolo', 'dikhao', 'show', 'kya', 'total', 'kul']),
    who: makeSet(['kisne', 'kiska', 'kiske', 'kiski', 'kisko', 'kis', 'kaun', 'kaunsa', 'kinhone', 'who', 'whose', 'which']),
    summary: makeSet(['hisaab', 'hisab', 'summary', 'report'], true),
    yesterday: makeSet(['kal', 'yesterday', 'yesterdays']),
    today: makeSet(['aaj', 'aj', 'today', 'todays']),
    week: makeSet(['hafte', 'hafta', 'haftay', 'hapte', 'saptah', 'week', 'weeks', 'weekly'], true),
    month: makeSet(['mahine', 'mahina', 'mahinay', 'month', 'months', 'monthly'], true),
    prev: makeSet(['pichle', 'pichhle', 'pichla', 'pichhla', 'pichli', 'pichhli', 'last', 'previous', 'past']),
    due: makeSet(['baaki', 'baki', 'bakaya', 'baqaya', 'due', 'dues', 'owe', 'owes', 'owed', 'outstanding', 'pending', 'lena', 'lene', 'balance']),
    credit: makeSet(['udhaar', 'udhar', 'udhari', 'credit'], true),
    give: makeSet(['diya', 'diye', 'die', 'dia', 'gaya', 'gaye', 'gya', 'gye', 'gayi', 'likha', 'likhe', 'likhi', 'gave', 'given', 'give', 'chadha', 'chadhaya']),
    pay: makeSet(['jama', 'aaya', 'aaye', 'aya', 'aayi', 'aagaya', 'mila', 'mile', 'mili', 'collection', 'collect', 'collected', 'vasooli', 'wasooli', 'vasuli', 'wasuli',
      'received', 'came', 'payment', 'payments', 'paid', 'recovery', 'chukaya', 'chukaye', 'kalekshan', 'kolekshan', 'kalekshn']),
    money: makeSet(['paisa', 'paise', 'money', 'cash', 'rupaye', 'rupay', 'rupees']),
    total: makeSet(['kul', 'total', 'sab', 'saara', 'sara', 'overall', 'milake', 'milakar', 'market', 'bazaar', 'bajar', 'all', 'entire', 'sabka', 'sabhi', 'everyone', 'altogether']),
    top: makeSet(['sabse', 'sabsay', 'most', 'maximum', 'max', 'highest', 'biggest', 'top', 'zyada', 'jyada', 'jada', 'bada', 'badi', 'bade']),
    long: makeSet(['lambe', 'lamba', 'lambi', 'longest', 'oldest', 'long', 'purana', 'purane', 'puraana', 'dino', 'dinon', 'arse', 'samay', 'time']),
    settle: makeSet(['clear', 'cleared', 'chukta', 'khatam', 'settle', 'settled']),
    goods: makeSet(['bika', 'bike', 'biki', 'bikta', 'sold', 'sell', 'item', 'items', 'product', 'products', 'maal', 'stock']),
    weekday: makeSet(WEEKDAYS),
    // arrival verbs: money when asked "kitna", a visit when asked "kaun"
    arrive: makeSet(['aaya', 'aaye', 'aya', 'aayi', 'aagaya', 'came'])
  };
  // words of a shop-level question that are never part of a customer's name
  const SQ_STOP = makeSet(['hafte', 'hafta', 'mahine', 'mahina', 'week', 'month', 'saptah', 'collection', 'kalekshan', 'vasooli', 'wasooli', 'samay', 'lambe', 'lamba', 'longest', 'oldest', 'yesterday', 'came', 'much', 'many', 'do', 'does', 'did', 'send'].concat(WEEKDAYS));

  function periodOf(tokens) {
    const at = (set) => tokens.findIndex((t) => set.has(t.raw));
    const before = (i) => tokens.slice(Math.max(0, i - 2), i).some((t) => SQ.prev.has(t.raw));
    const prevC = (i) => (i > 0 ? tokens[i - 1].c : '');
    // "ab tak", "abhi tak", "aaj tak", "so far", "till now", "ever": everything so far
    if (tokens.some((t, i) => (t.c === 'tak' && ['ab', 'abhi', 'aj'].includes(prevC(i))) || (t.c === 'far' && prevC(i) === 'so') || (t.c === 'nov' && ['til', 'until'].includes(prevC(i))) || t.c === 'ever')) return 'all';
    const w = at(SQ.week); if (w >= 0) return before(w) ? 'last_week' : 'this_week';
    const m = at(SQ.month); if (m >= 0) return before(m) ? 'last_month' : 'this_month';
    if (at(SQ.yesterday) >= 0) return 'yesterday';
    if (at(SQ.today) >= 0) return 'today';
    return null;
  }

  function shopQueryOf(tokens) {
    const has = (set) => tokens.some((t) => set.has(t.raw));
    if (numberGroups(tokens).some((g) => g.value >= 10)) return null;      // an amount was said: not a shop question
    if (has(SQ.settle)) return null;                                         // "poora hisaab clear" is a payment
    if (has(GOODS) || has(SQ.goods)) return null;                            // "kaunsa saman sabse zyada bika": about stock, not money
    if (!(has(SQ.ask) || has(SQ.who) || has(SQ.summary))) return null;
    // a weekday ("Mangalvaar ko ...") is a period the shop answers cannot express: leave it a question
    if (has(SQ.weekday)) return null;
    const period = periodOf(tokens);
    const credit = has(SQ.credit);
    // "kaun kaun aaya" = who came to the shop (visits), not money; "kitna aaya" / "paise aaye" is money
    const arrivalOnly = tokens.filter((t) => SQ.pay.has(t.raw)).every((t) => SQ.arrive.has(t.raw));
    const payWord = has(SQ.pay) && !(arrivalOnly && has(SQ.who) && !has(SQ.money) && !tokens.some((t) => ['kitna', 'kitne', 'kitni', 'kitana', 'much'].includes(t.c)));
    const pay = payWord || (has(SQ.money) && has(SQ.give) && !credit);   // "aaj kitne paise diye logon ne"
    let metric = null;
    if (has(SQ.long) && (has(SQ.who) || has(SQ.top))) metric = 'longest_unpaid';
    else if (has(SQ.top) && (has(SQ.who) || has(SQ.due) || credit)) metric = 'top_due';
    else if (has(SQ.summary) || (credit && pay)) metric = 'summary';
    else if (pay) metric = 'payments_received';
    else if (credit && (has(SQ.give) || period)) metric = 'credit_given';
    else if (has(SQ.total) && (has(SQ.due) || credit)) metric = 'total_due';
    if (!metric) return null;
    const flow = ['credit_given', 'payments_received', 'summary'].includes(metric);
    return { metric, period: flow ? period || 'today' : 'all' };
  }

  function detectIntent(tokens, hasAmount, phoneDigits) {
    const has = (set) => tokens.some((t) => set.has(t.raw));
    const raws = tokens.map((t) => t.c);
    if (has(KW.undo) && (has(KW.undo) && (raws.includes('hatao') || raws.includes('mitao') || raws.includes('delete') || tokens.some((t) => /^(hata|mita)/.test(t.c))))) return 'undo';
    if (has(KW.phone) && phoneDigits.length >= 6) return 'add_phone';
    // "Ramu ne 500 diye, yaad rakhna": money given or put on credit is the entry; "yaad" is just a note
    // ("reminder bhejo" sends a message, it is not money sent; "ke saath" = with, not 60)
    const sendWord = (t) => /^(bhej|send|sent)/.test(t.c);
    const realNum = numberGroups(tokens).some((g) => !(tokens[g.start].c === 'sath' && g.start > 0 && tokens[g.start - 1].c === 'ke'));
    const moneyMoved = hasAmount && realNum && tokens.some((t) => (KW.payment.has(t.raw) && !sendWord(t)) || ['udhar', 'udhari', 'credit', 'khata', 'khate', 'likho', 'likh'].includes(canonical(t.raw)));
    if (has(KW.reminder) && !moneyMoved) return 'reminder';
    if (!hasAmount && tokens.some((t) => MSG_WORDS.has(t.raw))) return 'reminder';      // "Verma ji ko message / WhatsApp bhejo"
    if (has(KW.summary) && !hasAmount && !has(KW.payment) && !has(KW.credit)) return 'summary';
    // "What does Abdul owe?", "kya Verma ji ka kuch baaki hai": a question about one customer's dues
    const asksDue = tokens.some((t) => ['what', 'how', 'kya'].includes(t.raw.toLowerCase()) || t.c === 'kya') && tokens.some((t) => SQ.due.has(t.raw));
    if ((has(KW.query) || asksDue) && !hasAmount) {
      if (has(KW.top)) return 'top_dues';
      if (has(KW.today)) return 'today_total';
      return 'balance_query';
    }
    const strongCredit = tokens.some((t) => ['udhar', 'udhari', 'credit', 'khata', 'khate', 'likho', 'likh', 'legaye'].includes(canonical(t.raw)));
    const giveVerb = tokens.some((t) => ['diya', 'diye', 'die', 'dia', 'de'].includes(t.c));
    const otherPay = tokens.some((t) => KW.payment.has(t.raw) && !['diya', 'diye', 'die', 'dia'].includes(t.c));
    const hasNe = tokens.some((t) => t.c === 'ne');
    const hasKo = tokens.some((t) => t.c === 'ko');
    if (strongCredit && !otherPay) return 'credit';                       // "300 udhaar diye"
    if (giveVerb && hasKo && !hasNe && !otherPay) return 'credit';         // "Khushi ko 300 ka saman diya"
    if (has(KW.payment)) return 'payment';
    if (hasAmount || has(KW.credit)) return 'credit';
    if (has(KW.phone)) return 'add_phone';
    return 'unknown';
  }

  function parseOne(text, opts) {
    opts = opts || {};
    const customers = opts.customers || [];
    const shown = opts.sourceText || text;      // words are displayed in the script they were spoken in
    const tokens = tokenize(text);
    const result = {
      text: String(text || ''), intent: 'unknown', customer: null, candidates: [], newName: null,
      amount: null, items: [], phone: null, phoneCheck: null, confidence: 0,
      isConfirm: false, isDeny: false, flags: {}
    };
    if (!tokens.length) { result.flags.empty = true; return result; }

    // yes / no detection (used while a card is waiting)
    result.isConfirm = tokens.length <= 4 && CONFIRM.has(tokens[0].raw) && !tokens.some((t) => DENY.has(t.raw));
    result.isDeny = DENY.has(tokens[0].raw) || (tokens.length <= 3 && tokens.some((t) => DENY.has(t.raw)));

    const phoneDigits = extractPhoneDigits(text);
    let groups = numberGroups(tokens);
    // long digit strings are phone numbers, not money
    const phoneLike = groups.filter((g) => String(Math.round(g.value)).length >= 7 || g.digits.length >= 7);
    groups = groups.filter((g) => !phoneLike.includes(g));

    // items: number + unit + name, or number + name ("ek tel", "2 maggi")
    const used = new Set();
    const isCustomerWord = (w) => canonical(w).length >= 4 && customers.some((c) => nameStrings(c).some((ns) => wordsOf(ns).some((nw) => !HONORIFICS.has(nw) && similarity(w, nw) >= 0.74)));
    for (const g of groups) {
      const next = tokens[g.end + 1];
      if (!next) continue;
      if (UNITS.has(next.raw)) {
        const nameTok = tokens[g.end + 2];
        const name = nameTok && !isKeyword(nameTok.raw) && !numberValueOf(nameTok) ? displayWord(nameTok.raw, shown) : '';
        result.items.push({ qty: g.value, unit: displayWord(next.raw, shown).toLowerCase(), name });
        used.add(g);
      } else if (g.value <= 24 && !tokens[g.end].brk && !isKeyword(next.raw) && !numberValueOf(next) && !HONORIFICS.has(next.raw) && !PARTICLES.has(next.raw) && !CONFIRM.has(next.raw) && !DENY.has(next.raw) && !isCustomerWord(next.raw) && !KW.total.has(next.raw)) {
        // "2 maggi", "ek tel": a small number before a word is a quantity; "tel 180" is a price
        result.items.push({ qty: g.value, unit: '', name: displayWord(next.raw, shown) });
        used.add(g);
      }
    }
    let money = groups.filter((g) => !used.has(g) && g.value > 0);      // "0 diye" is no money
    // self-correction inside one sentence: "100 nahi, 200" keeps 200
    money = money.filter((g, i) => !(money[i + 1] && tokens.slice(g.end + 1, money[i + 1].start).some((t) => DENY.has(t.raw))));
    // an "item" that is next to a money word is really the amount ("340 rupaye")
    if (!money.length && groups.length) money = groups.filter((g) => tokens[g.end + 1] && MONEY.has(tokens[g.end + 1].raw));
    // amounts that were negated, promised or asked about ("500 nahi diye", "200 kal degi", "500 wala kab ka hai") are not money
    const unsaid = unsaidAmounts(tokens, money);
    money = money.filter((g) => !unsaid.dropped.has(g));
    const nearMoney = money.filter((g) => {
      const around = tokens.slice(Math.max(0, g.start - 2), g.end + 3);
      return around.some((t) => MONEY.has(t.raw) || KW.credit.has(t.raw) || KW.payment.has(t.raw));
    });
    // "kul 270" / "total 270": the stated total wins
    const totalGroup = money.find((g) => tokens.slice(Math.max(0, g.start - 2), g.start).some((t) => KW.total.has(t.raw)));
    let chosen = totalGroup || (nearMoney.length ? nearMoney[nearMoney.length - 1] : money[money.length - 1]);
    if (chosen) result.amount = chosen.value;
    // several prices and no total: "cheeni 90, tel 180 udhaar" = 270, shown as 90 + 180
    if (!totalGroup && money.length >= 2) {
      result.breakdown = money.map((g) => g.value);
      result.amount = Math.round(result.breakdown.reduce((a, b) => a + b, 0) * 100) / 100;
      result.flags.summed = true;
    }
    if (chosen && result.items.length) result.items = result.items.filter((it) => !(it.qty === chosen.value && !it.unit && MONEY.has(it.name)));

    result.intent = detectIntent(tokens, result.amount != null, phoneDigits);
    // "Pinky ne poora hisaab clear kar diya": pays everything owed
    if (result.amount == null && tokens.some((t) => KW.full.has(t.raw)) && (result.intent === 'payment' || tokens.some((t) => ['clear', 'chukta', 'khatam'].includes(t.c)))) {
      result.intent = 'payment'; result.flags.fullPayment = true;
    }

    // shop-level question: "aaj kitna udhaar diya", "kul kitna baaki", "who owes the most" (no amount, nobody named)
    if (result.amount == null && !result.flags.fullPayment && !['undo', 'reminder', 'add_phone'].includes(result.intent)) {
      const q = shopQueryOf(tokens) ||
        (result.intent === 'top_dues' ? { metric: 'top_due', period: 'all' } : result.intent === 'today_total' ? { metric: 'summary', period: 'today' } :
          result.intent === 'summary' ? { metric: 'summary', period: periodOf(tokens) || 'today' } : null);
      if (q) { result.intent = 'shop_query'; result.query = q; }
    }

    // "Kisne sabse lambe samay se paise nahi diye?" is a question, not an entry: no amount + a question word
    const QWORDS = ['kisne', 'kisko', 'kiska', 'kiski', 'kiske', 'kaun', 'kab', 'kitna', 'kitne', 'kitni', 'kya', 'kaise', 'kyun', 'kyon', 'who', 'when', 'how', 'what', 'which', 'whom'];
    if (['credit', 'payment'].includes(result.intent) && result.amount == null && !result.flags.fullPayment && tokens.some((t) => QWORDS.includes(t.c) || QWORDS.includes(t.raw))) {
      result.intent = 'unknown'; result.newName = null; result.flags.newCustomer = false; result.confidence = 0.3;
    }

    if (result.intent === 'reminder') {
      const lang = originalWords(text).map(langOf).filter(Boolean);
      if (lang.length) result.reminderLanguage = lang[lang.length - 1];     // "Tamil mein reminder bhejo"
    }
    if (result.intent === 'add_phone') {
      result.amount = null; result.items = [];
      result.phoneCheck = validatePhone(phoneDigits);
      result.phone = result.phoneCheck.ok ? result.phoneCheck.phone : null;
    }

    // customer: the words before the first particle/number/keyword ("Sharma ji ne ...")
    const numberIdx = new Set();
    for (const g of numberGroups(tokens)) for (let k = g.start; k <= g.end; k++) numberIdx.add(k);
    const span = [];
    let spanStart = -1, spanEnd = -1;
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (!span.length && (KW.credit.has(t.raw) || KW.payment.has(t.raw))) break;   // nothing after "udhaar"/"diye" is a name
      if (isFunctionWord(t)) { if (span.length) break; continue; }
      const stop = numberIdx.has(k) || isKeyword(t.raw) || PARTICLES.has(t.raw) || HONORIFICS.has(t.raw) || CONFIRM.has(t.raw) || DENY.has(t.raw) || REPEAT.has(t.c) || GOODS.has(t.raw) || KW.total.has(t.raw) || KW.full.has(t.raw) || PURCHASE.has(t.raw) || UNITS.has(t.raw) || SQ_STOP.has(t.raw);
      if (stop) { if (span.length) break; continue; }
      if (!span.length) spanStart = k;
      span.push(t.raw); spanEnd = k;
      if (span.length >= 3) break;
    }
    // English puts the name last: "Received 700 from Verma ji", "Credit 80 to Lakshmi amma", "credit for Abdul bhai"
    let afterPrep = false;
    if (!span.length) {
      const p = tokens.findIndex((t) => ['from', 'to', 'for'].includes(t.c) && tokens[t.i + 1] && !numberIdx.has(t.i + 1));
      for (let k = p + 1; p >= 0 && k < tokens.length; k++) {
        const t = tokens[k];
        const stop = numberIdx.has(k) || isKeyword(t.raw) || PARTICLES.has(t.raw) || HONORIFICS.has(t.raw) || isFunctionWord(t) || GOODS.has(t.raw) || PURCHASE.has(t.raw);
        if (stop) break;
        if (!span.length) spanStart = k;
        span.push(t.raw); spanEnd = k; afterPrep = true;
        if (span.length >= 3) break;
      }
    }
    // only filler words (aaj, abhi, ji...) may come before a new customer's name
    const atStart = spanStart >= 0 && (afterPrep || tokens.slice(0, spanStart).every((t) => PARTICLES.has(t.raw) || HONORIFICS.has(t.raw) || isFunctionWord(t) || CONFIRM.has(t.raw)));
    const nextTok = tokens[spanEnd + 1];
    // later in a sentence a NEW name needs "ne"/"ko" right after it ("... aur Guddu ne 100 diye")
    const followedByMarker = !!nextTok && (opts.laterClause ? ['ne', 'ko'].includes(nextTok.c) || HONORIFICS.has(nextTok.raw) : CASE_MARKERS.includes(nextTok.c) || HONORIFICS.has(nextTok.raw) || !!numberValueOf(nextTok));
    const nameIntents = ['credit', 'payment', 'balance_query', 'reminder', 'add_phone', 'unknown', 'shop_query'];
    if (span.length && nameIntents.includes(result.intent)) {
      let m = matchCustomer(span, customers);
      // "Pinky didi kal wali" -> prefer the shortest start that is a known customer
      for (let n = span.length - 1; n >= 1 && !m.best && !m.ambiguous; n--) {
        const shorter = matchCustomer(span.slice(0, n), customers);
        // only a near-exact known name may drop the extra words ("Pinky kal wali"), never "Ramesh Yadav" -> "Rakesh"
        if ((shorter.best && shorter.best.score >= 0.95) || (shorter.ambiguous && shorter.candidates[0].score >= 0.95)) { m = shorter; span.length = n; }
      }
      if (m.best) result.customer = { id: m.best.customer.id, name: m.best.customer.display_name || m.best.customer.english_name, score: Math.round(m.best.score * 100) / 100 };
      result.candidates = m.candidates.map((s) => ({ id: s.customer.id, name: s.customer.display_name || s.customer.english_name, score: Math.round(s.score * 100) / 100 }));
      if (m.ambiguous) result.flags.ambiguous = true;
      if (!m.best && !m.ambiguous) {
        if (atStart || (opts.laterClause && followedByMarker)) { result.newName = titleCase(span.map((w) => displayWord(w, shown))); result.flags.newCustomer = true; }
        // close to a known customer but not sure: ask "Rakesh Sharma, or a new customer?"
        if (result.newName && m.candidates.length) {
          result.candidates = m.candidates.map((x) => ({ id: x.customer.id, name: x.customer.display_name || x.customer.english_name, score: Math.round(x.score * 100) / 100 }))
            .concat([{ id: '__new__', name: result.newName, isNew: true }]);
          result.flags.ambiguous = true; result.flags.nearMatch = true;
        }
        result.newNameAtStart = atStart;
        result.newNameMarked = followedByMarker;
      }
    }

    // "Verma ji ne aaj kitna diya" names a known customer: that is their balance, not the shop's.
    // A new-looking name in a shop question ("is Hafte") is never a customer.
    if (result.intent === 'shop_query') {
      if (result.customer || (result.flags.ambiguous && !result.flags.nearMatch)) { result.intent = 'balance_query'; delete result.query; }
      else {
        result.customer = null; result.candidates = []; result.newName = null;
        result.flags = Object.assign({}, result.flags, { ambiguous: false, nearMatch: false, newCustomer: false });
      }
    }

    // confidence: how sure are we that this is exactly what the owner meant
    let conf = 0;
    if (['credit', 'payment'].includes(result.intent)) {
      conf = 0.35;
      if (result.customer) conf += result.customer.score >= 0.95 ? 0.35 : 0.25;
      if (result.amount != null) conf += nearMoney.length ? 0.25 : 0.15;
      if (tokens.some((t) => KW.credit.has(t.raw) || KW.payment.has(t.raw))) conf += 0.05;
      if (result.flags.ambiguous) conf = Math.min(conf, 0.6);
      if (result.flags.newCustomer) conf = Math.min(conf, 0.7);
      if (!result.customer && !result.newName && !result.flags.ambiguous) { result.flags.missingCustomer = true; conf = Math.min(conf, 0.5); }
      if (money.length > 1 && !nearMoney.length) conf = Math.min(conf, 0.75);
      if (result.flags.summed || result.flags.fullPayment) conf = Math.min(conf, 0.75);
    } else if (result.intent === 'add_phone') {
      conf = result.phone ? 0.8 : 0.4;
    } else if (result.intent !== 'unknown') {
      conf = 0.9;
    }
    if (['credit', 'payment'].includes(result.intent) && result.amount == null && !result.flags.fullPayment) result.flags.missingAmount = true;
    result.confidence = Math.round(Math.min(conf, 1) * 100) / 100;
    let why = null;
    if (unsaid.dropped.size && !money.length && result.amount == null && !result.flags.fullPayment && !['undo', 'reminder', 'add_phone'].includes(result.intent)) why = unsaid.dropped.values().next().value;
    else if (!opts.clause && ['credit', 'payment'].includes(result.intent) && result.amount == null && !result.flags.fullPayment && tokens.some((t) => NEGATION.has(t.raw))) why = 'negated';   // "paise nahi diye"
    else if (!opts.clause && ['credit', 'payment'].includes(result.intent)) why = notAnEntry(tokens, result);
    if (why) {
      // money was mentioned but nothing happened: keep what was heard, save nothing, no card
      result.spokenAmount = unsaid.dropped.size ? unsaid.dropped.keys().next().value.value : result.amount;
      result.intent = 'unknown'; result.amount = null; result.confidence = 0.3; result.notEntry = why;
      result.flags = Object.assign({}, result.flags, { notEntry: why, missingAmount: false });
    } else if (['credit', 'payment'].includes(result.intent) && (unsaid.caution || /\?/.test(text))) {
      // a real entry said next to a no / promise / question: show the card, never auto-save
      result.confidence = Math.min(result.confidence, 0.6); result.flags.caution = true;
    }
    // a "kitna baaki / kaun" question with nobody named: the whole shop's dues, or a general question
    // (never a one-customer balance with no customer, never a name made of a weekday)
    if (result.intent === 'balance_query' && !result.customer && !(result.flags.ambiguous && result.candidates.length > 1)) {
      const weekday = tokens.some((t) => SQ.weekday.has(t.raw));
      if (!weekday && !result.newName && tokens.some((t) => SQ.due.has(t.raw))) {
        result.intent = 'shop_query'; result.query = { metric: 'total_due', period: 'all' }; result.confidence = 0.9;
      } else if (weekday || !tokens.some((t) => SQ.due.has(t.raw))) {
        result.intent = 'question'; result.newName = null; result.candidates = []; result.confidence = 0.9;
        result.flags = Object.assign({}, result.flags, { newCustomer: false, ambiguous: false });
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // 7a. Money that was SAID but not GIVEN (invariants 2 and 4)
  //     "500 nahi diye", "kal denge", "mat likhna", "95 na?", "tel 160 ka hai", "dukaan ka kiraya"
  //     Returns a reason, or null when the sentence really is an entry.
  // ---------------------------------------------------------------------------
  // Sets compare by spelling skeleton, so Devanagari (नहीं, देंगे, कितना, बिजली) matches its Roman twin
  const NEGATION = makeSet(['nahi', 'nahin', 'nai', 'nhi', 'mat', 'not', 'didn', 'dont', 'never', 'galat', 'wrong', 'नहीं', 'नही', 'मत', 'गलत']);
  const FUTURE = makeSet(['denge', 'dega', 'degi', 'dengi', 'dunga', 'dungi', 'doonga', 'doongi', 'dene', 'chukayenge', 'chukayega', 'chukayegi', 'chukaenge', 'chukaega',
    'bhejenge', 'bhejega', 'bhejegi', 'lautayenge', 'lautaega', 'karenge', 'karega', 'karegi', 'will', 'gonna', 'shall', 'lenge', 'lega', 'legi', 'jayega', 'jaega',
    'देंगे', 'देगा', 'देगी', 'देंगी', 'दूंगा', 'दूँगा', 'दूंगी', 'देने', 'चुकाएंगे', 'भेजेंगे', 'भेजेगा', 'भेजेगी', 'करेंगे', 'करेगा', 'करेगी']);
  const QUESTION = makeSet(['kitna', 'kitne', 'kitni', 'kab', 'kaun', 'kisne', 'kisko', 'kiska', 'kiski', 'kiske', 'kya', 'kyun', 'kyon', 'kaise', 'how', 'when', 'what', 'which', 'whom',
    'कितना', 'कितने', 'कितनी', 'कब', 'कौन', 'किसने', 'किसका', 'क्या', 'क्यों', 'कैसे']);
  // a finished act of giving / taking: after one of these the amount is real even if a question or promise follows
  const COMPLETED = makeSet(['diye', 'diya', 'die', 'dia', 'jama', 'mile', 'mila', 'chukaye', 'chukaya', 'bheje', 'bheja', 'paid', 'gave', 'received', 'sent', 'returned', 'repaid',
    'deposited', 'aagaya', 'aaya', 'aaye', 'liya', 'liye', 'legaye', 'took', 'borrowed', 'bought', 'kharida', 'kharidi', 'bhara', 'bhare', 'kiye', 'kiya', 'likho', 'likh']);
  const RATE = makeSet(['rate', 'bhav', 'bhaav', 'daam', 'price', 'kimat', 'keemat', 'mrp', 'रेट', 'भाव', 'दाम', 'कीमत']);
  // the shop's own money: sales, rent, bills, suppliers. Not a customer's khata.
  const SHOP_MONEY = makeSet(['bikri', 'bikree', 'sale', 'sales', 'galla', 'kamai', 'kiraya', 'kiraaya', 'rent', 'bijli', 'electricity', 'supplier', 'salary', 'tankha', 'tankhwah', 'mujhe', 'dukaan', 'dukan', 'shop',
    'बिक्री', 'गल्ला', 'कमाई', 'किराया', 'बिजली', 'सप्लायर', 'सैलरी', 'तनख्वाह', 'मुझे', 'दुकान']);

  // any future verb, not a word list: bhejengi, chukayegi, bhejenge, karunga (भेजेंगी, चुकाएगी translit the same way)
  const isFutureVerb = (t) => t.c.length >= 5 && /(enge|engi|egi|ega|unga|ungi|onga)$/.test(t.c) && !numberValueOf(t);
  // English "when/what/how" in mid-sentence is a connector ("paid 500 when she came"); a question only at a clause start
  const EN_Q = ['how', 'when', 'what', 'which', 'whom'].map(canonical);
  function isQuestionWord(tokens, k) {
    const t = tokens[k];
    if (!QUESTION.has(t.raw)) return false;
    if (!EN_Q.includes(t.c)) return true;
    return k === 0 || !!tokens[k - 1].brk;
  }
  // Which spoken amounts were NOT given? Looks only at the words right next to each amount, so
  // "Pinky ne 500 diye, baaki kal denge" keeps 500 (with caution) while "500 kal denge" drops it.
  function unsaidAmounts(tokens, money) {
    const dropped = new Map();
    let caution = false;
    const brkIn = (a, b) => tokens.slice(Math.max(0, a), b).some((t) => t.brk);
    const has = (a, b, set) => tokens.slice(Math.max(0, a), b).some((t) => set.has(t.raw));
    const strongCr = (a, b) => tokens.slice(a, b).some((t) => ['udhar', 'udhari', 'credit', 'khata', 'khate', 'likho', 'legaye'].includes(t.c));
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      const neg = NEGATION.has(t.raw), fut = FUTURE.has(t.raw) || isFutureVerb(t) || t.c === 'agar' || t.c === 'if', q = isQuestionWord(tokens, k);
      if (!neg && !fut && !q) continue;
      let hit = false;
      for (const g of money) {
        if (dropped.has(g)) continue;
        if (g.end < k) {
          const gap = tokens.slice(g.end + 1, k);
          if (money.some((h) => h !== g && h.start > g.end && h.start < k)) continue;     // another amount is closer
          if (neg && gap.length <= 3 && !brkIn(g.end, k) && !has(g.end + 1, k, COMPLETED) &&
              !money.some((h) => h.start > k && h.start <= k + 3)) { dropped.set(g, 'negated'); hit = true; }      // "500 nahi, 300" is a correction
          else if (fut && gap.length <= 3 && !brkIn(g.end, k) && !has(g.end + 1, k, COMPLETED) && !strongCr(g.end + 1, k)) { dropped.set(g, 'future'); hit = true; }
          else if (q && !has(g.end + 1, k, COMPLETED) && !(brkIn(g.end, k) && (has(g.end + 1, k, KW.credit) || has(g.end + 1, k, KW.payment) || has(g.start - 2, g.start, COMPLETED)))) { dropped.set(g, 'question'); hit = true; }
        } else if (g.start > k) {
          if (q) { dropped.set(g, 'question'); hit = true; }                                    // "kya ... 500 diye", "kitna hai, 95 na"
          else if (fut && g.start - k <= 3 && !brkIn(k, g.start)) { dropped.set(g, 'future'); hit = true; }   // "will pay 500"
        }
      }
      if (!hit) caution = true;       // a no / promise / question elsewhere in the sentence
    }
    if (dropped.size) caution = true;
    return { dropped, caution };
  }

  // Whole-sentence talk that is never a customer's entry (top level only, not per clause).
  function notAnEntry(tokens, r) {
    const cs = tokens.map((t) => t.c);
    const strongCredit = cs.some((c) => ['udhar', 'udhari', 'credit', 'khata', 'khate', 'likho', 'legaye'].includes(c));
    const txWord = tokens.some((t) => KW.credit.has(t.raw) || KW.payment.has(t.raw));
    // "agar Abdul bhai 300 de de toh hisaab clear": only a condition
    if (cs.includes('agar') || tokens.some((t) => t.raw === 'अगर')) return 'conditional';
    // "woh pehle hi likha hai", "already added": an entry that already exists
    if (cs.includes('already')) return 'alreadyWritten';
    for (let k = 0; k + 1 < cs.length; k++) {
      if (['pehle', 'pahle'].includes(cs[k]) && cs[k + 1] === 'hi') return 'alreadyWritten';
      if (['likha', 'likhe', 'likhi'].includes(cs[k]) && ['hai', 'tha', 'hua', 'hain', 'he', 'the'].includes(cs[k + 1])) return 'alreadyWritten';
    }
    // "cheeni ka rate 45", "tel 160 ka hai": a price, not a sale
    if (tokens.some((t) => RATE.has(t.raw)) && !strongCredit) return 'price';
    const named = r.customer || r.flags.ambiguous;
    if (!named && tokens.some((t) => SHOP_MONEY.has(t.raw))) return 'shopMoney';
    if (!named && !r.newName && !txWord && tokens.some((t) => GOODS.has(t.raw))) return 'price';
    return null;
  }

  // ---------------------------------------------------------------------------
  // 7b. Several transactions in one sentence
  //     "Vansh Rastogi ne 300 diye, 500 udhaar" -> payment 300 + credit 500
  //     "Pinky 50 udhaar, Abdul ne 100 diye"     -> two customers
  // ---------------------------------------------------------------------------
  function isTxKeyword(tok) { return KW.credit.has(tok.raw) || KW.payment.has(tok.raw) || PURCHASE_VERB.has(tok.raw); }
  const PURCHASE_VERB = makeSet(['billbana', 'kharidi', 'kharida', 'kharide', 'khareedi', 'khareeda', 'khareede', 'bought', 'purchased']);
  const STRONG_CREDIT = ['udhar', 'udhari', 'credit', 'khata', 'khate', 'likho', 'likh'];
  function splitClauses(tokens) {
    const clauses = [];
    let cur = [];
    for (let k = 0; k < tokens.length; k++) {
      cur.push(tokens[k]);
      if (!isTxKeyword(tokens[k])) continue;
      if (AMOUNT_AFTER.has(tokens[k].raw) && !cur.some((t) => numberValueOf(t))) {
        // "paid me 500 rupees | and owes 500 more": take the amount that follows the verb
        let m = k + 1, got = false;
        while (m < tokens.length && !isTxKeyword(tokens[m])) {
          const num = !!numberValueOf(tokens[m]);
          if (got && !num && !MONEY.has(tokens[m].raw)) break;
          if (num) got = true;
          cur.push(tokens[m]); m++;
        }
        k = m - 1;
        clauses.push(cur); cur = [];
        continue;
      }
      // keep the words that finish this clause: "jama kiye", "likh do", "de diye"
      while (k + 1 < tokens.length) {
        const nx = tokens[k + 1];
        const isDoVerb = nx.c === 'do' && DO_VERBS.has(tokens[k].raw);
        // "200 diye | baaki udhaar": a credit word after a payment word starts a new clause
        const kind = (tok) => KW.payment.has(tok.raw) && !KW.credit.has(tok.raw) ? 'p' : KW.credit.has(tok.raw) && !KW.payment.has(tok.raw) ? 'c' : '';
        if (isTxKeyword(nx) && kind(nx) && kind(tokens[k]) && kind(nx) !== kind(tokens[k])) break;
        if (isTxKeyword(nx) || PARTICLES.has(nx.raw) || isDoVerb || MONEY.has(nx.raw) || ['kiye', 'kiya', 'kar', 'diye', 'diya', 'hai', 'ho', 'gaya', 'gaye'].includes(nx.c)) { cur.push(nx); k++; }
        else break;
      }
      clauses.push(cur); cur = [];
    }
    if (cur.length) {
      // trailing words with no keyword belong to the last clause ("... 500 udhaar, kal tak")
      if (clauses.length) clauses[clauses.length - 1] = clauses[clauses.length - 1].concat(cur); else clauses.push(cur);
    }
    return clauses;
  }

  // "1000 diye, nahi nahi 100 diye" / "400 udhaar, sorry 450" / "80 udhaar, ek minute, 90 kar do":
  // the owner corrected himself. Keep the name, drop the first amount, keep the verb.
  const CORRECTION = makeSet(['nahi', 'nahin', 'nai', 'nhi', 'no', 'galat', 'wrong', 'sorry', 'matlab', 'yani', 'yaani', 'mean', 'actually', 'correction', 'minute', 'ruko',
    'नहीं', 'नही', 'गलत', 'सॉरी', 'सारी', 'मतलब', 'यानी', 'मिनट', 'रुको']);
  const CORRECTION_FILLER = makeSet(['arre', 'are', 'ek', 'one', '1', 'i', 'mera', 'oh', 'ok', 'acha', 'accha', 'अरे', 'एक', 'अच्छा']);
  function applyCorrection(tokens) {
    const groups = numberGroups(tokens);
    for (let m = 0; m < tokens.length; m++) {
      if (!CORRECTION.has(tokens[m].raw)) continue;
      // grow the run of correction words: "arre nahi nahi", "ek minute"
      let rs = m, re = m;
      while (rs > 0 && (CORRECTION.has(tokens[rs - 1].raw) || CORRECTION_FILLER.has(tokens[rs - 1].raw))) rs--;
      while (re + 1 < tokens.length && (CORRECTION.has(tokens[re + 1].raw) || CORRECTION_FILLER.has(tokens[re + 1].raw)) && !numberValueOf(tokens[re + 1])) re++;
      const A = groups.filter((g) => g.end < rs).pop();
      const B = groups.find((g) => g.start > re);
      if (!A || !B) { m = re; continue; }
      const between = tokens.slice(A.end + 1, rs);
      const gap = tokens.slice(re + 1, B.start);
      // only verbs/particles between: never jump over another customer's name
      if (between.length > 3 || !between.every((t) => isKeyword(t.raw) || PARTICLES.has(t.raw) || t.c === 'do')) { m = re; continue; }
      if (gap.length > 2 || !gap.every((t) => PARTICLES.has(t.raw) || CORRECTION_FILLER.has(t.raw))) { m = re; continue; }
      const after = tokens.slice(B.start);
      const verb = after.some(isTxKeyword) ? [] : between;
      return tokens.slice(0, A.start).concat(after, verb);
    }
    return null;
  }

  // "Pinky 30, Abdul bhai 40, Joshi kaka 50 udhaar" / "Rakesh aur Mohan dono ko 100 100 udhaar":
  // one verb shared by several KNOWN customers, each with their own amount. Never guesses: every
  // amount must sit next to a known name, and a card always asks before saving.
  const BOTH = makeSet(['dono', 'donon', 'tino', 'teeno', 'teenon', 'both', 'sabko', 'दोनों', 'दोनो', 'तीनों']);
  function listEntries(tokens, whole, customers) {
    if (!customers.length || tokens.filter(isTxKeyword).length > 1) return null;
    const groups = numberGroups(tokens);
    const both = tokens.findIndex((t) => BOTH.has(t.raw));
    if (groups.length < 2 && both < 0) return null;
    const nameOf = (words) => {
      const w = words.filter((t) => !PARTICLES.has(t.raw) && !HONORIFICS.has(t.raw) && !isKeyword(t.raw) && !isFunctionWord(t) && !CONFIRM.has(t.raw)).map((t) => t.raw);
      if (!w.length || w.length > 3) return null;
      const m = matchCustomer(w, customers);
      return m.best ? m.best.customer : null;
    };
    const pairs = [];
    if (both > 0) {
      // names joined by "aur", then the amounts in the same order
      const names = [];
      let cur = [];
      for (const t of tokens.slice(0, both)) {
        if (['aur', 'and', 'or', 'va'].includes(t.c)) { names.push(cur); cur = []; } else cur.push(t);
      }
      names.push(cur);
      const amounts = groups.filter((g) => g.start > both);
      // "dono ko 100 udhaar": the same amount for each; "dono ko 100 100": one each, in order
      if (names.length < 2 || !(amounts.length === names.length || amounts.length === 1)) return null;
      for (let i = 0; i < names.length; i++) { const c = nameOf(names[i]); if (!c) return null; pairs.push([c, amounts[amounts.length === 1 ? 0 : i].value]); }
    } else {
      let from = 0;
      for (const g of groups) {
        const c = nameOf(tokens.slice(from, g.start));
        if (!c) return null;
        pairs.push([c, g.value]); from = g.end + 1;
      }
    }
    if (new Set(pairs.map((p) => p[0].id)).size !== pairs.length) return null;
    const intent = whole.intent;
    const tx = pairs.map(([c, amount]) => ({ intent, amount, items: [], breakdown: undefined, customer: { id: c.id, name: c.display_name || c.english_name, score: 1 }, newName: null, candidates: [], flags: { listed: true }, cashForPurchase: false }));
    return Object.assign({}, whole, {
      intent: 'multi', transactions: tx, purchaseTotal: null, mismatch: null, sameCustomer: false, customer: null, newName: null, candidates: [], amount: null,
      breakdown: undefined, flags: Object.assign({}, whole.flags, { multi: true, summed: false, newCustomer: false, ambiguous: false }), confidence: 0.8
    });
  }

  // "sabko reminder bhejo", "remind everyone", "500 se zyada wale sabko reminder": one reminder per
  // customer who owes (optionally only above min_due). A command, never an entry.
  const EVERYONE = makeSet(['sab', 'sabko', 'sabhi', 'sabhiko', 'sabhee', 'sablog', 'sabhon', 'saare', 'sare', 'saarey', 'everyone', 'everybody', 'all']);
  const WHOEVER = makeSet(['jinka', 'jinke', 'jinki', 'jinko', 'jinhe', 'jinhone', 'whoever', 'who']);
  const REMIND_TARGET_NEXT = makeSet(['ko', 'kou', 'ke', 'logon', 'logo', 'log']);
  const MORE = makeSet(['zyada', 'jyada', 'jada', 'ziada', 'upar', 'uper', 'adhik', 'more', 'above', 'over', 'greater']);
  // the number in "500 se zyada", "more than 300", "kam se kam 500": a threshold, not money given
  function thresholdOf(tokens, g) {
    const c = (k) => (tokens[k] ? tokens[k].c : '');
    const atLeast = (c(g.start - 3) === 'kam' && c(g.start - 2) === 'se' && c(g.start - 1) === 'kam') || (c(g.start - 2) === 'at' && c(g.start - 1) === 'least') ||
      (c(g.end + 1) === 'ya' && MORE.has(tokens[g.end + 3] ? tokens[g.end + 3].raw : '')) || (c(g.end + 1) === 'or' && c(g.end + 2) === 'more');
    if (atLeast) return { strict: false };
    if (c(g.end + 1) === 'se' && tokens[g.end + 2] && MORE.has(tokens[g.end + 2].raw)) return { strict: true };
    if ((c(g.start - 1) === 'than' && tokens[g.start - 2] && MORE.has(tokens[g.start - 2].raw)) || ['above', 'over'].includes(c(g.start - 1))) return { strict: true };
    return null;
  }
  function remindAllOf(tokens, customers) {
    const isRemind = (t) => t && (KW.reminder.has(t.raw) || MSG_WORDS.has(t.raw));
    if (!tokens.some(isRemind)) return null;
    // the everyone-word must be who the reminder goes to: "sabko reminder", "sab ko yaad", "remind everyone", "reminders to all"
    const targetAt = (k) => {
      const t = tokens[k], next = tokens[k + 1], prev = tokens[k - 1];
      if (!EVERYONE.has(t.raw) && !(['unko', 'unhe', 'unhen', 'unhein'].includes(t.c) && tokens.slice(0, k).some((x) => WHOEVER.has(x.raw)))) return false;
      if (isRemind(next) || (next && REMIND_TARGET_NEXT.has(next.raw) && (isRemind(tokens[k + 2]) || isRemind(tokens[k + 3])))) return true;
      if (isRemind(prev) || (prev && ['to', 'for'].includes(prev.c) && tokens.slice(0, k).some(isRemind))) return true;
      return /ko$/.test(t.c) && tokens.slice(k + 1, k + 4).some(isRemind);
    };
    if (!tokens.some((t, k) => targetAt(k))) return null;
    // money said next to an udhaar / diye word is an entry ("Ramu 200 udhaar, sabko message"), unless it is the threshold
    const groups = numberGroups(tokens);
    const near = (g) => tokens.slice(Math.max(0, g.start - 2), g.end + 3).some((t) => KW.credit.has(t.raw) && !SQ.due.has(t.raw) || KW.payment.has(t.raw) || PURCHASE_VERB.has(t.raw));
    let min = null, strict = false;
    for (const g of groups) {
      const th = thresholdOf(tokens, g);
      if (th) { if (min == null || g.value > min) { min = g.value; strict = th.strict; } continue; }
      if (near(g)) return null;
      if (min == null) min = g.value;   // "500 wale sabko reminder"
    }
    // a person named as well ("Pinky ko reminder, sab hisaab ke saath") is a single reminder
    const words = tokens.filter((t) => !isKeyword(t.raw) && !EVERYONE.has(t.raw) && !HONORIFICS.has(t.raw) && !numberValueOf(t) && canonical(t.raw).length >= 3).map((t) => t.raw);
    if (words.some((w) => matchCustomer([w], customers || []).best)) return null;
    return { min_due: min, strict };
  }

  // "Pinky ne 200 ki cheeni li aur cash de diya", "Rakesh bought 150 of groceries and paid cash":
  // goods taken now and paid now = one sale paid in full (cash X + udhaar 0). The old balance never
  // moves; only words for old dues ("purana hisaab") make it a payment.
  const PAY_NOW = makeSet(['cash', 'nakad', 'nakd', 'naqad', 'paise', 'paisa', 'paid', 'pay', 'upi', 'gpay', 'paytm', 'phonepe']);
  function payNowPurchase(tokens, whole) {
    if (whole.amount == null || !['credit', 'payment'].includes(whole.intent) || (whole.flags && (whole.flags.notEntry || whole.flags.fullPayment))) return null;
    const bought = tokens.some((t) => PURCHASE.has(t.raw) || PURCHASE_VERB.has(t.raw) || ['liya', 'liye', 'li', 'lia', 'legaye'].includes(t.c));
    // "cash / paise / paid" said, or "X ne ... diye" (the customer gave). "Pinky ko saman diya" = the shop gave: udhaar.
    const give = tokens.some((t) => ['diya', 'diye', 'die', 'dia', 'de', 'gave'].includes(t.c));
    const hasNe = tokens.some((t) => t.c === 'ne'), hasKo = tokens.some((t) => t.c === 'ko');
    const paid = tokens.some((t) => PAY_NOW.has(t.raw)) || (give && hasNe && !hasKo);
    if (!bought || !paid) return null;
    if (tokens.some((t) => STRONG_CREDIT.includes(canonical(t.raw)) || t.c === 'baki' || REMAINDER.has(t.raw) || OLD_DUES.has(t.raw) || SEQUENCE.has(t.raw) || NEGATION.has(t.raw))) return null;
    // exactly one money amount (quantities like "2 kilo" are fine); two amounts go through the clause logic
    const money = numberGroups(tokens).filter((g) => !(tokens[g.end + 1] && UNITS.has(tokens[g.end + 1].raw)));
    if (money.length !== 1 || money[0].value !== whole.amount) return null;
    const who = { customer: whole.customer, newName: whole.newName, candidates: whole.candidates };
    const tx = [
      Object.assign({ intent: 'payment', amount: whole.amount, items: whole.items, breakdown: null, cashForPurchase: true, flags: Object.assign({}, whole.flags, { cashForPurchase: true }) }, who),
      Object.assign({ intent: 'credit', amount: 0, items: [], breakdown: null, cashForPurchase: false, flags: Object.assign({}, whole.flags, { fullyPaidCash: true }) }, who)
    ];
    return Object.assign({}, whole, { intent: 'multi', transactions: tx, purchaseTotal: whole.amount, mismatch: null, sameCustomer: true, amount: null,
      flags: Object.assign({}, whole.flags, { multi: true }), confidence: Math.min(0.8, whole.confidence) });
  }

  function parse(text, opts) {
    opts = opts || {};
    const tokens = tokenize(text);
    const ra = remindAllOf(tokens, opts.customers);
    if (ra) {
      return { text: String(text || ''), intent: 'remind_all', min_due: ra.min_due, strict: ra.strict, customer: null, candidates: [], newName: null,
        amount: null, items: [], phone: null, phoneCheck: null, confidence: 0.9, isConfirm: false, isDeny: false, flags: {} };
    }
    // "Pinky ne nahi, Abdul bhai ne 500 diye": the first name was taken back; use the next one (card)
    const negAt = tokens.findIndex((t) => NEGATION.has(t.raw));
    if (negAt > 0 && negAt <= 4 && tokens[negAt + 1] && !tokens.slice(0, negAt).some((t) => numberValueOf(t) || isTxKeyword(t)) &&
        !isKeyword(tokens[negAt + 1].raw) && !numberValueOf(tokens[negAt + 1]) && numberGroups(tokens).some((g) => g.start > negAt + 1)) {
      const r = parse(tokens.slice(negAt + 1).map((t) => t.raw).join(' '), Object.assign({}, opts, { sourceText: opts.sourceText || text }));
      r.text = String(text); r.confidence = Math.min(r.confidence, 0.6);
      r.flags = Object.assign({}, r.flags, { corrected: true, caution: true });
      return r;
    }
    const fixed = applyCorrection(tokens);
    if (fixed) {
      const r = parse(fixed.map((t) => t.raw).join(' '), Object.assign({}, opts, { sourceText: opts.sourceText || text }));
      r.text = String(text); r.flags = Object.assign({}, r.flags, { corrected: true });
      return r;
    }
    const whole = parseOne(text, opts);
    const paidNow = payNowPurchase(tokens, whole);
    if (paidNow) return paidNow;
    if (['credit', 'payment'].includes(whole.intent)) {
      const list = listEntries(tokens, whole, opts.customers || []);
      if (list) return list;
      // "Verma ji aur Chintu dono ko 100": could not split it safely, so never auto-save one name only;
      // "500 udhaar, sorry Pinky ka": a correction word we could not apply
      if (tokens.some((t) => BOTH.has(t.raw) || CORRECTION.has(t.raw))) {
        whole.confidence = Math.min(whole.confidence, 0.6); whole.flags.caution = true;
      }
    }
    const kwCount = tokens.filter(isTxKeyword).length;
    if (kwCount < 2 || !['credit', 'payment'].includes(whole.intent)) return whole;
    const clauseToks = splitClauses(tokens);
    const clauses = clauseToks.map((c) => c.map((t) => t.raw).join(' '));
    if (clauses.length < 2) return whole;
    const parts = clauses.map((c, i) => {
      const r = parseOne(c, Object.assign({}, opts, { sourceText: opts.sourceText || text, laterClause: i > 0, clause: true }));
      if (i > 0 && r.newName && !(r.newNameAtStart && r.newNameMarked)) { r.newName = null; r.flags = Object.assign({}, r.flags, { newCustomer: false }); }
      const ct = clauseToks[i];
      // "500 ka saman kharida": the price of today's goods, not a payment and not yet credit
      r.isPurchase = ct.some((t) => PURCHASE.has(t.raw) || PURCHASE_VERB.has(t.raw) || t.c === 'legaye' || ['liya', 'liye', 'li'].includes(t.c)) && !ct.some((t) => STRONG_CREDIT.includes(canonical(t.raw)) || (KW.payment.has(t.raw)));
      r.restIsCredit = r.intent === 'credit' && r.amount == null && ct.some((t) => t.c === 'baki' || REMAINDER.has(t.raw));   // "baaki udhaar", "rest on credit"
      if (r.isPurchase && r.amount != null) r.intent = 'credit';
      return r;
    });
    // a clause that names nobody belongs to the customer named before it ("Khushi ne cheeni kharidi | 200 diye | 300 udhaar")
    let lastNamed = null;
    for (const p of parts) {
      if (p.customer || p.newName || p.flags.ambiguous) lastNamed = p;
      else if (lastNamed) { p.customer = lastNamed.customer; p.newName = lastNamed.newName; p.candidates = lastNamed.candidates; p.flags = Object.assign({}, p.flags, { newCustomer: lastNamed.flags.newCustomer, ambiguous: lastNamed.flags.ambiguous, missingCustomer: false }); }
    }
    const purchase = parts.find((p) => p.isPurchase && p.amount != null);
    let tx = parts.filter((p) => ['credit', 'payment'].includes(p.intent) && (p.amount != null || p.flags.fullPayment) && p !== purchase);
    if (purchase) {
      // name lives in the purchase clause: hand it on
      const named = purchase.customer || purchase.newName;
      for (const p of tx) if (!(p.customer || p.newName || p.flags.ambiguous) && named) { p.customer = purchase.customer; p.newName = purchase.newName; p.candidates = purchase.candidates; p.flags = Object.assign({}, p.flags, { newCustomer: purchase.flags.newCustomer, ambiguous: purchase.flags.ambiguous }); }
      const T = purchase.amount;
      // "300 ka saman, 500 diye, 200 purane hisaab ke": the 200 explains the extra over the goods, it is not more money
      const isOld = (p) => clauseToks[parts.indexOf(p)].some((t) => OLD_DUES.has(t.raw));
      const plainPaid = tx.filter((p) => p.intent === 'payment' && !isOld(p)).reduce((a, p) => a + p.amount, 0);
      const explains = tx.filter((p) => p.intent === 'payment' && isOld(p) && Math.abs(plainPaid - T - p.amount) < 0.5);
      if (explains.length === 1) tx = tx.filter((p) => p !== explains[0]);
      // same thing inside one clause: "500 diye 200 purane hisaab ke" read as 500 + 200
      for (const p of tx) {
        if (p.intent === 'payment' && p.flags.summed && p.breakdown && p.breakdown.length === 2 && isOld(p) && Math.abs(p.breakdown[0] - T - p.breakdown[1]) < 0.5) {
          p.amount = p.breakdown[0]; p.breakdown = null; p.flags = Object.assign({}, p.flags, { summed: false });
        }
      }
      const P = tx.filter((p) => p.intent === 'payment').reduce((a, p) => a + p.amount, 0);
      const stated = tx.filter((p) => p.intent === 'credit');
      const base = { customer: purchase.customer, newName: purchase.newName, candidates: purchase.candidates, flags: purchase.flags, items: purchase.items, confidence: purchase.confidence };
      if (P > 0) {
        if (!stated.length) {
          // "500 ka saman, 200 diye" -> 300 udhaar; paid more than the goods -> the extra pays old dues
          if (T - P > 0) tx.push(Object.assign({}, base, { intent: 'credit', amount: Math.round((T - P) * 100) / 100, flags: Object.assign({}, base.flags, { implied: true }) }));
          else if (P - T > 0) {
            const pay = tx.find((p) => p.intent === 'payment'); pay.amount = Math.round((P - T) * 100) / 100; pay.flags = Object.assign({}, pay.flags, { extraOverPurchase: T });
            // the goods were paid in cash too: show that line (it never touches the khata)
            tx.unshift(Object.assign({}, base, { intent: 'payment', amount: T, cashForPurchase: true, flags: Object.assign({}, base.flags, { cashForPurchase: true }) }));
          }
        }
        for (const p of tx) if (p.intent === 'payment' && !(p.flags && p.flags.extraOverPurchase)) { p.cashForPurchase = true; p.flags = Object.assign({}, p.flags, { cashForPurchase: true }); }
        if (stated.length && Math.abs(T - P - stated.reduce((a, p) => a + p.amount, 0)) > 0.5) whole.flags.mismatch = { total: T, paid: P, credit: stated.reduce((a, p) => a + p.amount, 0) };
        if (!tx.some((p) => !p.cashForPurchase)) tx.push(Object.assign({}, base, { intent: 'credit', amount: 0, flags: Object.assign({}, base.flags, { fullyPaidCash: true }) }));
      } else if (!stated.length) {
        tx.push(Object.assign({}, base, { intent: 'credit', amount: T }));
      }
      if (!tx.some((p) => p.items && p.items.length) && purchase.items.length) { const c = tx.find((p) => p.intent === 'credit'); if (c) c.items = purchase.items; }
      whole.purchaseTotalStated = T;
    }
    // goods named anywhere in the sentence belong on the udhaar line
    const allItems = parts.reduce((a, p) => a.concat(p.items || []), []);
    const cr = tx.find((p) => p.intent === 'credit' && !(p.items && p.items.length));
    if (cr && allItems.length) cr.items = allItems;
    // "200 diye, baaki udhaar" with no total: the 200 is real, the rest is unknown. Show a card, never auto-save.
    if (!purchase && tx.length === 1 && parts.some((p) => p.restIsCredit) && tx[0].intent === 'payment') {
      return Object.assign(whole, { intent: 'payment', amount: tx[0].amount, confidence: Math.min(whole.confidence, 0.6), flags: Object.assign({}, whole.flags, { restUnknown: true, caution: true }) });
    }
    if (tx.length < 2 && !purchase) return whole;
    if (!tx.length) return whole;
    // a clause that names nobody belongs to the previous clause's customer
    let last = null;
    for (const p of tx) {
      const named = p.customer || p.newName || p.flags.ambiguous;
      if (named) last = { customer: p.customer, newName: p.newName, candidates: p.candidates, flags: p.flags };
      else if (last) { p.customer = last.customer; p.newName = last.newName; p.candidates = last.candidates; p.flags = Object.assign({}, p.flags, { newCustomer: last.flags.newCustomer, ambiguous: last.flags.ambiguous, missingCustomer: false }); }
    }
    const first = tx[0];
    const sameCustomer = tx.every((p) => (p.customer && first.customer && p.customer.id === first.customer.id) || (p.newName && p.newName === first.newName));
    // One purchase paid partly in cash: "cheeni khareedi, 200 diye aur 300 udhaar hue".
    // The cash was for today's goods, so it does not reduce old dues: only the udhaar enters the khata.
    const pays = tx.filter((p) => p.intent === 'payment'), credits = tx.filter((p) => p.intent === 'credit');
    const becameIdx = tokens.findIndex((tk, i) => (KW.credit.has(tk.raw) || tk.c === 'baki') && tokens.slice(i + 1, i + 3).some((n) => BECAME.has(n.raw)));
    const purchaseWord = tokens.some((tk) => PURCHASE.has(tk.raw));
    const remainderWord = tokens.some((tk) => REMAINDER.has(tk.raw));
    // "200 diye aur 200 udhaar" in one breath = today's goods: ₹200 cash + ₹200 on the khata.
    // Only words for old dues ("purana hisaab", "jama", "chukaya") or a later step ("uske baad", "phir")
    // make the payment count against what was already owed. The card lets the owner flip it either way.
    const separate = tokens.some((tk) => OLD_DUES.has(tk.raw) || SEQUENCE.has(tk.raw));
    if (!purchase && sameCustomer && pays.length === 1 && credits.length === 1 && (purchaseWord || becameIdx >= 0 || remainderWord || !separate)) {
      const assumed = !(purchaseWord || becameIdx >= 0 || remainderWord);
      pays[0].cashForPurchase = true;
      pays[0].flags = Object.assign({}, pays[0].flags, { cashForPurchase: true, assumedCash: assumed });
    }
    return Object.assign({}, whole, {
      intent: 'multi',
      transactions: tx.map((p) => ({ intent: p.intent, amount: p.amount, items: p.items, breakdown: p.breakdown, customer: p.customer, newName: p.newName, candidates: p.candidates, flags: p.flags, cashForPurchase: !!p.cashForPurchase })),
      purchaseTotal: whole.purchaseTotalStated || (tx.some((p) => p.cashForPurchase) ? tx.reduce((a, p) => a + (p.amount || 0), 0) : null),
      mismatch: whole.flags.mismatch || null,
      sameCustomer,
      customer: sameCustomer ? first.customer : null,
      newName: sameCustomer ? first.newName : null,
      candidates: first.candidates,
      amount: null,
      flags: Object.assign({}, whole.flags, { multi: true, newCustomer: tx.some((p) => p.flags.newCustomer), ambiguous: tx.some((p) => p.flags.ambiguous) }),
      confidence: Math.min(0.8, Math.min.apply(null, tx.map((p) => p.confidence)))   // always ask before saving two entries
    });
  }

  // ---------------------------------------------------------------------------
  // 8. App commands by voice: language, shop name, UPI ID, help, customer count
  //    Returns { cmd, ... } or null. Never fires on a sentence with an amount in it.
  // ---------------------------------------------------------------------------
  const LANG_WORDS = [
    ['hi', ['hindi', 'hindee', 'hindhi', 'hinglish', 'हिंदी', 'हिन्दी']],
    ['en', ['english', 'inglish', 'angrezi', 'angreji', 'angrezee', 'इंग्लिश', 'अंग्रेजी', 'अंग्रेज़ी']],
    ['mr', ['marathi', 'मराठी']],
    ['ta', ['tamil', 'தமிழ்', 'तमिल']],
    ['bn', ['bengali', 'bangla', 'bangali', 'বাংলা', 'बंगाली', 'बांग्ला']],
    ['gu', ['gujarati', 'gujrati', 'ગુજરાતી', 'गुजराती']]
  ];
  const LANG_CUES = makeSet(['mein', 'me', 'main', 'mai', 'bolo', 'boliye', 'bolna', 'baat', 'karo', 'kijiye', 'kar', 'language', 'bhasha', 'bhasa', 'switch', 'change', 'badlo', 'badal', 'badle', 'in', 'speak', 'talk', 'use', 'mode', 'chalao', 'chahiye', 'set', 'to']);
  function langOf(raw) {
    const w = String(raw).toLowerCase();
    for (const [code, words] of LANG_WORDS) if (words.some((x) => x === w || (!/[^\x00-\x7f]/.test(x) && x.length > 4 && similarity(w, x) >= 0.82))) return code;
    const c = canonical(w);
    for (const [code, words] of LANG_WORDS) if (words.some((x) => canonical(x) === c)) return code;
    return null;
  }
  const TRAIL_VERBS = /\s+(rakho|rakhiye|rakh do|rakhdo|karo|kar do|kardo|kijiye|hai|he|h|badlo|badal do|set karo|please|plz|रखो|रखिए|रख दो|करो|कर दो|है|बदलो|बदल दो)\s*[.।!]*$/i;
  // "sharma store at the rate okaxis" -> "sharmastore@okaxis"
  function normalizeUpi(text) {
    return String(text || '').replace(TRAIL_VERBS, '').replace(TRAIL_VERBS, '').toLowerCase()
      .replace(/\s*(at the rate of|at the rate|at sign|at|एट द रेट|एट द रेट ऑफ|एट|@)\s*/g, '@')
      .replace(/\s*(dot|डॉट)\s*/g, '.').replace(/[\s।]+/g, '').replace(/\.+$/, '');
  }
  const isUpi = (v) => /^[a-z0-9.\-_]{2,}@[a-z]{2,}$/.test(String(v || ''));
  function parseCommand(text) {
    const raw = String(text || '').trim();
    if (!raw) return null;
    const tokens = tokenize(raw);
    const words = raw.toLowerCase().split(/[\s,.;:!?।"'“”]+/).filter(Boolean);
    const hasAmount = numberGroups(tokens).some((g) => g.value >= 10);   // "do", "ek", "at" (aath) are not amounts here
    // language: "English mein baat karo", "switch to Hindi", "भाषा हिंदी करो"
    const langs = words.map(langOf).filter(Boolean);
    const cue = tokens.some((t) => LANG_CUES.has(t.raw)) || words.some((w) => ['भाषा', 'में', 'मे', 'बोलो', 'बात', 'करो', 'बदलो'].includes(w));
    // "Lakshmi amma ko Tamil mein reminder bhejo": the language is for the reminder, not the app
    const isReminder = tokens.some((t) => KW.reminder.has(t.raw) || MSG_WORDS.has(t.raw));
    if (langs.length && !hasAmount && !isReminder && (cue || words.length <= 2) && words.length <= 9) return { cmd: 'set_language', language: langs[langs.length - 1] };
    // shop name: "dukaan ka naam Sharma Store rakho", "change shop name to Sharma Store"
    let m = raw.match(/(?:dukaan|dukan|dukkan|दुकान|shop)\s*(?:ka|की|का|ki)?\s*(?:naam|name|नाम)\s*(?:hai|है|is|to|ko|को)?\s*(.+)$/i)
      || raw.match(/(?:change|set|rename)\s+(?:the\s+|my\s+)?shop(?:'s)?\s+name\s+(?:to|as)?\s*(.+)$/i);
    if (m) {
      let name = m[1].replace(TRAIL_VERBS, '').replace(TRAIL_VERBS, '').replace(/^(badal ?kar|badalkar|change ?to|to)\s+/i, '').trim().replace(/[.।!]+$/, '');
      if (name && name.length <= 60) return { cmd: 'set_shop_name', name: name.replace(/\b\w/g, (ch) => ch.toUpperCase()) };
    }
    // UPI ID: "UPI ID sharma store at the rate upi hai"
    // (needs the word "ID", and never fires on a payment: "Verma ji ne UPI se 500 bheje")
    const moneyWord = tokens.some((t) => KW.payment.has(t.raw) || KW.credit.has(t.raw)) || /\b(se|से|from|via|by)\b/i.test(raw.replace(/.*?(upi|यूपीआई)/i, ''));
    m = moneyWord ? null : raw.match(/(?:upi|यूपीआई)\s*(?:id|आईडी|i\s?d)\s*(?:hai|है|is|to|ko|को|badlo|change to|set to)?\s*(.+)$/i);
    if (m) {
      const v = normalizeUpi(m[1]);
      return { cmd: 'set_upi', upi: v, valid: isUpi(v) };
    }
    const toks = tokens.map((t) => t.c);
    const hasW = (...ws) => ws.some((w) => toks.includes(canonical(w)) || words.includes(w));
    // help
    if (!hasAmount && (hasW('madad', 'help', 'मदद', 'sahayata') || /kya kar sakte|kya kya kar|kaise (use|chalaye|chalau|istemal)|what can you do|how (do i|to) use/i.test(raw))) return { cmd: 'help' };
    // number of customers
    if (!hasAmount && hasW('kitne', 'kitane', 'how', 'कितने') && hasW('grahak', 'customer', 'customers', 'ग्राहक', 'log')) return { cmd: 'customer_count' };
    return null;
  }

  // "nahi, 430" / "Sharma nahi Verma" while a card is open
  function parseCorrection(text, customers) {
    const tokens = tokenize(text);
    const denyIdx = tokens.findIndex((t) => DENY.has(t.raw));
    if (denyIdx < 0) return null;
    const groups = numberGroups(tokens).filter((g) => g.start > denyIdx || denyIdx === 0);
    const out = {};
    if (groups.length) out.amount = groups[groups.length - 1].value;
    const after = tokens.slice(denyIdx + 1).filter((t) => !numberValueOf(t) && !isKeyword(t.raw) && !PARTICLES.has(t.raw) && !HONORIFICS.has(t.raw) && !CONFIRM.has(t.raw) && !DENY.has(t.raw)).map((t) => t.raw);
    if (after.length && !out.amount) {
      const m = matchCustomer(after.slice(0, 3), customers || []);
      if (m.best) out.customer = { id: m.best.customer.id, name: m.best.customer.display_name || m.best.customer.english_name };
      else if (m.ambiguous) out.candidates = m.candidates.map((s) => ({ id: s.customer.id, name: s.customer.display_name || s.customer.english_name }));
      else out.newName = titleCase(after.slice(0, 3));
    }
    return Object.keys(out).length ? out : { cancel: true };
  }

  // the owner picks between candidates by saying a name or "pehla/doosra"
  function pickCandidate(text, candidates) {
    const tokens = tokenize(text);
    const fresh = candidates.find((c) => c.isNew);
    if (fresh && tokens.some((t) => ['naya', 'nai', 'new', 'alag', 'dusra', 'doosra'].includes(t.c))) return fresh;
    if (tokens.some((t) => FIRST_HALF.has(t.raw))) return candidates[0] || null;
    if (tokens.some((t) => SECOND_HALF.has(t.raw))) return candidates[1] || null;
    let best = null, bestScore = 0;
    const words = tokens.filter((t) => !HONORIFICS.has(t.raw) && !PARTICLES.has(t.raw)).map((t) => t.raw);
    for (const c of candidates) {
      // best single word wins: "Rakesh wale" -> "Rakesh"
      let s = 0;
      for (const w of words) s = Math.max(s, scoreCustomer([w], { english_name: c.name, display_name: c.name }));
      if (s > bestScore) { bestScore = s; best = c; }
    }
    return bestScore >= 0.75 ? best : null;
  }

  // ---------------------------------------------------------------------------
  // 9. Checking an AI read (ADR 002 §4.4–4.5)
  // The AI reads the sentence first when keys are on; this decides whether its read may be used.
  // Every rupee must trace back to what was spoken, every person must be a known customer or a
  // name that was clearly heard, and the rules' "not an entry" verdict always wins (invariants 2, 4).
  // ---------------------------------------------------------------------------
  const AI_INTENTS = new Set(['entries', 'balance_query', 'today_total', 'top_dues', 'reminder', 'add_phone', 'undo', 'summary',
    'set_language', 'set_shop_name', 'help', 'question', 'stock', 'unknown']);
  const AI_TYPES = new Set(['credit', 'payment', 'cash_for_goods']);
  const PRONOUNS = new Set(['usne', 'unhone', 'unhon', 'usko', 'unko', 'uska', 'unka', 'uski', 'unki', 'uske', 'unke', 'woh', 'wo', 'vo', 'vah', 've',
    'isne', 'inhone', 'iska', 'inka', 'jisne', 'jiske', 'jinhone', 'he', 'she', 'him', 'her', 'his', 'they', 'them', 'their'].map(canonical));
  const GENERIC_GOODS = /^(goods|items?|saman|samaan|stuff|groceries|things|sauda|माल|सामान)$/i;
  const cents = (v) => Math.round(Number(v) * 100);

  // Amounts the sentence allows: each spoken number, any two added or subtracted, half of one.
  function allowedAmounts(text) {
    const spoken = numberGroups(tokenize(text)).map((g) => g.value).filter((v) => v > 0);
    const allowed = new Set(spoken.map(cents)), pairSums = new Set(spoken.map(cents)), literal = new Set(spoken.map(cents));
    spoken.forEach((a, i) => spoken.forEach((b, j) => {
      if (i === j) return;
      if (a > b) allowed.add(cents(a - b));
      if (i < j) { allowed.add(cents(a + b)); pairSums.add(cents(a + b)); }
    }));
    for (const a of spoken) allowed.add(cents(a / 2));               // "aadha diya": half of a spoken amount
    return { spoken, allowed, pairSums, literal };
  }

  // accents: b/v and s/sh swap in speech ("Barma" = Verma, "Sarma" = Sharma); "Bermaji" has ji glued on
  function accentFold(w) {
    let c = canonical(w);
    if (c.length > 4) c = c.replace(/(ji|jee|je)$/, '');
    return c.replace(/b/g, 'v').replace(/sh/g, 's').replace(/h/g, '');
  }
  function nameSimilarity(a, b) {
    const fa = accentFold(a), fb = accentFold(b);
    if (!fa || !fb) return similarity(a, b);
    // same consonants once b/v and s/sh are folded ("Barma" ~ "Verma"): as strong as a spelling variant
    const ka = fa[0] + fa.slice(1).replace(/[aeiouy]/g, ''), kb = fb[0] + fb.slice(1).replace(/[aeiouy]/g, '');
    const folded = ka.length >= 3 && ka === kb ? 0.9 : (1 - lev(fa, fb) / Math.max(fa.length, fb.length)) * 0.97;
    return Math.max(similarity(a, b), folded);
  }
  function nameWords(s) { return wordsOf(String(s || '')).filter((w) => !HONORIFICS.has(w)); }
  // was every (non-honorific) word of this name actually in the transcript?
  function heardName(name, toks) {
    const ws = nameWords(name);
    return ws.length > 0 && ws.every((w) => toks.some((t) => nameSimilarity(w, t.raw) >= 0.72));
  }
  // how well a heard name fits one customer (any of its names / aliases)
  function nameFit(name, customer) {
    const ws = nameWords(name);
    if (!ws.length || !customer) return 0;
    let best = scoreCustomer(ws, customer);
    for (const ns of nameStrings(customer)) {
      const nw = wordsOf(ns).filter((w) => !HONORIFICS.has(w));
      if (!nw.length) continue;
      const avg = ws.reduce((a, sw) => a + Math.max(...nw.map((x) => nameSimilarity(sw, x))), 0) / ws.length;
      best = Math.max(best, avg, nameSimilarity(ws.join(''), nw.join('')));
    }
    return Math.min(1, best);
  }
  // a phrase ("paanch so") appears word for word in the transcript (spelling-tolerant)
  function saidInText(phrase, toks) {
    const p = tokenize(phrase).map((t) => t.c).filter(Boolean);
    if (!p.length) return false;
    for (let i = 0; i + p.length <= toks.length; i++) {
      if (p.every((w, j) => toks[i + j].c === w || (w.length >= 3 && similarity(toks[i + j].c, w) >= 0.8))) return true;
    }
    return false;
  }
  const isPronoun = (s) => { const ws = String(s || '').trim().split(/\s+/).filter(Boolean); return ws.length > 0 && ws.length <= 2 && ws.every((w) => PRONOUNS.has(canonical(w)) || HONORIFICS.has(w)); };
  const custRef = (c, score) => ({ id: c.id, name: c.display_name, score: Math.round(score * 100) / 100 });

  // validateAiRead(ai, transcript, customers, opts)
  //   ai: AI read v2 (customer_ref / name_as_spoken / amount_spoken) or v1 (customer_name).
  //   opts: { rules: parse() result (computed if missing), previous: {id,name} of the open card
  //           for pronouns, items: [{id}] known stock items }
  // -> { ok, intent, tx: [...], reasons: [...], sure, unclear, caution, notEntry, offerEntry, raw }
  //   tx: { intent: 'credit'|'payment', amount, items, customer, newName, candidates, flags,
  //         cashForPurchase, literal, amountSpoken }
  //   sure = every person known (fit >= 0.9), every amount literally spoken, nothing unclear.
  //   ok:false always means "use the rules"; reasons say why (for misread collection).
  function validateAiRead(ai, transcript, customers, opts) {
    opts = opts || {};
    customers = Array.isArray(customers) ? customers : [];
    const text = String(transcript || '');
    const reasons = [];
    const out = { ok: false, intent: 'unknown', tx: [], reasons, sure: false, unclear: false, caution: false, notEntry: null, offerEntry: false, raw: ai || null };
    if (!ai || typeof ai !== 'object' || Array.isArray(ai)) { reasons.push('no_read'); return out; }
    out.intent = AI_INTENTS.has(ai.intent) ? ai.intent : 'unknown';
    out.unclear = ai.heard_unclear === true;
    const rules = opts.rules || parse(text, { customers });
    const rf = (rules && rules.flags) || {};
    out.caution = !!rf.caution;
    if (rules && rules.intent === 'remind_all') { reasons.push('command:remind_all'); return out; }
    if (out.intent !== 'entries') { out.ok = true; out.sure = !out.unclear; return out; }   // commands/questions: the caller decides

    const ents = (Array.isArray(ai.entries) ? ai.entries : []).filter((e) => e && typeof e === 'object');
    if (!ents.length) { reasons.push('no_entries'); return out; }
    const toks = tokenize(text);
    const A = allowedAmounts(text);
    const byId = new Map(customers.map((c) => [c.id, c]));
    const itemIds = new Set((opts.items || []).map((it) => it && it.id).filter(Boolean));
    const ruleTx = rules && rules.intent === 'multi' ? rules.transactions || [] : [rules || {}];
    const ruleWho = ruleTx.find((x) => x && (x.customer || x.newName || (x.candidates && x.candidates.length > 1))) || null;
    const prevCard = opts.previous && byId.get(opts.previous.id) ? opts.previous : null;
    let prev = null;

    // who an entry is about; null + a reason when the AI named somebody nobody said
    function resolveWho(e) {
      const v2 = Object.prototype.hasOwnProperty.call(e, 'customer_ref') || Object.prototype.hasOwnProperty.call(e, 'name_as_spoken');
      const ref = v2 ? e.customer_ref : null;
      const spokenName = String((v2 ? e.name_as_spoken : e.customer_name) || (v2 ? '' : ai.customer_name) || '').trim().slice(0, 80);
      if (ref != null && !byId.has(ref)) { reasons.push('unknown_ref:' + String(ref).slice(0, 20)); return null; }
      if (!spokenName || isPronoun(spokenName)) {
        if (ref != null) {
          const c = byId.get(ref);
          // name left out but the person is clear: from an earlier entry, the open card, or heard in the sentence
          if (prev && prev.customer && prev.customer.id === ref) return prev;
          if (prevCard && prevCard.id === ref) return { customer: custRef(c, 1), newName: null, candidates: [], flags: {}, fit: 1 };
          const heard = nameStrings(c).some((ns) => heardName(ns, toks));
          if (heard) return { customer: custRef(c, 0.9), newName: null, candidates: [], flags: {}, fit: 0.9 };
          reasons.push('name_not_heard:' + ref); return null;
        }
        if (prev) return prev;
        if (prevCard) return { customer: custRef(byId.get(prevCard.id), 1), newName: null, candidates: [], flags: {}, fit: 1 };
        if (ruleWho) return { customer: ruleWho.customer || null, newName: ruleWho.newName || null, candidates: ruleWho.candidates || [],
          flags: { newCustomer: !!(ruleWho.flags && ruleWho.flags.newCustomer), ambiguous: !!(ruleWho.flags && ruleWho.flags.ambiguous) }, fit: ruleWho.customer ? ruleWho.customer.score || 0.86 : 0 };
        reasons.push('no_customer'); return null;
      }
      if (!heardName(spokenName, toks)) { reasons.push('name_not_heard:' + spokenName.slice(0, 30)); return null; }
      if (ref != null) {
        const c = byId.get(ref), fit = nameFit(spokenName, c);
        if (fit < 0.6) { reasons.push('ref_mismatch:' + ref); return null; }
        // another customer fits the heard name clearly better: ask, do not guess
        const rival = customers.filter((x) => x.id !== ref).map((x) => ({ c: x, s: nameFit(spokenName, x) })).sort((a, b) => b.s - a.s)[0];
        if (rival && rival.s >= 0.86 && rival.s > fit + 0.05) {
          return { customer: null, newName: null, candidates: [{ id: c.id, name: c.display_name }, { id: rival.c.id, name: rival.c.display_name }], flags: { ambiguous: true }, fit: 0 };
        }
        return { customer: custRef(c, fit), newName: null, candidates: [], flags: {}, fit };
      }
      const cands = (Array.isArray(e.customer_candidates) ? e.customer_candidates : []).filter((id) => byId.has(id));
      if (cands.length >= 2) {
        return { customer: null, newName: null, candidates: cands.slice(0, 3).map((id) => ({ id, name: byId.get(id).display_name })), flags: { ambiguous: true }, fit: 0 };
      }
      const m = matchCustomer(nameWords(spokenName), customers);
      if (m.best) return { customer: custRef(m.best.customer, m.best.score), newName: null, candidates: [], flags: {}, fit: m.best.score };
      if (m.ambiguous) return { customer: null, newName: null, candidates: m.candidates.map((x) => ({ id: x.customer.id, name: x.customer.display_name })), flags: { ambiguous: true }, fit: 0 };
      return { customer: null, newName: spokenName.replace(/\s+/g, ' '), candidates: [], flags: { newCustomer: true }, fit: 0 };
    }

    const tx = [];
    for (const e of ents) {
      if (!AI_TYPES.has(e.type)) { reasons.push('bad_type:' + String(e.type).slice(0, 20)); return out; }
      const amount = Number(e.amount);
      if (!isFinite(amount) || amount <= 0) { reasons.push('bad_amount'); return out; }
      if (!A.allowed.has(cents(amount))) { reasons.push('amount_not_spoken:' + amount); return out; }
      const who = resolveWho(e);
      if (!who) return out;
      if (!who.customer && !who.newName && !(who.candidates && who.candidates.length)) { reasons.push('no_customer'); return out; }
      prev = who;
      // literal: one spoken number, and (v2) the words the AI says it heard are really there and say this amount
      let literal = A.literal.has(cents(amount));
      const hasSpokenField = Object.prototype.hasOwnProperty.call(e, 'amount_spoken');
      if (hasSpokenField) {
        const as = String(e.amount_spoken || '').slice(0, 60);
        literal = literal && !!as && saidInText(as, toks) && numberGroups(tokenize(as)).some((g) => cents(g.value) === cents(amount));
      }
      const items = (Array.isArray(e.items) ? e.items : []).filter((it) => it && typeof it === 'object').map((it) => {
        const name = String(it.name_as_spoken || it.name || '').trim().slice(0, 40);
        const ref = it.item_ref != null && itemIds.has(it.item_ref) ? it.item_ref : null;   // unknown refs dropped, never block money
        const qty = it.qty != null && it.qty !== '' && isFinite(Number(it.qty)) && Number(it.qty) > 0 ? Number(it.qty) : null;
        return { qty, unit: it.unit ? String(it.unit).slice(0, 12) : '', name, item_ref: ref };
      }).filter((it) => it.name && !GENERIC_GOODS.test(it.name));
      tx.push({ intent: e.type === 'credit' ? 'credit' : 'payment', amount, items, breakdown: null,
        customer: who.customer, newName: who.newName, candidates: who.candidates || [],
        flags: Object.assign({}, who.flags, e.type === 'cash_for_goods' ? { cashForPurchase: true } : {}),
        cashForPurchase: e.type === 'cash_for_goods', literal, amountSpoken: hasSpokenField ? e.amount_spoken || null : undefined, fit: who.fit });
    }
    const whoKey = (x) => (x.customer ? x.customer.id : x.newName ? 'new:' + canonical(x.newName) : 'amb:' + x.candidates.map((c) => c.id).join('|'));
    // goods bought in this sentence: the total (cash + rest on credit) must itself have been said
    const buyers = new Set(tx.filter((x) => x.cashForPurchase).map(whoKey));
    for (const k of buyers) {
      const total = tx.filter((x) => whoKey(x) === k && (x.cashForPurchase || x.intent === 'credit')).reduce((a, x) => a + x.amount, 0);
      if (!A.pairSums.has(cents(total))) { reasons.push('total_not_spoken:' + total); return out; }
      // the unpaid rest of a said purchase is "spoken" (total minus paid)
      for (const x of tx) if (whoKey(x) === k && x.intent === 'credit' && !x.literal && A.allowed.has(cents(x.amount))) x.literal = true;
    }
    // the rules heard a no / promise / question: never an entry, but the card may offer "Entry banaun?"
    if (rf.notEntry && !['credit', 'payment', 'multi'].includes(rules.intent)) {
      out.notEntry = rf.notEntry; out.offerEntry = true; reasons.push('not_entry:' + rf.notEntry);
      return out;
    }
    out.ok = true;
    out.tx = tx;
    out.sure = !out.unclear && !out.caution && tx.every((x) => x.literal && x.customer && x.fit >= 0.9 && !x.flags.newCustomer && !x.flags.ambiguous);
    return out;
  }

  // A validated read in the shape the cards use (one entry, or 'multi'). Never auto-saves by itself:
  // confidence stays below 0.85 so a person always taps.
  function aiReadToResult(v, rules) {
    rules = rules || {};
    if (!v || !v.ok || !v.tx.length) return null;
    const tx = v.tx.map((x) => { const y = Object.assign({}, x, { flags: Object.assign({}, x.flags) }); delete y.fit; return y; });
    if (tx.every((x) => x.cashForPurchase)) tx.push(Object.assign({}, tx[0], { intent: 'credit', amount: 0, items: [], cashForPurchase: false, literal: true, flags: Object.assign({}, tx[0].flags, { cashForPurchase: false, fullyPaidCash: true }) }));
    const conf = v.sure ? 0.8 : 0.6;
    const base = { breakdown: null, mismatch: null, transactions: undefined, purchaseTotal: null, notEntry: undefined, aiSure: v.sure };
    const flagsBase = Object.assign({}, v.unclear ? { heardUnclear: true } : {}, v.caution ? { caution: true } : {});
    if (tx.length === 1) return Object.assign({}, rules, base, tx[0], { flags: Object.assign({}, tx[0].flags, flagsBase), confidence: conf });
    const first = tx[0];
    const sameCustomer = tx.every((x) => (x.customer && first.customer && x.customer.id === first.customer.id) || (x.newName && x.newName === first.newName));
    return Object.assign({}, rules, base, {
      intent: 'multi', transactions: tx, sameCustomer,
      purchaseTotal: tx.some((x) => x.cashForPurchase) ? tx.reduce((a, x) => a + (x.amount || 0), 0) : null,
      customer: sameCustomer ? first.customer : null, newName: sameCustomer ? first.newName : null, candidates: first.candidates, amount: null,
      flags: Object.assign({ multi: true, newCustomer: tx.some((x) => x.flags.newCustomer), ambiguous: tx.some((x) => x.flags.ambiguous) }, flagsBase),
      confidence: Math.min(conf, 0.75)
    });
  }

  // what an answer would do to the khata, per person (used to compare rules vs AI)
  function ledgerEffect(r) {
    const out = {};
    if (!r) return out;
    const txs = r.intent === 'multi' ? r.transactions || [] : ['credit', 'payment'].includes(r.intent) ? [r] : [];
    for (const x of txs) {
      if (x.cashForPurchase || !x.amount) continue;
      const k = x.customer ? x.customer.id : x.newName ? 'new:' + canonical(x.newName) : 'amb:' + (x.candidates || []).map((c) => c.id).join('|');
      out[k] = (out[k] || 0) + (x.intent === 'payment' ? -x.amount : x.amount);
    }
    return out;
  }
  function sameEffect(a, b) {
    const ka = Object.keys(a).filter((k) => Math.abs(a[k]) > 0.01), kb = Object.keys(b).filter((k) => Math.abs(b[k]) > 0.01);
    return ka.length === kb.length && ka.every((k) => Math.abs(a[k] - (b[k] || 0)) < 0.5);
  }
  // the rules alone would save this without a tap
  function rulesWouldAutoSave(r) {
    const f = (r && r.flags) || {};
    return !!r && ['credit', 'payment'].includes(r.intent) && !!r.customer && r.amount != null && r.confidence >= 0.85 &&
      !f.ambiguous && !f.newCustomer && !f.caution && !f.notEntry;
  }
  const rulesConfident = (r) => !!r && ['credit', 'payment', 'multi'].includes(r.intent) && r.confidence >= 0.85 && !(r.flags && (r.flags.notEntry || r.flags.caution));

  // decideAi(rules, aiReads, transcript, customers, opts) — ADR 002 §4.4 decision policy.
  //   aiReads: 0, 1 or 2 raw AI reads (the second only after needSecondRead).
  //   opts.mode: 'ai_first' (one valid read beats unsure rules) | 'assist' (today: rules boss).
  // -> { result, pick: 'rules'|'ai', aiNote: null|'agree'|'ai'|'fixed'|'unsure'|'not_entry',
  //      autoSave, needSecondRead, offerEntry, reasons }
  // autoSave is only ever true for the rules' own confident, unambiguous single entry.
  function decideAi(rules, aiReads, transcript, customers, opts) {
    opts = opts || {};
    const mode = opts.mode === 'ai_first' || opts.mode === 'first' ? 'ai_first' : 'assist';
    const reads = (aiReads || []).filter((a) => a && typeof a === 'object');
    const vs = reads.map((a) => validateAiRead(a, transcript, customers, Object.assign({}, opts, { rules })));
    const reasons = [].concat(...vs.map((v) => v.reasons));
    const keep = (note, extra) => {
      const result = note ? Object.assign({}, rules, { aiNote: note }) : rules;
      return Object.assign({ result, pick: 'rules', aiNote: note || null, autoSave: rulesWouldAutoSave(result) && note !== 'unsure', needSecondRead: false, offerEntry: false, reasons }, extra);
    };
    const unsure = (extra) => {
      const result = Object.assign({}, rules, { aiNote: 'unsure', confidence: Math.min(rules.confidence || 0, 0.8) });
      return Object.assign({ result, pick: 'rules', aiNote: 'unsure', autoSave: false, needSecondRead: false, offerEntry: false, reasons }, extra);
    };
    const pickAi = (r, note) => ({ result: Object.assign(r, { aiNote: note, confidence: Math.min(r.confidence, 0.8) }), pick: 'ai', aiNote: note, autoSave: false, needSecondRead: false, offerEntry: false, reasons });
    if (!reads.length) return keep(null);
    // invariant 4: the rules' "no / promise / question / shop money" veto always wins
    if (rules.flags && rules.flags.notEntry && !['credit', 'payment', 'multi'].includes(rules.intent)) {
      return keep('not_entry', { autoSave: false, offerEntry: vs.some((v) => v.offerEntry) });
    }
    // shop questions and general questions the rules recognised are answered on the phone, never an entry
    if (['shop_query', 'question', 'remind_all'].includes(rules.intent)) return keep(null, { autoSave: false });
    const money = vs.filter((v) => v.ok && v.intent === 'entries' && v.tx.length);
    if (!money.length) {
      // a valid AI read says "not an entry" while the rules would save on their own: show the card instead
      if (rulesWouldAutoSave(rules) && vs.some((v) => v.ok && v.intent !== 'entries')) return unsure();
      // commands the rules missed (only when the rules found no entry at all)
      const a = reads[0], noEntry = rules.intent === 'unknown' || (['credit', 'payment'].includes(rules.intent) && rules.amount == null && !(rules.flags && rules.flags.fullPayment));
      if (noEntry && vs[0].ok) {
        if (a.intent === 'set_language' && /^(hi|en|mr|ta|bn|gu)$/.test(a.language || '')) return pickAi(Object.assign({}, rules, { intent: 'command', command: { cmd: 'set_language', language: a.language } }), 'ai');
        if (a.intent === 'set_shop_name' && a.shop_name) return pickAi(Object.assign({}, rules, { intent: 'command', command: { cmd: 'set_shop_name', name: String(a.shop_name).slice(0, 60) } }), 'ai');
        if (a.intent === 'help') return pickAi(Object.assign({}, rules, { intent: 'command', command: { cmd: 'help' } }), 'ai');
        if (a.intent === 'question') return pickAi(Object.assign({}, rules, { intent: 'question' }), 'ai');
      }
      return keep(null);
    }
    const results = money.map((v) => ({ v, r: aiReadToResult(v, rules) }));
    const ruleFx = ledgerEffect(rules);
    if (Object.keys(ruleFx).length && results.some((x) => sameEffect(ruleFx, ledgerEffect(x.r)))) {
      // agreeing is not enough when the AI itself says it barely heard the sentence
      const unclear = vs.some((v) => v.unclear);
      const out = keep('agree', unclear ? { autoSave: false } : {});
      if (unclear) out.result.confidence = Math.min(out.result.confidence || 0, 0.8);
      return out;
    }
    if (results.length >= 2 && sameEffect(ledgerEffect(results[0].r), ledgerEffect(results[1].r))) return pickAi(results[0].r, 'fixed');
    // AI-first: one valid read beats rules that are unsure, lost or wrong-shaped (still a card, one tap)
    if (mode === 'ai_first' && !rulesConfident(rules)) {
      const best = results.find((x) => x.v.sure) || results[0];
      return pickAi(best.r, best.v.sure && !best.v.unclear ? 'ai' : 'unsure');
    }
    // confident rules disagree with the AI: a second read may break the tie; until then never auto-save
    return unsure({ needSecondRead: reads.length < 2 });
  }

  return {
    validateAiRead, aiReadToResult, decideAi, allowedAmounts, ledgerEffect, sameEffect, nameSimilarity,
    parse, parseCorrection, pickCandidate, extractPhoneDigits, validatePhone, parseHalfCorrection,
    speakDigits, transliterate, canonical, skeleton, similarity, numberGroups, tokenize, matchCustomer, parseCommand, normalizeUpi, isUpi,
    isConfirm: (t) => parse(t).isConfirm, isDeny: (t) => parse(t).isDeny
  };
});
