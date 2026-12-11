# ADR 001 — Durable storage for khatas (BACKLOG P0-1)

- Status: **Accepted** (architect, 9 Dec 2026). Builder: `backend-builder` (+ one small `frontend-builder` fix).
- Deadline context: finale Sun 13 Dec 2026. Must ship in hours, with a clean upgrade path.
- Prepares for P0-2 (Google sign-in via Supabase Auth) without a second migration.

## 1. Context — how it works today

- `server.js` keeps one JSON document per khata: `DATA_DIR/khata/<id>.json` (and `DATA_DIR/db.json`
  for the shared `default` khata used when no `X-Khata` header is sent).
- Document shape: `{ shop: {name, language, upi_id, owner_name}, customers: [...], entries: [...] }`.
  Balances are **not stored**; `customerView()` computes them from entries (invariant 1).
- The browser makes a random id (`[a-z0-9]{16,40}`, `localStorage.bk_khata`) and sends it as `X-Khata`.
  The server keeps up to 300 khatas in memory (LRU `slots` map) and writes the whole document with
  tmp-file + rename, **debounced 50 ms and fire-and-forget** (`saveDb()`): the API answers "saved"
  before the disk write happens.
- `/api/health` returns `{ ok: true }` and touches nothing.
- Offline queue (`public/app.js`): an entry that fails with **no HTTP status** (network down) goes to
  `localStorage.bk_queue` and is replayed every 15 s with the same `client_id`; the server de-duplicates
  by `client_id`. **Gap found:** an entry that fails with a status (e.g. 500/503) is shown as a toast and
  *not* queued, and `flushQueue()` *drops* a queued item on any status. So a database outage that returns
  503 would lose the entry silently. This ADR fixes that (step 9).
- Render free plan: ephemeral filesystem — "changes to the filesystem are lost on redeploy, restart, or
  spin-down"; free web services spin down after 15 min idle ([render.com/docs/free](https://render.com/docs/free)).
  So today **every live khata is wiped** on deploy or after 15 idle minutes.

## 2. Options (prices checked 9 Dec 2026; ₹ at ~₹88/US$)

