import LegacyRedirect from '../../../../components/LegacyRedirect';

/** Web Store API now lives in Settings. */
export default function Page() {
  return <LegacyRedirect target="/admin/settings?view=webstore" />;
}
