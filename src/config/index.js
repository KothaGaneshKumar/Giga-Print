// All settings in one place. Secrets come from .env, never from the code.
require('dotenv').config();

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  // The address customers open from the QR code: your computer's current IPv4 address
  BASE: process.env.BASE_URL || 'http://10.162.67.196:3000',
  WA_VERSION: 'v21.0', // use the version shown in Meta's sample code
  FEE: Number(process.env.REG_FEE_RUPEES || 500), // one-time registration fee
  MAX_AGE: 24 * 60 * 60 * 1000, // uploaded files are deleted after this
};
