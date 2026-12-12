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
import { MonthPicker, defaultPeriod } from '../../../../components/gst/GstShared';

export default function GstReturnsPage() {
  const { checkPermission } = useAuth();
  const [period, setPeriod] = useState(defaultPeriod);
  const allowed = checkPermission('finance.gst_returns.view');
  return (
    <RequirePermission permission="finance.gst_returns.view">
      <div className="mx-auto max-w-7xl space-y-5 pb-10">
        <PageHeader
          title="GST Returns"
          description="GSTR-1 and GSTR-3B from your bills, JSON for the GST portal, GSTR-2B matching."
          actions={<MonthPicker value={period} onChange={setPeriod} />}
        />
        <ModuleHub
          title="GST Returns"
          icon="🧾"
          views={[
            { id: 'overview', label: 'Overview', icon: '📋', description: 'Due dates and status', allowed, render: () => <GstOverview period={period} /> },
            { id: 'gstr1', label: 'GSTR-1', icon: '📤', description: 'Sales return + JSON', allowed, render: () => <Gstr1View period={period} /> },
            { id: 'gstr3b', label: 'GSTR-3B', icon: '🧮', description: 'Tax, ITC, payment', allowed, render: () => <Gstr3bView period={period} /> },
            { id: 'gstr2b', label: 'GSTR-2B Match', icon: '🔗', description: 'Purchases vs portal', allowed, render: () => <Gstr2bMatch period={period} /> },
            { id: 'guide', label: 'Portal Guide', icon: '📘', description: 'What MSMEs must file', allowed, render: () => <GstGuide /> },
          ]}
        />
      </div>
    </RequirePermission>
  );
}
