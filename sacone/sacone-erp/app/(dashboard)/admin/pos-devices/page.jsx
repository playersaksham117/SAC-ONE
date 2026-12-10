import LegacyRedirect from '../../../../components/LegacyRedirect';

/** POS Devices & Sync now lives in Settings. */
export default function Page() {
  return <LegacyRedirect target="/admin/settings?view=devices" />;
}
