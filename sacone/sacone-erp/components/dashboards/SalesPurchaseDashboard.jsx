'use client';

import PageHeader from '../ui';
import { useAuth } from '../../lib/auth-context';
import SalesDashboard from './SalesDashboard';
import PurchaseSection from './PurchaseSection';
import { RangeBar, useStoredRange } from './DashboardKit';

/** Purchases only (no sales permission): the purchase half with its own dates. */
function PurchaseOnly() {
  const [range, setRange] = useStoredRange('sacone.dash.sales');
  return (
    <div className="space-y-4">
      <RangeBar value={range} onChange={setRange} />
      <PurchaseSection range={range} />
    </div>
  );
}

/** One dashboard for Sales & Purchase: sales KPIs and charts, then purchases for the same dates. */
export default function SalesPurchaseDashboard() {
  const { checkPermission } = useAuth();
  const canSales = checkPermission('pos.sales.view');
  const canPurchases = checkPermission('purchases.bills.view');
  return (
    <div>
      <PageHeader
        title="Sales & Purchase Dashboard"
        description="Sales, profit, purchases, input GST and what is owed, for the dates you pick, compared with the period before."
      />
      {canSales
        ? <SalesDashboard extra={canPurchases ? (range, data) => <PurchaseSection range={range} sales={data} /> : null} />
        : <PurchaseOnly />}
    </div>
  );
}
