import { getDatabase } from '../../database/connection.js';
import { generateId, nowIso } from '../../core/utils.js';

function mapLookup(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    code: row.code ?? null,
    abbreviation: row.abbreviation ?? undefined,
    description: row.description,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
  };
}

function parseAttributes(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // ignore invalid JSON
  }
  return {};
}

function mapProduct(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode,
    categoryId: row.category_id,
    categoryName: row.category_name || null,
    subCategoryId: row.sub_category_id || null,
    subCategoryName: row.sub_category_name || null,
    brandId: row.brand_id,
    brandName: row.brand_name || null,
    unitId: row.unit_id,
    unitName: row.unit_name || null,
    unitAbbreviation: row.unit_abbreviation || null,
    modelVariant: row.model_variant || null,
    attributes: parseAttributes(row.attributes),
    hsnCode: row.hsn_code,
    /** 'goods' (stock-tracked) or 'service' (no stock: never negative, only counted when sold) */
    itemType: row.item_type === 'service' ? 'service' : 'goods',
    gstPercentage: Number(row.gst_percentage || 0),
    mrp: Number(row.mrp || 0),
    /** Minimum selling price (the floor); shown as "Min. selling price". */
    sellingPrice: Number(row.selling_price || 0),
    /** Default billing price; never below the minimum (an old or missing value falls back to it). */
    retailPrice: Math.max(Number(row.retail_price || 0), Number(row.selling_price || 0)),
    purchasePrice: Number(row.purchase_price || 0),
    reorderLevel: Number(row.reorder_level || 0),
    minimumStock: Number(row.minimum_stock || 0),
    /** One line of specs printed under the item on A4 / A5 invoices and quotations. */
    shortDescription: row.short_description || null,
    // Warranty / guarantee from the invoice date: a number of days, months or years (null = none).
    warrantyValue: row.warranty_value || null,
    warrantyUnit: row.warranty_value ? row.warranty_unit : null,
    guaranteeValue: row.guarantee_value || null,
    guaranteeUnit: row.guarantee_value ? row.guarantee_unit : null,
    imageUrl: row.image_url,
    description: row.description,
    isActive: Boolean(row.is_active),
    webStorePublished: Boolean(row.web_store_published),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
  };
}

const PRODUCT_SELECT = `
  SELECT p.*,
    c.name as category_name,
    sc.name as sub_category_name,
    b.name as brand_name,
    u.name as unit_name,
    u.abbreviation as unit_abbreviation
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN sub_categories sc ON sc.id = p.sub_category_id
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN units u ON u.id = p.unit_id
`;

class LookupRepository {
  constructor(tableName) {
    this.tableName = tableName;
  }

  findAll({ includeInactive = true } = {}) {
    const db = getDatabase();
    const where = includeInactive ? '' : 'WHERE is_active = 1';
    return db.prepare(`SELECT * FROM ${this.tableName} ${where} ORDER BY name ASC`).all().map(mapLookup);
  }

  findById(id) {
    const db = getDatabase();
    return mapLookup(db.prepare(`SELECT * FROM ${this.tableName} WHERE id = ?`).get(id));
  }

  findByName(name) {
    const db = getDatabase();
    return mapLookup(
      db.prepare(`SELECT * FROM ${this.tableName} WHERE LOWER(name) = LOWER(?)`).get(name)
    );
  }

  nameExists(name, excludeId = null) {
    const db = getDatabase();
    const row = excludeId
      ? db.prepare(`SELECT id FROM ${this.tableName} WHERE LOWER(name) = LOWER(?) AND id != ?`).get(name, excludeId)
      : db.prepare(`SELECT id FROM ${this.tableName} WHERE LOWER(name) = LOWER(?)`).get(name);
    return Boolean(row);
  }

