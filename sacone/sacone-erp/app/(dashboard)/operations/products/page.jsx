'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDownload, apiRequest } from '../../../../lib/api';
import { gstMinus } from '../../../../lib/gst-entry';
import { useLiveRefresh } from '../../../../lib/live';
import { useAuth, RequirePermission } from '../../../../lib/auth-context';
import PageHeader, { Alert, LoadingState, Modal, StatusBadge } from '../../../../components/ui';
import ProductCsvImport from '../../../../components/products/ProductCsvImport';
import LabelPrintDialog from '../../../../components/products/LabelPrintDialog';
import { periodOf, periodText } from '../../../../lib/warranty';

const EMPTY_PRODUCT = {
  name: '',
  sku: '',
  barcode: '',
  categoryId: '',
  subCategoryId: '',
  brandId: '',
  unitId: '',
  modelVariant: '',
  hsnCode: '',
  gstPercentage: 18,
  mrp: 0,
  retailPrice: 0,
  sellingPrice: 0,
  purchasePrice: 0,
  reorderLevel: 0,
  minimumStock: 0,
  itemType: 'goods',
  warrantyValue: '',
  warrantyUnit: 'years',
  guaranteeValue: '',
  guaranteeUnit: 'months',
  imageUrl: '',
  description: '',
  isActive: true,
  webStorePublished: false,
};

const EMPTY_LOOKUP = { name: '', code: '', abbreviation: '', description: '' };

