# MobiPOS Server (Backend + Web App)

> **v5.0 - PostgreSQL.** The app now runs on Supabase PostgreSQL (see `docs/SUPABASE.md`, `docs/DEPLOYMENT.md`). Single-shop only: the multi-customer vendor platform, per-customer SQLite files, `DATA_DIR`, file backups and the `vendor:init` command described further down belong to the earlier SQLite design and are kept only under `legacy-sqlite/` (not run, not tested).


Offline-first mobile shop POS. The web page is served by a small server you run on **one computer in the shop**.
Other computers and phones on the same Wi-Fi/LAN open it in a browser. No internet is needed for sales.

Stack: Node.js + Express + PostgreSQL (Supabase). See docs/SUPABASE.md for connection strings, `npm run migrate` and Vercel setup. Login with roles, server-side validation, double-entry ledger.

## 1. Install (once)
1. Install Node.js 22.13 or newer (the current LTS is best) from https://nodejs.org
2. Open a terminal in this folder and run:

    npm install

## 2. Run
    npm start

Open http://localhost:3000 on this computer. On first start you will see **Set up your system**: create two separate accounts, the **Administrator** and the **Business owner**
(passwords at least 8 characters). Afterwards sign in with the owner account. Other devices on the LAN open `http://<this-computer-ip>:3000`.

## 3. Test
    npm test

Runs 14 automated tests (login, roles, IMEI uniqueness, atomic balanced sales, duplicate-request protection,
parallel sales, discount approval, partial payments, returns, branch isolation, append-only ledger, backup, separate administrator account, Administrator-only customization,
and the web page against the real server).

## Two sign-in portals
- **Staff sign-in** (default screen): owner, manager, cashier, accountant, inventory.
- **Administrator sign-in**: reached from the small *Administrator access* link under the sign-in form. Only the Administrator account works there.
- Switch accounts at any time with **Switch account** (bottom of the sidebar) and sign in with other credentials.
- Staff and owners never see the Administrator account, its tab or its activity. The two portals give the same error for a wrong password, so nothing reveals that an administrator exists.
- The Administrator console (Administration tab) shows all accounts, resets passwords, suspends or activates accounts, creates owner accounts, shows the activity log and downloads backups.

## Customize software (Administrator only)
Administration tab > **Customize software**. Only the Administrator can change it; the server rejects everyone else.
- Software name, sign-in headline and bullet points, logo symbol or logo image (PNG/JPEG, under 150 KB)
- Main color, sidebar color, theme (automatic, light, dark), corner style
- Language: English or Urdu (right-to-left). Urdu covers the main menus and buttons; screens not yet translated stay in English.
- **Rename any text**: one per line as `Original => New` (for example `Inventory => Stock room`). Works on any screen text that matches exactly.
- **Restore original** resets everything. Changes apply to all users, including the sign-in page, and are saved in the database.
Note: text renaming matches whole labels exactly; sentences built from several pieces may not match.

## Administrator: edit and delete everything
In Administration the Administrator can edit or delete any account, branch and stock item (modal dialogs).
Deleting stock posts a reversing ledger entry; sold stock and branches that have records cannot be deleted (this protects the books). Branch staff cannot do any of this: the server rejects it.

## Language and look
Every user has an **English / اردو** toggle in the top bar (Urdu switches the page to right-to-left). Cards, tiles and buttons zoom on hover and press.

## Roles (enforced on the server)
| Role | Can do |
|---|---|
| administrator | everything the owner can do, plus: owner accounts, password resets, suspend/activate, activity log |
| staff (Branch staff) | **only** sell, add new stock items and receive payments, restricted to their own branch |
| owner | branches, staff accounts, settings, PIN, backup, all business operations |
| manager | sell, purchase, returns, expenses, transfers, payments, opening cash |
| cashier | sell, receive customer payments |
| accountant | expenses, payments, opening cash |
| inventory | purchase, transfers |
Non-owners only receive data of their own branch and its sub-branches.

## Environment variables (all optional)
| Name | Default | Meaning |
|---|---|---|
| PORT | 3000 | port to listen on |
| HOST | 0.0.0.0 | 0.0.0.0 = reachable on LAN, 127.0.0.1 = this computer only |
| DB_FILE | ./data/mobipos.db | database file location |
| JWT_SECRET | auto-generated in data/mobipos.db.secret | login token signing key |