  create({ name, code, description, abbreviation, createdBy }) {
    const db = getDatabase();
    const id = generateId();
    const now = nowIso();

    if (this.tableName === 'units') {
      db.prepare(`
        INSERT INTO units (id, name, abbreviation, description, is_active, created_at, updated_at, created_by)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      `).run(id, name, abbreviation, description || null, now, now, createdBy || null);
    } else {
      db.prepare(`
        INSERT INTO ${this.tableName} (id, name, code, description, is_active, created_at, updated_at, created_by)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      `).run(id, name, code || null, description || null, now, now, createdBy || null);
    }

    return this.findById(id);
  }

  update(id, data) {
    const db = getDatabase();
    const existing = this.findById(id);
    if (!existing) return null;
    const now = nowIso();

    if (this.tableName === 'units') {
      db.prepare(`
        UPDATE units SET
          name = ?, abbreviation = ?, description = ?, is_active = ?, updated_at = ?
        WHERE id = ?
      `).run(
        data.name ?? existing.name,
        data.abbreviation ?? existing.abbreviation,
        data.description !== undefined ? data.description : existing.description,
        data.isActive !== undefined ? (data.isActive ? 1 : 0) : (existing.isActive ? 1 : 0),
        now,
        id
      );
    } else {
      db.prepare(`
        UPDATE ${this.tableName} SET
          name = ?, code = ?, description = ?, is_active = ?, updated_at = ?
        WHERE id = ?
      `).run(
        data.name ?? existing.name,
        data.code !== undefined ? data.code : existing.code,
        data.description !== undefined ? data.description : existing.description,
        data.isActive !== undefined ? (data.isActive ? 1 : 0) : (existing.isActive ? 1 : 0),
        now,
        id
      );
    }

    return this.findById(id);
  }

  abbreviationExists(abbreviation, excludeId = null) {
    const db = getDatabase();
    const row = excludeId
      ? db.prepare('SELECT id FROM units WHERE LOWER(abbreviation) = LOWER(?) AND id != ?').get(abbreviation, excludeId)
      : db.prepare('SELECT id FROM units WHERE LOWER(abbreviation) = LOWER(?)').get(abbreviation);
    return Boolean(row);
  }

  codeExists(code, excludeId = null) {
    if (!code) return false;
    const db = getDatabase();
    const row = excludeId
      ? db.prepare(`SELECT id FROM ${this.tableName} WHERE UPPER(code) = UPPER(?) AND id != ?`).get(code, excludeId)
      : db.prepare(`SELECT id FROM ${this.tableName} WHERE UPPER(code) = UPPER(?)`).get(code);
    return Boolean(row);
  }

  allCodes(excludeId = null) {
    const db = getDatabase();
    const rows = excludeId
      ? db.prepare(`SELECT code FROM ${this.tableName} WHERE code IS NOT NULL AND code != '' AND id != ?`).all(excludeId)
      : db.prepare(`SELECT code FROM ${this.tableName} WHERE code IS NOT NULL AND code != ''`).all();
    return rows.map((r) => String(r.code).toUpperCase());
  }

  countProductsUsing(id) {
    const db = getDatabase();
    const column = this.tableName === 'categories' ? 'category_id'
      : this.tableName === 'sub_categories' ? 'sub_category_id'
        : this.tableName === 'brands' ? 'brand_id' : 'unit_id';
    return db.prepare(`SELECT COUNT(*) as count FROM products WHERE ${column} = ?`).get(id).count;
  }

  delete(id) {
    const db = getDatabase();
    db.prepare(`DELETE FROM ${this.tableName} WHERE id = ?`).run(id);
    return true;
  }
}

export class CategoryRepository extends LookupRepository {
  constructor() {
    super('categories');
  }

  countSubCategories(id) {
    return getDatabase().prepare('SELECT COUNT(*) AS n FROM sub_categories WHERE category_id = ?').get(id).n;
  }
}

function mapSubCategory(row) {
  if (!row) return null;
  return { ...mapLookup(row), categoryId: row.category_id, categoryName: row.category_name || null };
}

