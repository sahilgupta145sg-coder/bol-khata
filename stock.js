// Bol-Khata stock (ADR docs/decisions/003-stock.md). Zero dependencies.
// Stock is optional and lives in its OWN document per khata (DATA_DIR/stock/<id>.json or the
// Supabase table khata_stock). Stock reads the ledger; nothing here ever writes the ledger.
// On-hand quantity is computed from movements at read time and never stored (like balances).
//
// Sections: 1 units · 2 item names · 3 computation (on hand, alerts, reorder) · 4 insights (Plus)
//           5 import (CSV / text lines / photo via Sarvam Document AI) · 6 store · 7 routes
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Parser = require('./public/parser.js');
const { StorageError, checkId } = require('./storage.js');

const IST_MS = 330 * 60000;
const DAY_MS = 86400000;
const dayKey = (t) => new Date((typeof t === 'number' ? t : Date.parse(t)) + IST_MS).toISOString().slice(0, 10);
const canon = (s) => Parser.canonical(String(s || ''));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const PHOTO_COST_INR = 1.5;   // one page through Sarvam Document Intelligence, on the high side
const khataTag = (k) => (k ? crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 8) : '-');
const LIMITS = { items: 300, movements: 20000, batch: 200, names: 10, nameLen: 40, csvBytes: 200 * 1024, photoBytes: 4 * 1024 * 1024, csvRows: 500, maxQty: 1e6, maxBase: 1e9 };

