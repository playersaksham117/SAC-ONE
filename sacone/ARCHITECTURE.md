# SACONE / BillEase Suite — Architecture & Code Audit

_Last reviewed: 3 Dec 2026_

## 1. System at a glance

| App | Stack | Role | Runs on |
|-----|-------|------|---------|
| `sacone-api` | Node 20+ · Express 4 · better-sqlite3 (Mongo-ready repos) | System of record: products, stock engine, POS, parties, finance, approvals | Server / shop PC (`:4000`) |
| `sacone-erp` | Next.js 14 (App Router) · Tailwind · Recharts | Back-office web app | Any browser — desktop, tablet, phone |
| `sacone-owner` | Next.js 14 · Tailwind · Recharts | Owner app: the owner's own P&L, income & expense and uploads (own database file) | Any browser (`:3001`) |
| `sac-pos` | Expo SDK 57 · React Native 0.86 · TypeScript · zustand + AsyncStorage | Offline-first mobile POS (the only POS) | Android · iOS · web |

The legacy Flutter POS (`billease pos/`, deleted), GST Billing (`desktop-apps/`) and SpendSight (`mobile-apps/`) were retired in favour of SAC-POS; see §6.

```
┌────────────────────────────┐       /api/v1/sync (device key)        ┌──────────────────────────────┐
│ SAC-POS (Expo)             │ ─ push sales/returns/payments/cust ──▶ │ sacone-api                   │
│  offline store, Login ID   │ ◀─ pull products/stock/customers ───── │  routes → services → repos   │
│  + PIN, RBAC from ERP role │ ◀─ staff status (role, permissions) ── │  inventory movement engine   │
└────────────────────────────┘                                        │  pos_sync_inbox (idempotent) │
                                                                      └──────────────▲───────────────┘
                                    /api/* (session token + RBAC)                    │
                                   ┌─────────────────────────────────────────────────┘
                                   │ sacone-erp (Next.js :3000)  ·  sacone-owner (Next.js :3001, owner books)
```

## 2. What was wrong (audit findings)

### 2.1 Integration — **critical**
- The POS pushed to `/api/v1/sync/*`, but **sacone-api had no such endpoints** — POS and ERP were not connected at all.
- The POS sent both `sales` **and** `SALE` stock events; any server applying both would **double-deduct stock**.
- On a failed push the POS queued the batch **and** left rows unsynced → the same sales were sent twice on recovery (duplicate invoices on a non-idempotent server).
- Pull cursors used the **terminal clock** and advanced even when a page failed → silently skipped product updates.
- Sale timestamps were sent as local time without an offset.

### 2.2 sacone-api
| Finding | Severity | Status |
|---------|----------|--------|
| `index.js` hand-wired 35 routers + app + listener in one file (untestable) | Medium | **Fixed** → `app.js` (factory) + `routes/registry.js` (single mount table) + thin `index.js` |
| CORS single origin; server bound to localhost only; 100 kb JSON limit | Medium | **Fixed** → `CORS_ORIGIN` list, `HOST=0.0.0.0`, `JSON_BODY_LIMIT` |
| `PosService.checkout` rejects offline sales for stock/credit | High for sync | **Fixed** → `offlineSync` option records + warns |
| Two different `WarehouseRepository` classes (`sqlite/inventory.js`, `sqlite/warehouse.js`) | Medium | **Fixed** → the unused copy in `inventory.js` was removed |
| `checkout()` / `createReturn()` not wrapped in one DB transaction (partial writes possible on crash) | Medium | **Fixed** → both run in one transaction on every path (ERP, quotations, sync) |
| No request validation layer (ad-hoc checks in services) | Medium | Open — add zod schemas per route |
| No automated test runner; `scripts/test-inventory-stock.js` fails on the current code (posts a POS-only movement type via `/movements`) | Medium | **Partly fixed** → `npm test` (`node --test` in `test/` + the share-link script) runs in CI. The live-server scripts (`test-pos-*`, `test-inventory-stock`) still need moving |
| No login rate limiting; default `Admin@123` seeded | High (prod) | **Fixed** → `core/login-guard.js`: 20 sign-ins per address / 5 min on password, owner-key and POS PIN sign-in; 5 wrong passwords lock the account 15 min; the setup password must be changed before anything else; the login page is no longer pre-filled |
| Session tokens stored as-is in `sessions.token` | High | **Fixed** → stored as `sha256:<hash>` (`core/session-token.js`); older rows are hashed at start-up |
| `/health` showed environment, server mode and database driver | Low | **Fixed** → up/down only |
| Gzip with `gzipSync` blocked the server on big replies | Medium | **Fixed** → replies over 64 KB are compressed asynchronously |
| CEO dashboard (87 queries) recomputed on every view | Medium | **Fixed** → cached per firm, year, user and filters until the next write (`core/write-cache.js`) |
| `repositories/sqlite/ceo-dashboard.js` is 1,600 lines | Low | Open — split by widget |
| No request validation layer; global 5 MB JSON limit | Medium | Open — zod schemas per route, smaller limit except imports and sync |

