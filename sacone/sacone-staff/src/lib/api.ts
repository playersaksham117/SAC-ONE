/** fetch() for the SACONE `{ success, data | error }` envelope, with the staff member's session token. */

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = 'NETWORK') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const cleanBaseUrl = (url: string) => url.trim().replace(/\/+$/, '');
export const isValidServerUrl = (url: string) => /^https?:\/\/[^\s/]+(:\d+)?$/i.test(cleanBaseUrl(url));

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  token?: string | null;
  timeoutMs?: number;
}

export async function call<T>(baseUrl: string, path: string, opts: CallOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000);
  let res: Response;
  try {
    res = await fetch(`${cleanBaseUrl(baseUrl)}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    const aborted = (e as Error)?.name === 'AbortError';
    throw new ApiError(
      aborted
        ? `The server did not answer in time (${cleanBaseUrl(baseUrl)})`
        : `Cannot reach the SACONE server at ${cleanBaseUrl(baseUrl)}. Check the Wi-Fi and the server address.`,
      0,
      aborted ? 'TIMEOUT' : 'NETWORK',
    );
  } finally {
    clearTimeout(timer);
  }
  let json: any = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || json?.success === false) {
    throw new ApiError(json?.error?.message || `Request failed (${res.status})`, res.status, json?.error?.code || 'HTTP_ERROR');
  }
  return (json && 'data' in json ? json.data : json) as T;
}

/* ───── shapes returned by the API (only the fields the app uses) ───── */

export interface FirmChoice { id: string; name: string; financialYears?: { code: string; label: string }[] }
export interface LoginResult {
  token: string;
  firms: FirmChoice[];
  firm: { id: string; name: string } | null;
  user: { id: string; fullName: string; email: string; roleName: string };
  permissions: string[];
  mustChangePassword: boolean;
}
export interface SessionInfo {
  firm: { id: string; name: string } | null;
  user: { id: string; fullName: string; email: string; roleName: string };
  permissions: string[];
  mustChangePassword: boolean;
}
export interface GeoPoint { lat: number; lng: number; accuracy: number | null }
export type DayStatus = 'present' | 'half_day' | 'absent' | 'leave' | 'holiday' | 'week_off';
export interface AttendanceRecord {
  id: string; date: string; status: DayStatus; checkIn: string | null; checkOut: string | null;
  inTime: string | null; outTime: string | null; minutes: number; late: boolean; source: string; note: string | null;
  paidLeave: boolean | null; inLocation: GeoPoint | null; outLocation: GeoPoint | null;
}
export interface MyAttendance {
  today: AttendanceRecord | null; date: string; month: string; records: AttendanceRecord[];
  totals: Record<string, number>; settings: { startTime: string; weekOff: number[] };
}
export interface Employee {
  code: string; designation: string | null; department: string | null; joiningDate: string | null; payType: 'monthly' | 'daily';
  salary: number; overtimeRate: number; bankName: string | null; accountNumber: string | null; ifsc: string | null; upiId: string | null; phone: string | null;
  /** how this person checks in: app | biometric | code | biometric_code | machine */
  checkinMethod?: CheckinMethod; machineUserId?: string | null;
}
export type CheckinMethod = 'app' | 'biometric' | 'code' | 'biometric_code' | 'machine';
export interface Profile {
  user: { id: string; fullName: string; email: string; roleName: string };
  firm: { id: string; name: string } | null;
  employee: Employee | null;
  advanceBalance: number;
  pendingLeave: number;
}
export interface LeaveType { id: string; code: string; name: string; isPaid: boolean }
export interface LeaveRequest {
  id: string; leaveType: string; fromDate: string; toDate: string; days: number; isPaid: boolean; reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; decisionNote: string | null;
}
export interface Advance {
  id: string; advanceNumber: string; givenDate: string; amount: number; recoveredAmount: number; balance: number; installment: number;
  reason: string | null; status: 'open' | 'closed'; recoveries: { amount: number; month: string }[];
}
export interface Payslip {
  id: string; month: string; runNumber: string; runStatus: 'approved' | 'paid'; paymentDate: string | null; employeeCode: string;
  payType: 'monthly' | 'daily'; rate: number; monthDays: number; paidDays: number; presentDays: number; halfDays: number;
  paidLeaveDays: number; unpaidLeaveDays: number; absentDays: number; holidayDays: number; weekOffDays: number; notMarkedDays: number;
  basePay: number; overtimeHours: number; overtimePay: number; bonus: number; deduction: number; advanceRecovery: number;
  grossPay: number; netPay: number; note: string | null;
}
