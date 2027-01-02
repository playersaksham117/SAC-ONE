import type { ChallanPurpose, DeliveryChallan } from '../api/sacone';

export const CHALLAN_PURPOSES: { value: ChallanPurpose; label: string }[] = [
  { value: 'approval', label: 'On approval' },
  { value: 'job_work', label: 'Job work' },
  { value: 'sample', label: 'Sample' },
  { value: 'other', label: 'Other' },
];

export const CHALLAN_STATUS: Record<DeliveryChallan['status'], { label: string; tone: 'warning' | 'success' | 'info' | 'danger' }> = {
  open: { label: 'Open · goods out', tone: 'warning' },
  returned: { label: 'Returned', tone: 'success' },
  invoiced: { label: 'Billed', tone: 'success' },
  kept: { label: 'Kept by party', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};