| | **Supabase Postgres, Mumbai** | **Neon Postgres** | **Render persistent disk** | Render Postgres |
|---|---|---|---|---|
| Free tier | 500 MB DB, 5 GB egress, 50k auth MAU, 2 projects; no automatic backups ([pricing](https://supabase.com/pricing)) | 1 GB/project, 100 CU-h/month, 6 h restore window ([pricing](https://neon.com/pricing)) | **None** — disks need a paid service ([docs](https://render.com/docs/disks)) | 1 GB, **expires after 30 days** ([docs](https://render.com/docs/free)) |
| Pausing | Pauses after **7 days with no activity** → health check pings it | Compute suspends after 5 min idle, cold start on next query; no hard pause | n/a | Deleted after 30 + 14 days |
| India region (DPDP) | **Yes: South Asia (Mumbai) `ap-south-1`** ([regions](https://supabase.com/docs/guides/platform/regions)) | **No** — nearest is Singapore ([regions](https://neon.com/docs/introduction/regions)) | Singapore (where the app runs) | Singapore |
| Zero-dependency access | **Yes: PostgREST over HTTPS with `fetch`** | Has an HTTP SQL endpoint, but documented use is via its driver | Yes (`fs`) | **No**: needs `pg` driver (wire protocol) |
| Latency from Render Singapore | ~55–70 ms per write (SG↔Mumbai round trip; measure via `/api/health.ms`) | ~2–5 ms | ~0 | ~1 ms |
| Backup story | Free: our own `scripts/backup.js`. Pro ($25/mo): daily backups kept 7 days | 6 h point-in-time restore on free | Daily snapshot, 7 days | Paid only |
| Fit with P0-2 (Google login) | **Same project gives Supabase Auth**; `auth.users` sits next to our table | Separate auth (Neon Auth / other) | Need separate auth | Need separate auth |
| Cost: 10 / 1,000 / 10,000 shops | ₹0 / ₹0–2,200 (Pro advised once real shops rely on it) / ~₹2,200–3,500 (Pro + small compute) | ₹0 / ~₹1,300 / ~₹2,700+ | ₹660 instance ($7) + ₹22/GB — and one instance only, no zero-downtime deploys | ₹530+/mo after 30 days |
| Build effort | ~10–12 h | ~10–12 h + driver/HTTP-SQL quirks | ~1 h, but costs money now | ~8 h + adds a dependency |

Others considered and rejected quickly:
- **Firestore (asia-south1, Mumbai)**: India region and free tier, but the REST API needs OAuth tokens
  signed from a service-account key (more crypto code), and P0-2 would then use Firebase Auth instead of
  the planned Supabase Auth. More work, no gain.
- **SQLite on a disk / Turso / object storage (S3/R2)**: either needs a paid disk, a driver, or gives no
  transactions/conditional writes; none gives us auth in the same place. Not verified further.

## 3. Decision

**Supabase Postgres in Mumbai, reached with plain `fetch` to its REST API (PostgREST) using the secret
key, behind one small storage interface with two drivers: `json` (default; local, tests, offline demos)
and `supabase` (live).** Store **one row per khata holding the whole document as JSONB** for now.

In plain words: the khata moves from a file that Render throws away to a database in Mumbai that keeps
it. Supabase is free at our size, keeps data in India, can be reached without adding any library, and is
the same place Google sign-in (P0-2) will live. Neon is good but has no India region; a Render disk costs
money and still is not in India; Render's free Postgres deletes itself after 30 days.

### Why one JSONB row per khata (not one row per entry) — for a 4-day deadline
- The server already works on one in-memory document per khata. Swapping "write file" for "write row"
  changes ~1 function; every route, `customerView()`, merge, `/api/ask` stay untouched. Rows-per-entry
  would rewrite every route and the tests behind them — 2–3 days, too risky before Sunday.
- A khata is small: ~400 bytes/entry → a busy shop with 2,000 entries ≈ 0.8 MB. 500 MB free ≈ thousands
  of typical shops.
- The invariant stays enforced: the document has no balance field, and the table has a check that
  rejects any customer object carrying `balance` (see schema).
- **Upgrade path** (after the finale, when a khata passes ~1 MB or we need per-entry audit/helpers):
  normalise into `shops`, `customers`, `entries` tables; the storage interface stays the same, so only the
  driver changes. Note it in BACKLOG P1.

### Concurrency
- One Render instance → the in-memory slot is the single writer per khata. Writes for one khata are
  **serialised** through a per-slot promise chain.
- Each row has `version`. Every update is conditional: `PATCH ...?id=eq.X&version=eq.N` sets
  `version = N+1`. Zero rows updated = someone else wrote (second instance, manual edit, restore) →
  **conflict**: reload the remote row, merge (union of `customers` and `entries` by `id`, local copy wins
  for the same id; `shop` from local), retry once. If it still conflicts → 503 (client keeps the entry).
- This also makes P0-2's "same khata on two phones" safe: both phones go through the same server, and
  if we ever run two instances, the version check stops one overwriting the other.

## 4. Consequences

- Good: data survives deploys/restarts/spin-down; data at rest in India; no new npm dependency;
  tests stay offline on the json driver.
- Cost: each write now waits ~60–150 ms for Mumbai. Fine for a confirm card; reads are served from the
  in-memory cache so screens are not slower.
- **Honest DPDP note:** data is *stored* in Mumbai, but the app server still runs in Render Singapore, so
  it is *processed* there in memory. DPDP permits transfer outside India except to notified countries;
  moving compute to India (e.g. Cloud Run `asia-south1`) is a later step, not needed for the finale.
- Free Supabase has **no automatic backups** → `scripts/backup.js` is mandatory; move to Pro ($25/mo,
  daily backups) before the January pilot with real shops.
- Free project pauses after 7 days idle → `/api/health` touches the DB and an uptime pinger calls it
  every 5 min (also keeps the Render free instance awake).
- Voice clips (`DATA_DIR/audio`) stay on the ephemeral disk. They are kept ≤ 7 days by design anyway
  (P0-3); losing them on deploy is acceptable. Not in scope.
- Secret key = full database access. It lives only in Render → Environment and the local `.env` (git-ignored).
  Never in code, logs, error messages, URLs or chat.

## 5. Rollback

1. Run `node scripts/backup.js` (exports everything from Supabase to a local file).
2. In Render → Environment set `STORAGE=json` (or delete it) and redeploy. The app works exactly as
   before (non-durable). Optionally `node scripts/backup.js restore <file>` into the json driver locally.
3. The Supabase project can stay untouched; nothing else depends on it until P0-2.

---

## 6. Implementation plan

### 6.1 Storage interface — new file `storage.js` (CommonJS, zero dependencies)

A separate file keeps `server.js` readable and makes the drivers unit-testable. `Dockerfile` must copy it.

```js
// storage.js
class StorageError extends Error { /* .code: 'unavailable' | 'conflict' | 'bad_config'; .status = 503 */ }

createStorage(opts) → storage
// opts: { driver: 'json'|'supabase', dataDir, url, key, table = 'khata', fetch = globalThis.fetch, timeoutMs = 5000 }

storage.name                                   // 'json' | 'supabase'
await storage.loadKhata(id)                    // → { data, version } | null   (null = never saved)
await storage.saveKhata(id, data, { version }) // version = what we loaded (0 = new row)
                                               // → { version: newVersion }
                                               // throws StorageError('conflict') | StorageError('unavailable')
await storage.listKhataIds()                   // → string[] (sorted)
await storage.deleteKhata(id)                  // → void (idempotent)
await storage.health()                         // → { ok: boolean, driver, ms }  never throws
// for scripts/backup.js:
await storage.exportAll(onRow)                 // streams { id, data, version, updated_at } page by page (500/page)
```

Rules for both drivers:
- `id` is `'default'` or matches `/^[a-z0-9]{16,40}$/`; anything else → throw before any I/O.
- Errors never contain the key, the full URL with query, or khata contents. Log `id` + status code only.

### 6.2 `json` driver (default; used by all tests)
- Same files as today: `default` → `DATA_DIR/db.json`, others → `DATA_DIR/khata/<id>.json`.
- `saveKhata` writes immediately (tmp + rename, as `writeSlot` does now) and returns `version + 1`;
  version is kept in memory only (json has no other writers). `loadKhata` returns `{ data, version: 1 }`
  if the file exists, else `null`.
- `listKhataIds` = `readdir(KHATA_DIR)` (+ `'default'` if `db.json` exists). `deleteKhata` = `unlink` (ignore ENOENT).
- `health` = `fs.access(DATA_DIR, W_OK)`.

### 6.3 `supabase` driver (PostgREST over HTTPS)

Headers on every call: `apikey: <key>`, `Content-Type: application/json`; **also**
`Authorization: Bearer <key>` only if the key is a legacy JWT (starts with `eyJ`). New `sb_secret_…` keys
go in `apikey` only ([api-keys docs](https://supabase.com/docs/guides/api/api-keys)). Every call uses
`signal: AbortSignal.timeout(timeoutMs)`. Base = `${url}/rest/v1/${table}`.

| Method | Request | Success | Mapping |
|---|---|---|---|
| loadKhata | `GET ?id=eq.<id>&select=data,version` | `[]` → `null`; `[row]` → row | |
| saveKhata, version 0 | `POST` body `{id, data, version: 1}`, `Prefer: return=minimal` | 201 → `{version:1}` | 409 → `conflict` |
| saveKhata, version N | `PATCH ?id=eq.<id>&version=eq.N&select=version` body `{data, version: N+1}`, `Prefer: return=representation` | `[{version}]` | `[]` → `conflict` |
| listKhataIds | `GET ?select=id&order=id&limit=1000&offset=k` (loop) | ids | |
| exportAll | `GET ?select=id,data,version,updated_at&order=id&limit=500&offset=k` (loop) | rows | |
| deleteKhata | `DELETE ?id=eq.<id>` | 204 | |
| health | `GET ?select=id&limit=1` | 200 → `{ok:true, ms}` | anything else → `{ok:false}` |

Error mapping: network error, timeout, 5xx, 401/403 (bad key) → `StorageError('unavailable')`
(401/403 also logged once as "check SUPABASE_SERVICE_KEY", without the key). Retry **once** after
300 ms for network errors/5xx on GET and PATCH (a PATCH retry is safe: if the first one landed, the retry
gets `[]` → conflict → reload/merge finds the entry already there).

### 6.4 Table schema (run once in Supabase → SQL Editor)

```sql
-- Bol-Khata: one row per khata. Balances are never stored: computed from entries.
create table if not exists public.khata (
  id            text primary key
                check (id = 'default' or id ~ '^[a-z0-9]{16,40}$'),
  data          jsonb not null
                check (jsonb_typeof(data) = 'object'
                       and data ? 'shop' and data ? 'customers' and data ? 'entries'
                       -- invariant 1: no stored balance on any customer
                       and not (data -> 'customers' @? '$[*].balance')),
  version       integer not null default 1 check (version > 0),
  -- P0-2: the Google (Supabase Auth) user who owns this khata; null = guest khata
  owner_user_id uuid unique references auth.users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create or replace function public.khata_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists khata_touch on public.khata;
create trigger khata_touch before update on public.khata
  for each row execute function public.khata_touch();

-- Only our server (secret / service_role key) may touch this table. Browsers get nothing.
alter table public.khata enable row level security;
revoke all on public.khata from anon, authenticated;
grant select, insert, update, delete on public.khata to service_role;
```

How P0-2 plugs in (no data migration needed):
- Signed-in user: server verifies the Supabase JWT, takes `sub`, finds `khata where owner_user_id = sub`.
- Guest signs in: `PATCH khata?id=eq.<guestId>&owner_user_id=is.null` with `{owner_user_id: sub}` — the
  guest's data simply becomes theirs. Second device: same `sub` → same row.
- `on delete cascade`: deleting the Google account erases the shop (DPDP right to erasure).
- P0-2 adds `storage.findKhataByOwner(userId)` and `storage.claimKhata(id, userId)` to the same interface.

### 6.5 Changes in `server.js`
1. Replace the storage block (`openSlot`, `writeSlot`, `loadDb`, `saveDb`) with:
   - `const storage = createStorage(configFromEnv())` at start-up.
   - `async getSlot(key)`: cache hit → move to end of LRU, return. Miss → de-duplicate concurrent loads
     (`loading` Map of promises) → `storage.loadKhata(key)` → slot `{ key, db, version, chain: Promise.resolve() }`.
     If `null`: `db = freshDb()`, `version = 0` and **do not write yet** (lazy create: a visitor who only
     looks never creates a row; avoids junk rows from bots).
   - `async commit()`: replaces every `saveDb()` call (11 call sites). Chains onto `slot.chain`; inside,
     takes a snapshot of `slot.db`, calls `storage.saveKhata(key, snapshot, { version })`, stores the new
     version. On `conflict`: reload, merge (§3), retry once. On failure: **evict the slot from the cache**
     (so the half-applied in-memory change is dropped and the next request re-reads the truth from the
     database) and throw `StorageError` (status 503).
   - Every mutating route does `await commit()` **before** sending its success response. A 201 for
     `/api/entries` therefore means "it is in Mumbai", never "it is in memory".
   - LRU eviction only drops slots whose chain is idle (no pending write).
2. Request entry point: `const slot = await getSlot(k)`; a load failure → 503.
3. Central `catch`: `StorageError` → `send(res, 503, { error: 'storage_unavailable', retry: true })`
   with the user-facing message coming from the client strings table (no internals).
4. `/api/health`: `await storage.health()` (cache the result 20 s so Docker's 30 s healthcheck + the pinger
   don't hammer it) → **always HTTP 200** `{ ok: true, storage: 'supabase', db: 'ok'|'down', ms }`.
   Always 200 so Render does not restart-loop the app during a Supabase blip; the uptime pinger alerts on
   the keyword `"db":"ok"` being absent.
5. Start-up: if `STORAGE=supabase` and `SUPABASE_URL` or `SUPABASE_SERVICE_KEY` is missing → log a
   clear error and **exit(1)**. Never fall back to json silently in production (that is exactly the
   data-loss bug we are fixing). Log one line: `storage: supabase (Mumbai) | db ok 64 ms` — never the key.
6. Export a factory for tests: `module.exports = { createApp({ storage }) , server, ... }` so a test can
   inject a fake or failing storage. Keep existing exports working.

### 6.6 Environment variables

| Name | Where | Value |
|---|---|---|
| `STORAGE` | Render, `.env` | `json` (default) or `supabase` |
| `SUPABASE_URL` | Render, `.env` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | Render, `.env` | the **secret** key (`sb_secret_…`, or legacy `service_role`). Server-only. |
| `SUPABASE_TABLE` | optional | default `khata` (tests may use another) |

- Add them (empty) to `.env.example` with a comment. Never put values in code, tests, commits or chat.
- The server does not read `.env` today. Change `npm start` to `node --env-file-if-exists=.env server.js`
  (Node ≥ 22.9; Docker uses node 22) and set `engines.node` to `>=22.9`. Playwright's `webServer` must
  set `STORAGE: 'json', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: ''` explicitly so e2e never touches the
  real database.

### 6.7 `scripts/backup.js`
- `node --env-file-if-exists=.env scripts/backup.js` → uses `createStorage` with the same env, calls
  `exportAll`, writes `backups/bolkhata-YYYY-MM-DD-HHmm.json` =
  `{ exported_at, driver, count, khatas: [{ id, version, updated_at, data }] }`, then prints
  "N khatas saved to backups/…" (no contents). Exit code ≠ 0 on any failure.
- `node scripts/backup.js restore <file> [--only <id>]` → writes each khata into the current `STORAGE`
  driver (version 0 insert, or overwrite after loading current version). Asks "type yes" before
  overwriting. Used for rollback and disaster recovery.
- Add `backups/` to `.gitignore`. Real shop data must not go to GitHub (Actions artifacts are stored
  outside India) — run it from Sahil's Mac nightly, or rely on Supabase Pro daily backups from January.
- Add `"backup": "node --env-file-if-exists=.env scripts/backup.js"` to `package.json`.

### 6.8 Failure behaviour (never lose an entry silently)
- Supabase down / slow (> 5 s) → `/api/entries` returns **503** `storage_unavailable` and nothing is kept
  in server memory.
- Browser (fix in `public/app.js`, step 9): treat **no status or status ≥ 500** as "offline": put the entry
  in `bk_queue`, show the existing "Internet nahi hai. Baad mein bhejenge." card, retry every 15 s with the
  same `client_id`. Only 4xx (bad request) is shown as an error and not retried. `flushQueue()` must
  `break` (keep the item) on ≥ 500, and drop only on 4xx.
- Server de-duplicates by `client_id`, so a retry after a write that actually landed is never double-counted.
- Reads keep working from the in-memory cache while the database is down; a khata not yet in memory
  returns 503 and the app shows its offline state.

### 6.9 Build steps

| # | Who | Files | Proved by |
|---|---|---|---|
| 1 | backend-builder | `storage.js`: `StorageError`, `createStorage`, json driver | `test/storage.test.js`: json round-trip in a tmp dir; `loadKhata` of unknown id → null; bad id throws; delete idempotent |
| 2 | backend-builder | `storage.js`: supabase driver | `test/storage-supabase.test.js` with a **fake `fetch`** passed in `opts.fetch` that records calls and returns canned `Response`s: asserts URL/query, `apikey` header present, key **not** in URL, `Bearer` only for `eyJ…` keys; `[]` → null; PATCH `[]` → conflict; 409 → conflict; 500 twice / reject / timeout → `unavailable`; error messages contain no key; pagination of `listKhataIds`/`exportAll` |
| 3 | backend-builder | `server.js`: async `getSlot`, `commit`, lazy create, 503 mapping, start-up check, `createApp` export | `test/server-storage.test.js`: start the app on a random port with an injected in-memory fake storage; add entry → restart app with same storage → entry still there; storage that throws → `POST /api/entries` 503 and `GET /api/state` does not show it; storage recovers → replay same `client_id` → saved exactly once |
| 4 | backend-builder | `server.js` conflict merge | unit test: remote has entry A, local has entry B, same version clash → saved doc has A and B, no duplicates |
| 5 | backend-builder | `/api/health` | test: `db: 'ok'` with healthy fake, `db: 'down'` (still HTTP 200) with failing fake |
| 6 | backend-builder | `e2e/fixtures/fake-supabase.js`: ~80-line in-memory PostgREST imitation (GET/POST/PATCH/DELETE on `/rest/v1/khata` with `eq.` filters, version check, 409) | used by steps 3 and 7 |
| 7 | backend-builder | `playwright.supabase.config.js` (webServer starts fake-supabase + `STORAGE=supabase SUPABASE_URL=http://localhost:<p>`), runs `ledger.spec.js` + `setup.spec.js` | `npx playwright test -c playwright.supabase.config.js` green; add to `test:all` |
| 8 | backend-builder | `scripts/backup.js`, `package.json` scripts, `.gitignore`, `.env.example`, `playwright.config.js` env pinning | test: backup against json driver in tmp dir → file has all ids; restore into empty dir → identical docs |
| 9 | frontend-builder | `public/app.js`: queue on status ≥ 500, `flushQueue` keeps items on ≥ 500; bump `CACHE` in `sw.js` | e2e: `page.route('/api/entries', 503)` → offline card + bar shows 1; unroute → within 20 s saved once, balance correct |
| 10 | devops-release (with Sahil's OK) | `Dockerfile` (`COPY storage.js`), Render env vars, uptime pinger on `/api/health` keyword `"db":"ok"` every 5 min | after deploy: add an entry, trigger manual redeploy, entry still there; `/api/health` shows `db: ok` |
| 11 | code-reviewer + security-auditor | review | key never logged/returned; RLS on; 503 path |

Nothing to migrate: the live disk is wiped on every deploy anyway, so the first deploy with
`STORAGE=supabase` starts with an empty table. Tell Sahil: khatas made on the live site before this
deploy are gone (as they would be on any redeploy).

**Estimate:** steps 1–8 ≈ 9–10 h backend-builder, step 9 ≈ 1 h frontend-builder, step 10 ≈ 0.5 h,
review ≈ 1 h → **~12 hours of agent work**, plus ~20 minutes of Sahil's clicks (below).

---

## 7. Sahil's steps: create the Supabase project (about 20 minutes, no code)

Keys are passwords. **Never paste them in the chat, in GitHub, or in a message.** Paste them only into
Render and into your own `.env` file.

**A. Make the project**
1. Open <https://supabase.com> → **Start your project** → sign in with GitHub or Google.
2. If asked, create an organization: name `Bol-Khata`, plan **Free** → **Create organization**.
3. **New project**:
   - Project name: `bol-khata`
   - Database password: click **Generate a password**, then save it in your password manager
     (the app does not need it; it is only for emergencies).
   - Region: **South Asia (Mumbai)** — important, it cannot be changed later.
   - If you see security options: leave **Enable Data API** switched **on**.
   - Click **Create new project**. Wait 1–2 minutes until it says the project is ready.

**B. Make the table**
4. Left menu → **SQL Editor** → **New query**.
5. Paste the SQL from section 6.4 of this document (the agent can show it to you) → **Run**.
   You should see "Success. No rows returned".
6. Left menu → **Table Editor**: a table called `khata` is there, with a small "RLS enabled" label.

**C. Copy the two values (do not paste them in chat)**
7. Left menu → **Project Settings** (gear) → **API Keys**.
   - Under **Secret keys**, create one if none exists (name it `render-server`), then click to reveal
     and **copy** it. This is `SUPABASE_SERVICE_KEY`. (If you only see a legacy `service_role` key,
     that works too.) Do **not** use the "publishable"/`anon` key.
8. Click **Connect** at the top of the project (or Project Settings → Data API) and copy the
   **Project URL** (looks like `https://abcdxyz.supabase.co`). This is `SUPABASE_URL`.

**D. Put them in Render (the live site)**
9. <https://dashboard.render.com> → the `bol-khata` service → **Environment** → **Add Environment Variable**, three times:
   - `STORAGE` = `supabase`
   - `SUPABASE_URL` = (paste the Project URL)
   - `SUPABASE_SERVICE_KEY` = (paste the secret key)
10. Click **Save changes** — choose **Save only** (do not deploy) if Render offers it. Only deploy after the
    builder's code is merged and you have said yes; the old code ignores these values anyway.

**E. On your Mac (only if you want to test against the real database locally)**
11. In Finder open the `bol-khata` folder, press **Cmd+Shift+.** to show hidden files, open `.env` with
    TextEdit (if it does not exist, duplicate `.env.example` and rename it to `.env`).
12. Add the same three lines (`STORAGE=supabase`, `SUPABASE_URL=…`, `SUPABASE_SERVICE_KEY=…`) and save.
    Set `STORAGE=json` again when you are done, so local tests never touch real data.

**F. Tell the lead "Supabase done"** (no keys). The lead checks `/api/health` shows `"db":"ok"` after deploy.

## Sources
- Supabase pricing & free-plan pause: https://supabase.com/pricing
- Supabase regions (Mumbai `ap-south-1`): https://supabase.com/docs/guides/platform/regions
- Supabase API keys (`sb_secret_` in `apikey` header, legacy keys deprecated early 2027): https://supabase.com/docs/guides/api/api-keys
- Supabase REST auth headers: https://supabase.com/docs/guides/api/creating-routes
- Neon pricing / regions (no India): https://neon.com/pricing · https://neon.com/docs/introduction/regions
- Render free plan (ephemeral FS, 15-min spin-down, free Postgres 30-day expiry): https://render.com/docs/free
- Render disks (paid only, daily snapshots, no zero-downtime deploys): https://render.com/docs/disks · https://render.com/pricing

---
**For Sahil, in 3 lines:**
1. Your shops' data will be kept in a free Supabase database in Mumbai, so a redeploy or restart no longer wipes it.
2. You do ~20 minutes of clicks (section 7) and paste two keys into Render only — never into chat.
3. If the database is ever down, the app keeps the entry on the phone and sends it later; nothing is lost.