### 2.3 sacone-erp
| Finding | Severity | Status |
|---------|----------|--------|
| Fixed 256 px sidebar, `p-8` padding — **unusable on phones** | High | **Fixed** → responsive `AppShell` (drawer < 1024 px, sticky header, viewport meta) |
| No UI for POS terminals / sync | High | **Added** `/admin/pos-devices` (Devices · POS users · Sync inbox) |
| Page files of 35–52 KB (`products`, `pos`, `warehouse`, `crm`, `finance`) | Medium | Open — split into `components/<module>/*` + hooks |
| Session token in `localStorage` (XSS-exfiltratable) | Medium | Fixed — ERP / Owner sessions are an httpOnly `SameSite=Lax` cookie (Secure over HTTPS), honoured only with the `X-Sacone-App` header (CSRF guard); Bearer tokens remain for SAC-POS and scripts |
| No data-fetch layer (each page re-implements loading/error state) | Low | Open — `useApi()` hook or SWR |

### 2.4 POS: replaced by SAC-POS
The Flutter POS had multi-thousand-line screen files, unsalted PINs, no ERP roles and a separate mobile wrapper.
It was replaced by **SAC-POS**, a fresh Expo app with:
- sign-in with a Login ID (or email) and a PIN set in the ERP and checked by the server (hashed, with lockout); offline unlock with a salted-hash PIN, 5 attempts, a 7-day grace period and deactivation picked up on sync
- screens and actions gated by ERP permission keys (`src/domain/permissions.ts`), re-checked by the server through `erp_user_id`
- a pure domain layer (tax, validation, payloads) unit-tested against the server's `calculateCartTotals`
- a sync engine that pushes before it pulls, uses server-time cursors, re-maps local customers to ERP customers and retries items flagged for review

## 3. Layering rules (keep the code clean)

**API**
```
routes/*.js          HTTP only: parse req → call service → sendSuccess
services/*.js        business rules, permission checks, audit log, transactions
repositories/sqlite  SQL only, returns mapped camelCase objects (Mongo stubs mirror contracts.js)
core/                pure helpers (no DB)
```
- Stock changes **only** through `inventoryMovementService`.
- New module = migration `0NN_*.sql` + repo + service + router + one line in `routes/registry.js` + permission in `core/constants.js`.

**ERP web**
```
lib/navigation.js    single nav catalog (sidebar, home cards, guards)
lib/api.js           fetch wrapper (token, envelope, errors)
components/ui.jsx, components/module-ui.jsx   shared primitives — reuse, don't restyle
app/(dashboard)/<section>/<module>/page.jsx   thin page; heavy panels → components/<module>/
```

**SAC-POS (Expo)**
```
src/app/        screens (expo-router), UI only, no business rules
src/services/   use-cases (completeSale, createReturn, …): validate + permission check + write to ledger
src/domain/     pure TS: types, tax (mirrors server), validation, permissions, payloads (no React, no IO)
src/store/      zustand persisted stores: device, session, catalog, ledger, cart
src/sync/       push/pull engine
src/api/        typed HTTP client
src/ui/         design system: reuse components.tsx, don't restyle per screen
```
- Dependency direction: app → services → store/domain. The domain layer imports nothing.

## 3a. Firms and financial years

Each firm keeps fully separate books.

