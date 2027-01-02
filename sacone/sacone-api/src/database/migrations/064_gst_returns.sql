-- GST returns: each month's GSTR-1 / GSTR-3B marked filed (date, ARN), the input credit brought
-- forward and the tax paid in cash (3B), and the figures as filed (to warn when bills change later).
CREATE TABLE IF NOT EXISTS gst_return_filings (
  id TEXT PRIMARY KEY,
  return_type TEXT NOT NULL CHECK (return_type IN ('GSTR1', 'GSTR3B')),
  period TEXT NOT NULL,              -- 'YYYY-MM'
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'filed')),
  filed_on TEXT,                     -- 'YYYY-MM-DD'
  arn TEXT,                          -- acknowledgement number from the portal
  opening_credit TEXT,               -- JSON {igst,cgst,sgst,cess}: unused ITC brought forward (3B)
  cash_paid TEXT,                    -- JSON {igst,cgst,sgst,cess,interest,lateFee,cin,date} (3B)
  summary TEXT,                      -- JSON: figures when marked filed
  notes TEXT,
  updated_by TEXT,
  updated_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (return_type, period)
);
