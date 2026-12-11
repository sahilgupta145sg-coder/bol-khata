#!/usr/bin/env node
// Back up (or restore) every khata from the storage chosen by STORAGE (json | supabase).
//   node --env-file-if-exists=.env scripts/backup.js                         -> backups/bolkhata-YYYY-MM-DD-HHmm.json
//   node --env-file-if-exists=.env scripts/backup.js restore <file> [--only <id>] [--yes]
// Prints counts and file names only, never khata contents or keys. Exit code 1 on any failure.
// Backup files hold real shop data: they stay on this machine (the folder git-ignores itself).
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { createStorage, configFromEnv, checkId } = require('../storage.js');

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

async function backup({ storage, outDir, print = console.log }) {
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const ignore = path.join(outDir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# real shop data: never commit\n*\n');
  const khatas = [];
  await storage.exportAll((r) => { khatas.push({ id: r.id, version: r.version, updated_at: r.updated_at, data: r.data }); });
  const file = path.join(outDir, `bolkhata-${stamp()}.json`);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ exported_at: new Date().toISOString(), driver: storage.name, count: khatas.length, khatas }), { mode: 0o600 });
  fs.renameSync(tmp, file);
  const rel = path.relative(process.cwd(), file);
  print(`${khatas.length} khatas saved to ${rel.startsWith('..') ? file : rel}`);
  return { file, count: khatas.length };
}

// confirm(question) -> Promise<boolean>; asked once if any khata would be overwritten.
async function restore({ storage, file, only = null, confirm, print = console.log }) {
  const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!dump || !Array.isArray(dump.khatas)) throw new Error('not a Bol-Khata backup file');
  if (only !== null) checkId(only);
  const todo = dump.khatas.filter((k) => only === null || k.id === only);
  if (only !== null && !todo.length) throw new Error('that khata id is not in the backup file');
  const current = new Map();
  for (const k of todo) { checkId(k.id); current.set(k.id, await storage.loadKhata(k.id)); }
  const overwrites = todo.filter((k) => current.get(k.id)).length;
  if (overwrites && !(await confirm(`${overwrites} khata(s) already exist in ${storage.name} storage and will be overwritten. Type yes to continue: `))) {
    print('Nothing restored.');
    return { count: 0 };
  }
  let n = 0;
  for (const k of todo) {
    const cur = current.get(k.id);
    await storage.saveKhata(k.id, k.data, { version: cur ? cur.version : 0 });
    n++;
  }
  print(`${n} khatas restored into ${storage.name} storage`);
  return { count: n };
}

function askYes(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim().toLowerCase() === 'yes'); }));
}

async function main(argv) {
  const storage = createStorage(configFromEnv());
  if (argv[0] === 'restore') {
    const file = argv[1];
    if (!file) throw new Error('usage: scripts/backup.js restore <file> [--only <id>] [--yes]');
    const i = argv.indexOf('--only');
    const only = i > 0 ? argv[i + 1] : null;
    const yes = argv.includes('--yes');
    await restore({ storage, file, only, confirm: yes ? async () => true : askYes });
  } else {
    await backup({ storage, outDir: path.join(__dirname, '..', 'backups') });
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => {
    // StorageError messages are already free of keys and contents; other errors: show the kind only
    console.error('Backup failed: ' + (e && e.name === 'StorageError' ? e.message : (e && e.code) || (e && e.message) || 'error'));
    process.exit(1);
  });
}

module.exports = { backup, restore, stamp };
