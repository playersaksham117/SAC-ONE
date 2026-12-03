import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/store/persist', async () => {
  const { createJSONStorage } = await import('zustand/middleware');
  const mem = new Map<string, string>();
  return { jsonStorage: createJSONStorage(() => ({ getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } })) };
});
import type { ServerCustomer } from '../src/api/sacone';
import { EPOCH, useCatalog } from '../src/store/catalog';
import { MAX_CUSTOMER_RESTARTS, pullCustomers, type CustomerPage } from '../src/sync/customerPull';

const cust = (uuid: string) => ({ uuid, name: uuid, is_active: true, updated_at: 'T' }) as ServerCustomer;

beforeEach(() => useCatalog.getState().reset());

describe('pulling customers', () => {
  it('a phone missing customers pulls them all again, once', async () => {
    useCatalog.getState().applyCustomers([cust('a')]);
    useCatalog.getState().setCursors({ customerCursor: '2026-11-05T11:00:00.000Z' });
    const calls: string[] = [];
    const fetchPage = async (since: string): Promise<CustomerPage> => {
      calls.push(since);
      const rows = since === EPOCH ? [cust('a'), cust('b'), cust('c')] : [];
      return { customers: rows, has_more: false, server_time: 'NOW', all_total: 3 };
    };
    const r = await pullCustomers(fetchPage);
    expect(calls).toEqual(['2026-11-05T11:00:00.000Z', EPOCH]);
    expect(r).toEqual({ cursor: 'NOW', restarts: 1 });
    expect(Object.keys(useCatalog.getState().customers).sort()).toEqual(['a', 'b', 'c']);
  });

  it('a server whose count never matches cannot keep restarting the pull', async () => {
    useCatalog.getState().setCursors({ customerCursor: '2026-11-05T11:00:00.000Z' });
    let calls = 0;
    const fetchPage = vi.fn(async (): Promise<CustomerPage> => {
      calls++;
      // claims more customers than it ever sends, and the cursor does not stay at EPOCH
      useCatalog.getState().setCursors({ customerCursor: `T${calls}` });
      return { customers: [cust(`c${calls}`)], has_more: false, server_time: 'NOW', all_total: 1000 };
    });
    const r = await pullCustomers(fetchPage);
    expect(r.restarts).toBe(MAX_CUSTOMER_RESTARTS);
    expect(fetchPage).toHaveBeenCalledTimes(MAX_CUSTOMER_RESTARTS + 1);
  });

  it('local customers replaced by their ERP record are reported', async () => {
    useCatalog.getState().addLocalCustomer({ id: 'local-1', name: 'X', phone: '9876543210', isLocal: true, sync: 'synced', createdBy: 'u', isActive: true, outstanding: 0, creditLimit: 0, updatedAt: 'T' } as never);
    const remaps: Record<string, string>[] = [];
    await pullCustomers(async () => ({ customers: [{ ...cust('erp-1'), phone: '9876543210' }], has_more: false, server_time: 'NOW' }), (m) => remaps.push(m));
    expect(remaps).toEqual([{ 'local-1': 'erp-1' }]);
  });
});
