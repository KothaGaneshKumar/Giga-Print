const MODELS = require('../config/printerModels');
const LANGS = require('../i18n');

const num = (v, fallback) => (v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : fallback);

// Price per page for the chosen print type and sides
const rateFor = (s, mode, sides) =>
  s['rate' + (mode === 'color' ? 'Color' : 'Bw') + (sides === 'double' ? 'Double' : 'Single')];

// Read model, ticks, rates and language from a submitted form
const readPrinter = (b, old) => {
  const o = old || {};
  return {
    model: MODELS[b.model] ? b.model : 'other',
    color: b.hasColor === 'on',
    duplex: b.hasDuplex === 'on',
    rateBwSingle: num(b.rateBwSingle, o.rateBwSingle !== undefined ? o.rateBwSingle : 2),
    rateBwDouble: num(b.rateBwDouble, o.rateBwDouble !== undefined ? o.rateBwDouble : 1.5),
    rateColorSingle: num(b.rateColorSingle, o.rateColorSingle !== undefined ? o.rateColorSingle : 10),
    rateColorDouble: num(b.rateColorDouble, o.rateColorDouble !== undefined ? o.rateColorDouble : 8),
    lang: LANGS[b.lang] ? b.lang : (o.lang || 'en'),
  };
};

module.exports = { num, rateFor, readPrinter };
