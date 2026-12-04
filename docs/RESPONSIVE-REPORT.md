# Responsive test report

Method: `scripts/e2e-responsive.js` in real Chromium (Playwright), seeded shop (8 devices with long names, a product, a credit sale with a long customer name). For each of the **owner** and **super-admin** accounts it visits every navigation page, every visible Settings section, the POS with a cart, the invoice and the invoice preview, at **320, 375, 430, 768, 1024, 1366 and 1920 px** (455 views). It measures (a) document horizontal overflow, (b) elements poking past the viewport that are not inside a scroll container, (c) buttons/inputs/links under 32 px at ≤768 px.

| Check | Before | After fixes |
|---|---|---|
| Views with horizontal page overflow | 8 (Dashboard, Ledger, Reports, Branches, Settings→Notifications at 320–430 px) | **0 of 455** |
| Views with undersized touch targets (≤768 px) | 72 | **0 of 455** |

Fixes: grids now `minmax(0,1fr)` on small screens; KPI cards clip long text; list rows wrap; tables inside cards scroll inside the card; segmented buttons wrap; mobile controls have a 40 px minimum height; Settings save bar wraps.
Layout by size (existing design, verified): ≤900 px drawer + bottom navigation, single-column POS/forms, product cards; tablet two-column; desktop full sidebar with multi-column POS and keyboard shortcuts (Ctrl K search etc.).

**Not covered:** real phones/tablets (touch gestures, on-screen keyboard, notches, browser chrome differences); the cashier and branch-manager roles were not re-measured (they are subsets of the owner's pages, and were checked in earlier releases); right-to-left (Urdu) layout was not re-measured at all seven widths; print layout of receipts on real printers.