const SUB_CATEGORY_SELECT = `
  SELECT sc.*, c.name AS category_name, (SELECT COUNT(*) FROM products p WHERE p.sub_category_id = sc.id) AS product_count
  FROM sub_categories sc LEFT JOIN categories c ON c.id = sc.category_id
`;

/** Sub-categories: a second level under a category; a name is unique within its category. */
export class SubCategoryRepository extends LookupRepository {
  constructor() {
    super('sub_categories');
  }

  findAll({ includeInactive = true, categoryId = '' } = {}) {
    const where = [];
    const params = [];
    if (!includeInactive) where.push('sc.is_active = 1');
    if (categoryId) { where.push('sc.category_id = ?'); params.push(categoryId); }
    return getDatabase().prepare(`
      ${SUB_CATEGORY_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY c.name COLLATE NOCASE, sc.name COLLATE NOCASE
    `).all(...params).map((r) => ({ ...mapSubCategory(r), productCount: r.product_count }));
  }

  findById(id) {
    return mapSubCategory(getDatabase().prepare(`${SUB_CATEGORY_SELECT} WHERE sc.id = ?`).get(id));
  }

  findByName(name, categoryId) {
    return mapSubCategory(getDatabase().prepare(`${SUB_CATEGORY_SELECT} WHERE sc.category_id = ? AND LOWER(sc.name) = LOWER(?)`).get(categoryId, name));
  }

  nameExistsIn(categoryId, name, excludeId = null) {
    const row = getDatabase().prepare(
      'SELECT id FROM sub_categories WHERE category_id = ? AND LOWER(name) = LOWER(?) AND id != ?'
    ).get(categoryId, name, excludeId || '');
    return Boolean(row);
  }

