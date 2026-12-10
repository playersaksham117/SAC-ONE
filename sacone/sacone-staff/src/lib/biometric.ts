import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

/**
 * Ask the phone's fingerprint / face lock before a check-in or check-out (employees whose
 * check-in method needs it). The phone checks the finger; the app only learns yes / no.
 * Throws with a message to show when it cannot be done or the person cancels.
 */
export async function confirmBiometric(action: 'check in' | 'check out'): Promise<void> {
  if (Platform.OS === 'web') throw new Error('Fingerprint check-in works only in the SACONE Staff app on a phone.');
  if (!(await LocalAuthentication.hasHardwareAsync())) {
    throw new Error('This phone has no fingerprint or face unlock. Ask HR to change your check-in method.');
  }
  if (!(await LocalAuthentication.isEnrolledAsync())) {
    throw new Error('Set up a fingerprint (or face unlock) in the phone’s Settings → Security first.');
  }
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: `Confirm to ${action}`,
    cancelLabel: 'Cancel',
    disableDeviceFallback: true,
  });
  if (!result.success) {
    throw new Error(result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel'
      ? 'Fingerprint not confirmed. Try again.'
      : 'Fingerprint did not match. Try again.');
  }
}