## Backup and restore
- Backup: sign in as owner or administrator, open **Sync and backup > Create backup**. A `.db` file downloads. Copy it to a USB drive or other computer. Do this daily.
- Restore: stop the server, copy the backup file over `data/mobipos.db` (delete `mobipos.db-wal` and `mobipos.db-shm` if present), start the server.
- Move to a new computer: install Node, copy this folder including `data/`, run `npm install` and `npm start`.

## Camera scanning and printing
- Camera scanning needs a secure page. It works on `http://localhost` but **not** on `http://192.168.x.x` from a phone.
  For phones on the LAN put the server behind HTTPS (for example a reverse proxy such as Caddy), or type/scan with a USB scanner.
- Receipt printing uses the browser print dialog: choose your thermal printer, paper 58 mm or 80 mm (set in Settings).

## API (JSON, Bearer token)
POST /api/setup, /api/login | GET /api/state | POST /api/devices, /api/sales, /api/returns, /api/payments,
/api/expenses, /api/opening, /api/branches, /api/transfers, /api/users | DELETE /api/users/:id |
PUT /api/settings | GET /api/brand (public) | PUT /api/brand (Administrator) | GET /api/audit, /api/backup

## Known limits
- One server per shop. Several shops syncing to each other or to the cloud is NOT built; each installation is independent.
- No HTTPS built in; use a reverse proxy for that. Passwords are hashed (bcrypt); the owner PIN is hashed too.
- Not built yet: accessory stock by quantity, repairs, trade-ins, installments, quotations, PDF/Excel export, import, label printing, two-factor login.
- Tested with Node 22 on Linux. The browser screens were tested with a simulated browser (jsdom), not on real phones or printers.
- Node prints "SQLite is an experimental feature" at start. This is a notice from Node, not an error; the database engine itself is standard SQLite.

## Create the first accounts from the command line (optional)
Instead of the setup screen you can create the Administrator, an Owner and a Branch staff account in one step.
Passwords are read from environment variables, so they are never stored in the code:

    ADMIN_USER=you@example.com ADMIN_PASS='your-password' BRANCH_NAME='Branch One' BRANCH_USER=branch1 BRANCH_PASS='another-password' npm run seed

Any password you leave out (OWNER_PASS, BRANCH_PASS) is generated and printed once. Run it on a fresh database only.

## How accounts are protected
- Passwords are stored as bcrypt hashes, never as plain text. Rules: 8+ characters with a letter and a number, no common passwords, must not contain the username.
- Sign-in is throttled (5 wrong tries per account locks for a minute, 12 per device for five minutes) and every failure is logged.
- Administrator uses a separate sign-in portal; other users get the same error for a wrong password, so the account is not revealed.
- Every action is checked on the server by role and branch; branch staff only see and sell their own branch's stock.
- Anyone can change their own username/password under their account; the Administrator can reset or suspend any account.
- Not built in: HTTPS (use a reverse proxy) and two-factor login.

## Premium interface (v2)
- Navy and teal design system, Lucide-style icons, light and dark theme (per user, saved in the browser), collapsible sidebar, mobile drawer plus bottom navigation.
- Top bar: global search (Ctrl K or /), branch selector, mode badge, notifications, theme and language switch.
- Mode badge tells the truth: **Preview mode** (demo data kept only in the browser), **Local server** (SQLite on the shop computer) or **Offline**. Cloud sync is not built.
- Dashboard: total sales, net profit, devices in stock, stock value, cash, customer and supplier outstanding, today's transactions, monthly sales, best sellers, recent sales, low-stock alerts, recent activity, and a sales chart with axes, tooltips and 7D/30D/90D/month filters. All numbers come from your records; empty states are shown when there is no data.
- POS: brand filters, device cards, discount, customer suggestions, payment chips (cash, bank, Easypaisa, JazzCash, credit) plus split payment, invoice preview, print. Keyboard: F2 scan, F9 complete sale, Esc close.
- Inventory, Bills and Customers: search, filters, pagination, detail view, confirmation dialog for returns.
Not built: product photos (cards show an icon), quantity-based accessories (every device is one unique IMEI).

