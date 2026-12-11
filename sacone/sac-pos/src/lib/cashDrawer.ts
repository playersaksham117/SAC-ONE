import { create } from 'zustand';
import { sync, type CashDrawerOpen } from '../api/sacone';
import { deviceConfig, useDevice } from '../store/device';

/**
 * Cash drawer on the receipt printer at the SACONE PC (RJ11 / DK port). The server opens it; this
 * asks it to and remembers how that went per bill, so the bill screen can say "Drawer opened" or
 * offer to try again.
 */

export type DrawerState = { state: 'opening' | 'opened' | 'failed'; error?: string };

interface DrawerStore {
  bySale: Record<string, DrawerState>;
  set: (key: string, s: DrawerState) => void;
}

export const useDrawerStatus = create<DrawerStore>((set) => ({
  bySale: {},
  set: (key, s) => set((st) => ({ bySale: { ...st.bySale, [key]: s } })),
}));

/** The server's drawer settings for this terminal (none on older servers). */
export function drawerSettings() {
  return useDevice.getState().info?.settings?.cashDrawer ?? null;
}

/**
 * Ask the server to open the drawer. `key` (the bill id, or 'manual') records the outcome.
 * Never throws: a failure is stored for the screen to show.
 */
export async function openCashDrawer(key: string, body: CashDrawerOpen): Promise<boolean> {
  const status = useDrawerStatus.getState();
  const c = deviceConfig();
  if (!c) {
    status.set(key, { state: 'failed', error: 'This device is not connected to SACONE.' });
    return false;
  }
  status.set(key, { state: 'opening' });
  try {
    await sync.openCashDrawer(c, body);
    status.set(key, { state: 'opened' });
    return true;
  } catch (e) {
    status.set(key, { state: 'failed', error: (e as Error).message || 'Could not reach SACONE.' });
    return false;
  }
}
