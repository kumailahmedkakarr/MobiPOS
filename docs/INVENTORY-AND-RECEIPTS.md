# Inventory, Incomplete Stock and Thermal PDF Receipts (v4.1.0)

## Inventory (one record per physical device)
* Every device has its own row: brand, model, variant, RAM, storage, colour, IMEI 1, IMEI 2 (optional), serial, purchase price, selling price, wholesale price, supplier, purchase date, warranty (months and type), branch, status and notes. Ten phones of the same model are ten records.
* **Duplicates are blocked twice**: the API checks IMEI 1/IMEI 2/serial against every record (IMEI 1 and IMEI 2 share one number space), and the database has UNIQUE indexes (`imei`, `imei2`, `serial`). Deleted records keep their IMEI reserved so it cannot be reused by accident.
* **Add**: Purchase page -> *Single device* or *Bulk entry*. Bulk takes shared details plus one line per unit (`IMEI1, IMEI2, Serial`), up to 500 per call. By default it is all-or-nothing: if any line is bad, nothing is saved and every bad line is listed. "Save the valid rows" switches to partial saving.
* **Find**: Inventory page. Search by IMEI, serial, brand or model (scanner Enter or the camera button). Filters: All, Available, Sold, Returned, Complete, Incomplete, Missing, On hold, Deleted. Server-side paging (10/25/50/100 per page), sort, branch filter. *Model totals* shows total / available / sold / missing / incomplete per model, plus the real physical count in stock (and stock value for users who may see costs).
* **Accuracy**: a sold device cannot be sold again (sale guard, 409). Returns go through *Return from customer* (reason, optional hold for inspection); a held device cannot be sold or transferred until released. Purchases, sales and returns post to the double-entry journal; totals are computed from the records, not typed in.

## Incomplete Stock
* A device is *incomplete* when a required detail is missing. Required details are configurable by the business administrator (Settings -> Inventory rules). Model and IMEI 1 are always required.
* Incomplete devices appear in their own section with the missing fields shown as chips. They cannot be sold. **Mark complete** re-checks the rules; if the purchase price was added later it books the purchase then.
* Actions (by permission): Mark complete, Edit, Mark missing / Mark found (reason required, cost written off / reversed), Delete / Restore (reason required), Release from inspection.
* **Delete is soft.** The record stays with who deleted it, when and why, in the audit log and device history. A device that was ever sold, or appears on any sale, can never be deleted - it can only be returned through the return workflow.
* New permissions: `inv_delete`, `inv_missing`. They are in the default Manager and Inventory role templates. Users who already have a custom saved permission list must be given them in Employees.

## Thermal PDF receipts
* Generated on the server with real page sizes: **58 mm = 164.4 pt wide, 80 mm = 226.8 pt wide**. The page height is calculated from the content (a one-phone sale is about 13 cm, a big sale is longer). It is not an A4 page scaled down. Tests assert the page width, that height follows content, and that there is exactly one page.
* Contents: logo (PNG/JPEG), shop name/address/phone/NTN, invoice number, date and time, cashier, customer, brand/model/variant, RAM/storage/colour, IMEI 1/2, serial, item price, discount, tax, total, each payment method with its reference, paid, balance due, warranty per device, invoice barcode (Code 128), footer.
* Payment lines marked "entered by staff, not verified" are shown as exactly that. The system does not confirm Easypaisa/JazzCash/bank payments.
* Buttons (Bills -> invoice -> *PDF receipt*, and the device history): **Preview receipt**, **Download PDF**, **Print receipt**, **Reprint** (tick the box: the PDF is headed DUPLICATE RECEIPT with a copy number, and every reprint is written to the audit log).
* Settings -> Receipt (PDF): default width, text size, margins (safe or compact), logo, serial, IMEI, customer, warranty, barcode on/off, and sample 58/80 mm previews. Footer, shop details come from Invoice/General settings. Only the Super Admin can change hardware-type settings.
* API: `GET /api/sales/:id/receipt.pdf?w=58|80&copy=1&download=1`, `GET /api/receipt/sample.pdf?w=58|80` (labelled SAMPLE).

## What was and was not tested
Tested automatically: 85 server tests (including 11 inventory and 6 receipt tests, 3,000-record paging/search, duplicate prevention at API and database level, old-database migration), plus a Chromium test (`npm run e2e:inventory`) at 375 px and 1366 px that drives the real screens, and PDF pages were rasterised and inspected.

**Not tested: real thermal printers.** No printer, Bluetooth or USB hardware is reachable from the build environment, so nothing here claims that a particular printer prints correctly. To check yours: print the sample from Settings -> Receipt (PDF), choose your printer's 58 mm or 80 mm paper size, set scale to 100% and margins to none. If the edges are cut off, use *Compact* margins or reduce the printer driver's margins. Report the printer model if it misbehaves.

Other limits:
* PDF text uses the standard Latin fonts. Urdu or emoji in customer names print as `?` on the PDF; the on-screen HTML invoice still shows them.
* The browser's PDF preview depends on the browser. Desktop Chrome/Edge/Firefox show it inline; some phones show a blank frame - use the *Open PDF* link under the preview.
* PDF receipts are created by the server, so they need a connection. The earlier offline HTML receipt still works offline.
* `/state` still carries the full device list for the POS (about 1.9 MB at 3,000 devices). The Inventory screens themselves are paged on the server.
* Zero-cost incomplete devices are not booked in the accounts until they are completed with a price.