function LookupManager({ title, endpoint, permissionPrefix, hasAbbreviation = false }) {
  const { checkPermission } = useAuth();
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_LOOKUP);
  const [saving, setSaving] = useState(false);

  const canCreate = checkPermission(`${permissionPrefix}.create`);
  const canEdit = checkPermission(`${permissionPrefix}.edit`);
  const canDelete = checkPermission(`${permissionPrefix}.delete`);

  const load = async () => {
    try {
      setItems(await apiRequest(endpoint));
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    load();
  }, [endpoint]);

  useLiveRefresh(load, { tables: ['categories', 'brands', 'units'] });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_LOOKUP);
    setModalOpen(true);
  };

  const openEdit = (item) => {
    setEditing(item);
    setForm({
      name: item.name || '',
      code: item.code || '',
      abbreviation: item.abbreviation || '',
      description: item.description || '',
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editing) {
        await apiRequest(`${endpoint}/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest(endpoint, {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    setError('');
    try {
      await apiRequest(`${endpoint}/${item.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">{title}</h3>
        {canCreate && (
          <button type="button" className="btn-primary" onClick={openCreate}>+ Add</button>
        )}
      </div>
      <Alert type="error" message={error} />
      <div className="card overflow-hidden p-0">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 text-left font-medium text-slate-600">Name</th>
              {hasAbbreviation ? (
                <th className="px-4 py-3 text-left font-medium text-slate-600">Abbreviation</th>
              ) : (
                <th className="px-4 py-3 text-left font-medium text-slate-600">Code</th>
              )}
              <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th>
              {(canEdit || canDelete) && (
                <th className="px-4 py-3 text-right font-medium text-slate-600">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 font-medium">{item.name}</td>
                <td className="px-4 py-3 text-slate-600">
                  {hasAbbreviation ? item.abbreviation : (item.code || '—')}
                </td>
                <td className="px-4 py-3"><StatusBadge active={item.isActive} /></td>
                {(canEdit || canDelete) && (
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {canEdit && (
                        <button type="button" className="btn-secondary" onClick={() => openEdit(item)}>Edit</button>
                      )}
                      {canDelete && (
                        <button type="button" className="btn-danger" onClick={() => handleDelete(item)}>Delete</button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? `Edit ${title.slice(0, -1)}` : `Add ${title.slice(0, -1)}`}
        onClose={() => setModalOpen(false)}
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" form={`lookup-${endpoint}`} className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </>
        )}
      >
        <form id={`lookup-${endpoint}`} onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label">Name *</label>
            <input className="input-field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          {hasAbbreviation ? (
            <div>
              <label className="label">Abbreviation *</label>
              <input className="input-field" value={form.abbreviation} onChange={(e) => setForm({ ...form, abbreviation: e.target.value })} required />
            </div>
          ) : (
            <div>
              <label className="label">Code</label>
              <input
                className="input-field font-mono uppercase"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder={endpoint.includes('brands') ? 'Auto-generated for SKU (e.g. HAL)' : ''}
              />
            </div>
          )}
          <div>
            <label className="label">Description</label>
            <textarea className="input-field min-h-[80px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
        </form>
      </Modal>
    </div>
  );
}

const EMPTY_SUB = { categoryId: '', name: '', code: '', description: '' };

/** Sub-categories: a second level under a category (same permissions as categories). */
function SubCategoryManager() {
  const { checkPermission } = useAuth();
  const [items, setItems] = useState([]);
  const [cats, setCats] = useState([]);
  const [catFilter, setCatFilter] = useState('');
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_SUB);
  const [saving, setSaving] = useState(false);

  const canCreate = checkPermission('products.categories.create');
  const canEdit = checkPermission('products.categories.edit');
  const canDelete = checkPermission('products.categories.delete');

  const load = async () => {
    try {
      const [subs, categories] = await Promise.all([apiRequest('/api/sub-categories'), apiRequest('/api/categories')]);
      setItems(subs);
      setCats(categories);
    } catch (err) {
      setError(err.message);
    }
  };
  useEffect(() => { load(); }, []);
  useLiveRefresh(load, { tables: ['sub_categories', 'categories', 'products'] });

  const shown = catFilter ? items.filter((i) => i.categoryId === catFilter) : items;
  const activeCats = cats.filter((c) => c.isActive || c.id === form.categoryId);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_SUB, categoryId: catFilter });
    setModalOpen(true);
  };
  const openEdit = (item) => {
    setEditing(item);
    setForm({ categoryId: item.categoryId, name: item.name || '', code: item.code || '', description: item.description || '' });
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editing) {
        await apiRequest(`/api/sub-categories/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
      } else {
        await apiRequest('/api/sub-categories', { method: 'POST', body: JSON.stringify(form) });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (item) => {
    setError('');
    try {
      await apiRequest(`/api/sub-categories/${item.id}`, { method: 'PUT', body: JSON.stringify({ isActive: !item.isActive }) });
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (item) => {
    if (!window.confirm(`Delete sub-category "${item.name}" (${item.categoryName})?`)) return;
    setError('');
    try {
      await apiRequest(`/api/sub-categories/${item.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-900">Sub-categories</h3>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input-field w-auto" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter sub-categories by category">
            <option value="">All categories</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {canCreate && <button type="button" className="btn-primary" onClick={openCreate}>+ Add</button>}
        </div>
      </div>
      <p className="mb-3 text-xs text-slate-500">A sub-category sits under one category (e.g. WIRES &amp; CABLES › PVC WIRES). The same name may be used under different categories.</p>
      <Alert type="error" message={error} />
      <div className="card overflow-hidden p-0">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 text-left font-medium text-slate-600">Category</th>
              <th className="px-4 py-3 text-left font-medium text-slate-600">Sub-category</th>
              <th className="px-4 py-3 text-left font-medium text-slate-600">Code</th>
              <th className="px-4 py-3 text-right font-medium text-slate-600">Products</th>
              <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th>
              {(canEdit || canDelete) && <th className="px-4 py-3 text-right font-medium text-slate-600">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 text-slate-600">{item.categoryName || '—'}</td>
                <td className="px-4 py-3 font-medium">{item.name}</td>
                <td className="px-4 py-3 text-slate-600">{item.code || '—'}</td>
                <td className="px-4 py-3 text-right tabular-nums">{item.productCount || 0}</td>
                <td className="px-4 py-3"><StatusBadge active={item.isActive} /></td>
                {(canEdit || canDelete) && (
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {canEdit && <button type="button" className="btn-secondary" onClick={() => openEdit(item)}>Edit</button>}
                      {canEdit && <button type="button" className="btn-secondary" onClick={() => toggleActive(item)}>{item.isActive ? 'Deactivate' : 'Activate'}</button>}
                      {canDelete && <button type="button" className="btn-danger" onClick={() => handleDelete(item)}>Delete</button>}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!shown.length && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No sub-categories{catFilter ? ' in this category' : ''} yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Edit Sub-category' : 'Add Sub-category'}
        onClose={() => setModalOpen(false)}
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" form="sub-category-form" className="btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
          </>
        )}
      >
        <form id="sub-category-form" onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label">Category *</label>
            <select className="input-field" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} required>
              <option value="">Select category</option>
              {activeCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {editing && editing.productCount > 0 && form.categoryId !== editing.categoryId && (
              <p className="mt-1 text-xs text-amber-700">Its {editing.productCount} product(s) move to the new category too.</p>
            )}
          </div>
          <div>
            <label className="label">Name *</label>
            <input className="input-field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <label className="label">Code</label>
            <input className="input-field font-mono uppercase" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
          </div>
          <div>
            <label className="label">Description</label>
            <textarea className="input-field min-h-[80px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** "Category › Sub-category" (or just the category). */
const categoryLabel = (p) => (p.categoryName ? `${p.categoryName}${p.subCategoryName ? ` › ${p.subCategoryName}` : ''}` : '—');

export default function ProductsPage() {
  const { checkPermission } = useAuth();
  const [tab, setTab] = useState('products');
  const [products, setProducts] = useState([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState([]);
  const [subCategories, setSubCategories] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [subCategoryFilter, setSubCategoryFilter] = useState('');
  const [brands, setBrands] = useState([]);
  const [units, setUnits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [barcode, setBarcode] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_PRODUCT);
  const [skuLocked, setSkuLocked] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [generatingSku, setGeneratingSku] = useState(false);
  const [generatingBarcode, setGeneratingBarcode] = useState(false);
  const [duplicateProducts, setDuplicateProducts] = useState([]);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [pendingPayload, setPendingPayload] = useState(null);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelProducts, setLabelProducts] = useState([]);
  const openLabels = (list) => { setLabelProducts(list); setLabelsOpen(true); };
  const [viewOpen, setViewOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    categoryId: '',
    subCategoryId: '',
    brandId: '',
    unitId: '',
    gstPercentage: '',
    reorderLevel: '',
    minimumStock: '',
    isActive: '',
    webStorePublished: '',
  });

  const canCreate = checkPermission('products.products.create');
  const canEdit = checkPermission('products.products.edit');
  const canDelete = checkPermission('products.products.delete');
  const canView = checkPermission('products.products.view');

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.includes(p.id)),
    [products, selectedIds]
  );
  const allVisibleSelected = products.length > 0 && products.every((p) => selectedIds.includes(p.id));
  const someSelected = selectedIds.length > 0;

  const tabs = useMemo(() => ([
    { id: 'products', label: 'Products', show: checkPermission('products.products.view') },
    { id: 'categories', label: 'Categories', show: checkPermission('products.categories.view') },
    { id: 'subcategories', label: 'Sub-categories', show: checkPermission('products.categories.view') },
    { id: 'brands', label: 'Brands', show: checkPermission('products.brands.view') },
    { id: 'units', label: 'Units', show: checkPermission('products.units.view') },
  ].filter((t) => t.show)), [checkPermission]);

  const loadLookups = async () => {
    const [cats, subs, brs, uns] = await Promise.all([
      apiRequest('/api/categories'),
      apiRequest('/api/sub-categories').catch(() => []),
      apiRequest('/api/brands'),
      apiRequest('/api/units'),
    ]);
    setCategories(cats.filter((c) => c.isActive));
    setSubCategories(subs.filter((c) => c.isActive));
    setBrands(brs.filter((b) => b.isActive));
    setUnits(uns.filter((u) => u.isActive));
  };

  const loadProducts = async (silent = false) => {
    if (silent !== true) setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams();
      if (search) query.set('search', search);
      if (barcode) query.set('barcode', barcode);
      if (statusFilter !== '') query.set('isActive', statusFilter);
      if (typeFilter) query.set('itemType', typeFilter);
      if (categoryFilter) query.set('categoryId', categoryFilter);
      if (subCategoryFilter) query.set('subCategoryId', subCategoryFilter);
      query.set('limit', '200');
      const data = await apiRequest(`/api/products?${query.toString()}`);
      setProducts(data.items);
      setTotal(data.total);
      // A live refresh keeps the user's selection (minus products that are gone).
      if (silent === true) setSelectedIds((ids) => ids.filter((id) => data.items.some((p) => p.id === id)));
      else setSelectedIds([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLookups().catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (tab === 'products') loadProducts();
  }, [tab, typeFilter, categoryFilter, subCategoryFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useLiveRefresh(() => {
    loadLookups().catch(() => {});
    if (tab === 'products') loadProducts(true);
  }, { tables: ['products', 'categories', 'sub_categories', 'brands', 'units', 'product_family_codes'] });

  /** Sub-categories of a category (all of them when no category is chosen). */
  const subsOf = (categoryId) => (categoryId ? subCategories.filter((sc) => sc.categoryId === categoryId) : subCategories);

  const generateSkuPreview = useCallback(async (overrides = {}) => {
    const name = overrides.name ?? form.name;
    const brandId = overrides.brandId ?? form.brandId;
    const categoryId = overrides.categoryId ?? form.categoryId;
    const modelVariant = overrides.modelVariant ?? form.modelVariant;
    if (!name?.trim()) return;
    setGeneratingSku(true);
    setError('');
    try {
      const result = await apiRequest('/api/products/generate-sku', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          brandId: brandId || null,
          categoryId: categoryId || null,
          modelVariant: modelVariant?.trim() || null,
          excludeProductId: editing?.id || null,
        }),
      });
      setForm((prev) => ({ ...prev, sku: result.sku }));
    } catch (err) {
      setError(err.message);
    } finally {
      setGeneratingSku(false);
    }
  }, [form.name, form.brandId, form.categoryId, form.modelVariant, editing?.id]);

  const generateBarcodePreview = useCallback(async () => {
    setGeneratingBarcode(true);
    setError('');
    try {
      const result = await apiRequest('/api/products/generate-barcode', { method: 'POST' });
      setForm((prev) => ({ ...prev, barcode: result.barcode }));
    } catch (err) {
      setError(err.message);
    } finally {
      setGeneratingBarcode(false);
    }
  }, []);

  // opening stock (default warehouse), saved with the product
  const [opening, setOpening] = useState({ qty: '', loaded: null, warehouse: '' });
  const loadOpening = (productId) => {
    setOpening({ qty: '', loaded: null, warehouse: '' });
    apiRequest(`/api/opening-balances/product?id=${encodeURIComponent(productId || '')}`)
      .then((o) => setOpening({ qty: productId ? String(o.openingQty ?? 0) : '', loaded: productId ? Number(o.openingQty || 0) : null, warehouse: o.warehouse?.name || '' }))
      .catch(() => {});
  };

  const openCreate = async () => {
    setEditing(null);
    loadOpening(null);
    setSkuLocked(false);
    setShowAdvanced(false);
    setDuplicateProducts([]);
    setForm({ ...EMPTY_PRODUCT });
    setModalOpen(true);
    try {
      const result = await apiRequest('/api/products/generate-barcode', { method: 'POST' });
      setForm((prev) => ({ ...prev, barcode: result.barcode }));
    } catch {
      // barcode optional until generate clicked
    }
  };

  const openEdit = async (product) => {
    setShowAdvanced(true);
    setDuplicateProducts([]);
    try {
      const full = await apiRequest(`/api/products/${product.id}`);
      setEditing(full);
      loadOpening(full.id);
      setSkuLocked(Boolean(full.skuLocked));
      setForm({
        name: full.name || '',
        sku: full.sku || '',
        barcode: full.barcode || '',
        categoryId: full.categoryId || '',
        subCategoryId: full.subCategoryId || '',
        brandId: full.brandId || '',
        unitId: full.unitId || '',
        modelVariant: full.modelVariant || '',
        hsnCode: full.hsnCode || '',
        gstPercentage: full.gstPercentage || 0,
        mrp: full.mrp || 0,
        retailPrice: full.retailPrice || full.sellingPrice || 0,
        sellingPrice: full.sellingPrice || 0,
        purchasePrice: full.purchasePrice || 0,
        reorderLevel: full.reorderLevel || 0,
        minimumStock: full.minimumStock || 0,
        itemType: full.itemType || 'goods',
        warrantyValue: full.warrantyValue || '',
        warrantyUnit: full.warrantyUnit || 'years',
        guaranteeValue: full.guaranteeValue || '',
        guaranteeUnit: full.guaranteeUnit || 'months',
        imageUrl: full.imageUrl || '',
        description: full.description || '',
        isActive: full.isActive,
        webStorePublished: full.webStorePublished,
      });
      setModalOpen(true);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    if (editing || !modalOpen || !form.name?.trim() || !form.brandId) return;
    const timer = setTimeout(() => {
      generateSkuPreview();
    }, 400);
    return () => clearTimeout(timer);
  }, [editing, modalOpen, form.name, form.brandId, form.categoryId, form.modelVariant, generateSkuPreview]);

  const saveProduct = async (payload) => {
    if (editing) {
      await apiRequest(`/api/products/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setMessage('Product updated.');
    } else {
      await apiRequest('/api/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessage('Product created.');
    }
    setModalOpen(false);
    setDuplicateModalOpen(false);
    setPendingPayload(null);
    await loadProducts();
    await loadLookups();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const openingQty = opening.qty === '' ? null : Number(opening.qty);
      const openingChanged = form.itemType !== 'service' && openingQty !== null
        && (editing ? opening.loaded !== null && Math.abs(openingQty - opening.loaded) > 1e-6 : openingQty > 0);
      const payload = {
        ...form,
        ...(openingChanged ? { openingStock: { quantity: openingQty } } : {}),
        categoryId: form.categoryId || null,
        subCategoryId: form.subCategoryId || null,
        brandId: form.brandId || null,
        unitId: form.unitId || null,
      };

      if (!editing && payload.brandId && payload.name) {
        const dup = await apiRequest('/api/products/check-duplicate', {
          method: 'POST',
          body: JSON.stringify({ name: payload.name, brandId: payload.brandId }),
        });
        if (dup.possibleDuplicate && dup.duplicates?.length) {
          setDuplicateProducts(dup.duplicates);
          setPendingPayload(payload);
          setDuplicateModalOpen(true);
          return;
        }
      }

      await saveProduct(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const confirmDuplicateSave = async () => {
    if (!pendingPayload) return;
    setSaving(true);
    setError('');
    try {
      await saveProduct(pendingPayload);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (product) => {
    setError('');
    try {
      const path = product.isActive
        ? `/api/products/${product.id}/deactivate`
        : `/api/products/${product.id}/activate`;
      await apiRequest(path, { method: 'POST' });
      await loadProducts();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (product) => {
    if (!window.confirm(`Delete product "${product.name}"?`)) return;
    setError('');
    setMessage('');
    try {
      const result = await apiRequest(`/api/products/${product.id}`, { method: 'DELETE' });
      setMessage(result.message || 'Product deleted.');
      setSelectedIds((ids) => ids.filter((id) => id !== product.id));
      await loadProducts();
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(products.map((p) => p.id));
    }
  };

  const clearSelection = () => setSelectedIds([]);

  const openViewSelected = () => {
    if (!selectedProducts.length) return;
    setViewOpen(true);
  };

  const openEditSelected = () => {
    if (!selectedProducts.length) return;
    if (selectedProducts.length === 1) {
      openEdit(selectedProducts[0]);
      return;
    }
    setBulkForm({
      categoryId: '',
      subCategoryId: '',
      brandId: '',
      unitId: '',
      gstPercentage: '',
      reorderLevel: '',
      minimumStock: '',
      isActive: '',
      webStorePublished: '',
    });
    setBulkEditOpen(true);
  };

  const handleBulkDelete = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`Delete ${selectedIds.length} selected product(s)? Linked items will be deactivated instead.`)) return;
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const result = await apiRequest('/api/products/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds }),
      });
      const parts = [];
      if (result.deleted) parts.push(`${result.deleted} deleted`);
      if (result.softDeleted) parts.push(`${result.softDeleted} deactivated (in use)`);
      if (result.failed) parts.push(`${result.failed} failed`);
      setMessage(parts.join(', ') || 'Bulk delete finished.');
      clearSelection();
      await loadProducts();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleBulkEdit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const patch = {};
      if (bulkForm.categoryId !== '') patch.categoryId = bulkForm.categoryId || null;
      if (bulkForm.subCategoryId === '__none') patch.subCategoryId = null;
      else if (bulkForm.subCategoryId) {
        patch.subCategoryId = bulkForm.subCategoryId;
        // a sub-category brings its own category along
        patch.categoryId = subCategories.find((sc) => sc.id === bulkForm.subCategoryId)?.categoryId || patch.categoryId;
      }
      if (bulkForm.brandId !== '') patch.brandId = bulkForm.brandId || null;
      if (bulkForm.unitId !== '') patch.unitId = bulkForm.unitId || null;
      if (bulkForm.gstPercentage !== '') patch.gstPercentage = Number(bulkForm.gstPercentage);
      if (bulkForm.reorderLevel !== '') patch.reorderLevel = Number(bulkForm.reorderLevel);
      if (bulkForm.minimumStock !== '') patch.minimumStock = Number(bulkForm.minimumStock);
      if (bulkForm.isActive !== '') patch.isActive = bulkForm.isActive === '1';
      if (bulkForm.webStorePublished !== '') patch.webStorePublished = bulkForm.webStorePublished === '1';

      if (!Object.keys(patch).length) {
        throw new Error('Choose at least one field to update');
      }

      const result = await apiRequest('/api/products/bulk-update', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, patch }),
      });
      setMessage(`Updated ${result.updated} product(s)${result.failed ? `, ${result.failed} failed` : ''}.`);
      setBulkEditOpen(false);
      clearSelection();
      await loadProducts();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setError('');
    try {
      await apiDownload('/api/products/export', 'products.csv');
    } catch (err) {
      setError(err.message);
    }
  };

  const searchByBarcode = async () => {
    if (!barcode.trim()) {
      await loadProducts();
      return;
    }
    setLoading(true);
    setError('');
    try {
      const product = await apiRequest(`/api/products/barcode/${encodeURIComponent(barcode.trim())}`);
      setProducts([product]);
      setTotal(1);
    } catch (err) {
      setProducts([]);
      setTotal(0);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <RequirePermission permission="products.products.view">
      <PageHeader
        title="Products & Services"
        description="Goods are stock-tracked; services (installation, repair, labour…) are sold and billed with GST but never have stock. Used by SAC-POS, Inventory, Warehouse, Dashboard and Web Store."
        actions={(
          <>
            {canCreate && tab === 'products' && (
              <button type="button" className="btn-primary" onClick={openCreate}>+ Add Product</button>
            )}
            {tab === 'products' && (
              <>
                <button type="button" className="btn-secondary" onClick={() => openLabels(selectedProducts)}>🏷 Print labels</button>
                <button type="button" className="btn-secondary" onClick={handleExport}>Export CSV</button>
                {canCreate && (
                  <button type="button" className="btn-secondary" onClick={() => setImportOpen(true)}>Import CSV</button>
                )}
              </>
            )}
          </>
        )}
      />

      <div className="mb-6 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setSelectedIds([]);
              setViewOpen(false);
              setBulkEditOpen(false);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              tab === t.id ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Alert type="error" message={error} />
      <Alert type="success" message={message} />


      {tab === 'products' && (
        <>
          <div className="mb-4 grid gap-3 md:grid-cols-4">
            <input
              className="input-field md:col-span-2"
              placeholder="Search by name, SKU, barcode or HSN..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadProducts()}
            />
            <div className="flex gap-2">
              <input
                className="input-field"
                placeholder="Exact barcode"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && searchByBarcode()}
              />
              <button type="button" className="btn-secondary shrink-0" onClick={searchByBarcode}>Scan</button>
            </div>
            <div className="flex gap-2">
              <select className="input-field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
              <button type="button" className="btn-primary shrink-0" onClick={loadProducts}>Search</button>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="product-category-filters">
            <select className="input-field w-auto" value={categoryFilter} aria-label="Filter by category"
              onChange={(e) => { const v = e.target.value; setCategoryFilter(v); if (subCategoryFilter && subCategoryFilter !== 'none' && !subsOf(v).some((sc) => sc.id === subCategoryFilter)) setSubCategoryFilter(''); }}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="input-field w-auto" value={subCategoryFilter} aria-label="Filter by sub-category"
              onChange={(e) => { const v = e.target.value; setSubCategoryFilter(v); const sc = subCategories.find((x) => x.id === v); if (sc) setCategoryFilter(sc.categoryId); }}>
              <option value="">All sub-categories</option>
              {subsOf(categoryFilter).map((sc) => <option key={sc.id} value={sc.id}>{categoryFilter ? sc.name : `${sc.categoryName} › ${sc.name}`}</option>)}
              <option value="none">No sub-category</option>
            </select>
            {(categoryFilter || subCategoryFilter) && (
              <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => { setCategoryFilter(''); setSubCategoryFilter(''); }}>Clear</button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {[['', 'All'], ['goods', 'Products'], ['service', 'Services']].map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                onClick={() => setTypeFilter(value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium ring-1 transition ${typeFilter === value ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <LoadingState />
          ) : (
            <div className="card overflow-hidden p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-2">
                <div className="text-sm text-slate-500">{total} products</div>
                {someSelected && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700">
                      {selectedIds.length} selected
                    </span>
                    {canView && (
                      <button type="button" className="btn-secondary" onClick={openViewSelected}>View</button>
                    )}
                    {canEdit && (
                      <button type="button" className="btn-secondary" onClick={openEditSelected}>
                        {selectedIds.length === 1 ? 'Edit' : 'Bulk Edit'}
                      </button>
                    )}
                    <button type="button" className="btn-secondary" onClick={() => openLabels(selectedProducts)}>🏷 Print labels</button>
                    {canDelete && (
                      <button type="button" className="btn-danger" onClick={handleBulkDelete} disabled={saving}>
                        Delete
                      </button>
                    )}
                    <button type="button" className="btn-secondary" onClick={clearSelection}>Clear</button>
                  </div>
                )}
              </div>
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all products"
                      />
                    </th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">SKU</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">Name</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">Category</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">Brand</th>
                    <th className="px-4 py-3 text-right font-medium text-slate-600">MRP</th>
                    <th className="px-4 py-3 text-right font-medium text-slate-600">Retail</th>
                    <th className="px-4 py-3 text-right font-medium text-slate-600" title="Minimum selling price">Min. Sell</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">GST%</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-slate-600">Web</th>
                    <th className="px-4 py-3 text-right font-medium text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((product) => {
                    const isSelected = selectedIds.includes(product.id);
                    return (
                      <tr
                        key={product.id}
                        className={`hover:bg-slate-50 ${isSelected ? 'bg-brand-50/40' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(product.id)}
                            aria-label={`Select ${product.name}`}
                          />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">{product.sku}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            className="text-left"
                            onClick={() => {
                              setSelectedIds([product.id]);
                              setViewOpen(true);
                            }}
                          >
                            <div className="font-medium text-slate-900 hover:text-brand-700">
                              {product.name}
                              {product.itemType === 'service' && (
                                <span className="ml-2 inline-flex rounded-full bg-violet-100 px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-violet-700">Service</span>
                              )}
                            </div>
                            <div className="text-xs text-slate-400">
                              {product.modelVariant ? `${product.modelVariant} · ` : ''}
                              {product.barcode || 'No barcode'}
                            </div>
                            {(product.warrantyValue || product.guaranteeValue) && (
                              <div className="text-xs text-emerald-700">
                                {[product.warrantyValue && `🛡 ${periodText(periodOf(product.warrantyValue, product.warrantyUnit))} warranty`,
                                  product.guaranteeValue && `${periodText(periodOf(product.guaranteeValue, product.guaranteeUnit))} guarantee`].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{categoryLabel(product)}</td>
                        <td className="px-4 py-3 text-slate-600">{product.brandName || '—'}</td>
                        <td className="px-4 py-3 text-right">{product.mrp.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right font-medium">{Number(product.retailPrice ?? product.sellingPrice).toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-slate-500">{product.sellingPrice.toFixed(2)}</td>
                        <td className="px-4 py-3">{product.gstPercentage}%</td>
                        <td className="px-4 py-3"><StatusBadge active={product.isActive} /></td>
                        <td className="px-4 py-3">
                          <StatusBadge active={product.webStorePublished} labelActive="Published" labelInactive="Draft" />
                        </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex justify-end gap-2">
                              {product.itemType !== 'service' && (
                                <button type="button" className="btn-secondary" title="Print barcode labels" onClick={() => openLabels([product])}>🏷</button>
                              )}
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                  setSelectedIds([product.id]);
                                  setViewOpen(true);
                                }}
                              >
                                View
                              </button>
                              {canEdit && (
                                <button type="button" className="btn-secondary" onClick={() => openEdit(product)}>Edit</button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  className={product.isActive ? 'btn-danger' : 'btn-secondary'}
                                  onClick={() => toggleActive(product)}
                                >
                                  {product.isActive ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                              {canDelete && (
                                <button type="button" className="btn-danger" onClick={() => handleDelete(product)}>Delete</button>
                              )}
                            </div>
                          </td>
                      </tr>
                    );
                  })}
                  {!products.length && (
                    <tr>
                      <td colSpan={12} className="px-4 py-8 text-center text-slate-500">No products found</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'categories' && (
        <LookupManager title="Categories" endpoint="/api/categories" permissionPrefix="products.categories" />
      )}
      {tab === 'subcategories' && <SubCategoryManager />}
      {tab === 'brands' && (
        <LookupManager title="Brands" endpoint="/api/brands" permissionPrefix="products.brands" />
      )}
      {tab === 'units' && (
        <LookupManager title="Units" endpoint="/api/units" permissionPrefix="products.units" hasAbbreviation />
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit Product' : 'Create Product'}
        onClose={() => setModalOpen(false)}
        size="lg"
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" form="product-form" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Product'}
            </button>
          </>
        )}
      >
        <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label">Type</label>
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              {[['goods', 'Product (goods)'], ['service', 'Service']].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setForm({ ...form, itemType: value })}
                  className={`rounded-md px-4 py-1.5 text-sm font-medium ${form.itemType === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {form.itemType === 'service' && (
              <p className="mt-1 text-xs text-slate-500">Services have no stock: they can always be sold, and never appear in stock levels, opening stock or stock counts.</p>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="label">Product Name *</label>
              <input
                className="input-field"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="LED BULB 9W B22 HALONIX WHITE ASTRON SERIES"
                required
              />
              <p className="mt-1 text-xs text-slate-500">Enter the complete product description in one field.</p>
            </div>
            <div className="md:col-span-2">
              <label className="label">SKU *</label>
              <div className="flex gap-2">
                <input
                  className="input-field font-mono uppercase"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
                  readOnly={skuLocked}
                  required
                />
                {!skuLocked && (
                  <button
                    type="button"
                    className="btn-secondary shrink-0"
                    onClick={() => generateSkuPreview()}
                    disabled={generatingSku || !form.name?.trim()}
                  >
                    {generatingSku ? '…' : 'Generate'}
                  </button>
                )}
              </div>
              {skuLocked && (
                <p className="mt-1 text-xs text-amber-700">SKU is locked — product is used in sales, stock, or transactions.</p>
              )}
            </div>
            <div className="md:col-span-2">
              <label className="label">Barcode</label>
              <div className="flex gap-2">
                <input
                  className="input-field font-mono"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value.replace(/\D/g, '').slice(0, 14) })}
                  placeholder="00000001"
                  maxLength={14}
                />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={generateBarcodePreview}
                  disabled={generatingBarcode}
                >
                  {generatingBarcode ? '…' : 'Generate'}
                </button>
              </div>
            </div>
            <div>
              <label className="label">Category</label>
              <select className="input-field" value={form.categoryId}
                onChange={(e) => {
                  const categoryId = e.target.value;
                  const keep = subCategories.some((sc) => sc.id === form.subCategoryId && sc.categoryId === categoryId);
                  setForm({ ...form, categoryId, subCategoryId: keep ? form.subCategoryId : '' });
                }}>
                <option value="">Select category</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Sub-category</label>
              <select className="input-field" value={form.subCategoryId} aria-label="Sub-category"
                onChange={(e) => {
                  const sc = subCategories.find((x) => x.id === e.target.value);
                  setForm({ ...form, subCategoryId: e.target.value, categoryId: sc ? sc.categoryId : form.categoryId });
                }}>
                <option value="">{form.categoryId && !subsOf(form.categoryId).length ? 'None in this category' : 'None'}</option>
                {subsOf(form.categoryId).map((sc) => <option key={sc.id} value={sc.id}>{form.categoryId ? sc.name : `${sc.categoryName} › ${sc.name}`}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Brand</label>
              <select className="input-field" value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                <option value="">Select brand</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}{b.code ? ` (${b.code})` : ''}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Variant / Model</label>
              <input
                className="input-field"
                value={form.modelVariant}
                onChange={(e) => setForm({ ...form, modelVariant: e.target.value })}
                placeholder="e.g. ASTRON, C Curve, R32"
              />
              <p className="mt-1 text-xs text-slate-400">Included in smart SKU (e.g. …-AST, …-C, …-R32)</p>
            </div>
            <div>
              <label className="label">Unit</label>
              <select className="input-field" value={form.unitId} onChange={(e) => setForm({ ...form, unitId: e.target.value })}>
                <option value="">Select unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.abbreviation})</option>)}
              </select>
            </div>
            <div>
              <label className="label">HSN / SAC</label>
              <input
                className="input-field"
                value={form.hsnCode}
                placeholder={form.itemType === 'service' ? 'SAC, e.g. 998719' : 'HSN, e.g. 8539'}
                onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
              />
            </div>
            <div>
              <label className="label">GST %</label>
              <input type="number" step="0.01" className="input-field" value={form.gstPercentage} onChange={(e) => setForm({ ...form, gstPercentage: e.target.value })} />
            </div>

            <div className="md:col-span-2 border-t border-slate-100 pt-2">
              <button
                type="button"
                className="text-sm font-medium text-slate-600 hover:text-slate-900"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? 'Hide' : 'Show'} pricing &amp; stock options
              </button>
            </div>
            {showAdvanced && (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 md:col-span-2">
                  <div>
                    <label className="label">MRP</label>
                    <input type="number" step="0.01" className="input-field" value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">Retail Price</label>
                    <input {...gstMinus((v) => setForm((f) => ({ ...f, retailPrice: String(v) })), form.gstPercentage)} type="number" step="0.01" className="input-field" value={form.retailPrice} onChange={(e) => setForm({ ...form, retailPrice: e.target.value })} data-testid="product-retail-price" />
                    <p className="mt-1 text-xs text-slate-500">Billed by default (before GST)</p>
                  </div>
                  <div>
                    <label className="label">Minimum Selling Price</label>
                    <input {...gstMinus((v) => setForm((f) => ({ ...f, sellingPrice: String(v) })), form.gstPercentage)} type="number" step="0.01" className="input-field" value={form.sellingPrice} onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })} data-testid="product-min-price" />
                    <p className="mt-1 text-xs text-slate-500">Lowest rate allowed after discount</p>
                    {Number(form.retailPrice) > 0 && Number(form.retailPrice) < Number(form.sellingPrice) ? (
                      <p className="mt-1 text-xs font-medium text-rose-600">Retail price is below the minimum</p>
                    ) : null}
                  </div>
                  <div>
                    <label className="label">Purchase Price</label>
                    <input {...gstMinus((v) => setForm((f) => ({ ...f, purchasePrice: String(v) })), form.gstPercentage)} type="number" step="0.01" className="input-field" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} />
                  </div>
                </div>
                {form.itemType !== 'service' && (
                  <>
                    <div>
                      <label className="label">Reorder Level</label>
                      <input type="number" step="0.01" className="input-field" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
                    </div>
                    <div>
                      <label className="label">Minimum Stock</label>
                      <input type="number" step="0.01" className="input-field" value={form.minimumStock} onChange={(e) => setForm({ ...form, minimumStock: e.target.value })} />
                    </div>
                    <div className="md:col-span-2 rounded-xl border border-slate-200 p-3" data-testid="product-opening">
                      <label className="label">Opening stock{opening.warehouse ? ` · ${opening.warehouse}` : ''}</label>
                      <input type="number" min="0" step="any" className="input-field max-w-xs" placeholder="0" value={opening.qty}
                        onChange={(e) => setOpening((o) => ({ ...o, qty: e.target.value }))} data-testid="product-opening-qty" />
                      <p className="mt-1 text-xs text-slate-500">
                        {editing
                          ? 'Stock you had before using SACONE. Changing it posts only the difference (firm admin); purchases and sales are not affected.'
                          : 'Stock in hand now, before any purchase in SACONE. Valued at the purchase price above; added to the default warehouse when you save.'}
                      </p>
                    </div>
                  </>
                )}
                <div className="md:col-span-2 rounded-xl border border-slate-200 p-3">
                  <div className="mb-2 text-sm font-semibold text-slate-800">Warranty &amp; guarantee <span className="font-normal text-slate-500">· counted from the invoice date, printed on the bill</span></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[['warranty', 'Warranty'], ['guarantee', 'Guarantee']].map(([key, label]) => (
                      <div key={key}>
                        <label className="label">{label}</label>
                        <div className="flex gap-2">
                          <input type="number" min="0" max="999" step="1" className="input-field w-24" placeholder="None"
                            value={form[`${key}Value`]} onChange={(e) => setForm({ ...form, [`${key}Value`]: e.target.value })} />
                          <select className="input-field" value={form[`${key}Unit`]} onChange={(e) => setForm({ ...form, [`${key}Unit`]: e.target.value })}>
                            <option value="days">Days</option>
                            <option value="months">Months</option>
                            <option value="years">Years</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Leave blank for none. Example: a fan with 2 years warranty sold on 21/10/2026 prints “Warranty 2 Years (till 20/10/2028)”.</p>
                </div>
                <div className="md:col-span-2">
                  <label className="label">Product Image URL</label>
                  <input className="input-field" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://..." />
                </div>
                <div className="md:col-span-2">
                  <label className="label">Description</label>
                  <textarea className="input-field min-h-[80px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                  Active
                </label>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.webStorePublished} onChange={(e) => setForm({ ...form, webStorePublished: e.target.checked })} />
                  Publish to Web Store
                </label>
              </>
            )}
          </div>
        </form>
      </Modal>

      <Modal
        open={viewOpen}
        title={selectedProducts.length === 1 ? 'Product details' : `View ${selectedProducts.length} products`}
        onClose={() => setViewOpen(false)}
        size="xl"
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setViewOpen(false)}>Close</button>
            {canEdit && selectedProducts.length === 1 && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setViewOpen(false);
                  openEdit(selectedProducts[0]);
                }}
              >
                Edit
              </button>
            )}
            {canEdit && selectedProducts.length > 1 && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setViewOpen(false);
                  openEditSelected();
                }}
              >
                Bulk Edit
              </button>
            )}
          </>
        )}
      >
        <div className="max-h-[70vh] overflow-auto space-y-4">
          {selectedProducts.length === 1 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="grid gap-2 md:grid-cols-2">
                <div><span className="text-slate-500">Product ID:</span> <span className="font-mono text-xs">{selectedProducts[0].id}</span></div>
                <div><span className="text-slate-500">HSN:</span> {selectedProducts[0].hsnCode || '—'}</div>
                <div><span className="text-slate-500">Brand:</span> {selectedProducts[0].brandName || '—'}</div>
                <div><span className="text-slate-500">Variant / Model:</span> {selectedProducts[0].modelVariant || '—'}</div>
                <div><span className="text-slate-500">GST:</span> {selectedProducts[0].gstPercentage}%</div>
              </div>
            </div>
          )}
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-slate-600">SKU</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Name</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Barcode</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Category</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Brand</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">MRP</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">Retail</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">Min. Sell</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">GST</th>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {selectedProducts.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-mono text-xs">{p.sku}</td>
                  <td className="px-3 py-2 font-medium">{p.name}</td>
                  <td className="px-3 py-2 text-slate-500">{p.barcode || '—'}</td>
                  <td className="px-3 py-2">{categoryLabel(p)}</td>
                  <td className="px-3 py-2">{p.brandName || '—'}</td>
                  <td className="px-3 py-2 text-right">{Number(p.mrp).toFixed(2)}</td>
                  <td className="px-3 py-2 text-right">{Number(p.retailPrice ?? p.sellingPrice).toFixed(2)}</td>
                  <td className="px-3 py-2 text-right">{Number(p.sellingPrice).toFixed(2)}</td>
                  <td className="px-3 py-2">{p.gstPercentage}%</td>
                  <td className="px-3 py-2"><StatusBadge active={p.isActive} /></td>
                </tr>
              ))}
              {!selectedProducts.length && (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-500">No products selected</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Modal>

      <Modal
        open={bulkEditOpen}
        title={`Bulk edit ${selectedIds.length} products`}
        onClose={() => setBulkEditOpen(false)}
        size="lg"
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setBulkEditOpen(false)}>Cancel</button>
            <button type="submit" form="bulk-edit-form" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Apply to selected'}
            </button>
          </>
        )}
      >
        <form id="bulk-edit-form" onSubmit={handleBulkEdit} className="space-y-4">
          <p className="text-sm text-slate-500">
            Only filled fields are applied. Leave a field blank to keep each product&apos;s current value.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label">Category</label>
              <select className="input-field" value={bulkForm.categoryId}
                onChange={(e) => {
                  const categoryId = e.target.value;
                  const keep = !bulkForm.subCategoryId || bulkForm.subCategoryId === '__none' || subsOf(categoryId).some((sc) => sc.id === bulkForm.subCategoryId);
                  setBulkForm({ ...bulkForm, categoryId, subCategoryId: keep ? bulkForm.subCategoryId : '' });
                }}>
                <option value="">— no change —</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Sub-category</label>
              <select className="input-field" value={bulkForm.subCategoryId} aria-label="Bulk sub-category" onChange={(e) => setBulkForm({ ...bulkForm, subCategoryId: e.target.value })}>
                <option value="">— no change —</option>
                <option value="__none">None (clear it)</option>
                {subsOf(bulkForm.categoryId).map((sc) => <option key={sc.id} value={sc.id}>{bulkForm.categoryId ? sc.name : `${sc.categoryName} › ${sc.name}`}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Brand</label>
              <select className="input-field" value={bulkForm.brandId} onChange={(e) => setBulkForm({ ...bulkForm, brandId: e.target.value })}>
                <option value="">— no change —</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Unit</label>
              <select className="input-field" value={bulkForm.unitId} onChange={(e) => setBulkForm({ ...bulkForm, unitId: e.target.value })}>
                <option value="">— no change —</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">GST %</label>
              <input type="number" step="0.01" className="input-field" value={bulkForm.gstPercentage} onChange={(e) => setBulkForm({ ...bulkForm, gstPercentage: e.target.value })} placeholder="No change" />
            </div>
            <div>
              <label className="label">Reorder level</label>
              <input type="number" step="0.01" className="input-field" value={bulkForm.reorderLevel} onChange={(e) => setBulkForm({ ...bulkForm, reorderLevel: e.target.value })} placeholder="No change" />
            </div>
            <div>
              <label className="label">Minimum stock</label>
              <input type="number" step="0.01" className="input-field" value={bulkForm.minimumStock} onChange={(e) => setBulkForm({ ...bulkForm, minimumStock: e.target.value })} placeholder="No change" />
            </div>
            <div>
              <label className="label">Status</label>
              <select className="input-field" value={bulkForm.isActive} onChange={(e) => setBulkForm({ ...bulkForm, isActive: e.target.value })}>
                <option value="">— no change —</option>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </div>
            <div>
              <label className="label">Web store</label>
              <select className="input-field" value={bulkForm.webStorePublished} onChange={(e) => setBulkForm({ ...bulkForm, webStorePublished: e.target.value })}>
                <option value="">— no change —</option>
                <option value="1">Published</option>
                <option value="0">Draft</option>
              </select>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={duplicateModalOpen}
        title="Possible duplicate product found"
        onClose={() => { setDuplicateModalOpen(false); setPendingPayload(null); }}
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => { setDuplicateModalOpen(false); setPendingPayload(null); }}>Cancel</button>
            <button type="button" className="btn-primary" onClick={confirmDuplicateSave} disabled={saving}>
              {saving ? 'Saving...' : 'Create anyway'}
            </button>
          </>
        )}
      >
        <p className="mb-3 text-sm text-slate-600">
          A similar product already exists for this brand. Review before creating a new one.
        </p>
        <ul className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          {duplicateProducts.map((p) => (
            <li key={p.id}>
              <div className="font-medium">{p.name}</div>
              <div className="font-mono text-xs text-slate-500">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}</div>
            </li>
          ))}
        </ul>
      </Modal>

      {labelsOpen && (
        <LabelPrintDialog products={labelProducts} onClose={() => setLabelsOpen(false)} />
      )}
      {importOpen && (
        <ProductCsvImport
          onClose={() => setImportOpen(false)}
          onImported={async (result) => {
            setMessage(`Import complete: ${result.created} created, ${result.updated} updated${result.errors?.length ? `, ${result.errors.length} with errors` : ''}.`);
            await loadProducts();
            await loadLookups();
          }}
        />
      )}
    </RequirePermission>
  );
}
