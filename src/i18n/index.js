// One file per language. To add one: copy en.json, translate it, add its code to this list.
// English is mandatory and always shown.
const LANGS = {};
['en', 'te', 'hi', 'ta', 'kn', 'ml', 'mr', 'bn'].forEach((code) => { LANGS[code] = require('./' + code + '.json'); });
module.exports = LANGS;