// ---------------------------------------------------------------------------------------------
// 1. Units (ADR §5.2). Base units: g (weight), ml (volume), pc (count).
// ---------------------------------------------------------------------------------------------
const KINDS = ['weight', 'volume', 'count'];
const DISPLAY_UNITS = { weight: ['kg', 'g'], volume: ['l', 'ml'], count: ['pc', 'packet'] };
const UNIT_TABLE = [
  ['kg', 'weight', 1000, ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilo gram', 'किलो', 'किग्रा', 'किलोग्राम']],
  ['g', 'weight', 1, ['g', 'gm', 'gms', 'gram', 'grams', 'gramme', 'ग्राम']],
  ['pao', 'weight', 250, ['pao', 'paav', 'pav', 'paw', 'pau', 'पाव']],
  ['quintal', 'weight', 100000, ['quintal', 'kuintal', 'क्विंटल']],
  ['l', 'volume', 1000, ['l', 'lt', 'ltr', 'litre', 'liter', 'litres', 'liters', 'लीटर', 'लिटर']],
  ['ml', 'volume', 1, ['ml', 'mili', 'milli', 'millilitre', 'milliliter', 'मिली', 'एमएल']],
  ['pc', 'count', 1, ['pc', 'pcs', 'piece', 'pieces', 'nag', 'नग', 'पीस']],
  ['dozen', 'count', 12, ['dozen', 'darjan', 'dajan', 'दर्जन']]
];
// pack words: size is per item (asked once, then remembered)
const PACK_TABLE = [
  ['packet', ['packet', 'packets', 'pkt', 'pkts', 'paket', 'pouch', 'पैकेट', 'पेकेट', 'पाउच']],
  ['dabba', ['dabba', 'dibba', 'box', 'tin', 'डब्बा', 'डिब्बा']],
  ['bottle', ['bottle', 'botal', 'बोतल']],
  ['bori', ['bori', 'bora', 'sack', 'बोरी', 'बोरा']],
  ['peti', ['peti', 'case', 'crate', 'पेटी']],
  ['carton', ['carton', 'cartoon', 'कार्टन']]
];
const SMALL_PACKS = ['packet', 'dabba', 'bottle'];   // one of these = one piece for a count item
const UNIT_INDEX = new Map();
for (const [unit, kind, factor, words] of UNIT_TABLE) for (const w of words) { UNIT_INDEX.set(w, { unit, kind, factor }); UNIT_INDEX.set(canon(w), { unit, kind, factor }); }
for (const [pack, words] of PACK_TABLE) for (const w of words) { UNIT_INDEX.set(w, { pack }); UNIT_INDEX.set(canon(w), { pack }); }

function lookupUnit(spoken) {
  if (typeof spoken !== 'string') return null;
  const s = spoken.trim().toLowerCase().slice(0, 20);
  if (!s) return null;
  return UNIT_INDEX.get(s) || UNIT_INDEX.get(canon(s)) || null;
}

// qty in a spoken unit -> integer base units for this item. Never guesses a pack size.
function toBase(qty, unit, item) {
  if (typeof qty !== 'number' || !isFinite(qty) || qty < 0 || qty > LIMITS.maxQty) return { error: 'bad_qty' };
  const u = lookupUnit(unit == null || unit === '' ? (item.display_unit || '') : unit);
  if (!u) return { error: 'bad_unit' };
  let factor;
  if (u.pack) {
    const packs = item.packs || {};
    if (packs[u.pack]) factor = packs[u.pack];
    else if (SMALL_PACKS.includes(u.pack) && item.pack_base) factor = item.pack_base;
    else if (SMALL_PACKS.includes(u.pack) && item.unit_kind === 'count') factor = 1;
    else return { error: 'pack_size_needed', pack: u.pack };
  } else {
    if (u.kind !== item.unit_kind) return { error: 'unit_mismatch' };
    factor = u.factor;
  }
  const base = Math.round(qty * factor);
  if (base > LIMITS.maxBase) return { error: 'bad_qty' };
  return { base, unit: u.unit || u.pack };
}

const fmt = (n) => String(Math.round(n * 100) / 100);
const UNIT_WORDS = { en: { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pc: 'pc', packet: 'packet' }, hi: { kg: 'kilo', g: 'gram', l: 'litre', ml: 'ml', pc: 'piece', packet: 'packet' } };
// "3 kg" / "3 kilo". Small weights/volumes show in g/ml; never a negative number on screen.
function displayQty(base, item, lang = 'en') {
  const W = UNIT_WORDS[lang] || UNIT_WORDS.en;
  const b = Math.max(0, Number(base) || 0);
  if (item.unit_kind === 'weight') return item.display_unit === 'g' || b < 1000 ? `${fmt(b)} ${W.g}` : `${fmt(b / 1000)} ${W.kg}`;
  if (item.unit_kind === 'volume') return item.display_unit === 'ml' || b < 1000 ? `${fmt(b)} ${W.ml}` : `${fmt(b / 1000)} ${W.l}`;
  if (item.display_unit === 'packet' && item.pack_base > 1) return `${fmt(b / item.pack_base)} ${W.packet}`;
  return `${fmt(b)} ${item.display_unit === 'packet' ? W.packet : W.pc}`;
}
// the rounding step for order quantities: a whole pack, else a whole display unit
function stepOf(item) {
  if (item.pack_base > 0) return item.pack_base;
  if (item.unit_kind === 'count') return 1;
  return item.display_unit === 'g' || item.display_unit === 'ml' ? 100 : 1000;
}
const roundUp = (base, step) => Math.ceil(base / step) * step;

// ---------------------------------------------------------------------------------------------
// 2. Item names (ADR §5.3): common kirana items with their Hindi / Hinglish / English words.
// The shop's own words live on the item (names[]); a group links an item to these synonyms.
// voice-nlu-engineer may later move this list to public/items.js and extend it to ~120 items.
// ---------------------------------------------------------------------------------------------
const ITEM_GROUPS = {
  cheeni: ['cheeni', 'chini', 'shakkar', 'shakar', 'sugar', 'चीनी', 'शक्कर'],
  pyaaz: ['pyaaz', 'pyaz', 'pyaj', 'kanda', 'onion', 'प्याज', 'प्याज़', 'कांदा'],
  aloo: ['aloo', 'alu', 'batata', 'potato', 'आलू', 'बटाटा'],
  tamatar: ['tamatar', 'tomato', 'टमाटर'],
  lahsun: ['lahsun', 'lehsun', 'garlic', 'लहसुन'],
  adrak: ['adrak', 'ginger', 'अदरक'],
  tel: ['tel', 'oil', 'refined', 'refined oil', 'तेल', 'रिफाइंड'],
  sarson_tel: ['sarson tel', 'sarson ka tel', 'sarso tel', 'mustard oil', 'सरसों तेल', 'सरसों का तेल'],
  atta: ['atta', 'aata', 'gehun atta', 'flour', 'आटा'],
  maida: ['maida', 'मैदा'],
  besan: ['besan', 'gram flour', 'बेसन'],
  suji: ['suji', 'sooji', 'rava', 'rawa', 'semolina', 'सूजी', 'रवा'],
  chawal: ['chawal', 'chaval', 'rice', 'चावल'],
  toor_dal: ['toor dal', 'tur dal', 'toor', 'arhar', 'arhar dal', 'तुअर', 'तूर दाल', 'अरहर', 'अरहर दाल'],
  moong_dal: ['moong', 'moong dal', 'मूंग', 'मूंग दाल'],
  chana_dal: ['chana dal', 'चना दाल'],
  masoor: ['masoor', 'masur', 'masoor dal', 'मसूर'],
  urad: ['urad', 'urad dal', 'उड़द'],
  chana: ['chana', 'chane', 'kabuli chana', 'चना'],
  rajma: ['rajma', 'राजमा'],
  poha: ['poha', 'पोहा'],
  sabudana: ['sabudana', 'साबूदाना'],
  namak: ['namak', 'salt', 'नमक'],
  haldi: ['haldi', 'turmeric', 'हल्दी'],
  mirch: ['mirch', 'mirchi', 'lal mirch', 'chilli', 'मिर्च', 'लाल मिर्च'],
  dhaniya: ['dhaniya', 'coriander', 'धनिया'],
  jeera: ['jeera', 'zeera', 'cumin', 'जीरा'],
  chai: ['chai patti', 'chaipatti', 'patti', 'tea', 'chai', 'चाय पत्ती', 'चायपत्ती', 'चाय'],
  doodh: ['doodh', 'dudh', 'milk', 'दूध'],
  dahi: ['dahi', 'curd', 'दही'],
  paneer: ['paneer', 'पनीर'],
  ghee: ['ghee', 'ghi', 'घी'],
  makhan: ['makhan', 'butter', 'मक्खन'],
  anda: ['anda', 'ande', 'egg', 'eggs', 'अंडा', 'अंडे'],
  bread: ['bread', 'double roti', 'ब्रेड'],
  biscuit: ['biscuit', 'biskut', 'बिस्कुट'],
  parle_g: ['parle g', 'parle', 'पारले'],
  maggi: ['maggi', 'noodles', 'मैगी'],
  sabun: ['sabun', 'saabun', 'soap', 'साबुन'],
  surf: ['surf', 'detergent', 'washing powder', 'सर्फ'],
  gud: ['gud', 'gur', 'jaggery', 'गुड़', 'गुड'],
  til: ['til', 'sesame', 'तिल'],
  mungfali: ['mungfali', 'moongfali', 'peanut', 'मूंगफली'],
  sewai: ['sewai', 'seviyan', 'vermicelli', 'सेवई'],
  kaju: ['kaju', 'cashew', 'काजू'],
  badam: ['badam', 'almond', 'बादाम'],
  kishmish: ['kishmish', 'raisin', 'किशमिश'],
  cake: ['cake', 'केक'],
  cold_drink: ['cold drink', 'coke', 'pepsi', 'कोल्ड ड्रिंक'],
  namkeen: ['namkeen', 'bhujia', 'नमकीन', 'भुजिया'],
  machis: ['machis', 'matchbox', 'माचिस'],
  agarbatti: ['agarbatti', 'अगरबत्ती']
};
const GROUP_INDEX = new Map();
for (const [g, words] of Object.entries(ITEM_GROUPS)) for (const w of words) if (!GROUP_INDEX.has(canon(w))) GROUP_INDEX.set(canon(w), g);
const groupOf = (text) => GROUP_INDEX.get(canon(text)) || null;

function itemKeys(item) {
  const keys = new Set([item.name].concat(item.names || []).map(canon).filter(Boolean));
  if (item.group && ITEM_GROUPS[item.group]) for (const w of ITEM_GROUPS[item.group]) keys.add(canon(w));
  return keys;
}
// The shop's item for a spoken/written name, or null (the card then asks "naya item?").
// exact word (own words or synonym group) -> 1; similar spelling >= 0.8 -> that score; else null.
function matchItem(text, items) {
  const c = canon(text);
  if (!c) return null;
  const live = (items || []).filter((i) => !i.archived);
  for (const it of live) if (itemKeys(it).has(c)) return { item: it, score: 1 };
  const g = groupOf(text);
  if (g) { const it = live.find((i) => i.group === g); if (it) return { item: it, score: 1 }; }
  let best = null;
  for (const it of live) {
    for (const k of itemKeys(it)) {
      if (k.length < 3 || c.length < 3) continue;
      const s = Parser.similarity(c, k);
      if (s >= 0.8 && (!best || s > best.score)) best = { item: it, score: Math.round(s * 100) / 100 };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// 3. Computation: on hand from movements (never stored), low-stock alerts, reorder list.
// ---------------------------------------------------------------------------------------------
const MOVE_KINDS = ['opening', 'stock_in', 'sale', 'cash_sale', 'recount', 'adjust'];
const activeEntryIds = (ledger) => new Set(((ledger && ledger.entries) || []).filter((e) => e && e.status !== 'deleted').map((e) => e.id));
const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

// A linked sale counts only while its ledger entry exists and is not deleted (ADR §4.2).
function countingMovements(doc, ledger) {
  const live = activeEntryIds(ledger);
  return (doc.movements || []).filter((m) => m.kind !== 'sale' || live.has(m.entry_id)).slice().sort(byTime);
}

function computeItems(doc, ledger) {
  const per = new Map();
  for (const it of doc.items) per.set(it.id, { on: 0, counted: false, last_in_at: null, last_in_base: null, last_sale_at: null, unknown: 0 });
  for (const m of countingMovements(doc, ledger)) {
    const p = per.get(m.item_id);
    if (!p) continue;
    if (m.kind === 'opening' || m.kind === 'recount') { p.on = m.qty_base; p.counted = true; }
    else if (m.kind === 'stock_in') { p.on += m.qty_base; p.last_in_at = m.at; p.last_in_base = m.qty_base; }
    else if (m.kind === 'sale' || m.kind === 'cash_sale') {
      p.last_sale_at = m.at;
      if (m.qty_base == null) p.unknown++; else p.on -= m.qty_base;
    } else if (m.kind === 'adjust') p.on += (m.adjust_sign === -1 ? -1 : 1) * m.qty_base;
  }
  return doc.items.filter((it) => !it.archived).map((it) => {
    const p = per.get(it.id);
    const low = it.min_base > 0 && p.on <= it.min_base;
    return Object.assign({}, it, {
      on_hand_base: p.on, on_hand_display: '≈ ' + displayQty(p.on, it, 'en'), on_hand_display_hi: '≈ ' + displayQty(p.on, it, 'hi'),
      low, needs_recount: p.on < 0, last_in_at: p.last_in_at, last_sale_at: p.last_sale_at, unknown_qty_sales: p.unknown,
      // how much came in last time ("chai patti kab aayi, kitni aayi")
      last_in_display: p.last_in_base == null ? null : displayQty(p.last_in_base, it, 'en')
    });
  });
}

// to order = 3 x threshold - on hand, rounded up to a pack / display unit (ADR §5.4)
function reorderList(items) {
  return items.filter((i) => i.low).map((i) => {
    const qty = roundUp(Math.max(i.min_base * 3 - Math.max(0, i.on_hand_base), stepOf(i)), stepOf(i));
    return { item_id: i.id, name: i.name, qty_base: qty, qty_display: displayQty(qty, i, 'en'), qty_display_hi: displayQty(qty, i, 'hi') };
  });
}
// WhatsApp text (wa.me ?text=). The app adds the link; the shop name is the only ledger field read.
function reorderText(list, shopName, lang) {
  if (!list.length) return '';
  const hi = lang === 'hi';
  const head = `*${shopName ? shopName + ' - ' : ''}${hi ? 'Mangwana hai' : 'To order'}*`;
  return [head].concat(list.map((r, n) => `${n + 1}. ${r.name} - ${hi ? r.qty_display_hi : r.qty_display}`)).join('\n');
}

function stockView(doc, ledger, plan) {
  if (!doc) return { enabled: false, paused: false, settings: { enabled: false }, items: [], alerts: [], unknown_qty_sales: 0, reorder: [], reorder_text: { hi: '', en: '' }, plan };
  const items = computeItems(doc, ledger);
  const reorder = reorderList(items);
  const shopName = ledger && ledger.shop && typeof ledger.shop.name === 'string' ? ledger.shop.name.slice(0, 80) : '';
  return {
    enabled: !!doc.settings.enabled, paused: !!doc.settings.paused_at, settings: publicSettings(doc.settings), items,
    alerts: items.filter((i) => i.low).map(alertOf),
    unknown_qty_sales: items.reduce((s, i) => s + i.unknown_qty_sales, 0),
    reorder, reorder_text: { hi: reorderText(reorder, shopName, 'hi'), en: reorderText(reorder, shopName, 'en') }, plan
  };
}
const alertOf = (i) => ({ item_id: i.id, name: i.name, on_hand_display: i.on_hand_display, on_hand_display_hi: i.on_hand_display_hi });
function publicSettings(s) {
  return { enabled: !!s.enabled, enabled_at: s.enabled_at || null, paused_at: s.paused_at || null, resumed_at: s.resumed_at || null, speak_alerts: s.speak_alerts !== false, distributor: s.distributor || null };
}

// ---------------------------------------------------------------------------------------------
// 4. Insights (Plus, ADR §5.6): plain arithmetic over movements; every number in a text is in `numbers`.
// ---------------------------------------------------------------------------------------------
// Static festival calendar (IST dates; lunar ones are approximate: verify each year).
const FESTIVALS = [
  { date: '2026-12-25', hi: 'Christmas', en: 'Christmas', groups: ['cake', 'maida', 'cheeni', 'makhan', 'anda'] },
  { date: '2026-12-31', hi: 'Naya saal', en: 'New Year', groups: ['cold_drink', 'namkeen', 'biscuit', 'cake'] },
  { date: '2027-01-13', hi: 'Lohri', en: 'Lohri', groups: ['til', 'gud', 'mungfali'] },
  { date: '2027-01-14', hi: 'Makar Sankranti / Pongal', en: 'Makar Sankranti / Pongal', groups: ['til', 'gud', 'chawal', 'moong_dal', 'ghee'] },
  { date: '2027-03-10', hi: 'Eid', en: 'Eid', groups: ['sewai', 'cheeni', 'doodh', 'kaju', 'badam', 'kishmish', 'ghee'] },
  { date: '2027-03-22', hi: 'Holi', en: 'Holi', groups: ['maida', 'cheeni', 'ghee', 'besan', 'tel', 'namkeen'] },
  { date: '2027-10-29', hi: 'Diwali', en: 'Diwali', groups: ['cheeni', 'ghee', 'maida', 'besan', 'tel', 'kaju', 'badam', 'kishmish'] }
];
const WINDOW_DAYS = 14, LEAD_DAYS = 2, COVER_DAYS = 7, DEAD_DAYS = 30, FESTIVAL_AHEAD = 14;

// days in the last 14 when stock was on and not paused (paused days do not count as "no sales")
function activeDays(settings, since, now) {
  const from = Math.max(now - WINDOW_DAYS * DAY_MS, since);
  let ms = Math.max(0, now - from);
  const pauses = (settings.pauses || []).concat(settings.paused_at ? [{ from: settings.paused_at, to: null }] : []);
  for (const p of pauses) {
    const a = Math.max(from, Date.parse(p.from)), b = Math.min(now, p.to ? Date.parse(p.to) : now);
    if (b > a) ms -= b - a;
  }
  return Math.max(1, ms / DAY_MS);
}

function computeInsights(doc, ledger, now = Date.now()) {
  if (!doc) return [];
  const items = computeItems(doc, ledger);
  const moves = countingMovements(doc, ledger);
  const since = now - WINDOW_DAYS * DAY_MS;
  const out = [];
  const facts = items.map((it) => {
    let sold = 0, lastSale = null;
    for (const m of moves) {
      if (m.item_id !== it.id || (m.kind !== 'sale' && m.kind !== 'cash_sale')) continue;
      const t = Date.parse(m.at);
      if (m.qty_base != null && t >= since && t <= now) sold += m.qty_base;
      if (!lastSale || t > lastSale) lastSale = t;
    }
    const days = activeDays(doc.settings, Date.parse(it.created_at) || since, now);
    return { it, sold, velocity: sold / days, lastSale };
  });

  // running out: days left < lead + cover -> order enough for that long, rounded up to a pack
  for (const f of facts) {
    if (f.velocity <= 0) continue;
    const on = Math.max(0, f.it.on_hand_base);
    const daysLeft = Math.floor(on / f.velocity);
    if (daysLeft >= LEAD_DAYS + COVER_DAYS) continue;
    const need = f.velocity * (LEAD_DAYS + COVER_DAYS) - on;
    if (need <= 0) continue;
    const order = roundUp(need, stepOf(f.it));
    const left = displayQty(on, f.it, 'en'), leftHi = displayQty(on, f.it, 'hi');
    out.push({
      type: 'reorder', item_id: f.it.id,
      text_hi: `${f.it.name} lagbhag ${daysLeft} din mein khatam ho sakti hai (≈ ${leftHi} bachi). ${displayQty(order, f.it, 'hi')} mangwa lein.`,
      text_en: `${f.it.name} may run out in about ${daysLeft} days (≈ ${left} left). Order ${displayQty(order, f.it, 'en')}.`,
      numbers: { days_left: daysLeft, on_hand_base: on, order_base: order, per_day_base: Math.round(f.velocity) }
    });
  }
  // fast and slow movers: top / bottom 20% by units per day (at least one each)
  const moving = facts.filter((f) => f.velocity > 0).sort((a, b) => b.velocity - a.velocity);
  const n = Math.max(1, Math.round(moving.length * 0.2));
  for (const f of moving.slice(0, n)) {
    const perDay = Math.round(f.velocity);
    out.push({ type: 'fast', item_id: f.it.id,
      text_hi: `Sabse tez bikne wala: ${f.it.name}, roz ≈ ${displayQty(perDay, f.it, 'hi')}.`,
      text_en: `Fast seller: ${f.it.name}, ≈ ${displayQty(perDay, f.it, 'en')} a day.`,
      numbers: { per_day_base: perDay, sold_14d_base: f.sold } });
  }
  if (moving.length > n) {
    for (const f of moving.slice(-n)) {
      if (f.it.on_hand_base <= 0) continue;
      const perDay = Math.round(f.velocity);
      out.push({ type: 'slow', item_id: f.it.id,
        text_hi: `${f.it.name} dheere bik rahi hai: roz ≈ ${displayQty(perDay, f.it, 'hi')}, ≈ ${displayQty(f.it.on_hand_base, f.it, 'hi')} rakha hai.`,
        text_en: `${f.it.name} sells slowly: ≈ ${displayQty(perDay, f.it, 'en')} a day, ≈ ${displayQty(f.it.on_hand_base, f.it, 'en')} in stock.`,
        numbers: { per_day_base: perDay, on_hand_base: f.it.on_hand_base } });
    }
  }
  // dead stock: something on the shelf and no sale for 30 days (counting from when it was added)
  for (const f of facts) {
    const ref = f.lastSale || Date.parse(f.it.created_at);
    if (f.it.on_hand_base <= 0 || !ref || now - ref < DEAD_DAYS * DAY_MS) continue;
    const days = Math.floor((now - ref) / DAY_MS);
    out.push({ type: 'dead', item_id: f.it.id,
      text_hi: `${f.it.name} ${days} din se nahi biki, ≈ ${displayQty(f.it.on_hand_base, f.it, 'hi')} pada hai.`,
      text_en: `${f.it.name} has not sold for ${days} days; ≈ ${displayQty(f.it.on_hand_base, f.it, 'en')} is sitting.`,
      numbers: { days_since_sale: days, on_hand_base: f.it.on_hand_base } });
  }
  // margin, per item, when both prices are known (prices are per display unit: kg, L, piece...)
  for (const f of facts) {
    const { buy_price: buy, sell_price: sell } = f.it;
    if (!(buy > 0 && sell > 0)) continue;
    const pct = Math.round(((sell - buy) / sell) * 100);
    out.push({ type: 'margin', item_id: f.it.id,
      text_hi: `${f.it.name} par munafa ${pct}% (kharid ₹${buy}, bikri ₹${sell}).`,
      text_en: `${f.it.name} margin ${pct}% (buy ₹${buy}, sell ₹${sell}).`,
      numbers: { margin_pct: pct, buy_price: buy, sell_price: sell } });
  }
  // festivals 0-14 days ahead: name the shop's own items in that festival's categories
  const today = dayKey(now);
  for (const fe of FESTIVALS) {
    const days = Math.round((Date.parse(fe.date) - Date.parse(today)) / DAY_MS);
    if (days < 0 || days > FESTIVAL_AHEAD) continue;
    const mine = items.filter((i) => fe.groups.includes(i.group)).map((i) => i.name);
    if (!mine.length) continue;
    out.push({ type: 'festival', item_id: null,
      text_hi: `${fe.hi} ${days} din mein hai: ${mine.join(', ')} ka stock dekh lein.`,
      text_en: `${fe.en} is in ${days} days: check stock of ${mine.join(', ')}.`,
      numbers: { days_ahead: days } });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// 4b. Stock report for the owner (finale): top sellers, days of cover, reorder, slow/dead stock with
//     the money locked in it, margins, total value; hi (Devanagari) + en lines with their numbers.
// ---------------------------------------------------------------------------------------------
const REPORT = { leadDays: 3, safetyDays: 2, slowCoverDays: 30, top: 5 };
// base units -> the unit prices are quoted in (kg, L, packet or piece)
function unitsOf(base, item) {
  if (item.unit_kind === 'weight' || item.unit_kind === 'volume') return item.display_unit === 'g' || item.display_unit === 'ml' ? base : base / 1000;
  if (item.display_unit === 'packet' && item.pack_base > 1) return base / item.pack_base;
  return base;
}
const inr = (n) => Math.round(n);
function computeReport(doc, ledger, now = Date.now()) {
  const empty = { total_value: 0, top_7d: [], top_21d: [], cover: [], reorder: [], slow: [], dead: [], margins: [], lines: [], summary_hi: '', summary_en: '' };
  if (!doc) return empty;
  const items = computeItems(doc, ledger);
  const moves = countingMovements(doc, ledger);
  const rows = items.map((it) => {
    let s7 = 0, s21 = 0;
    for (const m of moves) {
      if (m.item_id !== it.id || (m.kind !== 'sale' && m.kind !== 'cash_sale') || m.qty_base == null) continue;
      const age = now - Date.parse(m.at);
      if (age < 0) continue;
      if (age <= 7 * DAY_MS) s7 += m.qty_base;
      if (age <= 21 * DAY_MS) s21 += m.qty_base;
    }
    const daysKnown = Math.max(1, Math.min(21, Math.ceil((now - (Date.parse(it.created_at) || now)) / DAY_MS)));
    // recent pace if it sold this week, else the 3-week pace
    const perDay = s7 > 0 ? s7 / Math.min(7, daysKnown) : s21 / daysKnown;
    const on = Math.max(0, it.on_hand_base);
    const cover = perDay > 0 ? on / perDay : null;
    const sell = it.sell_price > 0 ? it.sell_price : null, buy = it.buy_price > 0 ? it.buy_price : null;
    return { it, s7, s21, perDay, on, cover, sell, buy, value: buy ? unitsOf(on, it) * buy : 0 };
  });
  const view = (r) => ({ item_id: r.it.id, name: r.it.name });
  const qty = (base, it) => ({ en: displayQty(base, it, 'en'), hi: displayQty(base, it, 'hi') });
  // top sellers by money (units × sell price), by units when no price
  const topBy = (key) => rows.filter((r) => r[key] > 0)
    .map((r) => Object.assign(view(r), { sold_base: r[key], sold_display: qty(r[key], r.it).en, sold_display_hi: qty(r[key], r.it).hi, revenue: r.sell ? inr(unitsOf(r[key], r.it) * r.sell) : null }))
    .sort((a, b) => (b.revenue || 0) - (a.revenue || 0) || b.sold_base - a.sold_base).slice(0, REPORT.top);
  const cover = rows.filter((r) => r.perDay > 0).map((r) => Object.assign(view(r), {
    per_day_base: Math.round(r.perDay), per_day_display: qty(Math.round(r.perDay), r.it).en, on_hand_display: qty(r.on, r.it).en, on_hand_display_hi: qty(r.on, r.it).hi,
    days_of_cover: Math.round(r.cover * 10) / 10, runs_out_days: Math.floor(r.cover)
  })).sort((a, b) => a.days_of_cover - b.days_of_cover);
  const reorder = rows.filter((r) => r.perDay > 0).map((r) => {
    const need = r.perDay * (REPORT.leadDays + REPORT.safetyDays) - r.on;
    if (need <= 0) return null;
    const q = roundUp(need, stepOf(r.it));
    return Object.assign(view(r), { qty_base: q, qty_display: qty(q, r.it).en, qty_display_hi: qty(q, r.it).hi, cost: r.buy ? inr(unitsOf(q, r.it) * r.buy) : null, runs_out_days: Math.floor(r.cover) });
  }).filter(Boolean).sort((a, b) => a.runs_out_days - b.runs_out_days);
  const dead = rows.filter((r) => r.on > 0 && r.s21 === 0).map((r) => Object.assign(view(r), { on_hand_display: qty(r.on, r.it).en, on_hand_display_hi: qty(r.on, r.it).hi, value_locked: inr(r.value) }))
    .filter((d) => d.value_locked > 0).sort((a, b) => b.value_locked - a.value_locked);
  const slow = rows.filter((r) => r.perDay > 0 && r.cover > REPORT.slowCoverDays).map((r) => Object.assign(view(r), { days_of_cover: Math.round(r.cover), value_locked: inr(r.value) }))
    .sort((a, b) => b.days_of_cover - a.days_of_cover);
  const margins = rows.filter((r) => r.buy && r.sell).map((r) => Object.assign(view(r), {
    buy_price: r.buy, sell_price: r.sell, margin_pct: Math.round(((r.sell - r.buy) / r.sell) * 100), profit_21d: inr(unitsOf(r.s21, r.it) * (r.sell - r.buy))
  })).sort((a, b) => b.profit_21d - a.profit_21d);
  const total = inr(rows.reduce((a, r) => a + r.value, 0));

  const names = (list) => list.slice(0, 3).map((x) => x.name).join(', ');
  const lines = [];
  if (topBy('s7').length) { const t = topBy('s7'); lines.push({ type: 'top', hi: `इस हफ़्ते सबसे ज़्यादा बिका: ${names(t)}।`, en: `Best sellers this week: ${names(t)}.`, numbers: t.slice(0, 3).map((x) => x.revenue) }); }
  for (const o of reorder.filter((x) => x.runs_out_days <= REPORT.leadDays).slice(0, 3)) {
    lines.push({ type: 'runs_out', item_id: o.item_id, hi: `${o.name} लगभग ${o.runs_out_days} दिन में खत्म होगा — ${o.qty_display_hi} मँगवाएँ।`, en: `${o.name} will run out in about ${o.runs_out_days} days — order ${o.qty_display}.`, numbers: { runs_out_days: o.runs_out_days, qty_base: o.qty_base } });
  }
  if (dead.length) lines.push({ type: 'dead', hi: `${names(dead)} 3 हफ़्ते से नहीं बिका — ₹${dead.reduce((a, d) => a + d.value_locked, 0)} का माल पड़ा है।`, en: `${names(dead)} did not sell in 3 weeks — ₹${dead.reduce((a, d) => a + d.value_locked, 0)} of stock is sitting.`, numbers: { value_locked: dead.reduce((a, d) => a + d.value_locked, 0) } });
  if (slow.length) lines.push({ type: 'slow', hi: `${names(slow)} धीरे बिक रहा है — कम मँगवाएँ।`, en: `${names(slow)} sells slowly — order less.`, numbers: slow.slice(0, 3).map((x) => x.days_of_cover) });
  const best = margins[0];
  if (best) lines.push({ type: 'margin', hi: `सबसे ज़्यादा मुनाफ़ा ${best.name} पर: 3 हफ़्ते में ₹${best.profit_21d} (${best.margin_pct}%)।`, en: `Most profit from ${best.name}: ₹${best.profit_21d} in 3 weeks (${best.margin_pct}%).`, numbers: { profit_21d: best.profit_21d, margin_pct: best.margin_pct } });
  lines.push({ type: 'value', hi: `कुल स्टॉक ₹${total} का है।`, en: `Total stock is worth ₹${total}.`, numbers: { total_value: total } });
  const out1 = reorder.find((x) => x.runs_out_days <= REPORT.leadDays);
  const summary_hi = `स्टॉक ₹${total} का।` + (topBy('s7').length ? ` सबसे ज़्यादा बिक रहा: ${names(topBy('s7'))}।` : '') + (out1 ? ` ${out1.name} ${out1.runs_out_days} दिन में खत्म — ${out1.qty_display_hi} मँगवाएँ।` : '');
  const summary_en = `Stock worth ₹${total}.` + (topBy('s7').length ? ` Selling most: ${names(topBy('s7'))}.` : '') + (out1 ? ` ${out1.name} runs out in ${out1.runs_out_days} days — order ${out1.qty_display}.` : '');
  return { total_value: total, top_7d: topBy('s7'), top_21d: topBy('s21'), cover, reorder, slow, dead, margins, lines, summary_hi, summary_en };
}

// Demo stock for a finale / first look: 15 common items, 21 days of supplier deliveries and daily cash
// sales (IST dates), deterministic. Patterns: doodh/ande/maggi sell fast; haldi is dead and besan slow;
// tel and chai patti are below their alert level; bread runs out in about 2 days. Never touches the ledger.
const DEMO_ITEMS = [
  // name, names, kind, display, pack_base, buy, sell, per-day sales (display units), min (display units), on hand now
  ['cheeni', ['sugar', 'चीनी'], 'weight', 'kg', null, 40, 45, 3, 10, 22],
  ['atta', ['aata', 'आटा'], 'weight', 'kg', null, 32, 36, 4, 15, 40],
  ['chawal', ['rice', 'चावल'], 'weight', 'kg', null, 50, 58, 2.5, 10, 30],
  ['toor dal', ['arhar dal', 'तूर दाल'], 'weight', 'kg', null, 120, 140, 1, 5, 12],
  ['tel', ['oil', 'तेल'], 'volume', 'l', null, 140, 160, 1, 10, 6],
  ['chai patti (250 g)', ['chai patti', 'tea', 'चाय पत्ती'], 'count', 'packet', null, 110, 130, 1.5, 10, 6],
  ['maggi', ['मैगी', 'noodles'], 'count', 'packet', null, 12, 14, 25, 24, 140],
  ['parle-g', ['parle g', 'biscuit', 'पारले-जी'], 'count', 'packet', null, 9, 10, 6, 20, 60],
  ['namak', ['salt', 'नमक'], 'count', 'packet', null, 20, 25, 1, 5, 14],
  ['sabun', ['soap', 'साबुन'], 'count', 'pc', null, 30, 36, 1.2, 6, 20],
  ['doodh', ['milk', 'दूध'], 'count', 'packet', null, 27, 30, 20, 20, 60],
  ['besan', ['बेसन'], 'weight', 'kg', null, 80, 95, 0.2, 2, 9],
  ['haldi', ['turmeric', 'हल्दी'], 'count', 'packet', null, 25, 30, 0, 3, 18],
  ['ande', ['eggs', 'anda', 'अंडे'], 'count', 'pc', null, 6, 7, 45, 60, 200],
  ['bread', ['ब्रेड', 'pav'], 'count', 'packet', null, 35, 40, 5, 10, 10]
];
const DEMO_PREFIX = 'demo-';
function buildDemoStock(now = Date.now()) {
  const day0 = now - 21 * DAY_MS;
  const istAt = (dayIndex, hour) => { const d = new Date(day0 + dayIndex * DAY_MS + IST_MS); d.setUTCHours(hour, 0, 0, 0); return new Date(d.getTime() - IST_MS).toISOString(); };
  const items = [], movements = [];
  DEMO_ITEMS.forEach(([name, alias, kind, display, packBase, buy, sell, perDay, min, onHand], k) => {
    const base = (u) => Math.round(kind === 'weight' || kind === 'volume' ? u * 1000 : u);
    const id = 's_demo' + String(k).padStart(2, '0');
    items.push({ id, client_id: DEMO_PREFIX + id, name, names: names(alias, name), group: groupOf(name) || alias.map(groupOf).find(Boolean) || null, unit_kind: kind, display_unit: display,
      pack_base: packBase, packs: {}, min_base: base(min), buy_price: buy, sell_price: sell, price_per: display, archived: false, created_at: istAt(0, 8) });
    // daily sales with a weekly rhythm (busier at the weekend), never more than one decimal of a unit
    let sold = 0;
    const sales = [];
    for (let d = 1; d <= 21; d++) {
      if (!perDay) break;
      const wobble = [1, 0.8, 1.1, 0.9, 1.2, 1.4, 0.6][d % 7];
      const q = base(Math.max(kind === 'count' ? 1 : 0.1, Math.round(perDay * wobble * 10) / 10));
      if (perDay < 1 && d % Math.round(1 / perDay) !== 0) continue;   // slow items: now and then
      const qty = kind === 'count' ? Math.max(1, Math.round(q)) : q;
      sales.push({ d, qty }); sold += qty;
    }
    // deliveries: a first stock-in, then weekly top-ups for the busy items, the last one sized so that
    // today's on-hand is exactly what the story needs
    const deliveries = perDay >= 5 ? [0, 7, 14] : [0];
    const target = base(onHand);
    const first = deliveries.length > 1 ? Math.round((sold + target) / deliveries.length) : sold + target;
    deliveries.forEach((d, j) => {
      const last = j === deliveries.length - 1;
      const q = last ? sold + target - first * (deliveries.length - 1) : first;
      movements.push({ id: 'm_' + id + '_in' + j, client_id: DEMO_PREFIX + id + '-in' + j, item_id: id, kind: 'stock_in', qty_base: q, entry_id: null, price_per_unit: buy, unit_spoken: display, source: 'card', transcript: '', at: istAt(d, 9) });
    });
    for (const sl of sales) movements.push({ id: 'm_' + id + '_s' + sl.d, client_id: DEMO_PREFIX + id + '-s' + sl.d, item_id: id, kind: 'cash_sale', qty_base: sl.qty, entry_id: null, price_per_unit: sell, unit_spoken: display, source: 'card', transcript: '', at: istAt(sl.d - 1, 11 + (sl.d % 8)) });
  });
  return { items, movements };
}

// ---------------------------------------------------------------------------------------------
// 5. Import: CSV (Excel "Save as CSV"), text lines, photo (Sarvam Document AI). Preview only.
// ---------------------------------------------------------------------------------------------
function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"' && !cell) q = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some(Boolean)) rows.push(row);
      row = [];
      if (rows.length > LIMITS.csvRows) break;
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean) && rows.length <= LIMITS.csvRows) rows.push(row);
  return rows.slice(0, LIMITS.csvRows + 1);
}

const HEADERS = {
  name: ['name', 'item', 'item name', 'naam', 'saaman', 'saman', 'product', 'cheez', 'particulars', 'नाम', 'सामान', 'वस्तु'],
  qty: ['qty', 'quantity', 'matra', 'maatra', 'stock', 'count', 'closing stock', 'on hand', 'मात्रा'],
  unit: ['unit', 'units', 'ikai', 'uom', 'इकाई'],
  price: ['price', 'rate', 'daam', 'dam', 'bhav', 'cost', 'buy price', 'kharid', 'purchase price', 'दाम', 'भाव', 'रेट'],
  sell: ['sell', 'sell price', 'selling price', 'sale price', 'mrp', 'bikri']
};
const HEADER_INDEX = new Map();
for (const [k, words] of Object.entries(HEADERS)) for (const w of words) HEADER_INDEX.set(canon(w), k);

const NUM_WORDS = new Map([['adha', 0.5], ['aadha', 0.5], ['dedh', 1.5], ['derh', 1.5], ['dhai', 2.5], ['sava', 1.25], ['ek', 1], ['do', 2], ['teen', 3]].map(([w, n]) => [canon(w), n]));
const toNum = (s) => {
  const t = Parser.transliterate(String(s)).replace(/[₹,]/g, '').replace(/\/-$/, '').trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const fr = t.match(/^(\d+)\/(\d+)$/);
  if (fr && Number(fr[2])) return Number(fr[1]) / Number(fr[2]);
  return NUM_WORDS.has(canon(t)) ? NUM_WORDS.get(canon(t)) : null;
};

// One written line: "Cheeni 10 kg 42", "10 kilo cheeni @42", "चीनी 5 किलो ₹45". Never invents a number.
function parseLine(line) {
  const raw = String(line).slice(0, 200);
  const spaced = raw.replace(/(\d)([a-zA-Zऀ-ॿ])/g, '$1 $2').replace(/@/g, ' @ ').replace(/₹/g, ' ₹ ').replace(/\b(rs\.?|rupaye|rupees?|रुपये|रु\.?)\b/gi, ' ₹ ');
  const toks = spaced.split(/[\s,|:\-]+/).filter(Boolean);
  const name = [];
  let qty = null, unit = null, price = null, priceNext = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === '@' || t === '₹') { priceNext = true; continue; }
    const n = toNum(t);
    if (n != null && !(name.length === 0 && qty == null && NUM_WORDS.has(canon(t)) && !toks[i + 1])) {
      if (priceNext || (qty != null && price == null)) { price = n; priceNext = false; }
      else if (qty == null) { qty = n; const u = toks[i + 1] && lookupUnit(toks[i + 1]); if (u) { unit = u.unit || u.pack; i++; } }
      continue;
    }
    const u = lookupUnit(t);
    if (u && qty != null && !unit) { unit = u.unit || u.pack; continue; }
    if (u && qty == null && name.length && i === toks.length - 1) continue;
    name.push(t);
  }
  return { name_as_written: name.join(' ').slice(0, LIMITS.nameLen), qty, unit, price };
}

function rowsFromCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const cols = rows[0].map((h) => HEADER_INDEX.get(canon(h)) || null);
  const hasHeader = cols.includes('name') && rows[0].every((c) => toNum(c) == null);
  if (!hasHeader) return rows.map((r) => parseLine(r.join(' ')));
  const at = (r, k) => { const i = cols.indexOf(k); return i >= 0 ? r[i] || '' : ''; };
  return rows.slice(1).map((r) => {
    let qty = toNum(at(r, 'qty')), unit = null;
    if (qty == null && at(r, 'qty')) { const p = parseLine('x ' + at(r, 'qty')); qty = p.qty; unit = p.unit; }
    const u = lookupUnit(at(r, 'unit'));
    if (u) unit = u.unit || u.pack;
    return { name_as_written: at(r, 'name').slice(0, LIMITS.nameLen), qty, unit, price: toNum(at(r, 'price')), sell_price: toNum(at(r, 'sell')) };
  }).filter((r) => r.name_as_written);
}

