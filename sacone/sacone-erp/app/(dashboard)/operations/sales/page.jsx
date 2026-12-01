'use client';

import ModuleHub from '../../../../components/ModuleHub';
import SalesWorkspace from '../../../../components/sales/SalesWorkspace';
import WarrantyCheck from '../../../../components/sales/WarrantyCheck';
import BatchRegister from '../../../../components/sales/BatchRegister';
import PurchasesWorkspace from '../../../../components/purchases/PurchasesWorkspace';
import SalesPurchaseDashboard from '../../../../components/dashboards/SalesPurchaseDashboard';
import { useAuth } from '../../../../lib/auth-context';

/**
 * Sales, Purchases, Warranty Check and the Batch Register in one module, with one dashboard.
 * Old addresses redirect here: /operations/purchases → ?view=purchases, /operations/warranty → ?view=warranty.
 */
export default function SalesHubPage() {
  const { checkPermission } = useAuth();
  const canSales = checkPermission('pos.sales.view');
  const canPurchases = checkPermission('purchases.orders.view') || checkPermission('purchases.bills.view');
  return (
    <ModuleHub
      title="Sales & Purchase"
      icon="💰"
      views={[
        { id: 'dashboard', label: 'Dashboard', icon: '📊', description: 'Sales and purchases side by side for the dates you pick', allowed: canSales || checkPermission('purchases.bills.view'), render: () => <SalesPurchaseDashboard /> },
        { id: 'sales', label: 'Sales', icon: '🧾', description: 'Invoices, quotations, profit, e-way bills and challans', allowed: canSales || checkPermission('sales.orders.view'), render: () => <SalesWorkspace /> },
        { id: 'purchases', label: 'Purchases', icon: '📦', description: 'Orders, bills, returns, price lists and payment vouchers', allowed: canPurchases, render: () => <PurchasesWorkspace /> },
        { id: 'warranty', label: 'Warranty Check', icon: '🛡️', description: 'Warranty and guarantee by invoice, serial or batch number', allowed: canSales, render: () => <WarrantyCheck /> },
        { id: 'batches', label: 'Batch Register', icon: '🏷️', description: 'Batches received on purchase bills, sold and left', allowed: canSales || checkPermission('purchases.bills.view'), render: () => <BatchRegister /> },
      ]}
    />
  );
}
