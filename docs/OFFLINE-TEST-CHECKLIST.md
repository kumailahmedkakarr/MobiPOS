# Offline / online test checklist

## Automated (run before every release)
- `npm test` — 68 tests (server idempotency, timestamps, conflicts, review API, PWA files, tenant paths, roles, UI).
- `npm run build`
- `npm run e2e:offline` — real Chromium: service worker, offline reload, offline sales, reconnect sync, conflict, sign-out/in (26 checks).
- `npm run e2e:responsive` — real Chromium, 455 role×page×width views.
(`e2e:*` need `playwright` + Chromium installed; they use a temporary in-memory server and never touch real data.)

## Manual, on real devices (NOT done by me: no Android/iOS device or printer available)
1. Open the shop URL on the phone over HTTPS, sign in, open POS, wait for the page to load fully. Install (see PWA-INSTALL.md).
2. Airplane mode → open the installed app → it opens, banner says *Offline*, stock shows with "saved … ago".
3. Sell a device (scan by camera) and a product line; check the receipt says `OFFLINE-xxxxxx`.
4. Reopen the app twice, still offline: the sale is still *Waiting to sync* (Settings → Offline & sync).
5. Turn the network on: within ~30 s status becomes *Confirmed by server*, invoice number `INV-…` appears in Bills with the **original sale time**.
6. Offline sale of a device that another phone sells online meanwhile → on sync it shows *Needs attention*; the owner sees it under *Sync conflicts for review*; stock unchanged until the owner decides.
7. Kill the connection mid-sync (toggle airplane mode as you press *Sync now*), repeat: never two invoices for one sale.
8. Sign out with a pending sale (offline): confirmation; sign in again online → it uploads.
9. Cashier cannot open admin settings offline or online. Wrong-clock phone (set the time a day ahead): the server rejects times in the future (> 5 min) and lists the sale for review.
10. Printer/scanner: print a receipt with the chosen method (browser print or ESC/POS) on the real printer; scan with USB, Bluetooth and camera. Only mark a device "working" if you saw it work.
