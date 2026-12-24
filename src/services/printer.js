// Everything about reaching the printer by its IP address
const net = require('net');
const { execFile } = require('child_process');

// Only local network addresses are allowed, so the server cannot be used to probe the internet
const cleanIp = (v) => {
  const ip = String(v || '').trim();
  return net.isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) ? ip : '';
};

const portOpen = (ip, port) => new Promise((done) => {
  const sock = net.connect({ host: ip, port });
  const finish = (ok) => { sock.destroy(); done(ok); };
  sock.setTimeout(1500, () => finish(false));
  sock.once('connect', () => finish(true));
  sock.once('error', () => finish(false));
});

// Network printers listen on at least one of these: 9100 (raw), 631 (IPP), 515 (LPD)
const printerOnline = async (ip) =>
  Boolean(cleanIp(ip)) && (await Promise.all([9100, 631, 515].map((p) => portOpen(ip, p)))).includes(true);

// The name of the Windows printer whose TCP/IP port points at this IP. '' if there is none.
const windowsPrinterFor = (ip) => new Promise((done) => {
  if (process.platform !== 'win32' || !cleanIp(ip)) return done('');
  const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
    + `$ports = @(Get-PrinterPort | Where-Object { $_.PrinterHostAddress -eq '${cleanIp(ip)}' } | ForEach-Object Name); `
    + 'Get-Printer | Where-Object { $ports -contains $_.PortName } | Select-Object -First 1 -ExpandProperty Name';
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000 },
    (e, out) => done(e ? '' : String(out).trim()));
});

module.exports = { cleanIp, printerOnline, windowsPrinterFor };
