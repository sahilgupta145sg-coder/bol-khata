// Field checks for what the phone sends (audit M2, C1 alias caps). Zero dependencies.
// Rule of thumb: drop or default a bad *optional* field (so an offline entry replayed later is never
// lost over a cosmetic field), refuse only what would change money or identity.
'use strict';
const { ID_RE: AUDIO_ID_RE } = require('./audio.js');

const LANGS = ['hi', 'en', 'mr', 'ta', 'bn', 'gu'];
const PHONE_SOURCES = ['keypad', 'contact', 'voice', 'voice-customer'];
const CLIENT_ID_RE = /^[\w-]{1,64}$/;
const MAX_ALIASES = 10;
const ALIAS_LEN = 40;
const YEAR_MS = 366 * 86400000;

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const lang = (v, fallback) => (LANGS.includes(v) ? v : fallback);
const phoneSource = (v) => (PHONE_SOURCES.includes(v) ? v : 'keypad');
const clientId = (v) => (typeof v === 'string' && CLIENT_ID_RE.test(v) ? v : null);

// strings only, trimmed, ≤40 chars, no blanks, no repeats, at most 10
function aliases(list, canonical) {
  const out = [], seen = new Set();
  for (const a of Array.isArray(list) ? list : []) {
    const s = str(a, ALIAS_LEN);
    const k = canonical ? canonical(s) : s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k); out.push(s);
    if (out.length >= MAX_ALIASES) break;
  }
  return out;
}

// items: ≤20 of { name ≤40, qty number|null, unit ≤10|null }; anything else is dropped
function items(list) {
  const out = [];
  for (const it of Array.isArray(list) ? list.slice(0, 20) : []) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    const name = str(it.name, 40);
    if (!name) continue;
    const qty = typeof it.qty === 'number' && isFinite(it.qty) && it.qty >= 0 && it.qty <= 1e6 ? it.qty : null;
    const unit = str(it.unit, 10) || null;
    out.push({ name, qty, unit });
  }
  return out;
}

const audioId = (v) => (typeof v === 'string' && AUDIO_ID_RE.test(v) ? v : null);

// an entry's time: within the last year and not in the future (a little clock skew allowed);
// otherwise "now", so a phone with a wrong clock cannot make dues look years overdue
function createdAt(v, now = Date.now()) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (isNaN(t) || t < now - YEAR_MS || t > now + 10 * 60000) return new Date(now).toISOString();
  return new Date(t).toISOString();
}

const confidence = (v) => (typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

// money: a finite number (or numeric string) in 0 < x ≤ 1 crore, rounded to paise; else null
function amount(v) {
  const a = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  if (!isFinite(a) || a <= 0 || a > 10000000) return null;
  return Math.round(a * 100) / 100;
}

module.exports = { LANGS, PHONE_SOURCES, MAX_ALIASES, ALIAS_LEN, str, lang, phoneSource, clientId, aliases, items, audioId, createdAt, confidence, amount };
