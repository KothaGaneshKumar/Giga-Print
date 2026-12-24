// Start the app: npm start
process.chdir(__dirname); // data.json, uploads/ and photos/ live in this folder

const { PORT, BASE } = require('./src/config');
const app = require('./src/app');
const { startCleanup } = require('./src/services/cleanup');

startCleanup();
app.listen(PORT, '0.0.0.0', () => console.log('GigaPrint running at ' + BASE));
