import { execFile } from 'node:child_process';

/**
 * Send raw bytes (ESC/POS) to a Windows printer through the print spooler, bypassing the driver's
 * page rendering ("RAW" datatype) — how a cash drawer on the receipt printer's DK / RJ11 port is
 * opened. Uses PowerShell + winspool.drv, so no native Node module or shared printer is needed.
 *
 * The printer name and the bytes travel in environment variables, never inside the script text.
 */

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SaconeRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int written);
  public static int Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("Printer not found: " + printer);
    try {
      DOCINFO di = new DOCINFO(); di.pDocName = "SACONE cash drawer"; di.pDataType = "RAW";
      int job = StartDocPrinter(h, 1, di);
      if (job == 0) throw new Exception("Printer would not start a job (error " + Marshal.GetLastWin32Error() + ")");
      try {
        StartPagePrinter(h);
        int written;
        if (!WritePrinter(h, data, data.Length, out written) || written != data.Length) throw new Exception("Printer did not take the command (error " + Marshal.GetLastWin32Error() + ")");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
      return job;
    } finally { ClosePrinter(h); }
  }
}
"@
$hex = $env:SACONE_RAW_HEX
$bytes = New-Object byte[] ($hex.Length / 2)
for ($i = 0; $i -lt $bytes.Length; $i++) { $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
$job = [SaconeRawPrint]::Send($env:SACONE_RAW_PRINTER, $bytes)
# The spooler accepts jobs even when the printer is unplugged or off. A drawer command must never
# wait in the queue and fire later, so if the printer has not taken it within a few seconds, cancel it.
$deadline = (Get-Date).AddMilliseconds([int]$env:SACONE_RAW_WAIT_MS)
while ((Get-Date) -lt $deadline) {
  if (-not (Get-PrintJob -PrinterName $env:SACONE_RAW_PRINTER -ID $job -ErrorAction SilentlyContinue)) { 'ok'; exit 0 }
  Start-Sleep -Milliseconds 200
}
Remove-PrintJob -PrinterName $env:SACONE_RAW_PRINTER -ID $job -ErrorAction SilentlyContinue
'ERR:The receipt printer did not respond. Check it is switched on, has paper and its USB cable is in.'
} catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  'ERR:' + $e.Message
}
`;

const LIST_SCRIPT = `Get-Printer | Select-Object Name, DriverName, PortName | ConvertTo-Json -Compress`;

function powershell(script, env = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Printing to the receipt printer works when the SACONE server runs on Windows.'));
      return;
    }
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      env: { ...process.env, ...env }, timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(err.killed ? 'The printer command took too long' : 'Could not run the printer command'));
        return;
      }
      resolve(String(stdout).trim());
    });
  });
}

/** Printers installed on this PC: [{ name, driver, port }]. */
export async function listPrinters() {
  const out = await powershell(LIST_SCRIPT);
  if (!out) return [];
  const parsed = JSON.parse(out);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({ name: p.Name, driver: p.DriverName, port: p.PortName }));
}

/**
 * Send bytes to the named printer as a RAW job. Resolves once the printer has taken it; if it
 * has not within waitMs (unplugged / off / out of paper), the job is cancelled and this throws.
 */
export async function sendRaw(printer, bytes, { waitMs = 6000 } = {}) {
  if (!printer) throw new Error('No receipt printer chosen');
  const hex = Buffer.from(bytes).toString('hex');
  const out = await powershell(SCRIPT, { SACONE_RAW_PRINTER: printer, SACONE_RAW_HEX: hex, SACONE_RAW_WAIT_MS: String(waitMs) });
  const last = out.split(/\r?\n/).pop() || '';
  if (last.startsWith('ERR:')) throw new Error(last.slice(4).trim() || 'The printer command failed');
  if (last !== 'ok') throw new Error('The printer command failed');
}

/**
 * ESC/POS "generate pulse": ESC p m t1 t2. m = 0 → drawer connector pin 2, m = 1 → pin 5.
 * t1/t2 = on/off time in 2 ms steps (25 → 50 ms on, 250 → 500 ms off), which suits most drawers.
 */
export function drawerKickBytes(pin = '2') {
  const pulse = (m) => [0x1b, 0x70, m, 0x19, 0xfa];
  if (pin === '5') return pulse(1);
  if (pin === 'both') return [...pulse(0), ...pulse(1)];
  return pulse(0);
}
