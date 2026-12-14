/**
 * Single source of truth for SACONE ERP navigation.
 * Used by: home landing, sidebar, breadcrumbs, route guards.
 */

export const NAV_SECTIONS = [
  {
    id: 'operations',
    label: 'Operations',
    cardTitle: 'OPERATIONS',
    cardDescription: 'Purchases, products, stock, warehouse and SAC-POS phones.',
    cardIcon: '⚙️',
    cardAccent: 'from-blue-500 to-indigo-600',
    tone: 'blue',
  },
  {
    id: 'business',
    label: 'Business',
    cardTitle: 'BUSINESS',
    cardDescription: 'Customers & suppliers, banking, commissions and reports.',
    cardIcon: '📈',
    cardAccent: 'from-emerald-500 to-teal-600',
    tone: 'emerald',
  },
  {
    id: 'administration',
    label: 'Administration',
    cardTitle: 'ADMINISTRATION',
    cardDescription: 'Users, security, company setup, and system configuration.',
    cardIcon: '🛡️',
    cardAccent: 'from-violet-500 to-purple-600',
    tone: 'violet',
  },
];

export const ERP_MODULES = [
  // ── OPERATIONS ──────────────────────────────────────────
  {
    id: 'pos',
    section: 'operations',
    label: 'POS Billing & Notes',
    description: 'SAC-POS billing and GST credit / debit notes',
    href: '/operations/pos',
    permission: 'pos.sales.view',
    permissions: ['pos.sales.view', 'pos.returns.view', 'purchases.returns.view'],
    icon: '🧾',
    placeholder: false,
  },
  {
    id: 'sales',
    section: 'operations',
    label: 'Sales & Purchase',
    description: 'One dashboard; invoices, quotations, purchase orders, purchase bills, debit notes, payment vouchers, warranty check and the batch register',
    href: '/operations/sales',
    permission: 'pos.sales.view',
    permissions: ['pos.sales.view', 'sales.orders.view', 'purchases.orders.view', 'purchases.bills.view'],
    icon: '💰',
    placeholder: false,
  },
  {
    id: 'products',
    section: 'operations',
    label: 'Products & Services',
    description: 'Goods (stock-tracked) and services (no stock)',
    href: '/operations/products',
    permission: 'products.products.view',
    icon: '🏷️',
    placeholder: false,
  },
  {
    id: 'inventory',
    section: 'operations',
    label: 'Inventory & Warehouse',
    description: 'Stock levels, movements, warehouses, locations, transfers and counts',
    href: '/operations/inventory',
    permission: 'inventory.stock.view',
    permissions: [
      'inventory.stock.view',
      'inventory.movements.view',
      'inventory.adjustments.view',
      'warehouse.warehouses.view',
    ],
    icon: '📊',
    placeholder: false,
  },

  // ── BUSINESS ──────────────────────────────────────────
  {
    id: 'crm',
    section: 'business',
    label: 'Customers, Suppliers & CRM',
    tabLabel: 'Customers & Suppliers',
    description: 'Customer/supplier master, receipts, payments, statements · CRM leads and follow-ups',
    href: '/business/crm',
    // one module with tabs: Leads & Follow-ups is a tab here (its own page and permission stay)
    tabs: ['leads'],
    permission: 'parties.customers.view',
    permissions: ['parties.customers.view', 'parties.suppliers.view'],
    icon: '🤝',
    placeholder: false,
  },
  {
    id: 'leads',
    section: 'business',
    label: 'CRM · Leads & Follow-ups',
    tabLabel: 'CRM · Leads & Follow-ups',
    groupOf: 'crm',
    description: "Enquiries, today's calls and visits, pipeline",
    href: '/business/leads',
    permission: 'crm.leads.view',
    icon: '📞',
    placeholder: false,
  },
  {
    id: 'attendance',
    section: 'business',
    label: 'Attendance',
    tabLabel: 'Attendance',
    groupOf: 'employees',
    description: 'Check in / out, daily register and monthly summary',
    href: '/business/attendance',
    permission: 'attendance.self.view',
    permissions: ['attendance.self.view', 'attendance.register.view', 'attendance.reports.view'],
    icon: '🕘',
    placeholder: false,
  },
  {
    id: 'my-work',
    section: 'business',
    label: 'My Work',
    tabLabel: 'My Work',
    groupOf: 'employees',
    description: 'My attendance, leave, advances and payslips',
    href: '/business/my-work',
    permission: 'hr.self.view',
    icon: '🧑‍💼',
    placeholder: false,
  },
  {
    id: 'employees',
    section: 'business',
    label: 'Employees & Attendance',
    tabLabel: 'Employees & Payroll',
    description: 'Employee profiles, leave approvals, salary advances, payroll · attendance · my work',
    href: '/business/employees',
    // one module with tabs: Attendance and My Work are tabs here (their own pages and permissions stay)
    tabs: ['attendance', 'my-work'],
    permission: 'hr.employees.view',
    permissions: ['hr.employees.view', 'hr.leave.view', 'hr.advances.view', 'hr.payroll.view'],
    icon: '🪪',
    placeholder: false,
  },
  {
    id: 'finance',
    section: 'business',
    label: 'Banking & Cash',
    description: 'Cash/bank/UPI books, bank import, party payments, accounts',
    href: '/business/finance',
    permission: 'finance.ledger.view',
    icon: '🏦',
    placeholder: false,
  },
  {
    id: 'gst',
    section: 'business',
    label: 'GST Returns',
    description: 'GSTR-1 and GSTR-3B from your bills, JSON for the GST portal, GSTR-2B matching, filing notes',
    href: '/business/gst',
    permission: 'finance.gst_returns.view',
    icon: '🧾',
    placeholder: false,
  },
  {
    id: 'commissions',
    section: 'business',
    label: 'Sales Agents & Commissions',
    description: 'Agents, commission ledger, payments and performance',
    href: '/business/commissions',
    permission: 'sales.agents.view',
    permissions: ['sales.agents.view', 'sales.commissions.view', 'sales.commission_reports.view'],
    icon: '🎯',
    placeholder: false,
  },
  {
    id: 'reports',
    section: 'business',
    label: 'Reports',
    description: 'Module reports hub and upcoming exports',
    href: '/business/reports',
    permission: 'reports.reports.view',
    icon: '📑',
    placeholder: false,
  },

  // ── ADMINISTRATION ──────────────────────────────────────
  {
    id: 'users',
    section: 'administration',
    label: 'Users',
    description: 'Manage team members',
    href: '/admin/users',
    permission: 'core.users.view',
    icon: '👥',
    placeholder: false,
  },
  {
    id: 'roles',
    section: 'administration',
    label: 'Roles and Permissions',
    description: 'Access control and approval rules',
    href: '/admin/roles',
    permission: 'core.roles.view',
    icon: '🔐',
    placeholder: false,
  },
  {
    id: 'approval-rules',
    section: 'administration',
    label: 'Approval Rules',
    description: 'Configurable authorization thresholds',
    href: '/admin/approval-rules',
    permission: 'core.approvals.view',
    icon: '📋',
    placeholder: false,
  },
  {
    id: 'company',
    section: 'administration',
    label: 'Company & Firms',
    description: 'Business profile, GST and invoice details; add and manage firms',
    href: '/admin/company',
    permission: 'core.company.view',
    icon: '🏢',
    placeholder: false,
  },
  {
    id: 'approvals',
    section: 'administration',
    label: 'Approvals',
    description: 'Pending approval queue',
    href: '/admin/approvals',
    permission: 'core.approvals.view',
    icon: '✅',
    placeholder: false,
  },
  {
    id: 'audit',
    section: 'administration',
    label: 'Audit Logs',
    description: 'System activity trail',
    href: '/admin/audit',
    permission: 'core.audit_log.view',
    icon: '📝',
    placeholder: false,
  },
  {
    id: 'opening-balances',
    section: 'administration',
    label: 'Opening Stock & Balances',
    description: 'Go-live stock, customer dues, supplier payables, cash & bank',
    href: '/admin/opening-balances',
    permission: 'inventory.movements.create',
    permissions: ['inventory.movements.create', 'parties.customers.edit', 'parties.suppliers.edit', 'finance.ledger.edit'],
    icon: '🧾',
    placeholder: false,
  },
  {
    id: 'settings',
    section: 'administration',
    label: 'Settings',
    description: 'System settings, and connecting & syncing apps and devices: SAC-POS terminals, cash drawer, Staff app, attendance machines, Web Store API',
    href: '/admin/settings',
    permission: 'core.system_settings.view',
    permissions: ['core.system_settings.view', 'pos.devices.view', 'hr.employees.view', 'hr.settings.view', 'webstore.api_settings.view'],
    icon: '⚙️',
    placeholder: false,
  },
  {
    id: 'document-numbering',
    section: 'administration',
    label: 'Document Numbering',
    description: 'Firm prefix, FY series, quotation & invoice formats',
    href: '/admin/document-numbering',
    permission: 'core.document_numbering.view',
    icon: '🔢',
    placeholder: false,
  },
];

