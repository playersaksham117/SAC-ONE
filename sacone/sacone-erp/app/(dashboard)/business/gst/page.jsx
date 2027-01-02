'use client';

import { useState } from 'react';
import { RequirePermission, useAuth } from '../../../../lib/auth-context';
import PageHeader from '../../../../components/ui';
import ModuleHub from '../../../../components/ModuleHub';
import GstOverview from '../../../../components/gst/GstOverview';
import Gstr1View from '../../../../components/gst/Gstr1View';
import Gstr3bView from '../../../../components/gst/Gstr3bView';
import Gstr2bMatch from '../../../../components/gst/Gstr2bMatch';
import GstGuide from '../../../../components/gst/GstGuide';
import Gstr2View from '../../../../components/gst/Gstr2View';
import { PeriodPicker, defaultPeriod } from '../../../../components/gst/GstShared';

export default function GstReturnsPage() {
  const { checkPermission } = useAuth();
  const [period, setPeriod] = useState(defaultPeriod);
  const allowed = checkPermission('finance.gst_returns.view');
  return (
    <RequirePermission permission="finance.gst_returns.view">
      <div className="mx-auto max-w-7xl space-y-5 pb-10">
        <PageHeader
          title="GST Returns"
          description="GSTR-1 and GSTR-3B from your bills, JSON for the GST portal, purchase register, GSTR-2B matching."
        />
        <PeriodPicker value={period} onChange={setPeriod} />
        <ModuleHub
          title="GST Returns"
          icon="🧾"
          views={[
            { id: 'overview', label: 'Overview', icon: '📋', description: 'Due dates and status', allowed, render: () => <GstOverview period={period} /> },
            { id: 'gstr1', label: 'GSTR-1', icon: '📤', description: 'Sales + JSON', allowed, render: () => <Gstr1View period={period} /> },
            { id: 'gstr3b', label: 'GSTR-3B', icon: '🧮', description: 'Tax, ITC, payment', allowed, render: () => <Gstr3bView period={period} /> },
            { id: 'gstr2', label: 'GSTR-2', icon: '📦', description: 'Purchases, ITC', allowed, render: () => <Gstr2View period={period} /> },
            { id: 'gstr2b', label: '2B Match', icon: '🔗', description: 'Bills vs portal', allowed, render: () => <Gstr2bMatch period={period} /> },
            { id: 'guide', label: 'Guide', icon: '📘', description: 'What to file', allowed, render: () => <GstGuide /> },
          ]}
        />
      </div>
    </RequirePermission>
  );
}
