'use client';

import { useCallback, useEffect, useState } from 'react';
import ModuleHub from '../../../../components/ModuleHub';
import PosDevicesSync from '../../../../components/pos/PosDevicesSync';
import AttendanceMachines from '../../../../components/settings/AttendanceMachines';
import CashDrawerSettings from '../../../../components/settings/CashDrawerSettings';
import GeneralSettings from '../../../../components/settings/GeneralSettings';
import StaffAppSettings from '../../../../components/settings/StaffAppSettings';
import WebStoreApiSettings from '../../../../components/settings/WebStoreApiSettings';
import { apiRequest } from '../../../../lib/api';
import { useAuth } from '../../../../lib/auth-context';
import { useLiveRefresh } from '../../../../lib/live';

/**
 * Settings: the system settings and everything that connects or syncs apps and devices with this
 * server, in one place. Old addresses (/admin/pos-devices, /operations/pos?view=sync,
 * /admin/api-keys) open the matching view here.
 */
export default function SettingsPage() {
  const { checkPermission } = useAuth();
  const canSync = checkPermission('pos.devices.view');
  const [attention, setAttention] = useState(0);
  // failed / awaiting-review sync records: a badge on the POS Devices & Sync tab
  const loadAttention = useCallback(() => {
    if (!canSync) return;
    apiRequest('/api/pos-devices/inbox/summary')
      .then((rows) => setAttention((rows || []).filter((r) => r.status === 'failed' || r.status === 'pending_review').reduce((n, r) => n + r.count, 0)))
      .catch(() => {});
  }, [canSync]);
  useEffect(() => { loadAttention(); }, [loadAttention]);
  useLiveRefresh(loadAttention, { tables: ['pos_sync_inbox'] });

  return (
    <ModuleHub
      title="Settings"
      icon="⚙️"
      views={[
        { id: 'general', label: 'General', icon: '⚙️', description: 'Stock, printing, sign & stamp', allowed: checkPermission('core.system_settings.view'), render: () => <GeneralSettings /> },
        { id: 'devices', label: 'POS Devices & Sync', icon: '📲', description: 'SAC-POS phones, sync, updates', allowed: canSync, badge: attention, render: () => <PosDevicesSync /> },
        { id: 'cash-drawer', label: 'Cash drawer', icon: '🗄️', description: 'Opens for cash bills', allowed: canSync, render: () => <CashDrawerSettings /> },
        { id: 'staff-app', label: 'Staff app', icon: '🪪', description: 'Install & update', allowed: checkPermission('hr.employees.view'), render: () => <StaffAppSettings /> },
        { id: 'machines', label: 'Attendance machines', icon: '🖐️', description: 'Fingerprint machines', allowed: checkPermission('hr.settings.view'), render: () => <AttendanceMachines /> },
        { id: 'webstore', label: 'Web Store API', icon: '🔗', description: 'Keys & logs', allowed: checkPermission('webstore.api_settings.view'), render: () => <WebStoreApiSettings /> },
      ]}
    />
  );
}
