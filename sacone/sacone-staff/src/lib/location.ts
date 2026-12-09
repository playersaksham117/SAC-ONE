import * as Location from 'expo-location';
import type { GeoPoint } from './api';

export type LocationResult = { point: GeoPoint; note?: undefined } | { point: null; note: string };

/**
 * Where the phone is, for a check-in / check-out. Optional: if the person refuses permission or
 * location is off, the check-in still goes through without a position (and says so).
 * Only the foreground, one-off position is read; the app never tracks in the background.
 */
export async function currentPosition(): Promise<LocationResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { point: null, note: 'Location permission not given; checked without location.' };
    if (!(await Location.hasServicesEnabledAsync())) return { point: null, note: 'Location is switched off; checked without location.' };
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 12000)),
    ]);
    const fix = pos ?? (await Location.getLastKnownPositionAsync({ maxAge: 5 * 60000 }));
    if (!fix) return { point: null, note: 'Could not get a location fix in time; checked without location.' };
    return { point: { lat: fix.coords.latitude, lng: fix.coords.longitude, accuracy: fix.coords.accuracy ?? null } };
  } catch {
    return { point: null, note: 'Location unavailable; checked without location.' };
  }
}
