import { Redirect, useLocalSearchParams } from 'expo-router';
import { parseCheckinQr, setPendingCode } from '../lib/checkinQr';

/** saconestaff://checkin?code=… (the ERP QR scanned with the phone camera): check in with that code. */
export default function CheckinLink() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  try {
    if (code) setPendingCode(parseCheckinQr(String(code)));
  } catch {
    // not a valid code: just open the app
  }
  return <Redirect href="/" />;
}
