import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { sync, type CustomersAgeing } from '../api/sacone';
import { deviceConfig } from './device';
import { useCan, useSession } from './session';

export type CustomerDue = CustomersAgeing['customers'][string];

/**
 * Every customer's dues by age from the server, fetched when the screen comes into view (online
 * only; staff who may collect payments or see sales). Null when not loaded: lists then show only
 * the balance the phone has.
 */
export function useCustomersAgeing(): Record<string, CustomerDue> | null {
  const canCollect = useCan('collectPayment');
  const canViewSales = useCan('viewSales');
  const [data, setData] = useState<Record<string, CustomerDue> | null>(null);
  useFocusEffect(useCallback(() => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId || !(canCollect || canViewSales)) return undefined;
    let live = true;
    sync.customersAgeing(cfg, userId).then((r) => { if (live) setData(r.customers); }).catch(() => { /* offline: balances only */ });
    return () => { live = false; };
  }, [canCollect, canViewSales]));
  return data;
}
