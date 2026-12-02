-- Sub-categories: a second level under a product category (WIRES & CABLES → PVC WIRES, FLEXIBLE
-- CABLES …). A name is unique within its category, so two categories may each have "ACCESSORIES".
-- A product may have a sub-category of its own category (optional).
CREATE TABLE IF NOT EXISTS sub_categories (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  code TEXT,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_categories_name ON sub_categories(category_id, LOWER(name));
CREATE INDEX IF NOT EXISTS idx_sub_categories_category ON sub_categories(category_id);

ALTER TABLE products ADD COLUMN sub_category_id TEXT REFERENCES sub_categories(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_products_sub_category_id ON products(sub_category_id);
