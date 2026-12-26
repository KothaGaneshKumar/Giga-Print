const fs = require('fs');
const { PDFDocument } = require('pdf-lib');
const parseRange = require('../utils/pageRange');

// Turn a JPG or PNG into a one-page PDF so it can print
async function imageToPdf(file) {
  const bytes = fs.readFileSync(file.path);
  const pdf = await PDFDocument.create();
  const img = file.mimetype === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const W = 595.28, H = 841.89; // A4
  const s = Math.min(515 / img.width, 760 / img.height);
  const w = img.width * s, h = img.height * s;
  pdf.addPage([W, H]).drawImage(img, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
  const out = file.path + '.pdf';
  fs.writeFileSync(out, await pdf.save());
  return out;
}

// Selected pages, N per A4 sheet side, portrait or landscape
async function makeSheets(file, range, nup, orient, paper) {
  const src = await PDFDocument.load(fs.readFileSync(file));
  const ids = parseRange(range, src.getPageCount());
  if (!ids.length) throw new Error('bad range');
  const out = await PDFDocument.create();
  const pages = await out.embedPdf(src, ids);
  const land = orient === 'landscape';
  const [pw, ph] = { A3: [841.89, 1190.55], legal: [612, 1008] }[paper] || [595.28, 841.89];
  const W = land ? ph : pw, H = land ? pw : ph;
  let [c, r] = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3] }[nup];
  if (land) [c, r] = [r, c];
  let sheet;
  pages.forEach((p, i) => {
    const k = i % nup;
    if (!k) sheet = out.addPage([W, H]);
    const cw = W / c, ch = H / r;
    const s = Math.min((cw - 16) / p.width, (ch - 16) / p.height);
    sheet.drawPage(p, { x: (k % c) * cw + (cw - p.width * s) / 2, y: H - (Math.floor(k / c) + 1) * ch + (ch - p.height * s) / 2, xScale: s, yScale: s });
  });
  const name = file + '-sheets.pdf';
  fs.writeFileSync(name, await out.save());
  return { path: name, sheets: out.getPageCount() };
}

// ---------- Count pages of an uploaded file ----------
async function countPages(file) {
  if (file.mimetype === 'application/pdf') {
    try { return (await PDFDocument.load(fs.readFileSync(file.path))).getPageCount(); } catch (e) { return 1; }
  }
  return 1;
}

module.exports = { imageToPdf, makeSheets, countPages };