// rows -> preview rows matched against the shop's items, with a confidence the card can colour
function previewRows(rows, items, source) {
  return rows.slice(0, LIMITS.csvRows).filter((r) => r.name_as_written).map((r) => {
    const m = matchItem(r.name_as_written, items);
    let unitOk = null;
    if (m && r.qty != null && r.unit) unitOk = !toBase(r.qty, r.unit, m.item).error;
    let c = 1;
    if (!m) c -= 0.4; else if (m.score < 1) c -= 0.15;
    if (r.qty == null) c -= 0.3;
    if (!r.unit) c -= 0.2; else if (unitOk === false) c -= 0.3;
    if (source === 'photo') c -= 0.1;
    return {
      name_as_written: r.name_as_written, item_ref: m ? m.item.id : null, item_name: m ? m.item.name : null,
      group: groupOf(r.name_as_written), qty: r.qty, unit: r.unit, unit_ok: unitOk, price: r.price,
      sell_price: r.sell_price == null ? undefined : r.sell_price, confidence: Math.max(0, Math.round(c * 100) / 100)
    };
  });
}

const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b) => b.length > 8 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

// Sarvam Document AI (async job API). Endpoint paths follow Sarvam's Document Intelligence docs as
// read on 11 Dec 2026 and MUST be confirmed in spike B1 before turning STOCK_PHOTO on.
// The photo is sent once and never stored by us. 20 s total, each call <= 8 s, one retry (create only).
const DOC_PATHS = {
  create: '/doc-digitization/job/v1', upload: '/doc-digitization/job/v1/upload-files',
  start: (id) => `/doc-digitization/job/v1/${id}/start`, status: (id) => `/doc-digitization/job/v1/${id}/status`,
  download: (id) => `/doc-digitization/job/v1/${id}/download-files`
};
async function readPhotoSarvam(buf, mime, { key, fetch: doFetch = globalThis.fetch, base = 'https://api.sarvam.ai', deadlineMs = 20000, pollMs = 1000, callMs = 8000 } = {}) {
  const end = Date.now() + deadlineMs;
  const left = () => { const ms = Math.min(callMs, end - Date.now()); if (ms <= 0) throw new Error('ocr timeout'); return ms; };
  const H = { 'api-subscription-key': key, 'Content-Type': 'application/json' };
  async function json(url, opts, retry) {
    for (let a = 0; ; a++) {
      let r;
      try { r = await doFetch(url, Object.assign({ signal: AbortSignal.timeout(left()) }, opts)); }
      catch (e) { if (retry && a === 0 && e.name !== 'TimeoutError') continue; throw new Error('ocr network'); }
      if (r.status >= 500 && retry && a === 0) continue;
      if (!r.ok) throw new Error('ocr http ' + r.status);
      return r.json();
    }
  }
  const fileName = mime === 'image/png' ? 'list.png' : 'list.jpg';
  const job = await json(base + DOC_PATHS.create, { method: 'POST', headers: H, body: JSON.stringify({ job_parameters: { language: 'hi-IN', output_format: 'md' } }) }, true);
  const jobId = job && job.job_id;
  if (typeof jobId !== 'string' || !/^[\w-]{1,100}$/.test(jobId)) throw new Error('ocr bad job');
  const up = await json(base + DOC_PATHS.upload, { method: 'POST', headers: H, body: JSON.stringify({ job_id: jobId, files: [fileName] }) });
  const target = up && up.upload_urls && up.upload_urls[fileName] && up.upload_urls[fileName].file_url;
  if (typeof target !== 'string' || !/^https:\/\//.test(target)) throw new Error('ocr bad upload url');
  const put = await doFetch(target, { method: 'PUT', headers: { 'Content-Type': mime, 'x-ms-blob-type': 'BlockBlob' }, body: buf, signal: AbortSignal.timeout(left()) });
  if (!put.ok) throw new Error('ocr upload ' + put.status);
  await json(base + DOC_PATHS.start(jobId), { method: 'POST', headers: H });
  for (;;) {
    const st = await json(base + DOC_PATHS.status(jobId), { method: 'GET', headers: H });
    const state = String((st && st.job_state) || '').toLowerCase();
    if (state === 'completed') break;
    if (state === 'failed' || state === 'partiallycompleted') throw new Error('ocr job ' + state);
    if (Date.now() + pollMs >= end) throw new Error('ocr timeout');
    await new Promise((r) => setTimeout(r, pollMs));
  }
  const dl = await json(base + DOC_PATHS.download(jobId), { method: 'POST', headers: H });
  const urls = Object.values((dl && dl.download_urls) || {}).map((v) => v && v.file_url).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  if (!urls.length) throw new Error('ocr no output');
  const out = await doFetch(urls[0], { signal: AbortSignal.timeout(left()) });
  if (!out.ok) throw new Error('ocr download ' + out.status);
  return (await out.text()).slice(0, 100000);
}
// markdown/plain text from the photo -> lines (table pipes become spaces; headings dropped)
const linesOfText = (text) => String(text).split(/\r?\n/).map((l) => l.replace(/^[#>*\s-]+/, '').replace(/\|/g, ' ').trim())
  .filter((l) => l && !/^[:\s-]+$/.test(l)).slice(0, LIMITS.csvRows);

// ---------------------------------------------------------------------------------------------
// 6. Store: one stock document per khata, separate from the ledger document.
// ---------------------------------------------------------------------------------------------
function checkStockDoc(id, d) {
  const ok = d && typeof d === 'object' && !Array.isArray(d) && d.settings && typeof d.settings === 'object'
    && Array.isArray(d.items) && Array.isArray(d.movements);
  if (!ok) throw new StorageError('rejected', `stock ${id}: document shape refused`);
  // on-hand is computed, never stored (same idea as balances in the ledger)
  if (d.items.concat(d.movements).some((x) => x && typeof x === 'object' && Object.keys(x).some((k) => k.startsWith('on_hand')))) {
    throw new StorageError('rejected', `stock ${id}: stored on-hand refused (it is computed from movements)`);
  }
}

function jsonStockStore({ dataDir }) {
  if (!dataDir) throw new StorageError('bad_config', 'stock json store needs dataDir');
  const fsp = fs.promises;
  const dir = path.join(dataDir, 'stock');
  const fileOf = (id) => path.join(dir, checkId(id) + '.json');
  const versions = new Map();
  return {
    name: 'json', needsKhataRow: false,
    async load(id) {
      let text;
      try { text = await fsp.readFile(fileOf(id), 'utf8'); } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw new StorageError('unavailable', `stock ${id}: read failed`);
      }
      try { return { data: JSON.parse(text), version: versions.get(id) || 1 }; } catch (e) { throw new StorageError('unavailable', `stock ${id}: unreadable`); }
    },
    async save(id, data, { version = 0 } = {}) {
      const file = fileOf(id);
      checkStockDoc(id, data);
      await fsp.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      try { await fsp.writeFile(tmp, JSON.stringify(data, null, 1)); await fsp.rename(tmp, file); }
      catch (e) { fsp.unlink(tmp).catch(() => {}); throw new StorageError('unavailable', `stock ${id}: disk write failed`); }
      versions.set(id, (Number(version) || 0) + 1);
      return { version: versions.get(id) };
    },
    async remove(id) {
      try { await fsp.unlink(fileOf(id)); } catch (e) { if (e.code !== 'ENOENT') throw new StorageError('unavailable', `stock ${id}: delete failed`); }
      versions.delete(id);
    }
  };
}

// PostgREST, same rules as storage.js: secret key in a header, version-checked updates, errors
// that carry the khata id and an HTTP status at most.
function supabaseStockStore({ url, key, table = 'khata_stock', fetch: doFetch, timeoutMs = 5000 }) {
  const u = String(url || '').replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/?#]+$/i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(u)) throw new StorageError('bad_config', 'SUPABASE_URL must start with https://');
  if (!key) throw new StorageError('bad_config', 'SUPABASE_SERVICE_KEY is missing');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(table)) throw new StorageError('bad_config', 'stock table must be a plain name');
  const F = doFetch || ((...a) => globalThis.fetch(...a));
  const base = `${u}/rest/v1/${table}`;
  const headers = { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  async function call(id, method, query, body, prefer, retry) {
    for (let a = 0; ; a++) {
      let r;
      try { r = await F(base + query, { method, headers: prefer ? { ...headers, Prefer: prefer } : headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); }
      catch (e) { if (retry && a === 0 && e.name !== 'TimeoutError') continue; throw new StorageError('unavailable', `stock ${id}: network error`); }
      if (r.status >= 500 && retry && a === 0) continue;
      if (r.status >= 500 || r.status === 401 || r.status === 403) throw new StorageError('unavailable', `stock ${id}: HTTP ${r.status}`);
      const text = await r.text().catch(() => '');
      let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) { j = null; }
      return { status: r.status, body: j };
    }
  }
  return {
    name: 'supabase', needsKhataRow: true,
    async load(id) {
      checkId(id);
      const r = await call(id, 'GET', `?id=eq.${id}&select=data,version`, undefined, null, true);
      if (r.status !== 200 || !Array.isArray(r.body)) throw new StorageError('unavailable', `stock ${id}: HTTP ${r.status}`);
      return r.body.length ? { data: r.body[0].data, version: r.body[0].version } : null;
    },
    async save(id, data, { version = 0 } = {}) {
      checkId(id); checkStockDoc(id, data);
      if (!version) {
        const r = await call(id, 'POST', '', { id, data, version: 1 }, 'return=minimal');
        if (r.status === 409) throw new StorageError('conflict', `stock ${id}: exists`);
        if (r.status >= 300) throw new StorageError('rejected', `stock ${id}: HTTP ${r.status}`);
        return { version: 1 };
      }
      const r = await call(id, 'PATCH', `?id=eq.${id}&version=eq.${version}&select=version`, { data, version: version + 1 }, 'return=representation', true);
      if (r.status >= 300) throw new StorageError(r.status === 409 ? 'conflict' : 'rejected', `stock ${id}: HTTP ${r.status}`);
      if (!Array.isArray(r.body) || !r.body.length) throw new StorageError('conflict', `stock ${id}: version changed`);
      return { version: r.body[0].version };
    },
    async remove(id) {
      checkId(id);
      const r = await call(id, 'DELETE', `?id=eq.${id}`);
      if (r.status >= 300) throw new StorageError('unavailable', `stock ${id}: delete HTTP ${r.status}`);
    }
  };
}

function storeFromEnv(env = process.env) {
  if ((env.STORAGE || 'json') === 'supabase') return supabaseStockStore({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY, table: env.SUPABASE_STOCK_TABLE || 'khata_stock' });
  return jsonStockStore({ dataDir: env.DATA_DIR || path.join(__dirname, 'data') });
}

// ---------------------------------------------------------------------------------------------
// 7. Routes: createStockRoutes(...) -> async (req, res, url, ctx) => handled?
// ctx = { khataId, ledger (read only), ensureKhata? } from the verified request (never the body).
// ---------------------------------------------------------------------------------------------
const MSG = {
  stock_unavailable: ['स्टॉक अभी खुल नहीं पाया। खाते पर कोई असर नहीं, थोड़ी देर में दोबारा कोशिश करें।', 'Stock could not be opened right now. The khata is not affected; please try again shortly.'],
  stock_off: ['स्टॉक बंद है। सेटिंग में स्टॉक चालू करें।', 'Stock is switched off. Turn it on in Settings.'],
  stock_paused: ['स्टॉक रुका हुआ है। पहले स्टॉक चालू करें।', 'Stock is paused. Resume it first.'],
  stock_full: ['स्टॉक की लिस्ट बहुत लंबी हो गई। पुरानी चीज़ें हटा दें।', 'The stock list is too long. Remove old items first.'],
  bad_unit: ['यह इकाई समझ नहीं आई। किलो, ग्राम, लीटर, पैकेट या पीस बोलें।', 'That unit was not understood. Use kg, g, litre, ml, packet or piece.'],
  unit_mismatch: ['यह इकाई इस चीज़ के लिए ठीक नहीं (जैसे चीनी लीटर में)। दोबारा बोलें।', 'That unit does not fit this item (like sugar in litres). Please say it again.'],
  pack_size_needed: ['एक पैकेट/बोरी में कितना होता है? पहले यह बता दें।', 'How much is in one pack? Please tell us once.'],
  bad_qty: ['मात्रा सही नहीं है।', 'That quantity is not valid.'],
  bad_price: ['दाम सही नहीं है।', 'That price is not valid.'],
  bad_name: ['चीज़ का नाम चाहिए (40 अक्षर तक)।', 'An item name is needed (up to 40 letters).'],
  bad_kind: ['यह स्टॉक बदलाव समझ नहीं आया।', 'That stock change was not understood.'],
  bad_phone: ['मोबाइल नंबर 10 अंक का होना चाहिए।', 'The mobile number must have 10 digits.'],
  bad_request: ['यह बात समझ नहीं आई।', 'That request could not be understood.'],
  bad_row: ['लिस्ट की एक लाइन सही नहीं है।', 'One line of the list is not valid.'],
  item_exists: ['यह चीज़ पहले से लिस्ट में है।', 'This item is already in the list.'],
  item_not_found: ['यह चीज़ स्टॉक लिस्ट में नहीं मिली।', 'This item is not in the stock list.'],
  entry_not_found: ['खाते की यह एंट्री नहीं मिली।', 'That khata entry was not found.'],
  confirm_required: ['पक्का करने के लिए "हाँ" चाहिए।', 'Please confirm with "yes".'],
  plus_required: ['पूरी सलाह Bol-Khata Plus में मिलती है।', 'Full insights are part of Bol-Khata Plus.'],
  photo_off: ['फ़ोटो से पढ़ना अभी चालू नहीं। CSV फ़ाइल भेजें या बोलकर लिखवाएँ।', 'Reading photos is not switched on. Send a CSV file or speak the items.'],
  ocr_failed: ['फ़ोटो पढ़ी नहीं जा सकी। साफ़ फ़ोटो लें या बोलकर लिखवाएँ।', 'The photo could not be read. Take a clearer photo or speak the items.'],
  unsupported_type: ['यह फ़ाइल नहीं चलेगी। Excel में "Save as CSV" करके भेजें, या फ़ोटो (JPG/PNG)।', 'That file type is not supported. In Excel use "Save as CSV", or send a JPG/PNG photo.'],
  too_large: ['भेजा गया डेटा बहुत बड़ा है।', 'The data sent is too large.'],
  khata_required: ['स्टॉक के लिए इस फ़ोन का अपना खाता चाहिए। ऐप दोबारा खोलें।', 'Stock needs this phone\'s own khata. Please reopen the app.'],
  not_found: ['यह चीज़ नहीं मिली।', 'Not found.'],
  ai_budget_exceeded: ['आज की AI सीमा पूरी हो गई। फ़ोटो की जगह CSV भेजें या बोलकर लिखवाएँ।', 'Today\'s AI limit is used up. Send a CSV or speak the items instead of a photo.'],
  stock_exists: ['स्टॉक में पहले से आपकी चीज़ें हैं। डेमो से बदलना हो तो "बदल दें" चुनें।', 'Stock already has your items. Choose "replace" to load the demo instead.'],
  server_error: ['कुछ गड़बड़ हो गई। दोबारा कोशिश करें।', 'Something went wrong. Please try again.']
};
class HttpError extends Error { constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; } }
const bad = (status, code, extra) => { throw new HttpError(status, code, extra); };

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function fail(res, status, code, extra) {
  const [hi, en] = MSG[code] || MSG.server_error;
  send(res, status, Object.assign({ error: code, message: hi + ' / ' + en, message_hi: hi, message_en: en }, extra || {}));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) return reject(new HttpError(413, 'too_large'));
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => { if (over) return; size += c.length; if (size > limit) { over = true; chunks.length = 0; reject(new HttpError(413, 'too_large')); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit = 16 * 1024) {
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) bad(415, 'bad_request');
  const buf = await readBody(req, limit);
  let j = {};
  if (buf.length) { try { j = JSON.parse(buf.toString('utf8')); } catch (e) { bad(400, 'bad_request'); } }
  if (!j || typeof j !== 'object' || Array.isArray(j)) bad(400, 'bad_request');
  return j;
}

// --- field validation -------------------------------------------------------------------------
const CLIENT_ID_RE = /^[\w-]{1,64}$/;
const SOURCES = ['voice', 'typed', 'photo', 'csv', 'card'];
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const newId = (p) => p + '_' + crypto.randomBytes(5).toString('hex');
function price(v, code = 'bad_price') {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  if (!isFinite(n) || n < 0 || n > 10000000) bad(400, code);
  return Math.round(n * 100) / 100;
}
function names(list, name) {
  const out = [], seen = new Set();
  for (const a of [name].concat(Array.isArray(list) ? list : [])) {
    const s = str(a, LIMITS.nameLen), k = canon(s);
    if (!s || !k || seen.has(k)) continue;
    seen.add(k); out.push(s);
    if (out.length >= LIMITS.names) break;
  }
  return out;
}
function packs(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v).slice(0, 6)) {
    const u = lookupUnit(k);
    if (!u || !u.pack) bad(400, 'bad_unit');
    if (!Number.isInteger(n) || n <= 0 || n > LIMITS.maxBase) bad(400, 'bad_qty');
    out[u.pack] = n;
  }
  return out;
}
function whenOf(v, now) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (isNaN(t) || t < now - 366 * DAY_MS || t > now + 10 * 60000) return new Date(now).toISOString();
  return new Date(t).toISOString();
}
// threshold given as { min_qty, min_unit } (spoken) or min_base (already in base units)
function minBaseOf(b, item) {
  if (b.min_qty !== undefined && b.min_qty !== null) {
    const r = toBase(Number(b.min_qty), b.min_unit, item);
    if (r.error) bad(400, r.error);
    return r.base;
  }
  if (b.min_base !== undefined && b.min_base !== null) {
    if (!Number.isInteger(b.min_base) || b.min_base < 0 || b.min_base > LIMITS.maxBase) bad(400, 'bad_qty');
    return b.min_base;
  }
  return undefined;
}
const suggestMin = (base, item) => Math.max(stepOf(item) > base ? 0 : stepOf(item), Math.round(base * 0.25 / stepOf(item)) * stepOf(item));

