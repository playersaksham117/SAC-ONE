# BillEase Suite

Business software for Indian distributors and retailers. Three apps, one API:

- **SACONE ERP** (web): back-office operations
- **SACONE Owner** (web): the owner's own profit & loss and income & expense books, separate from the ERP
- **SAC-POS** (mobile): all POS billing, synced with the ERP

## ▶ Start

Double-click **`start-suite.bat`** and pick an option:

| # | App | What starts | Address / login |
|---|-----|-------------|-----------------|
| 1 | **SACONE** | API (:4000 on the LAN) + ERP web app + Owner web app | ERP http://localhost:3000 (your ERP login) · Owner http://localhost:3001 (owner key) |
| 2 | **SAC-POS** | Expo dev server (scan the QR code with **Expo Go** on the phone) | Pairing code from the ERP, then Login ID + PIN |
| 3 | **Everything** | Both | |

Requirements: Node 20+ and the Expo Go app on the phone, which must be on the same Wi-Fi as the PC. The launcher
installs missing npm packages on first run and prints the PC's LAN URL to enter in SAC-POS.

On a new database the first admin comes from `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` in
`sacone/sacone-api/.env`; the ERP makes you choose a new password at the first sign-in.

## 📁 Structure

```
BillEase Suite/
├── start-suite.bat          # launcher menu
└── sacone/                  # ★ the platform: see sacone/README.md and sacone/ARCHITECTURE.md
    ├── sacone-api/          #   Express + SQLite API (:4000), POS device sync /api/v1/sync
    ├── sacone-erp/          #   Next.js ERP web app (:3000), responsive from phone to desktop
    ├── sacone-owner/        #   SACONE Owner web app (:3001): owner's own P&L, income & expense
    ├── sac-pos/             #   SAC-POS: Expo / React Native mobile POS (Android · iOS · web)
    └── start-all.bat        #   starts API + ERP + SAC-POS
```

## How it fits together

```
 SAC-POS (phone, offline-first)
    │  pull: products · prices · GST · stock · customers · staff roles and permissions
    │  push: sales · returns · due collections · new customers   (idempotent)
    ▼
 sacone-api  /api/v1/sync  (device key)   ◄──  sacone-erp    /api/*  (user session, RBAC)
                                          ◄──  sacone-owner  /api/owner-books  (owner key; its own database file)
```

## Retired

SAC-POS and SACONE replaced these older apps. Nothing in the suite uses them, but their code is still in the repo
until someone deletes it (back up `desktop-apps/gst_billing`'s own database first if you still need its data):

- `desktop-apps/` (GST Billing / Accounts+, Flutter)
- `mobile-apps/` (SpendSight, Flutter)
- `database/migrations/` (pre-SACONE SQL)

The Flutter POS (`sacone/billease pos/`) and the old app handbook (`docs/app-handbook/`) have been deleted.

## Run individually

```bash
# from the suite root
npm run install:all && npm run db:setup && npm run dev   # SACONE API + ERP
npm run dev:owner                                        # Owner app only
npm run dev:pos                                          # SAC-POS (Expo)
cd sacone/sacone-api && npm test                         # API tests (throwaway databases)
```

## License

Proprietary. All rights reserved.
