'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ModuleHub from '../../../../components/ModuleHub';
import LegacyRedirect from '../../../../components/LegacyRedirect';
import PosBillingFrame from '../../../../components/pos/PosBillingFrame';
import NotesWorkspace from '../../../../components/notes/NotesWorkspace';
import { useAuth } from '../../../../lib/auth-context';

/**
 * POS Billing and Credit & Debit Notes. Old address /operations/notes (?view=notes) opens here;
 * Terminals & Sync moved to Settings → POS Devices & Sync (?view=sync goes there).
 */
export default function PosHubPage() {
  return <Suspense fallback={null}><PosHub /></Suspense>;
}

function PosHub() {
  const { checkPermission } = useAuth();
  const params = useSearchParams();
  if (params.get('view') === 'sync') return <LegacyRedirect target="/admin/settings?view=devices" />;
  return (
    <ModuleHub
      title="POS Billing & Notes"
      icon="🧾"
      views={[
        { id: 'billing', label: 'POS Billing', icon: '🛒', description: 'SAC-POS web: bills, quotations, returns, collections', allowed: checkPermission('pos.sales.view'), render: () => <PosBillingFrame /> },
        { id: 'notes', label: 'Credit & Debit Notes', icon: '↩️', description: 'Customer returns (credit) and supplier returns (debit)', allowed: checkPermission('pos.returns.view') || checkPermission('purchases.returns.view'), render: () => <NotesWorkspace /> },
      ]}
    />
  );
}