- **Core file** (`DATABASE_PATH`, e.g. `data/sacone.db`): users, roles, sessions, the `firms` list and `user_firms` access, plus the books of the first firm.
- **Firm files** (`data/firms/<id>.db`): one per additional firm, holding only that firm's books. Each keeps a password-less copy of users/roles so its records can reference them (`database/identity-mirror.js`).
- `getDatabase()` returns the file of the firm chosen for the current request (`database/context.js`, set by `authenticate`). `getCoreDatabase()` always returns the core file, and only the user, session and role repositories use it. Code running outside a request (setup, scripts) uses the core file.
- After signing in, a user picks a firm and an Indian financial year (Apr–Mar). Business routes return `409 FIRM_NOT_SELECTED` until then. The owner can open every firm; other users only their assigned firms, or the first firm if none are assigned.
- Transaction lists and reports default to the chosen year (`withFinancialYear`); explicit `dateFrom`/`dateTo` or `allYears=true` override it. Masters and balances are all-time.
- POS device keys and web-store API keys belong to the firm where they were created. Their requests run in that firm.
- `npm run db:setup` migrates the core file and every firm file. Back up the whole `data/` folder, not only the main file.
- `cloud:export` sends every firm to MongoDB. The main file goes to `MONGODB_DATABASE`; each other firm goes to its own `<MONGODB_DATABASE>_firm_<id>` database, verified field by field (see `sacone-api/docs/CLOUD_LINK.md`).

## 4. Integration contract (summary)

Full spec: `sacone-api/docs/POS_SYNC_API.md`.

| Concern | Decision |
|---------|----------|
| Auth | One sync key per device, bound to its `X-Device-Id`, scoped to one warehouse, rotatable/revocable |
| Idempotency | `pos_sync_inbox (device, entity, ref)` — duplicates are no-ops |
| Invoice numbers | `<DEVICE_CODE>-<terminal no>` → unique across counters |
| Stock | Sales/returns move stock via their documents; `SALE`/`RETURN` events ignored; adjustments → approval queue |
| Conflicts | ERP wins for masters (products, prices, users); terminal wins for facts (sales happened) |
| Failures | Stored with payload in ERP → fix → Retry; dependants auto-retry |
| Payments | Draft customer receipts; accountant posts with the cash/bank account |
| Staff | `erp_user_id` on each record → created as that user if active and permitted, else device user + warning |
| Cursors | Server `server_time`, advanced only after a clean pull |

Verified end-to-end by `sacone-api/scripts/test-pos-sync.js` (27 checks: binding, duplicates, stock-once, returns, payments, approvals, revocation, customer pull, staff status, attribution). Existing `test-pos-scenarios.js` still passes.

## 5. Running everything

```bash
# API + ERP
npm run install:all
npm run db:setup          # migrates the main file and every firm file
npm run dev               # API :4000, ERP :3000 (open ERP from a phone at http://<pc-ip>:3000)
cd sacone-api && npm test # node --test on throwaway databases (also runs in CI)
npm run test:pos-sync     # drives a running API: point it at a test server, never the live one

# SAC-POS
cd sac-pos
npm install
npm test                  # domain + tax parity tests
npx expo start            # scan QR with Expo Go; server URL = http://<pc-ip>:4000
```
For a phone to reach the ERP web app on the LAN, set `NEXT_PUBLIC_API_URL=http://<pc-ip>:4000` in `sacone-erp/.env.local` and add `http://<pc-ip>:3000` to `CORS_ORIGIN`.

## 6. Legacy folders to remove

These are no longer used by anything in the suite, and the launchers no longer reference them. Delete them by hand
once you have backed up any data you need:

```
BillEase Suite/desktop-apps/               (GST Billing / Accounts+, with its own gst_billing.db)
BillEase Suite/mobile-apps/                (SpendSight)
BillEase Suite/database/migrations/        (pre-SACONE SQL, optional)
```

Already deleted: `sacone/billease pos/` and `docs/app-handbook/`.

## 7. Roadmap (in order)

1. **SAC-POS hardware**: Bluetooth ESC/POS thermal printing and cash-drawer kick.
2. **Security hardening** (rate limit, lockout, forced password change and hashed sessions are done): ERP and Owner sessions moved to an httpOnly cookie; next: HTTPS or Tailscale-only access.
3. **API quality**: zod validation, move the live-server test scripts to `node --test`, split `ceo-dashboard.js`, pagination and server search on every list endpoint.
4. **ERP page decomposition** — split the 35–52 KB pages into module components + a shared `useApi` hook.
5. **SAC-POS extras**: shift open/close with cash count, offline product images, store builds through EAS.
6. **Speed on big catalogues**: SAC-POS catalogue from one AsyncStorage blob to SQLite with indexed search; lazy-load
   the ERP charts and add a shared fetch cache (SWR or React Query); virtualise long tables.