/** Modules offered as shortcuts on Home until the user has opened some themselves. */
export const QUICK_ACCESS_DEFAULTS = ['sales', 'products', 'inventory', 'crm', 'finance', 'pos'];

/**
 * CEO Dashboard and Income & Expense live in a separate web app (sacone-owner, :3001).
 * POS billing lives only in the SAC-POS mobile app.
 */
export const OWNER_PERMISSIONS = ['reports.ceo_dashboard.view', 'finance.ledger.view'];

/** Home page always accessible after login */
export const HOME_PERMISSION = 'core.dashboard.view';

/** May this user open this module's own page? (Route guard: a tab page keeps its own permission.) */
export function canViewModule(checkPermission, module) {
  if (Array.isArray(module.permissions) && module.permissions.length) {
    return module.permissions.some((key) => checkPermission(key));
  }
  return checkPermission(module.permission);
}

/**
 * Merged modules: a module with `tabs` shows its own page plus the tab modules' pages (each
 * keeps its route and permission). Returns the pages of `module`'s group this user may open,
 * the main page first; [] when the module is in no group.
 */
export function groupTabs(checkPermission, module) {
  const parent = module?.groupOf ? ERP_MODULES.find((m) => m.id === module.groupOf) : module;
  if (!parent?.tabs?.length) return [];
  const members = [parent, ...parent.tabs.map((id) => ERP_MODULES.find((m) => m.id === id)).filter(Boolean)];
  return members.filter((m) => canViewModule(checkPermission, m));
}