function newDoc(now) {
  return { schema: 1, settings: { enabled: true, enabled_at: new Date(now).toISOString(), paused_at: null, resumed_at: null, speak_alerts: true, distributor: null, pauses: [] }, items: [], movements: [], rollup: { before: null, items: {} } };
}
const findItem = (doc, itemId) => doc.items.find((i) => i.id === itemId && !i.archived);
function requireOn(doc) {
  if (!doc || !doc.settings.enabled) bad(409, 'stock_off');
  if (doc.settings.paused_at) bad(409, 'stock_paused');
}

// a movement body -> stored movement (throws HttpError). Ledger is read only for `sale`.
function buildMovement(doc, b, ledger, now, liveEntries) {
  const cid = typeof b.client_id === 'string' && CLIENT_ID_RE.test(b.client_id) ? b.client_id : null;
  if (!cid) bad(400, 'bad_request', { field: 'client_id' });
  if (!MOVE_KINDS.includes(b.kind)) bad(400, 'bad_kind');
  const item = findItem(doc, b.item_id);
  if (!item) bad(404, 'item_not_found');
  let entryId = null;
  if (b.kind === 'sale') {
    entryId = typeof b.entry_id === 'string' ? b.entry_id.slice(0, 64) : '';
    if (!entryId || !liveEntries.has(entryId)) bad(404, 'entry_not_found');
  }
  let qtyBase = null, unitSpoken = null, sign;
  const qtyGiven = b.qty !== undefined && b.qty !== null && b.qty !== '';
  // a linked sale without a spoken quantity is kept as "quantity not given" (never guessed)
  if (!qtyGiven && b.kind !== 'sale') bad(400, 'bad_qty');
  if (qtyGiven) {
    let q = typeof b.qty === 'number' ? b.qty : NaN;
    if (b.kind === 'adjust' && q < 0) { q = -q; sign = -1; }
    const r = toBase(q, b.unit, item);
    if (r.error) bad(400, r.error, r.pack ? { pack: r.pack } : undefined);
    const absolute = b.kind === 'opening' || b.kind === 'recount';
    if (r.base === 0 && !absolute) bad(400, 'bad_qty');
    qtyBase = r.base; unitSpoken = str(b.unit, 20) || item.display_unit;
  }
  if (b.kind === 'adjust') sign = sign || (b.adjust_sign === -1 ? -1 : 1);
  const m = {
    id: newId('m'), client_id: cid, item_id: item.id, kind: b.kind, qty_base: qtyBase, entry_id: entryId,
    price_per_unit: price(b.price_per_unit), unit_spoken: unitSpoken,
    source: SOURCES.includes(b.source) ? b.source : 'card', transcript: str(b.transcript, 300), at: whenOf(b.at, now)
  };
  if (sign) m.adjust_sign = sign;
  return { m, item };
}

