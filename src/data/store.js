const fs = require('fs');
const path = require('path');

const shops = {};     // saved to data.json
const orders = [];    // saved to data.json
const sessions = {};  // login sessions: token -> shop slug, saved to data.json

// Save shops, orders and logins to a file so they are not lost when the server stops
const DATA = path.resolve('data.json');
try {
  const d = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  Object.assign(shops, d.shops || {});
  orders.push(...(d.orders || []));
  Object.assign(sessions, d.sessions || {});
} catch (e) { /* first run, no file yet */ }
const dump = () => JSON.stringify({ shops, orders, sessions });
const saveData = () => fs.writeFile(DATA, dump(), () => {});
setInterval(saveData, 5000);
process.on('SIGINT', () => { fs.writeFileSync(DATA, dump()); process.exit(); });

module.exports = { shops, orders, sessions, saveData };
