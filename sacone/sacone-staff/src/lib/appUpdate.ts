import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

/**
 * One-tap updates for the SACONE Staff app. GitHub Actions builds each new APK and publishes it;
 * the shop's SACONE server copies it (data/app-releases/staff) and offers it at /api/app/staff.
 * The phone downloads it from that server (shop Wi-Fi, no GitHub needed) and opens Android's
 * installer; Android installs it only if it is signed with the same key and is newer.
 */

export interface StaffRelease {
  versionName: string; versionCode: number; size: number; sha256: string; notes: string; publishedAt: string; tag: string;
}

type Phase = 'idle' | 'checking' | 'downloading' | 'installing' | 'error';

/** This APK's version as Android knows it. */
export function installedVersion(): { name: string; code: number } {
  const name = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0';
  const code = Number(Application.nativeBuildVersion ?? Constants.expoConfig?.android?.versionCode ?? 0);
  return { name, code: Number.isFinite(code) ? code : 0 };
}

export const formatSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const CHECK_EVERY_MS = 15 * 60 * 1000;
let lastCheck = 0;
let cached: StaffRelease | null = null;

async function fetchLatest(baseUrl: string): Promise<StaffRelease | null> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/app/staff`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  const json = await res.json();
  return (json?.data?.latest as StaffRelease | null) ?? null;
}

/**
 * The update the server offers (if newer than this app), with a one-tap install.
 * Checks on open and at most every 15 minutes, or when asked.
 */
export function useAppUpdate(baseUrl: string | null) {
  const [latest, setLatest] = useState<StaffRelease | null>(cached);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState<number>(lastCheck);

  const check = useCallback(async (force = false) => {
    if (!baseUrl || Platform.OS !== 'android') return;
    if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return;
    setPhase((p) => (p === 'idle' || p === 'error' ? 'checking' : p));
    setError('');
    try {
      cached = await fetchLatest(baseUrl);
      lastCheck = Date.now();
      setLatest(cached);
      setCheckedAt(lastCheck);
      setPhase('idle');
    } catch (e) {
      setPhase('idle');
      if (force) setError(`Could not check for updates: ${(e as Error).message}`);
    }
  }, [baseUrl]);

  useEffect(() => { check(false); }, [check]);

  const available = latest && latest.versionCode > installedVersion().code ? latest : null;

  const install = useCallback(async () => {
    if (!available || !baseUrl) return;
    setError('');
    try {
      const dir = new Directory(Paths.cache, 'app-updates');
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const target = new File(dir, `sacone-staff-${available.versionCode}.apk`);
      if (!(target.exists && target.size === available.size)) {
        // one APK at most in the folder
        for (const item of dir.list()) { try { item.delete(); } catch { /* ignore */ } }
        setPhase('downloading');
        setProgress(0);
        const url = `${baseUrl.replace(/\/+$/, '')}/api/app/sacone-staff.apk?versionCode=${available.versionCode}`;
        await File.downloadFileAsync(url, target, {
          idempotent: true,
          onProgress: ({ bytesWritten, totalBytes }) => {
            const total = totalBytes > 0 ? totalBytes : available.size;
            setProgress(total ? Math.min(1, bytesWritten / total) : 0);
          },
        });
        if (target.size !== available.size) {
          try { target.delete(); } catch { /* ignore */ }
          throw new Error('The download was incomplete. Try again on the shop Wi-Fi.');
        }
      }
      setProgress(1);
      setPhase('installing');
      const contentUri = await getContentUriAsync(target.uri);
      // Android asks to allow "Install unknown apps" for SACONE Staff the first time, then installs.
      await IntentLauncher.startActivityAsync('android.intent.action.INSTALL_PACKAGE', {
        data: contentUri,
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
        type: 'application/vnd.android.package-archive',
      });
      setPhase('idle');
    } catch (e) {
      setPhase('error');
      setError((e as Error).message || 'Update failed');
    }
  }, [available, baseUrl]);

  return { latest, available, phase, progress, error, checkedAt, check, install, installed: installedVersion() };
}
