import type { ServerCustomer } from '../api/sacone';
import { EPOCH, useCatalog, type LocalCustomer } from '../store/catalog';

export type CustomerPage = { customers: ServerCustomer[]; has_more: boolean; server_time: string; all_total?: number };

/** one sync pulls fewer pages of customers than this */
export const MAX_CUSTOMER_PAGES = 200;
/** times one sync starts the customer pull over from the beginning */
export const MAX_CUSTOMER_RESTARTS = 1;

/**
 * Pull customers changed since the phone's cursor. When the phone holds fewer customers than the
 * ERP (missed while offline / clock skew) everything is pulled again, at most
 * MAX_CUSTOMER_RESTARTS times a sync: a server whose count never matches cannot keep this loop
 * going. `onRemap` hears of local customers replaced by their ERP record.
 * Returns the new cursor, to save once the whole sync succeeds.
 */
export async function pullCustomers(
  fetchPage: (since: string, page: number) => Promise<CustomerPage>,
  onRemap: (remap: Record<string, string>) => void = () => undefined,
): Promise<{ cursor?: string; restarts: number }> {
  const catalog = () => useCatalog.getState();
  let cursor: string | undefined;
  let restarts = 0;
  for (let page = 1; page < MAX_CUSTOMER_PAGES; page++) {
    const res = await fetchPage(catalog().customerCursor, page);
    cursor ??= res.server_time;
    const held = Object.values(catalog().customers).filter((c) => !(c as LocalCustomer).isLocal).length;
    if (page === 1 && restarts < MAX_CUSTOMER_RESTARTS && res.all_total != null
      && held + res.customers.length < res.all_total && catalog().customerCursor !== EPOCH) {
      restarts++;
      catalog().setCursors({ customerCursor: EPOCH });
      page = 0;
      continue;
    }
    onRemap(catalog().applyCustomers(res.customers));
    if (!res.has_more) break;
  }
  return { cursor, restarts };
}