## Multi-branch enterprise management (v3)

**Who can do what.** Permissions are a catalogue of 20 granular keys (view dashboard, create sales, view purchase costs, view financial reports, correct attendance, and so on). Role templates (Branch Manager, Cashier, Inventory Manager, Purchase Staff, Branch staff, Accountant, Custom) are only starting points; each employee can have any permission ticked or unticked. Super Admin and Owner have all permissions.

**Super Admin / Owner**
- *Branches* page: branch cards (sales, stock, outstanding, attendance, low stock, manager), search and status filter, details, edit name/address/phone/invoice note, activate or deactivate (deactivating signs that branch's people out and blocks sign-in), combined and per-branch comparison table, stock-transfer log.
- *Employees* page: create accounts with username and temporary password (shown once; the employee must choose their own at first sign-in), role template plus custom permissions, branch assignment, suspend/activate, reset password, sign out on every device, sign-in and activity history.
- *Attendance*: check in/out, per-branch records, manual entries and corrections (a reason is required and the old values are kept in the audit log).
- Branch dashboards: any branch or all branches. Branch managers only ever see their own branch; cost and profit figures appear only with the matching permission.
- *Software customization* (Super Admin only): names, logo, favicon, primary/secondary/accent/header/page colors, theme, text contrast, font, corner style, currency, date format, language, sign-in text, invoice note, text renames. Everything previews live before saving, warns about poor contrast, and has Reset to default. Invoices use the sale's own branch address, phone and note.
- Employee-created stock transfers post through an inter-branch clearing account, so branch books balance.

**Seeding without hard-coded passwords:** `ADMIN_USER=... ADMIN_PASS=... [BRANCH_NAME=... BRANCH_USER=... BRANCH_PASS=... OWNER_USER=... OWNER_PASS=...] npm run seed`.

**How isolation works, honestly.** Every request is checked on the server for: signed-in user, permission, and whether the target branch is the user's own branch (or a sub-branch). A tampered branch id is rejected with 403 and nothing from other branches is returned. This is enforced in application code. SQLite has no row-level security, so someone with direct access to the database file can read every branch. Real database-level separation would need a separate database per branch or PostgreSQL row-level security.

**Tested (npm test, 26 tests):** branch 1/2/3 isolation, Super Admin access, branch users blocked from admin routes, unauthenticated requests rejected, branch-id tampering, employee permissions, suspended users cannot sign in, forced password change after reset, attendance scoped to the branch, purchases land in the right branch's stock, transfers keep quantities and a balanced journal, branding persists after restart, migration of an older database.

**Not built / limits:** there is no separate supplier entity (supplier is a text field on each device), so "manage suppliers" is not a permission. Approval of exceptional operations is the owner PIN or the "Approve discounts" permission, not a request queue. Sessions are stateless tokens; sign-out-everywhere works by invalidating older tokens. IMEI uniqueness is global, so a duplicate-IMEI error can reveal that an IMEI exists in another branch. The in-browser preview is a simulation of the server for demonstration, not the real security layer.

## White-label SaaS platform (v4)

One server can now host many customer businesses. Each customer gets its own **database file, its own secret key, its own branding and its own license**. The customer's browser never chooses a tenant: the business is read from the web address (`/t/<code>/`) on the server.

### Who is who
1. **Vendor (you)** - private console at `/vendor`. No public registration. Password **plus** a 6-digit authenticator code (TOTP). Five wrong tries lock the account for 15 minutes. Every action goes to an append-only vendor audit log.
2. **Business Super Admin** - the customer's top account. **Only this role can create, edit, deactivate or delete branches and assign branch managers.** This is enforced in the web page, in the API and by SQLite triggers inside the database.
3. **Owner / Branch Manager / Employees** - limited by branch and by permissions (see Roles). A Branch Manager can not create a branch, by screen or by direct API call.

### First-time setup (you, the vendor)
```
npm install
node vendor-init.js            # creates your vendor login and prints the authenticator secret ONCE
npm start                      # http://localhost:3000/vendor
```
In the console: **Register customer** -> choose edition, enter the customer's Super Admin (temporary password; they must change it at first sign-in). You get an **activation code, shown only once**. Give the customer: the web address (`/t/<code>/`), the activation code, and their usernames. The customer opens the root page, enters the code, and is sent to their own sign-in page.

### Licenses and editions
- Statuses: pending, active, grace, expired, suspended, revoked, invalid. Actions: activate, renew, suspend, revoke, issue a new code, change device limit and grace days.
- A license is an **Ed25519-signed record** stored in `data/license.key`. If someone edits the database to extend a license, the signature check fails and the business is blocked. The signing key never leaves the server.
- Editions: **Basic** (POS, inventory, purchases, customers, warranty; 1 branch), **Standard** (adds attendance, accounting, multi-branch; up to 5 branches), **Premium** (adds the customization center; unlimited branches).
- After expiry the business keeps working during the grace days you set (default 7) with a warning banner; after that its screens show a "license not active" message and data requests are refused (HTTP 402). Data is never deleted by an expired license; renewing restores access at once.
- Installation limit: each browser/device that activates counts once. Remove a device in the vendor console to free a slot.

### Customization center (Super Admin, Premium edition)
Branding is stored per business in its own database. Fields: names, logo, favicon, colors, text color, card color, font, text size, density, shadows, corner style, sidebar style, welcome message, footer, copyright, currency, date format, time zone, invoice template, theme, language and animation level (minimal / standard / enhanced / disabled). Animations also stop automatically when the user's device asks for reduced motion.
Workflow: edit -> live preview (login, dashboard, POS, invoice) -> **Save draft** (invisible to others) -> **Publish** -> **Previous versions** (last 30) -> **Restore**; **Cancel changes** and **Reset to default** are available. Preview screens use sample figures and never touch real data.

### Support access
The vendor can request support access with a reason. The business Super Admin sees the request under *Sync and backup* and approves it for 4 hours or denies it. While approved, the vendor can only read counts, an integrity check and activity names - no customer records, no passwords.

### Environment variables
`DATA_DIR` (default `./data`), `PORT`, `ROOT_TENANT` (redirect `/` to one customer), `TRUST_PROXY=1` (behind nginx/Caddy), `BACKUP_EVERY_HOURS` (default 24, keeps the last 14 per customer), `LOG_DIR` (JSON logs), `VENDOR_JWT_SECRET`.

### Backups, restore, health
- Automatic and manual backups per customer (`data/backups/<tenant>/`). Restore from the vendor console needs the customer code typed as confirmation, checks the backup (integrity and that it belongs to that customer) and takes a safety backup first.
- `GET /healthz` and `GET /readyz` for monitors; the vendor console shows uptime, request counts, errors and licenses expiring within 30 days.
- Existing single-shop installs are adopted automatically on first start as an unlicensed **legacy** customer (premium, no expiry) with all their records kept.

### Deploying for customers
Host one server (HTTPS reverse proxy in front, set `TRUST_PROXY=1`). Customers need only a browser, the address and the activation code. They never receive source code, the license signing key or the vendor secret.

### Honest limits
- SQLite has **no row-level security**. Isolation comes from one database file per customer plus server-side tenant resolution; the branch rule is additionally enforced by triggers.
- One Node process, one machine. There is no clustering, no Postgres, and no high-availability failover. Do not promise 100% uptime. Back up `data/` off the machine.
- Security is defence in depth, not perfect: keep the vendor authenticator device safe, use HTTPS, and keep `data/` permissions private.
- The list screens of the shop app load the branch state in one request (not paginated); only the audit log is paginated.
- "Install limit" counts browsers/devices that entered the activation code; it is not hardware-bound DRM.

---

# Barcode scanning, hardware and automatic billing (v5)

Added to the existing MobiPOS. No data or feature was removed.

## What it does
- **Scan to bill**: POS scan box, camera scanner, keyboard-wedge scanners and manual entry all go through one lookup (`GET /api/scan/:code`). A found product or phone is added to the cart; repeat scans increase quantity (or are ignored, per setting).
- **Unknown barcode**: "Product not found". Only users with the purchase/edit-product permission see "Register product".
- **IMEI**: 15-digit IMEI 1/2 are Luhn-checked; IMEI and barcode are unique across devices and products; a sold device cannot be added again.
- **Products (accessories)**: automatic SKU (`SKU-000001`) and internal EAN-13 barcode (`200` prefix); never duplicated (unique indexes plus cross-table check). Stock is per branch, receiving updates weighted-average cost, adjustments need a reason and cannot go below zero (DB `CHECK`).
- **Labels**: 50x30, 40x25, 58x40 mm and A4 sheet; bulk print and audited reprint, via the browser print dialog.
- **Receipts / invoices**: 58 mm, 80 mm, A4 via browser print; optional ESC/POS direct printing.
- **Checkout**: cash, bank, Easypaisa, JazzCash and one named "Other" method, split payments, balance due, server-side tax, atomic stock deduction, balanced journal (accounts 1040 Other payments, 2100 Sales tax payable). Payment reference numbers are stored with the invoice.
- **Settings**: `Settings > Hardware` (Super Admin only; enforced on the server).

## Honest limits - please read
Tested in this project (automated tests + real Chromium with a fake camera):
- Camera permission flow, camera scan to cart, repeat-scan suppression, manual entry, unknown barcode, out-of-stock refusal, tax and multi-payment maths, journal balance, label and 80 mm receipt PDF rendering, printed label barcodes re-scanned successfully (EAN-13 and internal), settings permissions.
- Decoder (bundled ZXing, works offline) read generated EAN-13, EAN-8, UPC-A, Code 128, Code 39, QR, Data Matrix, GS1-128 and GS1 DataMatrix test images.

**Not verified:**
- **UPC-E did not decode in my test.** Do not rely on UPC-E until you test your own labels. (UPC-A and EAN-13 spellings of the same product are matched.)
- **Physical USB / Bluetooth / wireless scanners were not available.** Support relies on the scanner being in keyboard-emulation (HID) mode, detected by fast keystrokes ending in Enter/Tab. This is simulated in tests only. Test your scanner model.
- **Physical thermal printers were not available.** ESC/POS bytes are generated and unit-checked, but Web Serial / WebUSB / Web Bluetooth sending is untested on real devices and depends on browser support (Chromium-based, HTTPS or localhost). iPhone/Safari has no such APIs; use browser printing there.
- Android `BarcodeDetector` is used when the browser has it, otherwise ZXing. Not tested on real phones; camera needs HTTPS or localhost.
- TSPL/ZPL label printers are not supported (browser printing only).
- Payments are **manual records**; nothing is verified with Easypaisa/JazzCash/bank. Receipts say so.
- Offline selling is not supported (the decoder works offline, but sales need the server). There is no cloud sync in this version.
- Product transfer between branches is not implemented for accessories (receive/adjust per branch only). Phones still transfer.
- New screens are English only (Urdu strings not yet added).

## Tests
`npm test` runs API, UI, enterprise, barcode and platform suites.


---

# Dashboard cleanup and centralized Settings (v6)

Nothing was removed. Every control that used to sit on a dashboard or on an administration page now lives in one **Settings** area; the old routes redirect there.

## Settings map
| Page | Who can open / change |
|---|---|
| General (shop profile, software and business name, time zone) | Business owner and Super Admin; software name and time zone: Super Admin |
| Branding & appearance, Language & currency | Super Admin |
| Invoice & receipt (title, footer, tax, payment methods, discount rules, owner PIN) | Owner and Super Admin; tax and receipt contents: Super Admin |
| Hardware: Camera, Barcode scanner, Bluetooth & wireless, Printers, Barcode labels | Super Admin |
| Branches (add, edit, activate/deactivate) | Super Admin (owner can view and set alert levels) |
| Users & permissions | Owner, Super Admin, or a manager with the "employees" permission |
| Branch alerts | A manager who was explicitly given "Change own branch alert settings", own branch only |
| Notifications, Backup & sync | Owner and Super Admin |
| Security & activity (audit log, sign-in history, support access) | Owner (security card) and Super Admin (audit) |
| Integrations | Super Admin, read-only status |
| This device, My account | Everyone (non-administrative) |

The server decides who may do what (`GET /api/settings/access`); the screens only follow it, and every write route checks again. Settings are saved in the business database (per business, per branch for alert levels). Only device choices such as "which camera this phone uses" are kept in the browser, and are labelled as such.

## Dashboards
- **Super Admin / Owner**: today's sales and profit, total sales, purchases, expenses, cash, bank and wallets, customer and supplier balances, branch performance, recent transactions, alerts.
- **Main branch** and **sub-branch**: their own branch only; the sub-branch view omits inventory value and expenses.
- **Employees**: shortcuts to the modules they are allowed to use, bills made today, recent invoices; no finance figures.
- The sales chart and best-seller list moved to **Reports**; opening cash moved to **Ledger**; stock corrections moved to **Reports** (Super Admin).

## What was tested
`npm test`: 59 tests, including a settings API suite (permissions, validation, audit, per-branch limits) and a real-page UI suite that signs in as Super Admin, owner, main and sub-branch managers, a cashier and a manager with the branch-alert permission, and checks dashboards, settings pages, saving, cancelling, direct attempts to open pages they may not see, and that no business settings are kept in localStorage. Layouts were checked in Chromium at desktop, tablet and phone widths.

## Honest limits
- Bluetooth and USB scanners are never shown as "connected": keyboard-mode scanners cannot be detected by a web page. The scanner test box proves input arrives and how fast.
- Camera permission status depends on the browser (Safari and some others cannot report it).
- Printing was not tested on real printers; "Test print" shows a sample receipt and uses the browser print dialog.
- Notifications are in-app alerts only; there is no email, SMS or push, and no sales/purchase push notifications.
- Number-format options (thousands separators, decimals) and Urdu text for the new Settings screens are not included yet; the Settings pages are English only.
- Accessories (products) are not part of the sales/stock dashboard figures; they cover phones only, as before.
- Master Vendor Admin keeps its own console (`/vendor.html`) for licensing, editions and product defaults; it is unchanged.
- Cloud sync is not part of this version; "Backup & sync" shows what exists (manual backup, sync queue).

## v7 — Installable app, offline sales, responsive hardening
Docs: `docs/DEPLOYMENT.md`, `PWA-INSTALL.md`, `OFFLINE-TEST-CHECKLIST.md`, `RESPONSIVE-REPORT.md`, `BACKUP-RECOVERY.md`, `SUPABASE.md`.

**What works offline:** opening the app (service worker caches the app shell), browsing the shop data last synced (stock, products, prices, sales), scanning against that saved data, and **creating sales**. Each offline sale gets a client-generated unique key, keeps the exact counter time (`sales.client_at`, used as the sale and journal time) and records the sync time separately (`sales.synced_at`, `origin='offline'`). A persistent queue (IndexedDB) tracks `pending → syncing → synced / failed`; sync retries when the connection returns, on a 30 s timer and when the app is reopened. A sale is only shown as confirmed after the server accepts it.
**What does not:** purchases, returns, customer payments/edits, settings and user management need the server and are refused offline with a clear message (nothing is queued for them). Offline sale of a device that was sold elsewhere, out-of-stock lines, an owner-PIN-only discount (PINs are never stored) or a clock more than 5 min in the future / older than `OFFLINE_MAX_DAYS` are **not applied**: the server keeps the details in `sync_issues` and the owner reviews them (Settings → Offline & sync). Nothing is silently overwritten.
**Server:** idempotency on the unique key (retries return `duplicate:true`); `/api/sync/issues` (+resolve with a mandatory note, audited), `/api/sync/report`, `/api/sync/summary`, `/api/version`; `/sw.js` and `/manifest.webmanifest` are served per mount path so they work at `/` and `/t/<code>/`.
**Device security:** the cache holds shop data, not passwords or tokens; it is bound to the signed-in user, the shop and the device, is **not encrypted** (browser storage cannot be made secret from someone who controls the device profile), expires 72 h after the last online sync/sign-in, and is wiped on sign-out (unsynced sales are kept). Signing in for the first time needs internet. A sale can only be uploaded by the user who made it.
**Limits:** pending counts the administrator sees are what each device last reported while online; a device that never reconnects cannot report. Real-device testing (Android/iOS install, USB/Bluetooth scanners, receipt printers) and Vercel/Render deployment were not possible here and are listed in the checklist.


## v4.1 - Multi-device inventory, Incomplete Stock, thermal PDF receipts
See docs/INVENTORY-AND-RECEIPTS.md. Tests: `npm test`, `npm run e2e:inventory` (Chromium). Real thermal printers were not available for testing; use Settings > Receipt (PDF) > sample to check yours.
