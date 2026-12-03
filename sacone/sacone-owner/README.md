# SACONE Owner

The owner's own books, completely separate from the ERP. It holds only what the owner enters
or uploads, and shows the profit & loss from it:

- **Profit & Loss**: a financial year (April–March), quarter, month or custom dates. It shows income,
  expenses, net profit, each category group with its categories, a month-by-month chart, and an
  income-tax estimate by the slab set you pick.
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

Nothing here reads or writes the ERP's books (sales, purchases, stock, banking), and the ERP
never reads the owner books.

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
```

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
app/(owner)/pnl         Profit & Loss + tax estimate
app/(owner)/entries     Income & Expense manager
app/(owner)/import      upload, check rows, add; past uploads and undo
app/(owner)/settings    categories and groups, tax slab sets, JSON download
components/             OwnerShell (top bar), shared UI
lib/                    api client, auth, books (owner-books calls, ₹ and date formats, periods)
```

The server side is `sacone-api/src/owner-books/`: `db.js` (the file), `parse.js` (reading
uploads) and `service.js` (entries, imports, P&L, tax). Tests are in
`sacone-api/test/owner-books.test.js`.