/** The menu entry of a module: a merged module opens on the first tab this user may open. */
function menuEntry(checkPermission, m) {
  const tabs = groupTabs(checkPermission, m);
  if (!tabs.length) return m;
  return { ...m, href: tabs[0].href, match: tabs.map((t) => t.href) };
}

/** Shown in menus: top-level modules (not tabs of another) the user may open, or one of whose tabs. */
function inMenu(checkPermission, m) {
  if (m.groupOf) return false;
  return canViewModule(checkPermission, m) || groupTabs(checkPermission, m).length > 0;
}

export function getVisibleModules(checkPermission) {
  return ERP_MODULES.filter((m) => inMenu(checkPermission, m)).map((m) => menuEntry(checkPermission, m));
}

export function getVisibleSections(checkPermission) {
  return NAV_SECTIONS.map((section) => {
    const modules = ERP_MODULES.filter(
      (m) => m.section === section.id && inMenu(checkPermission, m)
    ).map((m) => menuEntry(checkPermission, m));
    return { ...section, modules };
  }).filter((section) => section.modules.length > 0);
}

/** Flat list for sidebar — grouped by section */
export function getSidebarNavigation(checkPermission) {
  return getVisibleSections(checkPermission).map((section) => ({
    id: section.id,
    label: section.label,
    items: section.modules.map((m) => ({
      href: m.href,
      match: m.match || [m.href],
      label: m.label,
      icon: m.icon,
      permission: m.permission,
    })),
  }));
}

/** Case-insensitive search over label, description and section name. */
export function searchModules(modules, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return modules;
  return modules.filter((m) => {
    const section = NAV_SECTIONS.find((s) => s.id === m.section);
    const haystack = `${m.label} ${m.description} ${section?.label || ''}`.toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
}

export function findModuleByPath(pathname) {
  const matches = ERP_MODULES.filter(
    (m) => pathname === m.href || pathname.startsWith(`${m.href}/`)
  );
  if (!matches.length) return null;
  return matches.sort((a, b) => b.href.length - a.href.length)[0];
}

export function findSectionByModuleId(moduleId) {
  const mod = ERP_MODULES.find((m) => m.id === moduleId);
  if (!mod) return null;
  return NAV_SECTIONS.find((s) => s.id === mod.section);
}

export function getModulePermission(href) {
  return ERP_MODULES.find((m) => m.href === href || href.startsWith(m.href))?.permission;
}

/** Legacy route redirects (Phase 1 paths → Phase 2 admin paths) */
export const LEGACY_REDIRECTS = {
  '/users': '/admin/users',
  '/roles': '/admin/roles',
  '/company': '/admin/company',
  '/admin/firms': '/admin/company',
  '/audit': '/admin/audit',
};

