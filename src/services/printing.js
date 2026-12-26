const fs = require('fs');
const { print } = require('pdf-to-printer');
const { shops } = require('../data/store');
const { printerOnline, windowsPrinterFor } = require('./printer');

// ---------- Printing ----------
async function printOrder(o) {
  if (!o.path || !fs.existsSync(o.path)) { o.status = 'File expired'; return; }
  o.status = 'Printing...';
  try {
    const ip = shops[o.slug].printerIp;
    let printer; // shops with no IP saved yet use the computer's default printer
    if (ip) {
      printer = await windowsPrinterFor(ip);
      if (!printer) throw new Error(`No Windows printer is set up for IP ${ip}. See README, "Connect the printer".`);
      if (!(await printerOnline(ip))) throw new Error(`Printer at ${ip} is not reachable`);
    }
    await print(o.path, {
      printer,
      orientation: o.orient,
      paperSize: o.paper || 'A4',
      copies: o.copies,
      monochrome: o.mode === 'bw',
      side: o.sides === 'double' ? (o.orient === 'landscape' ? 'duplexshort' : 'duplexlong') : 'simplex',
    });
    o.status = 'Printed';
    o.counted = true; // this order is counted in the monthly totals, even after the file is deleted
  } catch (e) {
    console.log(e);
    o.status = 'Print failed';
  }
}

module.exports = { printOrder };