  create({ categoryId, name, code, description, createdBy }) {
    const id = generateId();
    const now = nowIso();
    getDatabase().prepare(`
      INSERT INTO sub_categories (id, category_id, name, code, description, is_active, created_at, updated_at, created_by)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(id, categoryId, name, code || null, description || null, now, now, createdBy || null);
    return this.findById(id);
  }

  update(id, data) {
    const existing = this.findById(id);
    if (!existing) return null;
    getDatabase().prepare(`
      UPDATE sub_categories SET category_id = ?, name = ?, code = ?, description = ?, is_active = ?, updated_at = ? WHERE id = ?
    `).run(
      data.categoryId ?? existing.categoryId,
      data.name ?? existing.name,
      data.code !== undefined ? (data.code || null) : existing.code,
      data.description !== undefined ? (data.description || null) : existing.description,
      data.isActive !== undefined ? (data.isActive ? 1 : 0) : (existing.isActive ? 1 : 0),
      nowIso(),
      id
    );
    // products under it follow it to its (new) category
    getDatabase().prepare('UPDATE products SET category_id = ? WHERE sub_category_id = ?').run(data.categoryId ?? existing.categoryId, id);
    return this.findById(id);
  }
}

export class BrandRepository extends LookupRepository {
  constructor() {
    super('brands');
  }
}

export class UnitRepository extends LookupRepository {
  constructor() {
    super('units');
  }

  findByAbbreviation(abbreviation) {
    const db = getDatabase();
    return mapLookup(
      db.prepare('SELECT * FROM units WHERE LOWER(abbreviation) = LOWER(?)').get(abbreviation)
    );
  }
}

export class ProductRepository {
  findAll(filters = {}) {
    const db = getDatabase();
    const {
      search = '',
      barcode = '',
      sku = '',
      categoryId = '',
      subCategoryId = '',
      brandId = '',
      isActive = null,
      webStorePublished = null,
      itemType = '',
      limit = 100,
      offset = 0,
    } = filters;

    const conditions = [];
    const params = [];
    // Search word by word: every word typed must appear somewhere (name, SKU, barcode, model,
    // attributes, HSN, brand, category or description), in any order ("copper lug 16",
    // "copper tubular cable lug terminal ends" as in a supplier's price list).
    const words = String(search || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    let rank = '';
    const rankParams = [];
    if (words.length) {
      for (const w of words) {
        conditions.push(`(
          LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(COALESCE(p.barcode, '')) LIKE ?
          OR LOWER(COALESCE(p.model_variant, '')) LIKE ? OR LOWER(COALESCE(p.attributes, '')) LIKE ?
          OR LOWER(COALESCE(p.hsn_code, '')) LIKE ? OR LOWER(COALESCE(b.name, '')) LIKE ? OR LOWER(COALESCE(c.name, '')) LIKE ?
          OR LOWER(COALESCE(sc.name, '')) LIKE ?
          OR LOWER(COALESCE(p.description, '')) LIKE ? OR LOWER(COALESCE(p.short_description, '')) LIKE ?
        )`);
        const like = `%${w}%`;
        params.push(like, like, like, like, like, like, like, like, like, like, like);
      }
      // Best matches first: the exact code / barcode, then names that start with what was typed,
      // then the typed phrase as is, then names holding most of the words as whole words.
      const phrase = words.join(' ');
      rank = `CASE WHEN LOWER(p.sku) = ? OR LOWER(COALESCE(p.barcode, '')) = ? THEN 0
        WHEN LOWER(p.name) LIKE ? THEN 1 WHEN LOWER(p.name) LIKE ? THEN 2 ELSE 3 END,
        (${words.map(() => "CASE WHEN ' ' || REPLACE(LOWER(p.name), ',', ' ') || ' ' LIKE ? THEN 1 ELSE 0 END").join(' + ')}) DESC,`;
      rankParams.push(phrase, phrase, `${phrase}%`, `%${phrase}%`, ...words.map((w) => `% ${w} %`));
    }
    if (barcode) {
      conditions.push('LOWER(p.barcode) = LOWER(?)');
      params.push(barcode);
    }
    if (itemType === 'goods' || itemType === 'service') {
      conditions.push('p.item_type = ?');
      params.push(itemType);
    }
    if (sku) {
      conditions.push('LOWER(p.sku) = LOWER(?)');
      params.push(sku);
    }
    if (categoryId) {
      conditions.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (subCategoryId === 'none') {
      conditions.push('p.sub_category_id IS NULL');
    } else if (subCategoryId) {
      conditions.push('p.sub_category_id = ?');
      params.push(subCategoryId);
    }
    if (brandId) {
      conditions.push('p.brand_id = ?');
      params.push(brandId);
    }
    if (isActive !== null && isActive !== undefined && isActive !== '') {
      conditions.push('p.is_active = ?');
      params.push(isActive === true || isActive === '1' || isActive === 1 ? 1 : 0);
    }
    if (webStorePublished !== null && webStorePublished !== undefined && webStorePublished !== '') {
      conditions.push('p.web_store_published = ?');
      params.push(webStorePublished === true || webStorePublished === '1' || webStorePublished === 1 ? 1 : 0);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countParams = [...params];
    const items = db.prepare(`
      ${PRODUCT_SELECT}
      ${where}
      ORDER BY ${rank} p.name ASC
      LIMIT ? OFFSET ?
    `).all(...params, ...rankParams, limit, offset).map(mapProduct);

    const total = db.prepare(`
      SELECT COUNT(*) as count FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN sub_categories sc ON sc.id = p.sub_category_id
      LEFT JOIN brands b ON b.id = p.brand_id
      ${where}
    `).get(...countParams).count;

    return { items, total, limit, offset };
  }

  findById(id) {
    const db = getDatabase();
    return mapProduct(db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id));
  }

  findBySku(sku) {
    const db = getDatabase();
    return mapProduct(db.prepare(`${PRODUCT_SELECT} WHERE LOWER(p.sku) = LOWER(?)`).get(sku));
  }

  findByBarcode(barcode) {
    const db = getDatabase();
    return mapProduct(db.prepare(`${PRODUCT_SELECT} WHERE LOWER(p.barcode) = LOWER(?)`).get(barcode));
  }

  skuExists(sku, excludeId = null) {
    const db = getDatabase();
    const row = excludeId
      ? db.prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND id != ?').get(sku, excludeId)
      : db.prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?)').get(sku);
    return Boolean(row);
  }

  barcodeExists(barcode, excludeId = null) {
    if (!barcode) return false;
    const db = getDatabase();
    const row = excludeId
      ? db.prepare('SELECT id FROM products WHERE LOWER(barcode) = LOWER(?) AND id != ? AND barcode IS NOT NULL AND barcode != \'\'').get(barcode, excludeId)
      : db.prepare('SELECT id FROM products WHERE LOWER(barcode) = LOWER(?) AND barcode IS NOT NULL AND barcode != \'\'').get(barcode);
    return Boolean(row);
  }

  create(data) {
    const db = getDatabase();
    const id = generateId();
    const now = nowIso();

    const attributesJson = data.attributes && Object.keys(data.attributes).length
      ? JSON.stringify(data.attributes)
      : null;

    db.prepare(`
      INSERT INTO products (
        id, name, sku, barcode, category_id, brand_id, unit_id, model_variant, attributes, hsn_code, gst_percentage,
        mrp, selling_price, purchase_price, reorder_level, minimum_stock, image_url, description,
        is_active, web_store_published, created_at, updated_at, created_by, item_type, retail_price
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      data.name,
      data.sku,
      data.barcode || null,
      data.categoryId || null,
      data.brandId || null,
      data.unitId || null,
      data.modelVariant || null,
      attributesJson,
      data.hsnCode || null,
      Number(data.gstPercentage || 0),
      Number(data.mrp || 0),
      Number(data.sellingPrice || 0),
      Number(data.purchasePrice || 0),
      Number(data.reorderLevel || 0),
      Number(data.minimumStock || 0),
      data.imageUrl || null,
      data.description || null,
      data.isActive === false ? 0 : 1,
      data.webStorePublished ? 1 : 0,
      now,
      now,
      data.createdBy || null,
      data.itemType === 'service' ? 'service' : 'goods',
      Number(data.retailPrice) > 0 ? Number(data.retailPrice) : Number(data.sellingPrice || 0)
    );

    return this.findById(id);
  }

  setSubCategory(id, subCategoryId) {
    getDatabase().prepare('UPDATE products SET sub_category_id = ? WHERE id = ?').run(subCategoryId || null, id);
    return this.findById(id);
  }

  setShortDescription(id, text) {
    getDatabase().prepare('UPDATE products SET short_description = ? WHERE id = ?').run(text, id);
    return this.findById(id);
  }

  /** Warranty / guarantee periods ({ value, unit } each; a missing one is left as it is). */
  setPeriods(id, { warranty, guarantee }) {
    const db = getDatabase();
    if (warranty) db.prepare('UPDATE products SET warranty_value = ?, warranty_unit = ? WHERE id = ?').run(warranty.value, warranty.unit, id);
    if (guarantee) db.prepare('UPDATE products SET guarantee_value = ?, guarantee_unit = ? WHERE id = ?').run(guarantee.value, guarantee.unit, id);
    return this.findById(id);
  }

  update(id, data) {
    const db = getDatabase();
    const existing = this.findById(id);
    if (!existing) return null;
    const now = nowIso();

    const attributesJson = data.attributes !== undefined
      ? (data.attributes && Object.keys(data.attributes).length ? JSON.stringify(data.attributes) : null)
      : (existing.attributes && Object.keys(existing.attributes).length ? JSON.stringify(existing.attributes) : null);

    db.prepare(`
      UPDATE products SET
        name = ?, sku = ?, barcode = ?, category_id = ?, brand_id = ?, unit_id = ?,
        model_variant = ?, attributes = ?, hsn_code = ?, gst_percentage = ?, mrp = ?, selling_price = ?, retail_price = ?, purchase_price = ?,
        reorder_level = ?, minimum_stock = ?, image_url = ?, description = ?,
        is_active = ?, web_store_published = ?, item_type = ?, updated_at = ?
      WHERE id = ?
    `).run(
      data.name ?? existing.name,
      data.sku ?? existing.sku,
      data.barcode !== undefined ? (data.barcode || null) : existing.barcode,
      data.categoryId !== undefined ? (data.categoryId || null) : existing.categoryId,
      data.brandId !== undefined ? (data.brandId || null) : existing.brandId,
      data.unitId !== undefined ? (data.unitId || null) : existing.unitId,
      data.modelVariant !== undefined ? (data.modelVariant || null) : existing.modelVariant,
      attributesJson,
      data.hsnCode !== undefined ? data.hsnCode : existing.hsnCode,
      data.gstPercentage !== undefined ? Number(data.gstPercentage) : existing.gstPercentage,
      data.mrp !== undefined ? Number(data.mrp) : existing.mrp,
      data.sellingPrice !== undefined ? Number(data.sellingPrice) : existing.sellingPrice,
      data.retailPrice !== undefined && data.retailPrice !== null ? Number(data.retailPrice) : existing.retailPrice,
      data.purchasePrice !== undefined ? Number(data.purchasePrice) : existing.purchasePrice,
      data.reorderLevel !== undefined ? Number(data.reorderLevel) : existing.reorderLevel,
      data.minimumStock !== undefined ? Number(data.minimumStock) : existing.minimumStock,
      data.imageUrl !== undefined ? data.imageUrl : existing.imageUrl,
      data.description !== undefined ? data.description : existing.description,
      data.isActive !== undefined ? (data.isActive ? 1 : 0) : (existing.isActive ? 1 : 0),
      data.webStorePublished !== undefined ? (data.webStorePublished ? 1 : 0) : (existing.webStorePublished ? 1 : 0),
      data.itemType === 'service' || data.itemType === 'goods' ? data.itemType : existing.itemType,
      now,
      id
    );

    return this.findById(id);
  }

  /** Units on hand across all warehouses (non-zero means it is being stocked as goods). */
  stockOnHand(id) {
    return Number(getDatabase().prepare(
      'SELECT COALESCE(SUM(quantity_on_hand), 0) AS q FROM stock_levels WHERE product_id = ?',
    ).get(id).q || 0);
  }

  findSimilarByBrandAndName(brandId, name, { excludeId = null, limit = 5 } = {}) {
    const db = getDatabase();
    if (!brandId || !name?.trim()) return [];

    const normalized = String(name).toUpperCase().replace(/[^A-Z0-9.\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const like = `%${normalized.split(/\s+/).slice(0, 4).join('%')}%`;

    const rows = db.prepare(`
      ${PRODUCT_SELECT}
      WHERE p.brand_id = ?
        ${excludeId ? 'AND p.id != ?' : ''}
        AND (
          UPPER(REPLACE(p.name, '  ', ' ')) = ?
          OR UPPER(p.name) LIKE ?
        )
      ORDER BY p.name ASC
      LIMIT ?
    `).all(...(excludeId ? [brandId, excludeId, normalized, like, limit] : [brandId, normalized, like, limit]));

    return rows.map(mapProduct);
  }

  isReferenced(id) {
    const db = getDatabase();
    const tables = [
      'stock_levels',
      'inventory_movements',
      'pos_sale_items',
      'pos_sales_return_items',
      'location_stock_levels',
      'warehouse_transfer_items',
      'stock_count_items',
    ];
    for (const table of tables) {
      try {
        const row = db.prepare(`SELECT 1 AS ok FROM ${table} WHERE product_id = ? LIMIT 1`).get(id);
        if (row) return true;
      } catch {
        // Table may not exist in older DBs
      }
    }
    return false;
  }

  delete(id) {
    const db = getDatabase();
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return true;
  }

  softDelete(id) {
    const now = nowIso();
    const db = getDatabase();
    db.prepare(`
      UPDATE products
      SET is_active = 0, web_store_published = 0, updated_at = ?
      WHERE id = ?
    `).run(now, id);
    return this.findById(id);
  }
}
