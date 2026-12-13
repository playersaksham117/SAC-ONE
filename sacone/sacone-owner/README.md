# SACONE Owner

The owner's own books, separate from the ERP. It holds what the owner enters or uploads, plus a
read-only copy of ERP summaries (sales, cost of goods, money flows, purchases) for each firm:

- **Dashboard** (home): sales before GST, GST, gross and net profit for today, this week, this month,
  the last 30 days, this quarter, this financial year or custom dates, for all firms or one firm.
  Money in and out by mode (cash, UPI, bank, credit still due), where it came from (sales, customer
  receipts, refunds, supplier payments, commission, transfers between accounts), and a table by firm.
- **Profit & Loss**: a financial year (April–March), quarter, month or custom dates. Sales before GST
  less returns, less the cost of goods sold, gives the gross profit; plus your other income, less
  your expenses, gives the net profit. Each category group with its categories, a month-by-month
  chart, and an income-tax estimate by the slab set you pick. The ERP part can be switched off.
- **Reports**: weekly (Monday–Sunday), monthly, quarterly (Q1 = Apr–Jun) and yearly (April–March),
  as profit & loss or as money flows by mode, with a chart and a CSV download.
- **Tax**: type your own tax percentage (for example 25%) or pick a slab set; once set, your
  percentage is the default. The Dashboard, P&L and Reports show profit before tax → tax → profit
  after tax (no tax on a loss). With a slab set, a report's periods carry the year's effective rate.
- Charts show a big number with the % change against the period before, in ₹ Indian style
  (₹1,23,456 / ₹1.2 L), and work on a phone.
- **Budget**: a budget per category per month (your categories, plus ERP sales and purchases), with
  the actual and what is left, copy a month's budget to the next month, and the year month by month.
- **Income & Expense**: add, edit, search, filter and delete entries.
- **Upload**: Excel (.xlsx), PDF, CSV or JSON. Three kinds of file are understood:
  - an income & expense list (Date, Type, Amount, Category, Group, Note…);
  - a bank statement (deposits become income, withdrawals expenses);
  - a ready P&L from Tally or similar ("To …" and "By …" lines, or Particulars and Amount). It has
    no dates, so you pick the date its figures belong to.

  Every row is shown to check and change before anything is saved. Uploading the same file
  twice skips the rows already in the books, and each upload can be undone.
- **Categories & Slabs**: rename categories and put them in groups (the headings in the P&L),
  and edit the income-tax slab sets. The built-in sets are the new regime, the old regime and
  a firm at a flat 30%, all with 4% cess. You can also download everything as JSON. That file
  can be uploaded again.

### ERP figures: a read-only copy

The Owner pages never read the ERP books. The owner books keep their own copy of ERP **summaries**
per firm and per day (India time): bills that are not voided (taxable, GST, total, credit), sales
returns, cost of goods sold, money in and out by mode and source, and supplier bills. The copy is
rewritten by **↻ Refresh from ERP**, when a page finds it more than an hour old, and every hour by
the API. Nothing is ever written to the ERP books, and the ERP never reads the owner books.

Cost of goods follows the ERP's per-sale profit rule: the cost typed on the bill line, else the
average purchase-bill rate up to the sale date, else the purchase price in Products. A line with no
cost from any of these counts as **zero profit** (its cost is taken as its sale value); the P&L and
reports show how much of the sales had no cost. A return takes its cost back on the return day.
Set `OWNER_ERP_REFRESH=off` in `sacone-api/.env` to stop the hourly refresh.

## Where the data is

The owner books are their own SQLite file: `sacone-api/data/owner/owner-books.db`, or the path
set in `OWNER_BOOKS_PATH`. It is made the first time SACONE Owner is opened. The API's
automatic maintenance checks it and backs it up every day with the other books
(`data/backups/auto/owner-books-<date>.db.gz`). The API routes are under `/api/owner-books`,
and only the group owner can use them.

## Sign in

SACONE Owner is not linked from the ERP. It opens only with your private **owner key**, which
is not an ERP login. Make or change the key on the server PC:

```bash
cd sacone-api
npm run owner-key            # new key, shown once (the old key stops working)
npm run owner-key -- status  # is a key set (last 4 characters)
npm run owner-key -- off     # remove it: SACONE Owner cannot be opened
npm run owner-key -- open    # open access: SACONE Owner opens with no sign-in
npm run owner-key -- closed  # needs the owner key again
```

**Open access** lets anyone who reaches the Owner app (shop Wi-Fi, your Tailscale devices) see and
change the owner books with no sign-in. It covers only the owner books (`/api/owner-books`). It
opens no session, so the ERP, users, firms and every other API route still need a normal login.

Only a SHA-256 hash of the key is stored. Wrong keys are locked out for 10 minutes after 5 tries.
The session is an httpOnly cookie, and page scripts never see it.

## Run

```bash
npm install
npm run dev        # http://localhost:3001
```

`start-all.bat` in `sacone/` starts it together with the API and ERP.

## Configuration

Create `.env.local` only if the default doesn't fit:

| Variable | Default | Purpose |
|----------|---------|---------|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | SACONE API |

The API must allow this app's origin. `http://localhost:3001` is allowed by default. For another
address, set `OWNER_APP_ORIGIN` in `sacone-api/.env`.

## Structure

```
app/login               owner-key sign-in
app/(owner)/dashboard   sales, profit and money flows (home)
app/(owner)/pnl         Profit & Loss + tax estimate
app/(owner)/reports     weekly / monthly / quarterly / yearly reports
app/(owner)/budget      monthly budget planner
app/(owner)/entries     Income & Expense manager
app/(owner)/import      upload, check rows, add; past uploads and undo
app/(owner)/settings    categories and groups, tax slab sets, JSON download
components/             OwnerShell (top bar), shared UI, erp.jsx (refresh bar), charts.jsx (chart kit), tax.jsx (tax card)
lib/                    api client, auth, books (owner-books calls, ₹ and date formats, periods)
```

The server side is `sacone-api/src/owner-books/`: `db.js` (the file), `parse.js` (reading
uploads), `service.js` (entries, imports, P&L, tax), `erp-sync.js` (the copy of ERP summaries) and
`insights.js` (reports and budget). Tests are in `sacone-api/test/owner-books.test.js` and
`sacone-api/test/owner-erp.test.js`.