function createStockRoutes({ store, env = process.env, fetch: doFetch, now: clock = Date.now } = {}) {
  store = store || storeFromEnv(env);
  const featureOff = String(env.STOCK_FEATURE || '').toLowerCase() === 'off';
  const plusIds = new Set(String(env.PLUS_DEMO_KHATAS || '').split(',').map((s) => s.trim()).filter(Boolean));
  const photoOn = String(env.STOCK_PHOTO || '').toLowerCase() === 'sarvam' && !!env.SARVAM_API_KEY;
  const planOf = (id) => (plusIds.has(id) ? 'plus' : 'free');
  // finale: insights for every shop unless PLUS_GATE=on (then Plus only, 402 for the rest)
  const plusGate = String(env.PLUS_GATE || 'off').toLowerCase() === 'on';
  const chains = new Map();

  // one stock change at a time per khata; a version conflict (another instance) reloads and retries once
  function lock(id, fn) {
    const prev = chains.get(id) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    chains.set(id, tail);
    tail.then(() => { if (chains.get(id) === tail) chains.delete(id); });
    return run;
  }
  async function mutate(ctx, fn) {
    return lock(ctx.khataId, async () => {
      for (let attempt = 0; ; attempt++) {
        const row = await store.load(ctx.khataId);
        const out = fn(row ? row.data : null);
        if (out.remove) { if (row) await store.remove(ctx.khataId); return out.result; }
        if (!out.doc) return out.result;
        // Supabase: the stock row points at the khata row, which exists only after a first save
        if (store.needsKhataRow && typeof ctx.ensureKhata === 'function') await ctx.ensureKhata();
        try { await store.save(ctx.khataId, out.doc, { version: row ? row.version : 0 }); return out.result; }
        catch (e) { if (e instanceof StorageError && e.code === 'conflict' && attempt === 0) continue; throw e; }
      }
    });
  }
  const load = async (id) => { const r = await store.load(id); return r ? r.data : null; };

  async function route(req, res, url, ctx) {
    const p = url.pathname, m = req.method;
    const view = (doc) => stockView(doc, ctx.ledger, planOf(ctx.khataId));
    const now = clock();

    if (p === '/api/stock' && m === 'GET') return send(res, 200, view(await load(ctx.khataId)));

    if (p === '/api/stock/settings' && m === 'PUT') {
      const b = await readJson(req);
      let distributor;
      if (b.distributor === null) distributor = null;
      else if (b.distributor !== undefined) {
        if (typeof b.distributor !== 'object' || Array.isArray(b.distributor)) bad(400, 'bad_request');
        const v = Parser.validatePhone(String(b.distributor.phone || '').slice(0, 20));
        if (!v.ok) bad(400, 'bad_phone');
        distributor = { name: str(b.distributor.name, 40), phone: '+91' + v.phone };
      }
      const r = await mutate(ctx, (doc) => {
        const iso = new Date(now).toISOString();
        let resume = false;
        if (!doc) {
          if (b.enabled !== true) return { result: { doc: null } };   // nothing to change yet: no document
          doc = newDoc(now);
        }
        const s = doc.settings;
        if (typeof b.enabled === 'boolean' && b.enabled !== s.enabled) {
          s.enabled = b.enabled;
          if (b.enabled) { s.enabled_at = iso; resume = !!doc.movements.length; }   // turn on again = resume, no back-fill
        }
        if (typeof b.paused === 'boolean') {
          if (b.paused && !s.paused_at) s.paused_at = iso;
          else if (!b.paused && s.paused_at) {
            s.pauses = (s.pauses || []).concat({ from: s.paused_at, to: iso }).slice(-50);
            s.paused_at = null; s.resumed_at = iso; resume = true;
          }
        }
        if (typeof b.speak_alerts === 'boolean') s.speak_alerts = b.speak_alerts;
        if (distributor !== undefined) s.distributor = distributor;
        return { doc, result: { doc, resume } };
      });
      return send(res, 200, Object.assign(view(r.doc), r.resume ? { resume_card: true } : {}));
    }

    if (p === '/api/stock/items' && m === 'POST') {
      const b = await readJson(req);
      const name = str(b.name, LIMITS.nameLen);
      if (!name || !canon(name)) bad(400, 'bad_name');
      if (!KINDS.includes(b.unit_kind)) bad(400, 'bad_unit');
      const display = b.display_unit == null ? DISPLAY_UNITS[b.unit_kind][0] : b.display_unit;
      if (!DISPLAY_UNITS[b.unit_kind].includes(display)) bad(400, 'unit_mismatch');
      const cid = typeof b.client_id === 'string' && CLIENT_ID_RE.test(b.client_id) ? b.client_id : null;
      const item = {
        id: newId('s'), client_id: cid, name, names: names(b.names, name), group: groupOf(name) || (Array.isArray(b.names) ? b.names.map(groupOf).find(Boolean) : null) || null,
        unit_kind: b.unit_kind, display_unit: display, pack_base: null, packs: packs(b.packs), min_base: null,
        buy_price: price(b.buy_price), sell_price: price(b.sell_price), price_per: display, archived: false, created_at: new Date(now).toISOString()
      };
      if (b.pack_base != null) { if (!Number.isInteger(b.pack_base) || b.pack_base <= 0 || b.pack_base > LIMITS.maxBase) bad(400, 'bad_qty'); item.pack_base = b.pack_base; }
      const min = minBaseOf(b, item);
      let opening = null;
      if (b.opening_qty != null) {
        const r = toBase(typeof b.opening_qty === 'number' ? b.opening_qty : NaN, b.opening_unit, item);
        if (r.error) bad(400, r.error, r.pack ? { pack: r.pack } : undefined);
        opening = r;
      }
      item.min_base = min !== undefined ? min : opening && opening.base ? suggestMin(opening.base, item) : null;
      const r = await mutate(ctx, (doc) => {
        requireOn(doc);
        if (cid) { const dup = doc.items.find((i) => i.client_id === cid); if (dup) return { result: { status: 200, item: dup, doc, duplicate: true } }; }
        for (const n of item.names) { const hit = matchItem(n, doc.items); if (hit && hit.score === 1) bad(409, 'item_exists', { item_id: hit.item.id }); }
        if (doc.items.filter((i) => !i.archived).length >= LIMITS.items) bad(409, 'stock_full');
        doc.items.push(item);
        if (opening) doc.movements.push({ id: newId('m'), client_id: cid ? cid + '-open' : null, item_id: item.id, kind: 'opening', qty_base: opening.base, entry_id: null, price_per_unit: item.buy_price, unit_spoken: str(b.opening_unit, 20) || display, source: SOURCES.includes(b.source) ? b.source : 'card', transcript: str(b.transcript, 300), at: new Date(now).toISOString() });
        return { doc, result: { status: 201, item, doc } };
      });
      const v = view(r.doc);
      return send(res, r.status, Object.assign({ item: v.items.find((i) => i.id === r.item.id) || r.item, stock: v }, r.duplicate ? { duplicate: true } : {}));
    }

    let mm = p.match(/^\/api\/stock\/items\/([\w-]{1,40})$/);
    if (mm && m === 'PATCH') {
      const b = await readJson(req);
      const r = await mutate(ctx, (doc) => {
        if (!doc) bad(404, 'item_not_found');
        const it = doc.items.find((i) => i.id === mm[1]);
        if (!it || (it.archived && b.archived !== false)) bad(404, 'item_not_found');
        if (b.unit_kind !== undefined && b.unit_kind !== it.unit_kind) bad(400, 'unit_mismatch');
        const next = Object.assign({}, it);
        if (b.name !== undefined) { next.name = str(b.name, LIMITS.nameLen); if (!next.name || !canon(next.name)) bad(400, 'bad_name'); }
        if (b.names !== undefined || b.name !== undefined) next.names = names(b.names !== undefined ? b.names : it.names, next.name);
        if (b.display_unit !== undefined) { if (!DISPLAY_UNITS[it.unit_kind].includes(b.display_unit)) bad(400, 'unit_mismatch'); next.display_unit = b.display_unit; next.price_per = b.display_unit; }
        if (b.pack_base !== undefined) { if (b.pack_base !== null && (!Number.isInteger(b.pack_base) || b.pack_base <= 0 || b.pack_base > LIMITS.maxBase)) bad(400, 'bad_qty'); next.pack_base = b.pack_base; }
        if (b.packs !== undefined) next.packs = Object.assign({}, it.packs, packs(b.packs));
        const min = minBaseOf(b, next);
        if (min !== undefined) next.min_base = min;
        if (b.buy_price !== undefined) next.buy_price = price(b.buy_price);
        if (b.sell_price !== undefined) next.sell_price = price(b.sell_price);
        if (typeof b.archived === 'boolean') next.archived = b.archived;   // delete = archive, history kept for insights
        if (!next.archived) {
          for (const n of next.names) { const hit = matchItem(n, doc.items.filter((i) => i.id !== it.id)); if (hit && hit.score === 1) bad(409, 'item_exists', { item_id: hit.item.id }); }
        }
        doc.items[doc.items.indexOf(it)] = next;
        return { doc, result: { doc, item: next } };
      });
      const v = view(r.doc);
      return send(res, 200, { item: v.items.find((i) => i.id === r.item.id) || r.item, stock: v });
    }

    if (p === '/api/stock/movements' && m === 'POST') {
      const b = await readJson(req);
      const live = activeEntryIds(ctx.ledger);
      const r = await mutate(ctx, (doc) => {
        requireOn(doc);
        const cid = typeof b.client_id === 'string' ? doc.movements.find((x) => x.client_id === b.client_id) : null;
        if (cid) return { result: { duplicate: true, movement: cid, doc } };
        if (doc.movements.length >= LIMITS.movements) bad(409, 'stock_full');
        const { m: mv, item } = buildMovement(doc, b, ctx.ledger, now, live);
        if (mv.kind === 'sale' && doc.movements.some((x) => x.kind === 'sale' && x.entry_id === mv.entry_id && x.item_id === mv.item_id)) {
          return { result: { duplicate: true, movement: doc.movements.find((x) => x.entry_id === mv.entry_id && x.item_id === mv.item_id), doc } };
        }
        doc.movements.push(mv);
        // first stock-in of an item without a threshold: suggest 25% of it (owner can change it)
        if (mv.kind === 'stock_in' && item.min_base == null && mv.qty_base) {
          doc.items[doc.items.indexOf(item)] = Object.assign({}, item, { min_base: suggestMin(mv.qty_base, item) });
        }
        return { doc, result: { movement: mv, doc } };
      });
      if (r.duplicate) return send(res, 200, { duplicate: true, movement: r.movement });
      const v = view(r.doc);
      const it = v.items.find((i) => i.id === r.movement.item_id);
      const decreased = ['sale', 'cash_sale', 'recount', 'opening'].includes(r.movement.kind) || (r.movement.kind === 'adjust' && r.movement.adjust_sign === -1);
      return send(res, 201, { movement: r.movement, item: it, alerts: it && it.low && decreased ? [alertOf(it)] : [], stock: v });
    }

    if (p === '/api/stock/movements/batch' && m === 'POST') {
      const b = await readJson(req, 128 * 1024);
      if (!Array.isArray(b.movements) || !b.movements.length || b.movements.length > LIMITS.batch) bad(400, 'bad_row', { row: null });
      const live = activeEntryIds(ctx.ledger);
      const r = await mutate(ctx, (doc) => {
        requireOn(doc);
        let saved = 0, duplicates = 0;
        const seen = new Set(doc.movements.map((x) => x.client_id));
        const fresh = [];
        b.movements.forEach((row, i) => {
          if (!row || typeof row !== 'object') bad(400, 'bad_row', { row: i });
          if (typeof row.client_id === 'string' && seen.has(row.client_id)) { duplicates++; return; }
          try { const { m: mv } = buildMovement(doc, row, ctx.ledger, now, live); fresh.push(mv); seen.add(mv.client_id); saved++; }
          catch (e) { if (e instanceof HttpError) bad(e.status === 404 ? 404 : 400, e.code, Object.assign({ row: i }, e.extra)); throw e; }
        });
        if (doc.movements.length + fresh.length > LIMITS.movements) bad(409, 'stock_full');
        if (!fresh.length) return { result: { saved, duplicates, doc } };
        doc.movements.push(...fresh);
        return { doc, result: { saved, duplicates, doc } };
      });
      return send(res, r.saved ? 201 : 200, { saved: r.saved, duplicates: r.duplicates, stock: view(r.doc) });
    }

    if (p === '/api/stock/import/preview' && m === 'POST') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const doc = await load(ctx.khataId);
      const items = doc ? doc.items : [];
      if (type === 'text/csv' || type === 'text/plain') {
        const text = (await readBody(req, LIMITS.csvBytes)).toString('utf8');
        const rows = type === 'text/csv' ? rowsFromCsv(text) : linesOfText(text).map(parseLine);
        return send(res, 200, { rows: previewRows(rows, items, type === 'text/csv' ? 'csv' : 'typed'), source: type === 'text/csv' ? 'csv' : 'typed' });
      }
      if (type === 'image/jpeg' || type === 'image/png') {
        // photos cost money per page: only for Plus shops, and only once the spike has passed
        if (!photoOn || planOf(ctx.khataId) !== 'plus') bad(501, 'photo_off');
        const buf = await readBody(req, LIMITS.photoBytes);
        if (!(type === 'image/jpeg' ? isJpeg(buf) : isPng(buf))) bad(415, 'unsupported_type');
        // a paid call: same daily AI budget as voice (server.js passes ctx.ai)
        if (ctx.ai && ctx.ai.over()) bad(503, 'ai_budget_exceeded');
        if (ctx.ai) ctx.ai.spend(PHOTO_COST_INR);
        let text;
        try { text = await readPhotoSarvam(buf, type, { key: env.SARVAM_API_KEY, fetch: doFetch, base: env.SARVAM_DOC_BASE || 'https://api.sarvam.ai' }); }
        catch (e) { console.error('[stock] photo read failed:', String(e.message).slice(0, 40)); bad(502, 'ocr_failed'); }
        return send(res, 200, { rows: previewRows(linesOfText(text).map(parseLine), items, 'photo'), source: 'photo' });
      }
      bad(415, 'unsupported_type');
    }

    if (p === '/api/stock/export.csv' && m === 'GET') {
      const v = view(await load(ctx.khataId));
      const cell = (x) => { let s = x == null ? '' : String(x); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const lines = [['item', 'on hand', 'unit', 'min', 'buy', 'sell', 'last in', 'last sale']].concat(v.items.map((i) => {
        const [onQty, unit] = displayQty(i.on_hand_base, i, 'en').split(' ');
        return [i.name, onQty, unit, i.min_base ? displayQty(i.min_base, i, 'en') : '', i.buy_price, i.sell_price, i.last_in_at ? dayKey(i.last_in_at) : '', i.last_sale_at ? dayKey(i.last_sale_at) : ''];
      }));
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="stock.csv"', 'Cache-Control': 'no-store' });
      res.end('\uFEFF' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n');
      return;
    }

    if (p === '/api/stock' && m === 'DELETE') {
      const b = await readJson(req);
      if (b.confirm !== 'yes') bad(400, 'confirm_required');
      await mutate(ctx, () => ({ remove: true, result: null }));
      return send(res, 200, view(null));
    }

    if (p === '/api/stock/insights' && m === 'GET') {
      const doc = await load(ctx.khataId);
      const insights = computeInsights(doc, ctx.ledger, now);
      // the plan comes from the server's own list (env / entitlements), never from the request
      if (plusGate && planOf(ctx.khataId) !== 'plus') return fail(res, 402, 'plus_required', { preview: insights[0] || null, total: insights.length, plan: 'free' });
      return send(res, 200, { insights, report: computeReport(doc, ctx.ledger, now), plan: planOf(ctx.khataId) });
    }

    // demo stock (finale): turn stock on and load 15 items with 3 weeks of history; ledger untouched
    if (p === '/api/stock/demo' && m === 'POST') {
      const b = await readJson(req);
      if (b.confirm !== 'yes') bad(400, 'confirm_required');
      const r = await mutate(ctx, (doc) => {
        doc = doc || newDoc(now);
        const live = doc.items.filter((i) => !i.archived);
        const isDemo = live.length > 0 && live.every((i) => String(i.client_id || '').startsWith(DEMO_PREFIX));
        if (isDemo && b.replace !== true) return { result: { status: 200, doc, duplicate: true } };
        if (live.length && !isDemo && b.replace !== true) bad(409, 'stock_exists');
        const demo = buildDemoStock(now);
        doc.settings.enabled = true; doc.settings.paused_at = null;
        if (!doc.settings.enabled_at || Date.parse(doc.settings.enabled_at) > Date.parse(demo.items[0].created_at)) doc.settings.enabled_at = demo.items[0].created_at;
        doc.items = demo.items; doc.movements = demo.movements; doc.rollup = { before: null, items: {} };
        return { doc, result: { status: 201, doc } };
      });
      return send(res, r.status, Object.assign({ stock: view(r.doc) }, r.duplicate ? { duplicate: true } : {}));
    }

    bad(404, 'not_found');
  }

  return async function handleStock(req, res, url, ctx) {
    if (!url.pathname.startsWith('/api/stock')) return false;
    if (url.pathname !== '/api/stock' && !url.pathname.startsWith('/api/stock/')) return false;
    try {
      if (featureOff) bad(404, 'not_found');
      // the shared default khata is seen by everyone: stock only for a browser's own khata
      if (!ctx || typeof ctx.khataId !== 'string' || ctx.khataId === 'default') bad(400, 'khata_required');
      checkId(ctx.khataId);
      await route(req, res, url, ctx);
    } catch (err) {
      if (res.headersSent) { res.end(); return true; }
      if (err instanceof HttpError) {
        if (err.status === 413) res.on('finish', () => setTimeout(() => req.destroy(), 1000).unref());
        fail(res, err.status, err.code, err.extra);
      } else if (err instanceof StorageError) {
        console.error('[stock storage]', err.code, 'khata=' + khataTag(ctx && ctx.khataId));   // never the id or contents
        if (err.code === 'bad_id') fail(res, 400, 'khata_required');
        else if (err.code === 'rejected') fail(res, 500, 'server_error');
        else fail(res, 503, 'stock_unavailable', { retry: true });
      } else {
        console.error('[stock]', err && err.name);
        fail(res, 500, 'server_error');
      }
    }
    return true;
  };
}

module.exports = {
  createStockRoutes, storeFromEnv, jsonStockStore, supabaseStockStore, checkStockDoc,
  lookupUnit, toBase, displayQty, matchItem, groupOf, ITEM_GROUPS,
  computeItems, stockView, reorderList, reorderText, computeInsights, computeReport, buildDemoStock, FESTIVALS,
  parseCsv, rowsFromCsv, parseLine, previewRows, readPhotoSarvam, linesOfText, MSG
};
