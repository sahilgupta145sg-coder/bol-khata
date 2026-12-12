// Voice clips kept next to entries (audit H2/M5, BACKLOG P0-3). Zero dependencies.
// Each khata's clips live in AUDIO_DIR/<khata>/ and are served only to that khata.
// Clips are capped (1 MB, 20 s where the format tells us), checked by their first bytes (not the
// Content-Type the browser claims), and deleted after 7 days and on "start afresh".
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 1e6;
const MAX_SECONDS = 20;
const KEEP_MS = 7 * 86400000;
const ID_RE = /^a_[a-f0-9]{10}\.(wav|webm|ogg|m4a)$/;
const KHATA_RE = /^([a-z0-9]{16,40}|default)$/;
const MIME = { wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4' };

// What the bytes really are: WAV (RIFF....WAVE), WebM/Matroska (EBML), Ogg, MP4/M4A (....ftyp).
function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (buf.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (buf.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  return null;
}

// Length of a WAV clip in seconds from its header (fmt byte rate + data size); null if unreadable.
// Other formats from MediaRecorder carry no reliable duration, so only the byte cap applies to them.
function wavSeconds(buf) {
  let off = 12, byteRate = 0, data = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4), size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ' && off + 16 <= buf.length) byteRate = buf.readUInt32LE(off + 16);
    if (id === 'data') { data = Math.min(size, buf.length - off - 8); break; }
    off += 8 + size + (size % 2);
  }
  return byteRate > 0 ? data / byteRate : null;
}

// Checks a clip; returns { ok, ext, seconds } or { ok: false, error } (error = a MSG key in server.js)
function checkClip(buf, { maxSeconds = MAX_SECONDS, only } = {}) {
  if (!buf || !buf.length) return { ok: false, error: 'bad_audio' };
  const ext = sniff(buf);
  if (!ext || (only && !only.includes(ext))) return { ok: false, error: 'bad_audio' };
  const seconds = ext === 'wav' ? wavSeconds(buf) : null;
  if (ext === 'wav' && seconds == null) return { ok: false, error: 'bad_audio' };
  if (seconds != null && seconds > maxSeconds + 0.5) return { ok: false, error: 'audio_too_long' };
  return { ok: true, ext, seconds };
}

function createAudioStore(root) {
  const dirOf = (khata) => {
    if (!KHATA_RE.test(khata)) throw new Error('bad khata id');
    return path.join(root, khata);
  };
  return {
    root,
    save(khata, buf, ext) {
      const dir = dirOf(khata);
      fs.mkdirSync(dir, { recursive: true });
      const aid = 'a_' + crypto.randomBytes(5).toString('hex') + '.' + ext;
      fs.writeFileSync(path.join(dir, aid), buf);
      return aid;
    },
    // a clip of this khata, or null (wrong khata, bad id, missing, expired)
    find(khata, aid) {
      if (!ID_RE.test(aid)) return null;
      const f = path.join(dirOf(khata), aid);
      try {
        const st = fs.statSync(f);
        if (Date.now() - st.mtimeMs > KEEP_MS) return null;
        return { file: f, size: st.size, type: MIME[aid.split('.').pop()] };
      } catch (e) { return null; }
    },
    removeKhata(khata) { fs.rmSync(dirOf(khata), { recursive: true, force: true }); },
    // all clips of one khata into another (guest merged into an account); ids are random, never clash
    moveKhata(from, to) {
      const src = dirOf(from), dst = dirOf(to);
      let files = [];
      try { files = fs.readdirSync(src); } catch (e) { return 0; }
      fs.mkdirSync(dst, { recursive: true });
      for (const f of files) if (ID_RE.test(f)) fs.renameSync(path.join(src, f), path.join(dst, f));
      fs.rmSync(src, { recursive: true, force: true });
      return files.length;
    },
    // delete clips older than 7 days (and folders left empty); returns how many files went
    sweep(keepMs = KEEP_MS) {
      let n = 0;
      let dirs = [];
      try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return 0; }
      for (const d of dirs) {
        const p = path.join(root, d.name);
        if (!d.isDirectory()) {
          // clips from before per-khata folders: nobody can play them any more
          try { fs.unlinkSync(p); n++; } catch (e) { /* gone */ }
          continue;
        }
        let files = [];
        try { files = fs.readdirSync(p); } catch (e) { continue; }
        for (const f of files) {
          try { if (Date.now() - fs.statSync(path.join(p, f)).mtimeMs > keepMs) { fs.unlinkSync(path.join(p, f)); n++; } } catch (e) { /* gone */ }
        }
        try { if (!fs.readdirSync(p).length) fs.rmdirSync(p); } catch (e) { /* not empty or gone */ }
      }
      return n;
    }
  };
}

// Disk guard (audit H2): refuse new clips when the data disk has little room left, so khata saves
// (which matter far more than voice clips) keep working. A free-space floor, not a percentage:
// a big disk at 90 % still has gigabytes free, a tiny container disk at 50 % may not.
const MIN_FREE_BYTES = 256 * 1024 * 1024;
let diskCache = { at: 0, busy: false, dir: null };
function diskBusy(dir, minFree = MIN_FREE_BYTES) {
  if (diskCache.dir === dir && Date.now() - diskCache.at < 60000) return diskCache.busy;
  let busy = false;
  try { const s = fs.statfsSync(dir); busy = s.bavail * s.bsize < minFree; } catch (e) { busy = false; }
  diskCache = { at: Date.now(), busy, dir };
  return busy;
}

module.exports = { sniff, wavSeconds, checkClip, createAudioStore, diskBusy, ID_RE, MAX_BYTES, MAX_SECONDS, KEEP_MS };
