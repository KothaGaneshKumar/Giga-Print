const fs = require('fs');
const path = require('path');
const { MAX_AGE } = require('../config');
const { orders } = require('../data/store');

// ---------- Auto-delete only the uploaded files after 24 hours (order records and totals are kept) ----------
function cleanOldFiles() {
  // Forget orders that were never paid (the customer closed the payment window)
  for (let i = orders.length - 1; i >= 0; i--) {
    if (orders[i].status === 'Awaiting payment' && Date.now() - (orders[i].createdAt || 0) > MAX_AGE) orders.splice(i, 1);
  }
  const dir = path.resolve('uploads');
  fs.readdir(dir, (err, files) => {
    if (err) return;
    files.forEach((name) => {
      const full = path.join(dir, name);
      fs.stat(full, (e, st) => {
        if (e || !st.isFile() || Date.now() - st.mtimeMs < MAX_AGE) return;
        fs.unlink(full, () => {
          orders.forEach((o) => { if (o.path && path.resolve(o.path) === full) o.path = null; });
          console.log('Deleted old file:', name);
        });
      });
    });
  });
}
const startCleanup = () => {
  cleanOldFiles();
  setInterval(cleanOldFiles, 60 * 60 * 1000);
};

module.exports = { startCleanup };
