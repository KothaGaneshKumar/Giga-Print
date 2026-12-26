require('dotenv').config();
const express = require('express');
const multer = require('multer');
const storage = multer.memoryStorage();
const QRCode = require('qrcode');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument, degrees } = require('pdf-lib');
const { nanoid } = require('nanoid');
const { print } = require('pdf-to-printer');

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } })); // rawBody is used to check Razorpay webhooks

const BASE = 'http://10.162.67.196:3000'; // change to your current IPv4 address
const BG = 'https://cdn.photo2url.com/uploads/2026/12/03515a0f-3923-42b7-b938-05dd68a0890e.png';
const WA_VERSION = 'v21.0'; // use the version shown in Meta's sample code
const shops = {};     // saved to data.json
const orders = [];    // saved to data.json
const sessions = {};  // login sessions: token -> shop slug, saved to data.json

// ---------- Razorpay settings (keys come from the .env file, never from this code) ----------
const RZP_KEY = process.env.RAZORPAY_KEY_ID;
const RZP_SECRET = process.env.RAZORPAY_KEY_SECRET;
console.log(RZP_KEY && RZP_SECRET ? 'Razorpay: ' + (RZP_KEY.startsWith('rzp_test_') ? 'TEST mode' : 'LIVE mode') : 'Razorpay keys are missing in the .env file');

// Each shop's Razorpay secret is saved encrypted. KEY_ENCRYPT_SECRET in .env is the lock: never change it later.
const ENC = crypto.createHash('sha256').update(process.env.KEY_ENCRYPT_SECRET || '').digest();
if (!process.env.KEY_ENCRYPT_SECRET) console.log('Add KEY_ENCRYPT_SECRET to .env, or shops cannot save Razorpay keys');
const lock = (text) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', ENC, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};
const unlock = (saved) => {
  try {
    const [iv, tag, data] = String(saved).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', ENC, iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch (e) { return ''; }
};
const canPay = (s) => Boolean(s.rzpKey && unlock(s.rzpSecretEnc));

// Without the last two values this uses the ADMIN account from .env
async function rzp(method, url, body, key = RZP_KEY, secret = RZP_SECRET) {
  try {
    const r = await fetch('https://api.razorpay.com/v1' + url, {
      method,
      headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64'), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) console.log('Razorpay error:', JSON.stringify(data));
    return { ok: r.ok, data };
  } catch (e) { console.log('Razorpay error:', e.message); return { ok: false, data: {} }; }
}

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

// ---------- Owner login ----------
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const setPassword = (s, pw) => { s.pwSalt = crypto.randomBytes(16).toString('hex'); s.pwHash = hashPw(pw, s.pwSalt); };
const checkPassword = (s, pw) => {
  if (!s.pwHash) return false;
  const a = Buffer.from(hashPw(pw, s.pwSalt), 'hex'), b = Buffer.from(s.pwHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const parseCookies = (req) => {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
};
const startSession = (res, slug) => {
  const t = nanoid(32);
  sessions[t] = slug;
  res.setHeader('Set-Cookie', `gp_s=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
  saveData();
};
const needLogin = (req, res, next) => {
  const t = parseCookies(req).gp_s;
  if (t && sessions[t] === req.params.slug && shops[req.params.slug]) return next();
  res.redirect('/login/' + req.params.slug);
};

// ---------- Languages ----------
// English is mandatory and always shown. The shop owner picks ONE second language.
// To add a language: copy one block, change the short code, translate every line.
const LANGS = {
  en: { name: 'English',
    shopName: 'Shop name', email: 'Email', waNum: 'WhatsApp number for alerts (with country code)', printerIp: 'Printer IP address', location: 'Shop location (area, city)', printerModel: 'Printer model',
    hasColor: 'This printer prints in color', hasDuplex: 'This printer prints double side automatically', ratesHead: 'Your rates (Rs per page)',
    langHead: 'Language', createBtn: 'Create my link and QR', regTitle: 'Register your shop',
    shopReady: '{n} is ready', stick: 'Print this page and stick it outside your shop.', printQr: 'Print QR poster', openDash: 'Open my dashboard',
    myPrinter: 'My printer and rates', saveBtn: 'Save', saved: 'Saved', custLink: 'Customer link', alerts: 'Alerts go to WhatsApp',
    ordersH: 'Orders', thOrder: 'Order', cust: 'Customer', thFile: 'File', thPages: 'Pages x copies', thStatus: 'Status',
    noOrders: 'No orders yet. Open your customer link and place one.', reprint: 'Reprint',
    stPaid: 'Paid', stPrinting: 'Printing...', stPrinted: 'Printed', stFailed: 'Print failed', stExpired: 'File expired',
    send: 'Send your document', name_: 'Your name', doc: 'Document (PDF, JPG or PNG)', type: 'Print type',
    bw: 'Black and white', color: 'Color', sides: 'Sides', single: 'Single side', double: 'Double side', copies: 'Copies',
    total: 'Total to pay', choose: 'Choose a file to see the price.', reading: 'Reading your file...', pay: 'Pay online',
    sending: 'Sending your order...', placed: 'Order {id} placed. Payment received. Your print is starting.',
    detail: '{p} pages x {c} copies x Rs {r}',
    errMissing: 'Something is missing. Please try again.', errType: 'Only PDF, DOCX, JPG and PNG files are supported.', errRead: 'We could not read that file.',
    ready: 'Your print is complete. Please collect it from the shop.', thanks: 'Thank you for coming!', visit: 'Please visit us again.', problem: 'Something went wrong with your print. Please tell the shop owner.' },
  te: { name: 'తెలుగు (Telugu)',
    shopName: 'షాప్ పేరు', email: 'ఇమెయిల్', waNum: 'అలర్ట్‌ల కోసం వాట్సాప్ నంబర్ (కంట్రీ కోడ్‌తో)', printerIp: 'ప్రింటర్ IP అడ్రస్', location: 'షాప్ ఉన్న ప్రదేశం (ప్రాంతం, నగరం)', printerModel: 'ప్రింటర్ మోడల్',
    hasColor: 'ఈ ప్రింటర్ కలర్‌లో ప్రింట్ చేస్తుంది', hasDuplex: 'ఈ ప్రింటర్ రెండు వైపులా ఆటోమేటిక్‌గా ప్రింట్ చేస్తుంది', ratesHead: 'మీ రేట్లు (ఒక్కో పేజీకి రూ.)',
    langHead: 'భాష', createBtn: 'నా లింక్ మరియు QR సృష్టించండి', regTitle: 'మీ షాప్‌ను నమోదు చేయండి',
    shopReady: '{n} సిద్ధంగా ఉంది', stick: 'ఈ పేజీని ప్రింట్ చేసి మీ షాప్ బయట అతికించండి.', printQr: 'QR పోస్టర్ ప్రింట్ చేయండి', openDash: 'నా డాష్‌బోర్డ్ తెరవండి',
    myPrinter: 'నా ప్రింటర్ మరియు రేట్లు', saveBtn: 'సేవ్ చేయండి', saved: 'సేవ్ అయింది', custLink: 'కస్టమర్ లింక్', alerts: 'అలర్ట్‌లు వాట్సాప్‌కు వెళ్తాయి',
    ordersH: 'ఆర్డర్లు', thOrder: 'ఆర్డర్', cust: 'కస్టమర్', thFile: 'ఫైల్', thPages: 'పేజీలు x కాపీలు', thStatus: 'స్థితి',
    noOrders: 'ఇంకా ఆర్డర్లు లేవు. మీ కస్టమర్ లింక్ తెరిచి ఒకటి పెట్టండి.', reprint: 'మళ్లీ ప్రింట్',
    stPaid: 'చెల్లించారు', stPrinting: 'ప్రింట్ అవుతోంది...', stPrinted: 'ప్రింట్ అయింది', stFailed: 'ప్రింట్ విఫలమైంది', stExpired: 'ఫైల్ గడువు ముగిసింది',
    send: 'మీ డాక్యుమెంట్ పంపండి', name_: 'మీ పేరు', doc: 'డాక్యుమెంట్ (PDF, JPG లేదా PNG)', type: 'ప్రింట్ రకం',
    bw: 'బ్లాక్ అండ్ వైట్', color: 'కలర్', sides: 'వైపులు', single: 'ఒక వైపు', double: 'రెండు వైపులు', copies: 'కాపీలు',
    total: 'చెల్లించవలసిన మొత్తం', choose: 'ధర చూడటానికి ఫైల్ ఎంచుకోండి.', reading: 'మీ ఫైల్ చదువుతోంది...', pay: 'ఆన్‌లైన్‌లో చెల్లించండి',
    sending: 'మీ ఆర్డర్ పంపుతోంది...', placed: 'ఆర్డర్ {id} నమోదైంది. చెల్లింపు అందింది. మీ ప్రింట్ మొదలవుతోంది.',
    detail: '{p} పేజీలు x {c} కాపీలు x Rs {r}',
    errMissing: 'ఏదో తప్పిపోయింది. దయచేసి మళ్లీ ప్రయత్నించండి.', errType: 'PDF, JPG మరియు PNG ఫైళ్లు మాత్రమే ఉపయోగించవచ్చు.', errRead: 'మేము ఆ ఫైల్‌ను చదవలేకపోయాము.',
    ready: 'మీ ప్రింట్ పూర్తయింది. దయచేసి షాప్ నుండి తీసుకోండి.', thanks: 'వచ్చినందుకు ధన్యవాదాలు!', visit: 'దయచేసి మళ్లీ రండి.', problem: 'మీ ప్రింట్‌లో సమస్య వచ్చింది. దయచేసి షాప్ యజమానికి చెప్పండి.' },
  hi: { name: 'हिन्दी (Hindi)',
    shopName: 'दुकान का नाम', email: 'ईमेल', waNum: 'अलर्ट के लिए व्हाट्सऐप नंबर (देश कोड के साथ)', printerIp: 'प्रिंटर IP एड्रेस', location: 'दुकान का स्थान (इलाका, शहर)', printerModel: 'प्रिंटर मॉडल',
    hasColor: 'यह प्रिंटर रंगीन प्रिंट करता है', hasDuplex: 'यह प्रिंटर अपने आप दोनों तरफ़ प्रिंट करता है', ratesHead: 'आपके रेट (प्रति पेज रु.)',
    langHead: 'भाषा', createBtn: 'मेरा लिंक और QR बनाएं', regTitle: 'अपनी दुकान पंजीकृत करें',
    shopReady: '{n} तैयार है', stick: 'इस पेज को प्रिंट करके अपनी दुकान के बाहर लगाएं।', printQr: 'QR पोस्टर प्रिंट करें', openDash: 'मेरा डैशबोर्ड खोलें',
    myPrinter: 'मेरा प्रिंटर और रेट', saveBtn: 'सेव करें', saved: 'सेव हो गया', custLink: 'ग्राहक लिंक', alerts: 'अलर्ट व्हाट्सऐप पर जाते हैं',
    ordersH: 'ऑर्डर', thOrder: 'ऑर्डर', cust: 'ग्राहक', thFile: 'फ़ाइल', thPages: 'पेज x प्रतियां', thStatus: 'स्थिति',
    noOrders: 'अभी कोई ऑर्डर नहीं। अपना ग्राहक लिंक खोलकर एक ऑर्डर दें।', reprint: 'दोबारा प्रिंट',
    stPaid: 'भुगतान हुआ', stPrinting: 'प्रिंट हो रहा है...', stPrinted: 'प्रिंट हो गया', stFailed: 'प्रिंट विफल', stExpired: 'फ़ाइल की अवधि समाप्त',
    send: 'अपना दस्तावेज़ भेजें', name_: 'आपका नाम', doc: 'दस्तावेज़ (PDF, JPG या PNG)', type: 'प्रिंट का प्रकार',
    bw: 'ब्लैक एंड व्हाइट', color: 'रंगीन', sides: 'साइड', single: 'एक तरफ़', double: 'दोनों तरफ़', copies: 'प्रतियां',
    total: 'कुल भुगतान', choose: 'कीमत देखने के लिए फ़ाइल चुनें।', reading: 'आपकी फ़ाइल पढ़ी जा रही है...', pay: 'ऑनलाइन भुगतान करें',
    sending: 'आपका ऑर्डर भेजा जा रहा है...', placed: 'ऑर्डर {id} दर्ज हो गया। भुगतान मिल गया। आपका प्रिंट शुरू हो रहा है।',
    detail: '{p} पेज x {c} प्रतियां x Rs {r}',
    errMissing: 'कुछ छूट गया है। कृपया फिर से कोशिश करें।', errType: 'केवल PDF, JPG और PNG फ़ाइलें चलेंगी।', errRead: 'हम वह फ़ाइल पढ़ नहीं सके।',
    ready: 'आपका प्रिंट पूरा हो गया है। कृपया दुकान से ले लें।', thanks: 'आने के लिए धन्यवाद!', visit: 'कृपया फिर से पधारें।', problem: 'आपके प्रिंट में समस्या आई। कृपया दुकानदार को बताएं।' },
  ta: { name: 'தமிழ் (Tamil)',
    shopName: 'கடை பெயர்', email: 'மின்னஞ்சல்', waNum: 'அலர்ட்டுகளுக்கான வாட்ஸ்அப் எண் (நாட்டு குறியீட்டுடன்)', printerIp: 'பிரிண்டர் IP முகவரி', location: 'கடை இருக்கும் இடம் (பகுதி, நகரம்)', printerModel: 'பிரிண்டர் மாடல்',
    hasColor: 'இந்த பிரிண்டர் வண்ணத்தில் அச்சிடும்', hasDuplex: 'இந்த பிரிண்டர் தானாக இரு பக்கமும் அச்சிடும்', ratesHead: 'உங்கள் விலைகள் (ஒரு பக்கத்திற்கு ரூ.)',
    langHead: 'மொழி', createBtn: 'என் இணைப்பு மற்றும் QR உருவாக்கு', regTitle: 'உங்கள் கடையை பதிவு செய்யுங்கள்',
    shopReady: '{n} தயார்', stick: 'இந்தப் பக்கத்தை அச்சிட்டு கடைக்கு வெளியே ஒட்டவும்.', printQr: 'QR போஸ்டர் அச்சிடு', openDash: 'என் டாஷ்போர்டை திற',
    myPrinter: 'என் பிரிண்டர் மற்றும் விலைகள்', saveBtn: 'சேமி', saved: 'சேமிக்கப்பட்டது', custLink: 'வாடிக்கையாளர் இணைப்பு', alerts: 'அலர்ட்டுகள் வாட்ஸ்அப்புக்கு செல்லும்',
    ordersH: 'ஆர்டர்கள்', thOrder: 'ஆர்டர்', cust: 'வாடிக்கையாளர்', thFile: 'கோப்பு', thPages: 'பக்கங்கள் x நகல்கள்', thStatus: 'நிலை',
    noOrders: 'இன்னும் ஆர்டர்கள் இல்லை. உங்கள் வாடிக்கையாளர் இணைப்பைத் திறந்து ஒன்றை வைக்கவும்.', reprint: 'மீண்டும் அச்சிடு',
    stPaid: 'பணம் பெறப்பட்டது', stPrinting: 'அச்சிடப்படுகிறது...', stPrinted: 'அச்சிடப்பட்டது', stFailed: 'அச்சு தோல்வி', stExpired: 'கோப்பு காலாவதியானது',
    send: 'உங்கள் ஆவணத்தை அனுப்புங்கள்', name_: 'உங்கள் பெயர்', doc: 'ஆவணம் (PDF, JPG அல்லது PNG)', type: 'பிரிண்ட் வகை',
    bw: 'கருப்பு வெள்ளை', color: 'வண்ணம்', sides: 'பக்கங்கள்', single: 'ஒரு பக்கம்', double: 'இரு பக்கம்', copies: 'நகல்கள்',
    total: 'செலுத்த வேண்டிய தொகை', choose: 'விலையைப் பார்க்க கோப்பைத் தேர்ந்தெடுக்கவும்.', reading: 'உங்கள் கோப்பு படிக்கப்படுகிறது...', pay: 'ஆன்லைனில் செலுத்துங்கள்',
    sending: 'உங்கள் ஆர்டர் அனுப்பப்படுகிறது...', placed: 'ஆர்டர் {id} பதிவாகியது. பணம் பெறப்பட்டது. உங்கள் பிரிண்ட் தொடங்குகிறது.',
    detail: '{p} பக்கங்கள் x {c} நகல்கள் x Rs {r}',
    errMissing: 'ஏதோ விடுபட்டுள்ளது. மீண்டும் முயற்சிக்கவும்.', errType: 'PDF, JPG மற்றும் PNG கோப்புகள் மட்டுமே ஏற்கப்படும்.', errRead: 'அந்தக் கோப்பை எங்களால் படிக்க முடியவில்லை.',
    ready: 'உங்கள் பிரிண்ட் முடிந்தது. கடையில் பெற்றுக்கொள்ளவும்.', thanks: 'வந்ததற்கு நன்றி!', visit: 'மீண்டும் வருகை தாருங்கள்.', problem: 'உங்கள் பிரிண்டில் சிக்கல் ஏற்பட்டது. கடை உரிமையாளரிடம் தெரிவிக்கவும்.' },
  kn: { name: 'ಕನ್ನಡ (Kannada)',
    shopName: 'ಅಂಗಡಿ ಹೆಸರು', email: 'ಇಮೇಲ್', waNum: 'ಅಲರ್ಟ್‌ಗಾಗಿ ವಾಟ್ಸಾಪ್ ಸಂಖ್ಯೆ (ದೇಶ ಕೋಡ್ ಜೊತೆ)', printerIp: 'ಪ್ರಿಂಟರ್ IP ವಿಳಾಸ', location: 'ಅಂಗಡಿಯ ಸ್ಥಳ (ಪ್ರದೇಶ, ನಗರ)', printerModel: 'ಪ್ರಿಂಟರ್ ಮಾಡೆಲ್',
    hasColor: 'ಈ ಪ್ರಿಂಟರ್ ಬಣ್ಣದಲ್ಲಿ ಪ್ರಿಂಟ್ ಮಾಡುತ್ತದೆ', hasDuplex: 'ಈ ಪ್ರಿಂಟರ್ ತಾನಾಗಿ ಎರಡೂ ಬದಿ ಪ್ರಿಂಟ್ ಮಾಡುತ್ತದೆ', ratesHead: 'ನಿಮ್ಮ ದರಗಳು (ಪ್ರತಿ ಪುಟಕ್ಕೆ ರೂ.)',
    langHead: 'ಭಾಷೆ', createBtn: 'ನನ್ನ ಲಿಂಕ್ ಮತ್ತು QR ರಚಿಸಿ', regTitle: 'ನಿಮ್ಮ ಅಂಗಡಿಯನ್ನು ನೋಂದಾಯಿಸಿ',
    shopReady: '{n} ಸಿದ್ಧವಾಗಿದೆ', stick: 'ಈ ಪುಟವನ್ನು ಪ್ರಿಂಟ್ ಮಾಡಿ ಅಂಗಡಿಯ ಹೊರಗೆ ಅಂಟಿಸಿ.', printQr: 'QR ಪೋಸ್ಟರ್ ಪ್ರಿಂಟ್ ಮಾಡಿ', openDash: 'ನನ್ನ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್ ತೆರೆಯಿರಿ',
    myPrinter: 'ನನ್ನ ಪ್ರಿಂಟರ್ ಮತ್ತು ದರಗಳು', saveBtn: 'ಉಳಿಸಿ', saved: 'ಉಳಿಸಲಾಗಿದೆ', custLink: 'ಗ್ರಾಹಕ ಲಿಂಕ್', alerts: 'ಅಲರ್ಟ್‌ಗಳು ವಾಟ್ಸಾಪ್‌ಗೆ ಹೋಗುತ್ತವೆ',
    ordersH: 'ಆರ್ಡರ್‌ಗಳು', thOrder: 'ಆರ್ಡರ್', cust: 'ಗ್ರಾಹಕ', thFile: 'ಫೈಲ್', thPages: 'ಪುಟಗಳು x ಪ್ರತಿಗಳು', thStatus: 'ಸ್ಥಿತಿ',
    noOrders: 'ಇನ್ನೂ ಆರ್ಡರ್‌ಗಳಿಲ್ಲ. ನಿಮ್ಮ ಗ್ರಾಹಕ ಲಿಂಕ್ ತೆರೆದು ಒಂದನ್ನು ಮಾಡಿ.', reprint: 'ಮತ್ತೆ ಪ್ರಿಂಟ್',
    stPaid: 'ಪಾವತಿಯಾಗಿದೆ', stPrinting: 'ಪ್ರಿಂಟ್ ಆಗುತ್ತಿದೆ...', stPrinted: 'ಪ್ರಿಂಟ್ ಆಯಿತು', stFailed: 'ಪ್ರಿಂಟ್ ವಿಫಲ', stExpired: 'ಫೈಲ್ ಅವಧಿ ಮುಗಿದಿದೆ',
    send: 'ನಿಮ್ಮ ಡಾಕ್ಯುಮೆಂಟ್ ಕಳುಹಿಸಿ', name_: 'ನಿಮ್ಮ ಹೆಸರು', doc: 'ಡಾಕ್ಯುಮೆಂಟ್ (PDF, JPG ಅಥವಾ PNG)', type: 'ಪ್ರಿಂಟ್ ಪ್ರಕಾರ',
    bw: 'ಕಪ್ಪು ಬಿಳುಪು', color: 'ಬಣ್ಣ', sides: 'ಬದಿಗಳು', single: 'ಒಂದು ಬದಿ', double: 'ಎರಡು ಬದಿ', copies: 'ಪ್ರತಿಗಳು',
    total: 'ಪಾವತಿಸಬೇಕಾದ ಮೊತ್ತ', choose: 'ಬೆಲೆ ನೋಡಲು ಫೈಲ್ ಆಯ್ಕೆಮಾಡಿ.', reading: 'ನಿಮ್ಮ ಫೈಲ್ ಓದಲಾಗುತ್ತಿದೆ...', pay: 'ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಪಾವತಿಸಿ',
    sending: 'ನಿಮ್ಮ ಆರ್ಡರ್ ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ...', placed: 'ಆರ್ಡರ್ {id} ದಾಖಲಾಗಿದೆ. ಪಾವತಿ ಸಿಕ್ಕಿದೆ. ನಿಮ್ಮ ಪ್ರಿಂಟ್ ಶುರುವಾಗುತ್ತಿದೆ.',
    detail: '{p} ಪುಟಗಳು x {c} ಪ್ರತಿಗಳು x Rs {r}',
    errMissing: 'ಏನೋ ಬಿಟ್ಟುಹೋಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', errType: 'PDF, JPG ಮತ್ತು PNG ಫೈಲ್‌ಗಳು ಮಾತ್ರ ಸಾಧ್ಯ.', errRead: 'ಆ ಫೈಲ್ ಅನ್ನು ಓದಲು ನಮಗೆ ಆಗಲಿಲ್ಲ.',
    ready: 'ನಿಮ್ಮ ಪ್ರಿಂಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ. ದಯವಿಟ್ಟು ಅಂಗಡಿಯಿಂದ ತೆಗೆದುಕೊಳ್ಳಿ.', thanks: 'ಬಂದಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು!', visit: 'ದಯವಿಟ್ಟು ಮತ್ತೆ ಬನ್ನಿ.', problem: 'ನಿಮ್ಮ ಪ್ರಿಂಟ್‌ನಲ್ಲಿ ಸಮಸ್ಯೆ ಆಗಿದೆ. ದಯವಿಟ್ಟು ಅಂಗಡಿ ಮಾಲೀಕರಿಗೆ ತಿಳಿಸಿ.' },
  ml: { name: 'മലയാളം (Malayalam)',
    shopName: 'കടയുടെ പേര്', email: 'ഇമെയിൽ', waNum: 'അലർട്ടുകൾക്കുള്ള വാട്സ്ആപ്പ് നമ്പർ (രാജ്യ കോഡ് സഹിതം)', printerIp: 'പ്രിന്റർ IP വിലാസം', location: 'കടയുടെ സ്ഥലം (പ്രദേശം, നഗരം)', printerModel: 'പ്രിന്റർ മോഡൽ',
    hasColor: 'ഈ പ്രിന്റർ കളറിൽ പ്രിന്റ് ചെയ്യും', hasDuplex: 'ഈ പ്രിന്റർ തനിയെ രണ്ടു വശവും പ്രിന്റ് ചെയ്യും', ratesHead: 'നിങ്ങളുടെ നിരക്കുകൾ (ഒരു പേജിന് രൂ.)',
    langHead: 'ഭാഷ', createBtn: 'എന്റെ ലിങ്കും QR ഉം ഉണ്ടാക്കുക', regTitle: 'നിങ്ങളുടെ കട രജിസ്റ്റർ ചെയ്യുക',
    shopReady: '{n} തയ്യാറായി', stick: 'ഈ പേജ് പ്രിന്റ് ചെയ്ത് കടയ്ക്കു പുറത്ത് ഒട്ടിക്കുക.', printQr: 'QR പോസ്റ്റർ പ്രിന്റ് ചെയ്യുക', openDash: 'എന്റെ ഡാഷ്ബോർഡ് തുറക്കുക',
    myPrinter: 'എന്റെ പ്രിന്ററും നിരക്കുകളും', saveBtn: 'സേവ് ചെയ്യുക', saved: 'സേവ് ചെയ്തു', custLink: 'ഉപഭോക്തൃ ലിങ്ക്', alerts: 'അലർട്ടുകൾ വാട്സ്ആപ്പിലേക്ക് പോകും',
    ordersH: 'ഓർഡറുകൾ', thOrder: 'ഓർഡർ', cust: 'ഉപഭോക്താവ്', thFile: 'ഫയൽ', thPages: 'പേജുകൾ x പകർപ്പുകൾ', thStatus: 'നില',
    noOrders: 'ഇതുവരെ ഓർഡറുകളില്ല. നിങ്ങളുടെ ഉപഭോക്തൃ ലിങ്ക് തുറന്ന് ഒന്ന് നൽകുക.', reprint: 'വീണ്ടും പ്രിന്റ്',
    stPaid: 'പണമടച്ചു', stPrinting: 'പ്രിന്റ് ചെയ്യുന്നു...', stPrinted: 'പ്രിന്റ് ചെയ്തു', stFailed: 'പ്രിന്റ് പരാജയപ്പെട്ടു', stExpired: 'ഫയൽ കാലഹരണപ്പെട്ടു',
    send: 'നിങ്ങളുടെ ഡോക്യുമെന്റ് അയയ്ക്കുക', name_: 'നിങ്ങളുടെ പേര്', doc: 'ഡോക്യുമെന്റ് (PDF, JPG അല്ലെങ്കിൽ PNG)', type: 'പ്രിന്റ് തരം',
    bw: 'ബ്ലാക്ക് ആൻഡ് വൈറ്റ്', color: 'കളർ', sides: 'വശങ്ങൾ', single: 'ഒരു വശം', double: 'രണ്ടു വശം', copies: 'പകർപ്പുകൾ',
    total: 'അടയ്ക്കേണ്ട തുക', choose: 'വില കാണാൻ ഫയൽ തിരഞ്ഞെടുക്കുക.', reading: 'നിങ്ങളുടെ ഫയൽ വായിക്കുന്നു...', pay: 'ഓൺലൈനായി അടയ്ക്കുക',
    sending: 'നിങ്ങളുടെ ഓർഡർ അയയ്ക്കുന്നു...', placed: 'ഓർഡർ {id} രേഖപ്പെടുത്തി. പണം ലഭിച്ചു. നിങ്ങളുടെ പ്രിന്റ് തുടങ്ങുന്നു.',
    detail: '{p} പേജുകൾ x {c} പകർപ്പുകൾ x Rs {r}',
    errMissing: 'എന്തോ വിട്ടുപോയി. ദയവായി വീണ്ടും ശ്രമിക്കുക.', errType: 'PDF, JPG, PNG ഫയലുകൾ മാത്രമേ സ്വീകരിക്കൂ.', errRead: 'ആ ഫയൽ വായിക്കാൻ ഞങ്ങൾക്ക് കഴിഞ്ഞില്ല.',
    ready: 'നിങ്ങളുടെ പ്രിന്റ് പൂർത്തിയായി. ദയവായി കടയിൽ നിന്ന് വാങ്ങുക.', thanks: 'വന്നതിന് നന്ദി!', visit: 'ദയവായി വീണ്ടും വരൂ.', problem: 'നിങ്ങളുടെ പ്രിന്റിൽ പ്രശ്നമുണ്ടായി. ദയവായി കടയുടമയോട് പറയുക.' },
  mr: { name: 'मराठी (Marathi)',
    shopName: 'दुकानाचे नाव', email: 'ईमेल', waNum: 'अलर्टसाठी व्हॉट्सअॅप क्रमांक (देश कोडसह)', printerIp: 'प्रिंटर IP पत्ता', location: 'दुकानाचे ठिकाण (परिसर, शहर)', printerModel: 'प्रिंटर मॉडेल',
    hasColor: 'हा प्रिंटर रंगीत प्रिंट करतो', hasDuplex: 'हा प्रिंटर आपोआप दोन्ही बाजूंना प्रिंट करतो', ratesHead: 'तुमचे दर (प्रति पान रु.)',
    langHead: 'भाषा', createBtn: 'माझी लिंक आणि QR तयार करा', regTitle: 'तुमचे दुकान नोंदवा',
    shopReady: '{n} तयार आहे', stick: 'हे पान प्रिंट करून दुकानाबाहेर लावा.', printQr: 'QR पोस्टर प्रिंट करा', openDash: 'माझा डॅशबोर्ड उघडा',
    myPrinter: 'माझा प्रिंटर आणि दर', saveBtn: 'सेव्ह करा', saved: 'सेव्ह झाले', custLink: 'ग्राहक लिंक', alerts: 'अलर्ट व्हॉट्सअॅपवर जातात',
    ordersH: 'ऑर्डर', thOrder: 'ऑर्डर', cust: 'ग्राहक', thFile: 'फाइल', thPages: 'पाने x प्रती', thStatus: 'स्थिती',
    noOrders: 'अजून ऑर्डर नाहीत. तुमची ग्राहक लिंक उघडून एक द्या.', reprint: 'पुन्हा प्रिंट',
    stPaid: 'पैसे भरले', stPrinting: 'प्रिंट होत आहे...', stPrinted: 'प्रिंट झाले', stFailed: 'प्रिंट अयशस्वी', stExpired: 'फाइलची मुदत संपली',
    send: 'तुमचा दस्तऐवज पाठवा', name_: 'तुमचे नाव', doc: 'दस्तऐवज (PDF, JPG किंवा PNG)', type: 'प्रिंटचा प्रकार',
    bw: 'कृष्णधवल', color: 'रंगीत', sides: 'बाजू', single: 'एक बाजू', double: 'दोन्ही बाजू', copies: 'प्रती',
    total: 'भरायची एकूण रक्कम', choose: 'किंमत पाहण्यासाठी फाइल निवडा.', reading: 'तुमची फाइल वाचली जात आहे...', pay: 'ऑनलाइन पैसे भरा',
    sending: 'तुमची ऑर्डर पाठवली जात आहे...', placed: 'ऑर्डर {id} नोंदवली गेली. पैसे मिळाले. तुमचे प्रिंट सुरू होत आहे.',
    detail: '{p} पाने x {c} प्रती x Rs {r}',
    errMissing: 'काहीतरी राहिले आहे. कृपया पुन्हा प्रयत्न करा.', errType: 'फक्त PDF, JPG आणि PNG फाइल चालतील.', errRead: 'ती फाइल आम्हाला वाचता आली नाही.',
    ready: 'तुमचे प्रिंट पूर्ण झाले आहे. कृपया दुकानातून घ्या.', thanks: 'आल्याबद्दल धन्यवाद!', visit: 'कृपया पुन्हा भेट द्या.', problem: 'तुमच्या प्रिंटमध्ये समस्या आली. कृपया दुकानदाराला सांगा.' },
  bn: { name: 'বাংলা (Bengali)',
    shopName: 'দোকানের নাম', email: 'ইমেল', waNum: 'অ্যালার্টের জন্য হোয়াটসঅ্যাপ নম্বর (দেশের কোডসহ)', printerIp: 'প্রিন্টার IP ঠিকানা', location: 'দোকানের অবস্থান (এলাকা, শহর)', printerModel: 'প্রিন্টার মডেল',
    hasColor: 'এই প্রিন্টার রঙিন প্রিন্ট করে', hasDuplex: 'এই প্রিন্টার নিজে থেকে দুই পাশে প্রিন্ট করে', ratesHead: 'আপনার রেট (প্রতি পৃষ্ঠা টাকা)',
    langHead: 'ভাষা', createBtn: 'আমার লিংক ও QR তৈরি করুন', regTitle: 'আপনার দোকান নিবন্ধন করুন',
    shopReady: '{n} প্রস্তুত', stick: 'এই পৃষ্ঠা প্রিন্ট করে দোকানের বাইরে লাগান।', printQr: 'QR পোস্টার প্রিন্ট করুন', openDash: 'আমার ড্যাশবোর্ড খুলুন',
    myPrinter: 'আমার প্রিন্টার ও রেট', saveBtn: 'সেভ করুন', saved: 'সেভ হয়েছে', custLink: 'গ্রাহক লিংক', alerts: 'অ্যালার্ট হোয়াটসঅ্যাপে যায়',
    ordersH: 'অর্ডার', thOrder: 'অর্ডার', cust: 'গ্রাহক', thFile: 'ফাইল', thPages: 'পৃষ্ঠা x কপি', thStatus: 'অবস্থা',
    noOrders: 'এখনও কোনো অর্ডার নেই। আপনার গ্রাহক লিংক খুলে একটি দিন।', reprint: 'আবার প্রিন্ট',
    stPaid: 'টাকা পাওয়া গেছে', stPrinting: 'প্রিন্ট হচ্ছে...', stPrinted: 'প্রিন্ট হয়েছে', stFailed: 'প্রিন্ট ব্যর্থ', stExpired: 'ফাইলের মেয়াদ শেষ',
    send: 'আপনার ডকুমেন্ট পাঠান', name_: 'আপনার নাম', doc: 'ডকুমেন্ট (PDF, JPG বা PNG)', type: 'প্রিন্টের ধরন',
    bw: 'সাদাকালো', color: 'রঙিন', sides: 'পাশ', single: 'এক পাশ', double: 'দুই পাশ', copies: 'কপি',
    total: 'মোট দেয় টাকা', choose: 'দাম দেখতে ফাইল বেছে নিন।', reading: 'আপনার ফাইল পড়া হচ্ছে...', pay: 'অনলাইনে টাকা দিন',
    sending: 'আপনার অর্ডার পাঠানো হচ্ছে...', placed: 'অর্ডার {id} নেওয়া হয়েছে। টাকা পাওয়া গেছে। আপনার প্রিন্ট শুরু হচ্ছে।',
    detail: '{p} পৃষ্ঠা x {c} কপি x Rs {r}',
    errMissing: 'কিছু বাদ পড়েছে। আবার চেষ্টা করুন।', errType: 'শুধু PDF, JPG ও PNG ফাইল চলবে।', errRead: 'আমরা ওই ফাইলটি পড়তে পারিনি।',
    ready: 'আপনার প্রিন্ট সম্পন্ন হয়েছে। দয়া করে দোকান থেকে নিন।', thanks: 'আসার জন্য ধন্যবাদ!', visit: 'আবার আসবেন।', problem: 'আপনার প্রিন্টে সমস্যা হয়েছে। দয়া করে দোকানের মালিককে জানান।' },
};

// Words for the monthly summary, the dashboard slides, the login and online payment
const EXTRA = {
  en: { monthHead: 'Monthly summary', month: 'Month', endBanner: 'Month-end report', sOrders: 'Orders printed', sPages: 'Total pages printed', sCopies: 'Total copies', sBw: 'Black and white pages', sColor: 'Color pages', sSingle: 'Single side pages', sDouble: 'Double side pages', sAmount: 'Total amount', keptNote: 'Only the files are deleted, after printing or timeout. These totals are always kept.',
    tabOrders: 'Orders', tabIncome: 'Monthly income', tabRates: 'Printer and rates', tabProfile: 'Profile', logout: 'Log out', loginTitle: 'Owner login', password: 'Password', loginBtn: 'Log in', wrongPw: 'Wrong password. Please try again.', createPwTitle: 'Create your password', createPwBtn: 'Save password and log in', createPw: 'Create a password (at least 6 characters)', pwShort: 'Password must have at least 6 characters.', profileHead: 'My profile', profileSaveBtn: 'Save profile', newPw: 'New password (leave empty to keep the current one)', todayIncome: 'Income today', monthIncome: 'Income this month', allOrders: 'All orders', sixMonths: 'Last 6 months',
    verifying: 'Confirming your payment...', payCancelled: 'Payment was cancelled. You can try again.', payFailed: 'Payment failed. Please try again.', errPayOff: 'Online payment is not set up yet. Please tell the shop owner.', errPayStart: 'We could not start the payment. Please try again.', errPay: 'We could not confirm your payment. If money was deducted, please tell the shop owner.', errMin: 'The minimum online payment is Rs 1.', rzpAcc: 'Razorpay account ID for payouts (starts with acc_)' },
  te: { monthHead: 'నెలవారీ సారాంశం', month: 'నెల', endBanner: 'నెలాఖరు నివేదిక', sOrders: 'ప్రింట్ అయిన ఆర్డర్లు', sPages: 'మొత్తం ప్రింట్ అయిన పేజీలు', sCopies: 'మొత్తం కాపీలు', sBw: 'బ్లాక్ అండ్ వైట్ పేజీలు', sColor: 'కలర్ పేజీలు', sSingle: 'ఒక వైపు పేజీలు', sDouble: 'రెండు వైపుల పేజీలు', sAmount: 'మొత్తం సొమ్ము', keptNote: 'ఫైళ్లు మాత్రమే 24 గంటల తర్వాత తొలగించబడతాయి. ఈ లెక్కలు ఎల్లప్పుడూ ఉంటాయి.',
    tabOrders: 'ఆర్డర్లు', tabIncome: 'నెలవారీ ఆదాయం', tabRates: 'ప్రింటర్ మరియు రేట్లు', tabProfile: 'ప్రొఫైల్', logout: 'లాగ్ అవుట్', loginTitle: 'యజమాని లాగిన్', password: 'పాస్‌వర్డ్', loginBtn: 'లాగిన్', wrongPw: 'పాస్‌వర్డ్ తప్పు. దయచేసి మళ్లీ ప్రయత్నించండి.', createPwTitle: 'మీ పాస్‌వర్డ్ సృష్టించండి', createPwBtn: 'పాస్‌వర్డ్ సేవ్ చేసి లాగిన్ అవ్వండి', createPw: 'పాస్‌వర్డ్ సృష్టించండి (కనీసం 6 అక్షరాలు)', pwShort: 'పాస్‌వర్డ్‌లో కనీసం 6 అక్షరాలు ఉండాలి.', profileHead: 'నా ప్రొఫైల్', profileSaveBtn: 'ప్రొఫైల్ సేవ్ చేయండి', newPw: 'కొత్త పాస్‌వర్డ్ (ప్రస్తుతది ఉంచాలంటే ఖాళీగా వదలండి)', todayIncome: 'ఈ రోజు ఆదాయం', monthIncome: 'ఈ నెల ఆదాయం', allOrders: 'మొత్తం ఆర్డర్లు', sixMonths: 'గత 6 నెలలు',
    verifying: 'మీ చెల్లింపును నిర్ధారిస్తోంది...', payCancelled: 'చెల్లింపు రద్దు చేయబడింది. మీరు మళ్లీ ప్రయత్నించవచ్చు.', payFailed: 'చెల్లింపు విఫలమైంది. దయచేసి మళ్లీ ప్రయత్నించండి.', errPayOff: 'ఆన్‌లైన్ చెల్లింపు ఇంకా సెట్ చేయలేదు. దయచేసి షాప్ యజమానికి చెప్పండి.', errPayStart: 'చెల్లింపును ప్రారంభించలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.', errPay: 'మీ చెల్లింపును నిర్ధారించలేకపోయాము. డబ్బు కట్ అయితే దయచేసి షాప్ యజమానికి చెప్పండి.', errMin: 'ఆన్‌లైన్ చెల్లింపు కనీసం Rs 1 ఉండాలి.', rzpAcc: 'చెల్లింపుల కోసం Razorpay ఖాతా ఐడి (acc_ తో మొదలవుతుంది)' },
  hi: { monthHead: 'मासिक सारांश', month: 'महीना', endBanner: 'महीने के अंत की रिपोर्ट', sOrders: 'प्रिंट हुए ऑर्डर', sPages: 'कुल प्रिंट हुए पेज', sCopies: 'कुल प्रतियां', sBw: 'ब्लैक एंड व्हाइट पेज', sColor: 'रंगीन पेज', sSingle: 'एक तरफ़ के पेज', sDouble: 'दोनों तरफ़ के पेज', sAmount: 'कुल रकम', keptNote: 'केवल फ़ाइलें 24 घंटे बाद हटाई जाती हैं। ये आंकड़े हमेशा रहते हैं।',
    tabOrders: 'ऑर्डर', tabIncome: 'मासिक आय', tabRates: 'प्रिंटर और रेट', tabProfile: 'प्रोफ़ाइल', logout: 'लॉग आउट', loginTitle: 'मालिक लॉगिन', password: 'पासवर्ड', loginBtn: 'लॉग इन करें', wrongPw: 'पासवर्ड गलत है। कृपया फिर से कोशिश करें।', createPwTitle: 'अपना पासवर्ड बनाएं', createPwBtn: 'पासवर्ड सेव करें और लॉग इन करें', createPw: 'पासवर्ड बनाएं (कम से कम 6 अक्षर)', pwShort: 'पासवर्ड में कम से कम 6 अक्षर होने चाहिए।', profileHead: 'मेरी प्रोफ़ाइल', profileSaveBtn: 'प्रोफ़ाइल सेव करें', newPw: 'नया पासवर्ड (वर्तमान रखने के लिए खाली छोड़ें)', todayIncome: 'आज की आय', monthIncome: 'इस महीने की आय', allOrders: 'कुल ऑर्डर', sixMonths: 'पिछले 6 महीने',
    verifying: 'आपका भुगतान पक्का किया जा रहा है...', payCancelled: 'भुगतान रद्द हो गया। आप फिर से कोशिश कर सकते हैं।', payFailed: 'भुगतान विफल रहा। कृपया फिर से कोशिश करें।', errPayOff: 'ऑनलाइन भुगतान अभी चालू नहीं है। कृपया दुकानदार को बताएं।', errPayStart: 'हम भुगतान शुरू नहीं कर सके। कृपया फिर से कोशिश करें।', errPay: 'हम आपका भुगतान पक्का नहीं कर सके। अगर पैसे कट गए हैं तो कृपया दुकानदार को बताएं।', errMin: 'ऑनलाइन भुगतान कम से कम Rs 1 होना चाहिए।', rzpAcc: 'भुगतान के लिए Razorpay खाता आईडी (acc_ से शुरू होता है)' },
  ta: { monthHead: 'மாதாந்திர சுருக்கம்', month: 'மாதம்', endBanner: 'மாத இறுதி அறிக்கை', sOrders: 'அச்சிடப்பட்ட ஆர்டர்கள்', sPages: 'மொத்த அச்சிட்ட பக்கங்கள்', sCopies: 'மொத்த நகல்கள்', sBw: 'கருப்பு வெள்ளை பக்கங்கள்', sColor: 'வண்ணப் பக்கங்கள்', sSingle: 'ஒருபுற அச்சு பக்கங்கள்', sDouble: 'இருபுற அச்சு பக்கங்கள்', sAmount: 'மொத்தத் தொகை', keptNote: 'கோப்புகள் மட்டுமே 24 மணி நேரத்திற்குப் பிறகு நீக்கப்படும். இந்தக் கணக்குகள் எப்போதும் இருக்கும்.',
    tabOrders: 'ஆர்டர்கள்', tabIncome: 'மாதாந்திர வருமானம்', tabRates: 'பிரிண்டர் மற்றும் விலைகள்', tabProfile: 'சுயவிவரம்', logout: 'வெளியேறு', loginTitle: 'உரிமையாளர் உள்நுழைவு', password: 'கடவுச்சொல்', loginBtn: 'உள்நுழை', wrongPw: 'கடவுச்சொல் தவறு. மீண்டும் முயற்சிக்கவும்.', createPwTitle: 'உங்கள் கடவுச்சொல்லை உருவாக்குங்கள்', createPwBtn: 'கடவுச்சொல்லை சேமித்து உள்நுழை', createPw: 'கடவுச்சொல்லை உருவாக்குங்கள் (குறைந்தது 6 எழுத்துகள்)', pwShort: 'கடவுச்சொல்லில் குறைந்தது 6 எழுத்துகள் இருக்க வேண்டும்.', profileHead: 'என் சுயவிவரம்', profileSaveBtn: 'சுயவிவரத்தை சேமி', newPw: 'புதிய கடவுச்சொல் (தற்போதையதை வைத்திருக்க காலியாக விடவும்)', todayIncome: 'இன்றைய வருமானம்', monthIncome: 'இந்த மாத வருமானம்', allOrders: 'மொத்த ஆர்டர்கள்', sixMonths: 'கடந்த 6 மாதங்கள்',
    verifying: 'உங்கள் கட்டணம் உறுதிப்படுத்தப்படுகிறது...', payCancelled: 'கட்டணம் ரத்து செய்யப்பட்டது. மீண்டும் முயற்சிக்கலாம்.', payFailed: 'கட்டணம் தோல்வியடைந்தது. மீண்டும் முயற்சிக்கவும்.', errPayOff: 'ஆன்லைன் கட்டணம் இன்னும் அமைக்கப்படவில்லை. கடை உரிமையாளரிடம் தெரிவிக்கவும்.', errPayStart: 'கட்டணத்தைத் தொடங்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.', errPay: 'உங்கள் கட்டணத்தை உறுதிப்படுத்த முடியவில்லை. பணம் கழிக்கப்பட்டிருந்தால் கடை உரிமையாளரிடம் தெரிவிக்கவும்.', errMin: 'ஆன்லைன் கட்டணம் குறைந்தது Rs 1 இருக்க வேண்டும்.', rzpAcc: 'கட்டணங்களுக்கான Razorpay கணக்கு ஐடி (acc_ இல் தொடங்கும்)' },
  kn: { monthHead: 'ಮಾಸಿಕ ಸಾರಾಂಶ', month: 'ತಿಂಗಳು', endBanner: 'ತಿಂಗಳ ಅಂತ್ಯದ ವರದಿ', sOrders: 'ಪ್ರಿಂಟ್ ಆದ ಆರ್ಡರ್‌ಗಳು', sPages: 'ಒಟ್ಟು ಪ್ರಿಂಟ್ ಆದ ಪುಟಗಳು', sCopies: 'ಒಟ್ಟು ಪ್ರತಿಗಳು', sBw: 'ಕಪ್ಪು ಬಿಳುಪು ಪುಟಗಳು', sColor: 'ಬಣ್ಣದ ಪುಟಗಳು', sSingle: 'ಒಂದು ಬದಿಯ ಪುಟಗಳು', sDouble: 'ಎರಡು ಬದಿಯ ಪುಟಗಳು', sAmount: 'ಒಟ್ಟು ಮೊತ್ತ', keptNote: 'ಫೈಲ್‌ಗಳನ್ನು ಮಾತ್ರ 24 ಗಂಟೆಗಳ ನಂತರ ಅಳಿಸಲಾಗುತ್ತದೆ. ಈ ಲೆಕ್ಕಗಳು ಯಾವಾಗಲೂ ಇರುತ್ತವೆ.',
    tabOrders: 'ಆರ್ಡರ್‌ಗಳು', tabIncome: 'ಮಾಸಿಕ ಆದಾಯ', tabRates: 'ಪ್ರಿಂಟರ್ ಮತ್ತು ದರಗಳು', tabProfile: 'ಪ್ರೊಫೈಲ್', logout: 'ಲಾಗ್ ಔಟ್', loginTitle: 'ಮಾಲೀಕರ ಲಾಗಿನ್', password: 'ಪಾಸ್‌ವರ್ಡ್', loginBtn: 'ಲಾಗಿನ್', wrongPw: 'ಪಾಸ್‌ವರ್ಡ್ ತಪ್ಪಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', createPwTitle: 'ನಿಮ್ಮ ಪಾಸ್‌ವರ್ಡ್ ರಚಿಸಿ', createPwBtn: 'ಪಾಸ್‌ವರ್ಡ್ ಉಳಿಸಿ ಲಾಗಿನ್ ಆಗಿ', createPw: 'ಪಾಸ್‌ವರ್ಡ್ ರಚಿಸಿ (ಕನಿಷ್ಠ 6 ಅಕ್ಷರಗಳು)', pwShort: 'ಪಾಸ್‌ವರ್ಡ್‌ನಲ್ಲಿ ಕನಿಷ್ಠ 6 ಅಕ್ಷರಗಳಿರಬೇಕು.', profileHead: 'ನನ್ನ ಪ್ರೊಫೈಲ್', profileSaveBtn: 'ಪ್ರೊಫೈಲ್ ಉಳಿಸಿ', newPw: 'ಹೊಸ ಪಾಸ್‌ವರ್ಡ್ (ಈಗಿನದನ್ನು ಇಡಲು ಖಾಲಿ ಬಿಡಿ)', todayIncome: 'ಇಂದಿನ ಆದಾಯ', monthIncome: 'ಈ ತಿಂಗಳ ಆದಾಯ', allOrders: 'ಒಟ್ಟು ಆರ್ಡರ್‌ಗಳು', sixMonths: 'ಕಳೆದ 6 ತಿಂಗಳು',
    verifying: 'ನಿಮ್ಮ ಪಾವತಿಯನ್ನು ಖಚಿತಪಡಿಸಲಾಗುತ್ತಿದೆ...', payCancelled: 'ಪಾವತಿ ರದ್ದಾಗಿದೆ. ನೀವು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಬಹುದು.', payFailed: 'ಪಾವತಿ ವಿಫಲವಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', errPayOff: 'ಆನ್‌ಲೈನ್ ಪಾವತಿ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ಅಂಗಡಿ ಮಾಲೀಕರಿಗೆ ತಿಳಿಸಿ.', errPayStart: 'ಪಾವತಿಯನ್ನು ಪ್ರಾರಂಭಿಸಲು ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', errPay: 'ನಿಮ್ಮ ಪಾವತಿಯನ್ನು ಖಚಿತಪಡಿಸಲು ಆಗಲಿಲ್ಲ. ಹಣ ಕಟ್ ಆಗಿದ್ದರೆ ದಯವಿಟ್ಟು ಅಂಗಡಿ ಮಾಲೀಕರಿಗೆ ತಿಳಿಸಿ.', errMin: 'ಆನ್‌ಲೈನ್ ಪಾವತಿ ಕನಿಷ್ಠ Rs 1 ಇರಬೇಕು.', rzpAcc: 'ಪಾವತಿಗಳಿಗಾಗಿ Razorpay ಖಾತೆ ಐಡಿ (acc_ ನಿಂದ ಪ್ರಾರಂಭ)' },
  ml: { monthHead: 'പ്രതിമാസ സംഗ്രഹം', month: 'മാസം', endBanner: 'മാസാവസാന റിപ്പോർട്ട്', sOrders: 'പ്രിന്റ് ചെയ്ത ഓർഡറുകൾ', sPages: 'ആകെ പ്രിന്റ് ചെയ്ത പേജുകൾ', sCopies: 'ആകെ പകർപ്പുകൾ', sBw: 'ബ്ലാക്ക് ആൻഡ് വൈറ്റ് പേജുകൾ', sColor: 'കളർ പേജുകൾ', sSingle: 'ഒരു വശത്തെ പേജുകൾ', sDouble: 'രണ്ടു വശത്തെ പേജുകൾ', sAmount: 'ആകെ തുക', keptNote: 'ഫയലുകൾ മാത്രമാണ് 24 മണിക്കൂറിനു ശേഷം ഇല്ലാതാക്കുന്നത്. ഈ കണക്കുകൾ എപ്പോഴും നിലനിൽക്കും.',
    tabOrders: 'ഓർഡറുകൾ', tabIncome: 'പ്രതിമാസ വരുമാനം', tabRates: 'പ്രിന്ററും നിരക്കുകളും', tabProfile: 'പ്രൊഫൈൽ', logout: 'ലോഗ് ഔട്ട്', loginTitle: 'ഉടമയുടെ ലോഗിൻ', password: 'പാസ്‌വേഡ്', loginBtn: 'ലോഗിൻ', wrongPw: 'പാസ്‌വേഡ് തെറ്റാണ്. ദയവായി വീണ്ടും ശ്രമിക്കുക.', createPwTitle: 'നിങ്ങളുടെ പാസ്‌വേഡ് ഉണ്ടാക്കുക', createPwBtn: 'പാസ്‌വേഡ് സേവ് ചെയ്ത് ലോഗിൻ ചെയ്യുക', createPw: 'പാസ്‌വേഡ് ഉണ്ടാക്കുക (കുറഞ്ഞത് 6 അക്ഷരങ്ങൾ)', pwShort: 'പാസ്‌വേഡിൽ കുറഞ്ഞത് 6 അക്ഷരങ്ങൾ വേണം.', profileHead: 'എന്റെ പ്രൊഫൈൽ', profileSaveBtn: 'പ്രൊഫൈൽ സേവ് ചെയ്യുക', newPw: 'പുതിയ പാസ്‌വേഡ് (നിലവിലുള്ളത് നിലനിർത്താൻ ഒഴിച്ചിടുക)', todayIncome: 'ഇന്നത്തെ വരുമാനം', monthIncome: 'ഈ മാസത്തെ വരുമാനം', allOrders: 'ആകെ ഓർഡറുകൾ', sixMonths: 'കഴിഞ്ഞ 6 മാസം',
    verifying: 'നിങ്ങളുടെ പേയ്‌മെന്റ് സ്ഥിരീകരിക്കുന്നു...', payCancelled: 'പേയ്‌മെന്റ് റദ്ദാക്കി. നിങ്ങൾക്ക് വീണ്ടും ശ്രമിക്കാം.', payFailed: 'പേയ്‌മെന്റ് പരാജയപ്പെട്ടു. ദയവായി വീണ്ടും ശ്രമിക്കുക.', errPayOff: 'ഓൺലൈൻ പേയ്‌മെന്റ് ഇതുവരെ സജ്ജമാക്കിയിട്ടില്ല. ദയവായി കടയുടമയോട് പറയുക.', errPayStart: 'പേയ്‌മെന്റ് തുടങ്ങാൻ കഴിഞ്ഞില്ല. ദയവായി വീണ്ടും ശ്രമിക്കുക.', errPay: 'നിങ്ങളുടെ പേയ്‌മെന്റ് സ്ഥിരീകരിക്കാൻ കഴിഞ്ഞില്ല. പണം കുറച്ചിട്ടുണ്ടെങ്കിൽ ദയവായി കടയുടമയോട് പറയുക.', errMin: 'ഓൺലൈൻ പേയ്‌മെന്റ് കുറഞ്ഞത് Rs 1 ആയിരിക്കണം.', rzpAcc: 'പേയ്‌മെന്റുകൾക്കുള്ള Razorpay അക്കൗണ്ട് ഐഡി (acc_ ൽ തുടങ്ങും)' },
  mr: { monthHead: 'मासिक सारांश', month: 'महिना', endBanner: 'महिनाअखेरीचा अहवाल', sOrders: 'प्रिंट झालेल्या ऑर्डर', sPages: 'एकूण प्रिंट झालेली पाने', sCopies: 'एकूण प्रती', sBw: 'कृष्णधवल पाने', sColor: 'रंगीत पाने', sSingle: 'एका बाजूची पाने', sDouble: 'दोन्ही बाजूंची पाने', sAmount: 'एकूण रक्कम', keptNote: 'फक्त फाइल्स 24 तासांनी हटवल्या जातात. हे आकडे नेहमी राहतात.',
    tabOrders: 'ऑर्डर', tabIncome: 'मासिक उत्पन्न', tabRates: 'प्रिंटर आणि दर', tabProfile: 'प्रोफाइल', logout: 'लॉग आउट', loginTitle: 'मालक लॉगिन', password: 'पासवर्ड', loginBtn: 'लॉग इन करा', wrongPw: 'पासवर्ड चुकीचा आहे. कृपया पुन्हा प्रयत्न करा.', createPwTitle: 'तुमचा पासवर्ड तयार करा', createPwBtn: 'पासवर्ड सेव्ह करा आणि लॉग इन करा', createPw: 'पासवर्ड तयार करा (किमान 6 अक्षरे)', pwShort: 'पासवर्डमध्ये किमान 6 अक्षरे असावीत.', profileHead: 'माझे प्रोफाइल', profileSaveBtn: 'प्रोफाइल सेव्ह करा', newPw: 'नवीन पासवर्ड (सध्याचा ठेवण्यासाठी रिकामे सोडा)', todayIncome: 'आजचे उत्पन्न', monthIncome: 'या महिन्याचे उत्पन्न', allOrders: 'एकूण ऑर्डर', sixMonths: 'मागील 6 महिने',
    verifying: 'तुमचे पेमेंट निश्चित केले जात आहे...', payCancelled: 'पेमेंट रद्द झाले. तुम्ही पुन्हा प्रयत्न करू शकता.', payFailed: 'पेमेंट अयशस्वी झाले. कृपया पुन्हा प्रयत्न करा.', errPayOff: 'ऑनलाइन पेमेंट अजून सुरू केलेले नाही. कृपया दुकानदाराला सांगा.', errPayStart: 'आम्ही पेमेंट सुरू करू शकलो नाही. कृपया पुन्हा प्रयत्न करा.', errPay: 'आम्ही तुमचे पेमेंट निश्चित करू शकलो नाही. पैसे कापले गेले असतील तर कृपया दुकानदाराला सांगा.', errMin: 'ऑनलाइन पेमेंट किमान Rs 1 असावे.', rzpAcc: 'पेमेंटसाठी Razorpay खाते आयडी (acc_ ने सुरू होतो)' },
  bn: { monthHead: 'মাসিক সারসংক্ষেপ', month: 'মাস', endBanner: 'মাস শেষের রিপোর্ট', sOrders: 'প্রিন্ট হওয়া অর্ডার', sPages: 'মোট প্রিন্ট হওয়া পৃষ্ঠা', sCopies: 'মোট কপি', sBw: 'সাদাকালো পৃষ্ঠা', sColor: 'রঙিন পৃষ্ঠা', sSingle: 'এক পাশের পৃষ্ঠা', sDouble: 'দুই পাশের পৃষ্ঠা', sAmount: 'মোট টাকা', keptNote: 'শুধু ফাইল ২৪ ঘণ্টা পরে মুছে যায়। এই হিসাব সবসময় থাকে।',
    tabOrders: 'অর্ডার', tabIncome: 'মাসিক আয়', tabRates: 'প্রিন্টার ও রেট', tabProfile: 'প্রোফাইল', logout: 'লগ আউট', loginTitle: 'মালিকের লগইন', password: 'পাসওয়ার্ড', loginBtn: 'লগ ইন করুন', wrongPw: 'পাসওয়ার্ড ভুল। আবার চেষ্টা করুন।', createPwTitle: 'আপনার পাসওয়ার্ড তৈরি করুন', createPwBtn: 'পাসওয়ার্ড সেভ করে লগ ইন করুন', createPw: 'পাসওয়ার্ড তৈরি করুন (কমপক্ষে ৬ অক্ষর)', pwShort: 'পাসওয়ার্ডে কমপক্ষে ৬ অক্ষর থাকতে হবে।', profileHead: 'আমার প্রোফাইল', profileSaveBtn: 'প্রোফাইল সেভ করুন', newPw: 'নতুন পাসওয়ার্ড (বর্তমানটি রাখতে ফাঁকা রাখুন)', todayIncome: 'আজকের আয়', monthIncome: 'এই মাসের আয়', allOrders: 'মোট অর্ডার', sixMonths: 'গত ৬ মাস',
    verifying: 'আপনার পেমেন্ট নিশ্চিত করা হচ্ছে...', payCancelled: 'পেমেন্ট বাতিল হয়েছে। আপনি আবার চেষ্টা করতে পারেন।', payFailed: 'পেমেন্ট ব্যর্থ হয়েছে। আবার চেষ্টা করুন।', errPayOff: 'অনলাইন পেমেন্ট এখনও চালু করা হয়নি। দয়া করে দোকানের মালিককে জানান।', errPayStart: 'আমরা পেমেন্ট শুরু করতে পারিনি। আবার চেষ্টা করুন।', errPay: 'আমরা আপনার পেমেন্ট নিশ্চিত করতে পারিনি। টাকা কেটে নেওয়া হলে দয়া করে দোকানের মালিককে জানান।', errMin: 'অনলাইন পেমেন্ট কমপক্ষে Rs 1 হতে হবে।', rzpAcc: 'পেমেন্টের জন্য Razorpay অ্যাকাউন্ট আইডি (acc_ দিয়ে শুরু)' },
};
Object.keys(EXTRA).forEach((k) => Object.assign(LANGS[k], EXTRA[k]));

// Order status text (kept in English in the code) mapped to a translation key
const STK = { 'Paid': 'stPaid', 'Paid (demo)': 'stPaid', 'Printing...': 'stPrinting', 'Printed': 'stPrinted', 'Print failed': 'stFailed', 'File expired': 'stExpired' };
// Orders that were created but not paid yet are not shown to the owner
const hidden = (o) => o.status === 'Awaiting payment' || o.status.startsWith('Rejected');

// Starting list of printers. Check each one in the printer's manual, the owner can tick or untick below.
const MODELS = {
  hp_m126:       { name: 'HP LaserJet M126nw (black and white, Wi-Fi)',     color: false, duplex: false },
  hp_m404dn:     { name: 'HP LaserJet Pro M404dn (black and white)', color: false, duplex: true  },
  brother_l2541: { name: 'Brother DCP-L2541DW (black and white, Wi-Fi)',    color: false, duplex: true  },
  hp_st580:      { name: 'HP Smart Tank 580 (color, Wi-Fi)',                color: true,  duplex: false },
  epson_l3250:   { name: 'Epson L3250 (color, Wi-Fi)',                      color: true,  duplex: false },
  epson_l5290:   { name: 'Epson L5290 (color, Wi-Fi)',                      color: true,  duplex: true  },
  canon_g3010:   { name: 'Canon PIXMA G3010 (color, Wi-Fi)',                color: true,  duplex: false },
  brother_t520:  { name: 'Brother DCP-T520W (color, Wi-Fi)',                color: true,  duplex: false },
  hp_108w:       { name: 'HP Laser 108w (black and white, Wi-Fi)', color: false, duplex: false },
  hp_m126a:      { name: 'HP LaserJet Pro MFP M126a (black and white)', color: false, duplex: false },
  hp_m428fdn:    { name: 'HP LaserJet Pro MFP M428fdn (black and white)', color: false, duplex: true },
  hp_m454dn:     { name: 'HP Color LaserJet Pro M454dn (color)', color: true, duplex: true },
  hp_st515:      { name: 'HP Smart Tank 515 (color, Wi-Fi)', color: true, duplex: false },
  hp_st750:      { name: 'HP Smart Tank 750 (color, Wi-Fi)', color: true, duplex: true },
  epson_l3150:   { name: 'Epson L3150 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3210:   { name: 'Epson L3210 (color)', color: true, duplex: false },
  epson_l4260:   { name: 'Epson L4260 (color, Wi-Fi)', color: true, duplex: true },
  epson_l6270:   { name: 'Epson L6270 (color, Wi-Fi)', color: true, duplex: true },
  epson_l8050:   { name: 'Epson L8050 (color, Wi-Fi)', color: true, duplex: false },
  epson_m1120:   { name: 'Epson M1120 (black and white, Wi-Fi)', color: false, duplex: false },
  epson_m2140:   { name: 'Epson M2140 (black and white)', color: false, duplex: true },
  canon_lbp2900: { name: 'Canon LBP2900B (black and white)', color: false, duplex: false },
  canon_mf3010:  { name: 'Canon imageCLASS MF3010 (black and white)', color: false, duplex: false },
  canon_lbp6230: { name: 'Canon LBP6230dn (black and white)', color: false, duplex: true },
  canon_g2010:   { name: 'Canon PIXMA G2010 (color)', color: true, duplex: false },
  canon_g6070:   { name: 'Canon PIXMA G6070 (color, Wi-Fi)', color: true, duplex: true },
  brother_l2321: { name: 'Brother HL-L2321D (black and white)', color: false, duplex: true },
  brother_b2080: { name: 'Brother HL-B2080DW (black and white, Wi-Fi)', color: false, duplex: true },
  brother_t220:  { name: 'Brother DCP-T220 (color)', color: true, duplex: false },
  pantum_p2500:  { name: 'Pantum P2500W (black and white, Wi-Fi)', color: false, duplex: false },
  epson_l805:    { name: 'Epson L805 (color, Wi-Fi)', color: true, duplex: false },
  epson_l6460:   { name: 'Epson L6460 (color, Wi-Fi)', color: true, duplex: true },
  epson_l18050:  { name: 'Epson L18050 (color, Wi-Fi)', color: true, duplex: false },
  epson_m200:    { name: 'Epson M200 (black and white)', color: false, duplex: false },
  epson_m205:    { name: 'Epson M205 (black and white, Wi-Fi)', color: false, duplex: false },
  hp_deskjet_ink_advantage_2878: { name: 'HP DeskJet Ink Advantage 2878 (color, Wi-Fi)', color: true, duplex: false },
  hp_ink_advantage_ultra_4929: { name: 'HP Ink Advantage Ultra 4929 (color, Wi-Fi)', color: true, duplex: false },
  hp_smart_tank_210: { name: 'HP Smart Tank 210 (color, Wi-Fi)', color: true, duplex: false },
  hp_smart_tank_530: { name: 'HP Smart Tank 530 (color, Wi-Fi)', color: true, duplex: false },
  hp_smart_tank_585: { name: 'HP Smart Tank 585 (color, Wi-Fi)', color: true, duplex: false },
  hp_smart_tank_589: { name: 'HP Smart Tank 589 (color, Wi-Fi)', color: true, duplex: false },
  hp_smart_tank_720: { name: 'HP Smart Tank 720 (color, Wi-Fi)', color: true, duplex: true },
  hp_laser_1008w: { name: 'HP Laser 1008w (black and white, Wi-Fi)', color: false, duplex: false },
  hp_laser_mfp_1188w: { name: 'HP Laser MFP 1188w (black and white, Wi-Fi)', color: false, duplex: false },
  hp_laser_mfp_1188fnw: { name: 'HP Laser MFP 1188fnw (black and white, Wi-Fi)', color: false, duplex: false },
  hp_neverstop_laser_mfp_1200w: { name: 'HP Neverstop Laser MFP 1200w (black and white, Wi-Fi)', color: false, duplex: false },
  hp_laserjet_tank_1020w: { name: 'HP LaserJet Tank 1020w (black and white, Wi-Fi)', color: false, duplex: false },
  hp_laserjet_tank_mfp_2606sdw: { name: 'HP LaserJet Tank MFP 2606sdw (black and white, Wi-Fi)', color: false, duplex: true },
  hp_color_laser_mfp_178nw: { name: 'HP Color Laser MFP 178nw (color, Wi-Fi)', color: true, duplex: false },
  hp_color_laserjet_pro_mfp_3303sdw: { name: 'HP Color LaserJet Pro MFP 3303sdw (color, Wi-Fi)', color: true, duplex: true },
  hp_laserjet_pro_mfp_4104dw: { name: 'HP LaserJet Pro MFP 4104dw (black and white, Wi-Fi)', color: false, duplex: true },
  epson_l455: { name: 'Epson L455 (color, Wi-Fi)', color: true, duplex: false },
  epson_l485: { name: 'Epson L485 (color, Wi-Fi)', color: true, duplex: false },
  epson_l1250: { name: 'Epson L1250 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3251: { name: 'Epson L3251 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3252: { name: 'Epson L3252 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3256: { name: 'Epson L3256 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3260: { name: 'Epson L3260 (color, Wi-Fi)', color: true, duplex: false },
  epson_l3560: { name: 'Epson L3560 (color, Wi-Fi)', color: true, duplex: false },
  epson_l4150: { name: 'Epson L4150 (color, Wi-Fi)', color: true, duplex: false },
  epson_l4160: { name: 'Epson L4160 (color, Wi-Fi)', color: true, duplex: true },
  epson_l4360: { name: 'Epson L4360 (color, Wi-Fi)', color: true, duplex: true },
  epson_l5190: { name: 'Epson L5190 (color, Wi-Fi)', color: true, duplex: false },
  epson_l5590: { name: 'Epson L5590 (color, Wi-Fi)', color: true, duplex: false },
  epson_l6170: { name: 'Epson L6170 (color, Wi-Fi)', color: true, duplex: true },
  epson_l6190: { name: 'Epson L6190 (color, Wi-Fi)', color: true, duplex: true },
  epson_l6260: { name: 'Epson L6260 (color, Wi-Fi)', color: true, duplex: true },
  epson_l6290: { name: 'Epson L6290 (color, Wi-Fi)', color: true, duplex: true },
  epson_l14150: { name: 'Epson L14150 (color, Wi-Fi)', color: true, duplex: true },
  epson_l15160: { name: 'Epson L15160 (color, Wi-Fi)', color: true, duplex: true },
  epson_m2170: { name: 'Epson M2170 (black and white, Wi-Fi)', color: false, duplex: true },
  epson_m3170: { name: 'Epson M3170 (black and white, Wi-Fi)', color: false, duplex: true },
  canon_pixma_g3000: { name: 'Canon PIXMA G3000 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g3012: { name: 'Canon PIXMA G3012 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g3020: { name: 'Canon PIXMA G3020 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g3060: { name: 'Canon PIXMA G3060 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g3770: { name: 'Canon PIXMA G3770 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g4010: { name: 'Canon PIXMA G4010 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g4770: { name: 'Canon PIXMA G4770 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_g4780: { name: 'Canon PIXMA G4780 (color, Wi-Fi)', color: true, duplex: true },
  canon_pixma_g670: { name: 'Canon PIXMA G670 (color, Wi-Fi)', color: true, duplex: false },
  canon_pixma_gm2070: { name: 'Canon PIXMA GM2070 (black and white, Wi-Fi)', color: false, duplex: true },
  canon_pixma_gm4070: { name: 'Canon PIXMA GM4070 (black and white, Wi-Fi)', color: false, duplex: true },
  canon_imageclass_lbp6030w: { name: 'Canon imageCLASS LBP6030w (black and white, Wi-Fi)', color: false, duplex: false },
  canon_imageclass_lbp122dw: { name: 'Canon imageCLASS LBP122dw (black and white, Wi-Fi)', color: false, duplex: true },
  canon_imageclass_mf232w: { name: 'Canon imageCLASS MF232w (black and white, Wi-Fi)', color: false, duplex: false },
  canon_imageclass_mf244dw: { name: 'Canon imageCLASS MF244dw (black and white, Wi-Fi)', color: false, duplex: true },
  canon_imageclass_mf272dw: { name: 'Canon imageCLASS MF272dw (black and white, Wi-Fi)', color: false, duplex: true },
  brother_dcp_t420w: { name: 'Brother DCP-T420W (color, Wi-Fi)', color: true, duplex: false },
  brother_dcp_t426w: { name: 'Brother DCP-T426W (color, Wi-Fi)', color: true, duplex: false },
  brother_dcp_t720dw: { name: 'Brother DCP-T720DW (color, Wi-Fi)', color: true, duplex: true },
  brother_hl_l2351dw: { name: 'Brother HL-L2351DW (black and white, Wi-Fi)', color: false, duplex: true },
  other:         { name: 'Other model (tick the options below)',     color: false, duplex: false },
};

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Accepts a local network address such as 192.168.1.50. Returns '' for anything else.
const cleanIp = (v) => {
  const t = String(v || '').trim();
  return require('net').isIPv4(t) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(t) ? t : '';
};
const IP_ATTR = 'name="printerIp" placeholder="192.168.1.50" maxlength="15" inputmode="decimal" required';

const num = (v, fallback) => (v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : fallback);

// Price per page for the chosen print type and sides
const rateFor = (s, mode, sides) =>
  s['rate' + (mode === 'color' ? 'Color' : 'Bw') + (sides === 'double' ? 'Double' : 'Single')];

// Every page shows English plus the second language (sec). English is always there.
const layout = (title, body, sec, bare) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;600;800&display=swap" rel="stylesheet">
<style>
:root{--bg:#eef1f4;--ink:#14213d;--mu:#5b6678;--ln:#cfd6df;--c:#0093c9;--m:#d6006f;--y:#ffc700;--ok:#12805c}
*{box-sizing:border-box}
body{margin:0;background:linear-gradient(rgba(238,241,244,.8),rgba(238,241,244,.8)),url("${BG}") center/cover fixed no-repeat var(--bg);color:var(--ink);font:400 16px/1.55 "Bricolage Grotesque","Noto Sans Telugu","Noto Sans Devanagari","Noto Sans Tamil","Noto Sans Kannada","Noto Sans Malayalam","Noto Sans Bengali",system-ui,sans-serif}
header{background:var(--ink);color:#fff;padding:14px 24px;font-weight:800;font-size:1.2rem;letter-spacing:-.01em}
.menu{float:left;position:relative;margin-right:14px}.menu summary{cursor:pointer;list-style:none}.menu nav{position:absolute;top:36px;left:0;z-index:9;background:var(--ink);border-radius:8px;padding:8px 16px;white-space:nowrap}.menu a,header .top{color:#fff}.menu a{display:block;padding:6px 0}header .top{float:right;font-size:1rem}
header span{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:4px}
.wrap{max-width:980px;margin:0 auto;padding:28px 18px 60px}
.hero{display:grid;grid-template-columns:1.1fr 1fr;gap:28px;align-items:start}
@media(max-width:760px){.hero{grid-template-columns:1fr}}
h1{font-size:clamp(2.2rem,6vw,3.6rem);line-height:1;margin:0 0 14px;font-weight:800;letter-spacing:-.03em}
h2{margin:0 0 12px}
.mu{color:var(--mu)}
.bar{height:8px;width:180px;background:linear-gradient(90deg,var(--c) 33%,var(--m) 33% 66%,var(--y) 66%);margin:14px 0 18px;border-radius:4px}
.card{background:#fff;border:1px solid var(--ln);border-radius:12px;padding:22px;margin-bottom:18px}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}
input,select{font:inherit;width:100%;padding:10px 12px;border:1.5px solid var(--ln);border-radius:8px;background:#fff;color:var(--ink)}
input:focus,select:focus{outline:3px solid var(--c);outline-offset:1px}
.chk{display:flex;gap:10px;align-items:center;font-weight:600;font-size:15px;margin:8px 0;cursor:pointer}
.chk input{width:20px;height:20px;margin:0;flex:none}
.btn{font:700 16px inherit;font-family:inherit;border:0;border-radius:8px;padding:12px 18px;cursor:pointer;background:var(--ink);color:#fff;text-decoration:none;display:inline-block;text-align:left}
.btn.pink{background:var(--m)}.btn.ghost{background:#fff;color:var(--ink);border:1.5px solid var(--ln)}.btn:disabled{opacity:.4;cursor:not-allowed}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.three{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:18px}
.chips{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0 0}
.chip{background:var(--y);color:var(--ink);font-weight:700;padding:6px 14px;border-radius:14px}
.total{font-size:2.6rem;font-weight:800;letter-spacing:-.02em;margin:4px 0}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:10px 6px;border-bottom:1px solid var(--ln);vertical-align:top}
.tag{padding:3px 10px;border-radius:99px;font-size:12px;font-weight:700;background:var(--y);display:inline-block}
.tag.ok{background:var(--ok);color:#fff}.tag.no{background:#d32f2f;color:#fff}
.tw{overflow-x:auto}
.saved{color:var(--ok);font-weight:700}
.err{color:#b3261e;font-weight:700;margin:10px 0 0}
.sec{display:block;font-weight:400;font-size:.82em;opacity:.85;line-height:1.35;margin-top:1px}
h1 .sec,h2 .sec{font-size:.5em}
.note{border-radius:12px;padding:20px;margin-top:16px;color:#fff;background:var(--ok);animation:pop .35s ease-out}
.note.bad{background:#b3261e}
.note .blk+.blk{border-top:1px solid rgba(255,255,255,.45);margin-top:14px;padding-top:14px}
.note h3{margin:0 0 4px;font-size:1.5rem;line-height:1.25}
.note p{margin:0}
@keyframes pop{from{transform:scale(.96);opacity:0}to{transform:scale(1);opacity:1}}
/* Owner dashboard: header, slide buttons, slides */
.dhead{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:16px}
.dhead h1{font-size:1.8rem;margin:0}
.avatar{width:48px;height:48px;border-radius:50%;background:var(--m);color:#fff;font-weight:800;font-size:1.3rem;display:grid;place-items:center;flex:none}
.pwrap{position:relative;flex:none}
.pwrap .avatar{width:84px;height:84px;font-size:2rem;overflow:hidden}
.avatar img{width:100%;height:100%;object-fit:cover}
.cam{position:absolute;right:-4px;bottom:-4px;width:34px;height:34px;border-radius:50%;border:2px solid #fff;background:var(--ink);cursor:pointer;font-size:15px;padding:0}
.dhead .grow{flex:1;min-width:140px}
.tabs{position:sticky;top:0;z-index:5;display:flex;gap:6px;align-items:stretch;background:#fff;border:1px solid var(--ln);border-radius:12px;padding:6px;margin-bottom:18px;overflow-x:auto}
.tabs .tb{flex:1;min-width:110px;border:0;background:transparent;color:var(--mu);font:700 15px inherit;font-family:inherit;padding:10px 12px;border-radius:8px;cursor:pointer;text-align:center}
.tabs .tb.act{background:var(--ink);color:#fff}
.tabs .tb:focus-visible,.tabs .nv:focus-visible{outline:3px solid var(--c);outline-offset:1px}
.tabs .nv{flex:none;width:40px;border:1.5px solid var(--ln);background:#fff;border-radius:8px;font-size:1.4rem;line-height:1;cursor:pointer;color:var(--ink)}
.panel{display:none}
.panel.on{display:block}
.panel.fwd{animation:inR .35s ease-out}
.panel.back{animation:inL .35s ease-out}
@keyframes inR{from{opacity:0;transform:translateX(40px)}to{opacity:1;transform:none}}
@keyframes inL{from{opacity:0;transform:translateX(-40px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.note,.panel.fwd,.panel.back{animation:none}}
.stat{margin:0;padding:16px}
.bars{display:flex;align-items:flex-end;gap:10px;margin-top:8px}
.bcol{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-width:0}
.bbar{width:100%;max-width:56px;background:var(--c);border-radius:6px 6px 0 0;opacity:.55}
.bbar.sel{background:var(--m);opacity:1}
.bval{font-size:12px;font-weight:700;margin-bottom:4px;white-space:nowrap}
.blab{font-size:13px;margin-top:6px;color:var(--mu)}
.mbtn{width:100%;text-align:left}
.mbox{border:1.5px solid var(--ln);border-radius:8px;padding:8px;margin-top:6px;background:#fff}
.mlist{max-height:260px;overflow-y:auto;margin-top:6px}
.mitem{display:block;width:100%;text-align:left;border:0;background:#fff;color:var(--ink);font:inherit;padding:11px 8px;cursor:pointer}
.mitem:hover,.mitem:focus,.mitem.act{background:var(--bg)}
[data-i="shopName"]::before{content:"🏪";margin-right:7px}
[data-i="email"]::before{content:"✉️";margin-right:7px}
[data-i="waNum"]::before{content:"💬";margin-right:7px}
[data-i="printerIp"]::before{content:"📶";margin-right:7px}
[data-i="location"]::before{content:"📍";margin-right:7px}
[data-i="printerModel"]::before{content:"🖨️";margin-right:7px}
[data-i="langHead"]::before{content:"🌐";margin-right:7px}
[data-i="createPw"]::before{content:"🔒";margin-right:7px}
[data-i="newPw"]::before{content:"🔒";margin-right:7px}
[data-i="ratesHead"]::before{content:"💰";margin-right:7px}
[data-i="hasColor"]::before{content:"🎨";margin-right:7px}
[data-i="hasDuplex"]::before{content:"📑";margin-right:7px}
[data-i="regTitle"]::before{content:"📝";margin-right:7px}
[data-i="profileHead"]::before{content:"👤";margin-right:7px}
[data-i="myPrinter"]::before{content:"🖨️";margin-right:7px}
[data-i="ordersH"]::before{content:"📦";margin-right:7px}
[data-i="custLink"]::before{content:"🔗";margin-right:7px}
[data-i="send"]::before{content:"📤";margin-right:7px}
[data-i="doc"]::before{content:"📄";margin-right:7px}
[data-i="copies"]::before{content:"🗂️";margin-right:7px}
[data-i="name_"]::before{content:"👤";margin-right:7px}
[data-i="tabOrders"]::before{content:"📦";margin-right:7px}
[data-i="tabIncome"]::before{content:"📈";margin-right:7px}
[data-i="tabRates"]::before{content:"🖨️";margin-right:7px}
[data-i="tabProfile"]::before{content:"👤";margin-right:7px}
.deco{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.deco span,.deco svg{position:absolute;opacity:.38;animation:float 7s ease-in-out infinite alternate}
.deco span{font-size:46px}
@keyframes float{from{transform:translateY(-10px) rotate(-5deg)}to{transform:translateY(14px) rotate(5deg)}}
@media (prefers-reduced-motion:reduce){.deco span,.deco svg{animation:none}}
@media print{.deco{display:none}}
/* Phones */
@media(max-width:600px){
.wrap{padding:16px 12px 40px}
.card{padding:16px}
.two{grid-template-columns:1fr}
.btn{min-height:46px;text-align:center}
.row .btn{flex:1}
.tabs .nv{display:none}
.tabs .tb{min-width:0;padding:12px 4px;font-size:13px;min-height:46px}
.tw table,.tw tbody,.tw tr,.tw td{display:block}
.tw tr:first-child{display:none}
.tw tr{border:1px solid var(--ln);border-radius:10px;padding:10px;margin-bottom:10px}
.tw td{border:0;padding:3px 0;overflow-wrap:anywhere}
}
@media print{header,.noprint,.tabs{display:none}}
</style>
<script>
  var LANGS = ${JSON.stringify(LANGS)};
  var SEC = ${JSON.stringify(sec && LANGS[sec] ? sec : 'en')};
  // L: text in one language. Keys joined with + are joined with a comma.
  function L(c, k) { return k.split('+').map(function (p) { return (LANGS[c] && LANGS[c][p]) || LANGS.en[p] || p; }).join(', '); }
  function tr(k) { var e = L('en', k); if (SEC === 'en') return e; var s = L(SEC, k); return s === e ? e : e + '<small class="sec">' + s + '</small>'; }
  function plain(k) { var e = L('en', k); if (SEC === 'en') return e; var s = L(SEC, k); return s === e ? e : e + ' / ' + s; }
  function applyI18n() {
    document.querySelectorAll('[data-i]').forEach(function (e) { e.innerHTML = tr(e.getAttribute('data-i')); });
    document.querySelectorAll('[data-o]').forEach(function (e) { e.textContent = plain(e.getAttribute('data-o')); });
    document.querySelectorAll('[data-p]').forEach(function (e) { e.placeholder = plain(e.getAttribute('data-p')); });
  }
</script></head><body>
${bare ? '<style>.deco{display:none}</style>' : ''}<header ${bare ? 'hidden' : ''}><span style="background:#0093c9"></span><span style="background:#d6006f"></span><span style="background:#ffc700"></span> GigaPrint
<details class="menu"><summary aria-label="Menu">&#9776;</summary><nav><a href="/">Home</a><a href="/register">Registration</a><a href="/admin/login">Admin Login</a><a href="/login">Shop Owner Login</a></nav></details><a class="top" href="/login">Login</a></header>
<div class="deco" aria-hidden="true">
<svg style="right:2%;bottom:4%;width:190px" viewBox="0 0 200 200" fill="none" stroke="#14213d" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
<g stroke="#0093c9"><path d="M62 42q38-32 76 0"/><path d="M78 58q22-18 44 0"/><circle cx="100" cy="72" r="3"/></g>
<rect x="35" y="95" width="130" height="62" rx="12" fill="#fff"/><rect x="62" y="135" width="76" height="52" fill="#fff"/>
<path d="M76 152h48M76 168h34" stroke="#d6006f"/><circle cx="146" cy="113" r="5" fill="#ffc700" stroke="none"/></svg>
<span style="left:3%;top:14%">🖨️</span><span style="right:5%;top:20%;animation-delay:-2s">📶</span>
<span style="left:6%;top:52%;animation-delay:-4s">📄</span><span style="right:4%;top:48%;animation-delay:-1s">☁️</span>
<span style="left:4%;bottom:8%;animation-delay:-3s">📱</span>
</div>
<div class="wrap">${body}</div>
<script>applyI18n();</script>
<script>
  // Printer model picker: click the model box, type to search, tap a result
  document.querySelectorAll('select[name="model"]').forEach(function (sel) {
    function make(tag, cls) { var e = document.createElement(tag); e.className = cls; return e; }
    function flat(t) { return t.toLowerCase().split(' ').join('').split('-').join(''); }
    var btn = make('button', 'btn ghost mbtn'), box = make('div', 'mbox'), q = make('input', ''), list = make('div', 'mlist');
    btn.type = 'button'; q.type = 'search'; q.placeholder = 'Search model, e.g. L3250'; q.autocomplete = 'off';
    box.hidden = true; box.appendChild(q); box.appendChild(list);
    sel.style.display = 'none'; sel.after(btn, box);
    function label() { btn.textContent = sel.options[sel.selectedIndex].text + ' ▾'; }
    function close() { box.hidden = true; btn.focus(); }
    function fill() {
      list.textContent = '';
      var words = q.value.toLowerCase().split(' ').filter(Boolean);
      Array.from(sel.options).forEach(function (o) {
        var name = flat(o.text);
        if (o.value !== 'other' && !words.every(function (w) { return name.indexOf(flat(w)) >= 0; })) return;
        var item = make('button', o.value === sel.value ? 'mitem act' : 'mitem');
        item.type = 'button'; item.textContent = o.text;
        item.onclick = function () { sel.value = o.value; sel.dispatchEvent(new Event('change')); label(); close(); };
        list.appendChild(item);
      });
    }
    btn.onclick = function () { box.hidden = !box.hidden; if (!box.hidden) { q.value = ''; fill(); q.focus(); } };
    q.oninput = fill;
    q.onkeydown = function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (list.firstChild) list.firstChild.click(); }
      if (e.key === 'Escape') close();
    };
    label();
  });
</script></body></html>`;

// Printer model, ticks and rate boxes. Used in registration and in the dashboard.
const printerFields = (s) => {
  const cur = s || { model: 'epson_l3250', color: true, duplex: false, rateBwSingle: 2, rateBwDouble: 1.5, rateColorSingle: 10, rateColorDouble: 8 };
  const opts = Object.keys(MODELS).map((k) => `<option value="${k}" ${cur.model === k ? 'selected' : ''}>${esc(MODELS[k].name)}</option>`).join('');
  return `
  <label data-i="printerModel" for="pm"></label><select name="model" id="pm">${opts}</select>
  <label class="chk"><input type="checkbox" name="hasColor" id="pc" ${cur.color ? 'checked' : ''}><span data-i="hasColor"></span></label>
  <label class="chk"><input type="checkbox" name="hasDuplex" id="pd" ${cur.duplex ? 'checked' : ''}><span data-i="hasDuplex"></span></label>
  <h2 style="margin-top:18px" data-i="ratesHead"></h2>
  <div class="two">
    <div id="rBwS"><label data-i="bw+single"></label><input name="rateBwSingle" type="number" step="0.5" min="0" value="${cur.rateBwSingle}"></div>
    <div id="rBwD"><label data-i="bw+double"></label><input name="rateBwDouble" type="number" step="0.5" min="0" value="${cur.rateBwDouble}"></div>
    <div id="rCS"><label data-i="color+single"></label><input name="rateColorSingle" type="number" step="0.5" min="0" value="${cur.rateColorSingle}"></div>
    <div id="rCD"><label data-i="color+double"></label><input name="rateColorDouble" type="number" step="0.5" min="0" value="${cur.rateColorDouble}"></div>
  </div>
  <script>
    (function () {
      var M = ${JSON.stringify(MODELS)};
      var $ = function (id) { return document.getElementById(id); };
      function show(id, on) { $(id).style.display = on ? '' : 'none'; }
      function sync() {
        var c = $('pc').checked, d = $('pd').checked;
        show('rBwS', true); show('rBwD', d); show('rCS', c); show('rCD', c && d);
      }
      $('pm').onchange = function () {
        var m = M[$('pm').value];
        if ($('pm').value !== 'other' && m) { $('pc').checked = m.color; $('pd').checked = m.duplex; }
        sync();
      };
      $('pc').onchange = sync; $('pd').onchange = sync;
      sync();
    })();
  </script>`;
};

// The owner picks ONE second language. English is always shown, so "English only" is also allowed.
const langField = (s) => {
  const cur = s && LANGS[s.lang] ? s.lang : 'en';
  const opts = Object.keys(LANGS).map((k) =>
    `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(LANGS[k].name)}</option>`).join('');
  return `
  <label data-i="langHead" for="lg"></label>
  <select name="lang" id="lg" onchange="SEC=this.value;applyI18n()">${opts}</select>`;
};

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

// ---------- WhatsApp messages ----------
const waNumber = (n) => { let d = String(n).replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d; };

async function waSend(to, payload) {
  try {
    const r = await fetch(`https://graph.facebook.com/${WA_VERSION}/${process.env.WA_PHONE_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.WA_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: waNumber(to), ...payload }),
    });
    const d = await r.json();
    if (!r.ok) console.log('WhatsApp error:', JSON.stringify(d));
    return d;
  } catch (e) { console.log('WhatsApp error:', e.message); }
}

// ---------- Printing ----------
async function printOrder(o) {
  if (!o.path || !fs.existsSync(o.path)) { o.status = 'File expired'; return; }
  o.status = 'Printing...';
  try {
    await print(o.path, {
            printer: shops[o.slug].printerName || undefined,
      orientation: o.orient,
      paperSize: o.paper || 'A4',
      copies: o.copies,
      monochrome: o.mode === 'bw',
      side: o.sides === 'double' ? (o.orient === 'landscape' ? 'duplexshort' : 'duplexlong') : 'simplex',
    });
    o.status = 'Printed';
    try { scan.discard(o); } catch (e) { console.log('File not removed:', e.message); }
    o.counted = true; // this order is counted in the monthly totals, even after the file is deleted
  } catch (e) {
    console.log(e);
    o.status = 'Print failed';
  }
}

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

// The admin sees only shops that are not waiting for the registration payment
const isPaid = (k) => shops[k] && shops[k].paid !== false;
const paidShops = new Proxy(shops, {
  ownKeys: (t) => Reflect.ownKeys(t).filter(isPaid),
  get: (t, k) => (t[k] && t[k].paid === false ? undefined : t[k]),
});
require('./admin')({ app, shops: paidShops, orders, esc, saveData, sessions, parseCookies, checkPassword, setPassword });
// ---------- Registration fee, login, cash and UPI orders, page layout ----------
const FEE = Number(process.env.REG_FEE_RUPEES || 500); // one-time registration fee

// "1-3,5" -> [0,1,2,4]. Empty means all pages. Also sent to the browser.
function parseRange(text, total) {
  const t = String(text || '').replace(/\s/g, '');
  const out = [];
  for (const part of (t || '1-' + total).split(',')) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return [];
    const a = +m[1], b = +(m[2] || m[1]);
    if (a < 1 || b < a || b > total) return [];
    for (let i = a; i <= b; i++) out.push(i - 1);
  }
  return out;
}

// Selected pages, N per A4 sheet side, portrait or landscape
// rotate: extra clockwise turn. boxes: the non-blank area of each page as [left, top, right, bottom] fractions
async function makeSheets(file, range, nup, orient, paper, rotate = 0, boxes = []) {
  const src = await PDFDocument.load(fs.readFileSync(file));
  const ids = parseRange(range, src.getPageCount());
  if (!ids.length) throw new Error('bad range');
  const out = await PDFDocument.create();
  const srcPages = src.getPages();
  const pages = [];
  for (let i = 0; i < ids.length; i++) {
    const page = srcPages[ids[i]];
    if (!page.node.Contents()) { pages.push(null); continue; } // blank page
    const own = ((page.getRotation().angle % 360) + 360) % 360;
    const cb = page.getCropBox();
    let [l, t, r2, b] = [0, 0, 1, 1];
    const box = Array.isArray(boxes) && boxes[i];
    if (Array.isArray(box) && box.length === 4 && box.every((v) => v >= 0 && v <= 1) && box[2] - box[0] > 0.01 && box[3] - box[1] > 0.01) [l, t, r2, b] = box;
    // turn the on-screen box back into the page's own coordinates
    const [x0, y0, x1, y1] = { 90: [t, 1 - r2, b, 1 - l], 180: [1 - r2, 1 - b, 1 - l, 1 - t], 270: [1 - b, l, 1 - t, r2] }[own] || [l, t, r2, b];
    const form = await out.embedPage(page, { left: cb.x + x0 * cb.width, right: cb.x + x1 * cb.width, bottom: cb.y + (1 - y1) * cb.height, top: cb.y + (1 - y0) * cb.height });
    pages.push({ form, turn: (own + rotate) % 360 });
  }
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
    if (!p) return;
    const side = p.turn % 180 !== 0;
    const pw2 = side ? p.form.height : p.form.width, ph2 = side ? p.form.width : p.form.height;
    const sc = Math.min((cw - 16) / pw2, (ch - 16) / ph2);
    const w = p.form.width * sc, h = p.form.height * sc;
    const X = (k % c) * cw + (cw - pw2 * sc) / 2;
    const Y = H - (Math.floor(k / c) + 1) * ch + (ch - ph2 * sc) / 2;
    const [x, y] = { 0: [X, Y], 90: [X, Y + w], 180: [X + w, Y + h], 270: [X + h, Y] }[p.turn];
    sheet.drawPage(p.form, { x, y, xScale: sc, yScale: sc, rotate: degrees(-p.turn) });
  });
  const name = file + '-sheets.pdf';
  fs.writeFileSync(name, await out.save());
  return { path: name, sheets: out.getPageCount() };
}

const decideButtons = (slug, o) => 'Collect cash' +
  ['accept', 'reject'].map((a) => `<form method="POST" action="/dashboard/${slug}/${a}/${o.id}"><button class="btn" style="padding:6px 12px">${a === 'accept' ? 'Accept and print' : 'Reject'}</button></form>`).join('');

  const page = (title, body) => layout(title, `<div class="card" style="max-width:460px;margin:auto">${body}</div>`, 'en');
  const sign = (text, k) => crypto.createHmac('sha256', k).update(text).digest('hex');

  app.use(['/scan/:slug', '/s/:slug', '/login/:slug'], (req, res, next) => {
    const s = shops[req.params.slug];
    if (s && s.paid === false) return req.baseUrl.startsWith('/scan/') ? res.status(404).send('This shop is not active yet.') : res.redirect('/pay/' + req.params.slug);
    next();
  });

  app.post('/register', (req, res) => {
    const b = req.body;
    if (String(b.password || '').length < 6) return res.status(400).send(page('Check', 'Use a password of 6+ characters. <a href="/register">Back</a>'));
    const printerIp = cleanIp(b.printerIp);
    const location = String(b.location || '').trim().slice(0, 100);
    if (!location) return res.status(400).send(page('Check', 'Enter your shop location. <a href="/register">Back</a>'));
    if (!printerIp) return res.status(400).send(page('Check', 'Enter a valid printer IP address, like 192.168.1.50. An address starting with 169.254 means the printer is not connected to your router yet. <a href="/register">Back</a>'));
    const slug = nanoid(6).toLowerCase().replace(/[^a-z0-9]/g, 'x');
    shops[slug] = { name: b.name, email: b.email, whatsapp: b.whatsapp, location, printerIp, paid: false, registeredAt: Date.now(), ...readPrinter(b, null) };
    setPassword(shops[slug], b.password);
    saveData();
    res.redirect('/pay/' + slug);
  });

  app.get('/pay/:slug', async (req, res) => {
    const slug = req.params.slug, s = shops[slug];
    if (!s || s.paid !== false) return res.redirect('/login');
    const rz = await rzp('POST', '/orders', { amount: FEE * 100, currency: 'INR', receipt: 'REG-' + slug });
    if (!rz.ok) return res.status(502).send(page('Payment', 'Could not start the payment. Check the Razorpay keys and reload.'));
    s.regOrders = [...(s.regOrders || []), rz.data.id];
    saveData();
    const opts = JSON.stringify({ key: RZP_KEY, order_id: rz.data.id, name: 'GigaPrint', description: 'Shop registration' });
    res.send(page('Registration fee', `<h2>Registration fee: Rs ${FEE}</h2>
      <form id="f" method="POST" action="/pay/${slug}"><input type="hidden" name="o"><input type="hidden" name="p"><input type="hidden" name="s"></form>
      <button class="btn pink" id="go">Pay and finish registration</button>
      <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
      <script>var o = ${opts}; o.handler = function (r) { var f = document.getElementById('f'); f.o.value = r.razorpay_order_id; f.p.value = r.razorpay_payment_id; f.s.value = r.razorpay_signature; f.submit(); };
      document.getElementById('go').onclick = function () { new Razorpay(o).open(); };</script>`));
  });

  app.post('/pay/:slug', async (req, res) => {
    const slug = req.params.slug, s = shops[slug], { o, p, s: sig } = req.body;
    if (!s || s.paid !== false) return res.redirect('/login');
    let ok = (s.regOrders || []).includes(o) && sig === sign(o + '|' + p, RZP_SECRET);
    if (ok) {
      let r = await rzp('GET', '/payments/' + encodeURIComponent(p));
      if (r.data.status === 'authorized') r = await rzp('POST', '/payments/' + encodeURIComponent(p) + '/capture', { amount: FEE * 100, currency: 'INR' });
      ok = r.data.status === 'captured' && r.data.order_id === o && r.data.amount === FEE * 100;
    }
    if (!ok) return res.status(400).send(page('Payment', `Payment not confirmed. <a href="/pay/${slug}">Try again</a>`));
    s.paid = true; s.regPaidAt = Date.now(); s.regFee = FEE;
    startSession(res, slug);
    const link = `${BASE}/scan/${slug}`;
    res.send(page('Shop ready', `<h2>${esc(s.name)} is ready</h2><img src="${await QRCode.toDataURL(link)}" width="260" alt="QR"><p><a href="${link}">${link}</a></p><a class="btn pink" href="/dashboard/${slug}">Open my dashboard</a>`));
  });

  app.get('/login', (req, res) => res.send(page('Login', `<h2>Shop owner log in</h2>${req.query.e ? '<p class="err">Wrong email or password.</p>' : ''}
    <form method="POST" action="/login"><label>Email</label><input name="email" type="email" required><label>Password</label><input name="password" type="password" required><div class="row"><button class="btn pink">Log in</button></div></form><p><a href="/forgot">Forgot password?</a></p>`)));

  app.post('/login', (req, res) => {
    const email = String(req.body.email || '').toLowerCase();
    const slug = Object.keys(shops).find((k) => String(shops[k].email).toLowerCase() === email && checkPassword(shops[k], String(req.body.password || '')));
    if (!slug) return res.redirect('/login?e=1');
    if (shops[slug].paid === false) return res.redirect('/pay/' + slug);
    startSession(res, slug);
    res.redirect('/dashboard/' + slug);
  });

  const alertOwner = (o) => {
    let link = `${BASE}/dashboard/${o.slug}`;
    if (o.method === 'cash') {
      o.key = crypto.randomBytes(12).toString('hex'); // secret part of the one-tap link
      link = `${BASE}/cash/${o.slug}/${o.id}/${o.key}`;
      saveData();
    }
    if (!process.env.WA_TOKEN) return console.log('WhatsApp alert not sent: WA_TOKEN is not set');
    const kind = o.method === 'cash' ? 'CASH. Tap to accept or reject' : 'paid by Razorpay';
    const name = String(o.customer || 'Customer').replace(/\s+/g, ' ').trim() || 'Customer';
    // WhatsApp delivers plain text only within 24 hours of the owner's last message; a template works any time
    const payload = process.env.WA_TEMPLATE
      ? { type: 'template', template: { name: process.env.WA_TEMPLATE, language: { code: process.env.WA_TEMPLATE_LANG || 'en' },
          components: [{ type: 'body', parameters: [o.id, name, o.total.toFixed(2), link].map((text) => ({ type: 'text', text })) }] } }
      : { type: 'text', text: { body: `New order ${o.id} from ${name}: Rs ${o.total.toFixed(2)}, ${kind}: ${link}` } };
    waSend(shops[o.slug].whatsapp, payload);
  };

  // Opened from the message. Opening the link only shows the buttons, so link previews cannot print anything.
  const cashOrder = (req) => orders.find((o) => o.id === req.params.id && o.slug === req.params.slug && o.key && o.key === req.params.key);
  app.get('/cash/:slug/:id/:key', (req, res) => {
    const o = cashOrder(req);
    if (!o) return res.status(404).send(page('Order', 'Order not found.'));
    const buttons = o.status === 'Cash pending'
      ? `<form method="POST"><button class="btn pink" name="a" value="accept">Cash received: print</button> <button class="btn" name="a" value="reject">Reject</button></form>`
      : `<p>Status: <b>${esc(o.status)}</b></p>`;
    res.send(page('Cash order', `<h2>Order ${esc(o.id)}</h2><p>${esc(o.customer)}<br>Collect Rs ${o.total.toFixed(2)}</p>${buttons}`));
  });
  app.post('/cash/:slug/:id/:key', (req, res) => {
    const o = cashOrder(req);
    if (o && o.status === 'Cash pending' && ['accept', 'reject'].includes(req.body.a)) {
      o.status = req.body.a === 'accept' ? 'Paid' : 'Rejected by shop';
      if (o.status === 'Paid') printOrder(o).then(saveData);
      saveData();
    }
    res.redirect(req.originalUrl);
  });

  app.post('/s/:slug/order', async (req, res) => {
    const slug = req.params.slug, s = shops[slug], b = req.body;
    const fail = (error) => res.status(400).json({ error });
    const sess = scan.session(b.token, slug);
    if (!s || !sess || !sess.path) return fail('Session expired. Scan the QR code and upload again.');
    const cash = b.method === 'cash';
    if (!cash && !canPay(s)) return fail('This shop has not set up online payment. Choose cash.');
    const nup = [1, 2, 4, 6].includes(+b.nup) ? +b.nup : 1;
    const orient = b.orient === 'landscape' ? 'landscape' : 'portrait';
    const paper = ['A4', 'A3', 'legal'].includes(b.paper) ? b.paper : 'A4';
    const id = 'GP-' + nanoid(5).toUpperCase();
    let made;
    try {
      const rotate = [90, 180, 270].includes(+b.rotate) ? +b.rotate : 0;
      made = await makeSheets(sess.path, b.range, nup, orient, paper, rotate, b.boxes);
      // each order gets its own print file, so a retry cannot overwrite an earlier one
      const own = path.join('uploads', id + '.pdf');
      fs.renameSync(made.path, own);
      made.path = own;
    } catch (e) { return fail('Could not read the file or the page range.'); }
    const copies = Math.min(500, Math.max(1, Math.floor(+b.copies) || 1));
    const mode = b.mode === 'color' && s.color ? 'color' : 'bw';
    const sides = b.sides === 'double' && s.duplex ? 'double' : 'single';
    const total = made.sheets * copies * rateFor(s, mode, sides);
    const o = { id, slug, file: sess.name, path: made.path, source: sess.path, customer: b.customer, pages: made.sheets, copies, mode, sides, nup, orient, paper, total, method: cash ? 'cash' : 'online', status: cash ? 'Cash pending' : 'Awaiting payment', createdAt: Date.now() };
    let pay;
    if (!cash) {
      // The order is made in the SHOP OWNER'S Razorpay account, so the money goes to them
      const amount = Math.round(total * 100);
      if (amount < 100) return fail('The minimum online payment is Rs 1.');
      const rz = await rzp('POST', '/orders', { amount, currency: 'INR', receipt: o.id }, s.rzpKey, unlock(s.rzpSecretEnc));
      if (!rz.ok) return res.status(502).json({ error: 'Could not start the payment. Please pay cash.' });
      Object.assign(o, { amount, rzpOrderId: rz.data.id });
      pay = { key: s.rzpKey, order_id: rz.data.id, name: s.name, description: o.id };
    }
    orders.unshift(o);
    saveData();
    if (cash) alertOwner(o); // the server alerts the owner; the customer sends nothing
    res.json({ id: o.id, total: o.total, rzp: pay });
  });

  app.post('/s/:slug/verify', async (req, res) => {
    const s = shops[req.params.slug], b = req.body;
    const o = orders.find((v) => v.id === b.id && v.slug === req.params.slug);
    const bad = () => res.status(400).json({ error: 'Payment not confirmed.' });
    if (!s || !o || !o.rzpOrderId || !canPay(s)) return bad();
    if (o.status !== 'Awaiting payment') return res.json({ id: o.id });
    const secret = unlock(s.rzpSecretEnc), pid = String(b.razorpay_payment_id || '');
    if (b.razorpay_signature !== sign(o.rzpOrderId + '|' + pid, secret)) return bad();
    const url = '/payments/' + encodeURIComponent(pid);
    let r = await rzp('GET', url, undefined, s.rzpKey, secret);
    if (r.data.status === 'authorized') r = await rzp('POST', url + '/capture', { amount: o.amount, currency: 'INR' }, s.rzpKey, secret);
    if (r.data.status !== 'captured' || r.data.order_id !== o.rzpOrderId || r.data.amount !== o.amount) return bad();
    if (o.status !== 'Awaiting payment') return res.json({ id: o.id }); // never print twice
    o.status = 'Paid'; o.paymentId = pid; saveData();
    printOrder(o).then(saveData);
    alertOwner(o);
    res.json({ id: o.id });
  });

  // The owner's dashboard checks this for cash orders waiting to be accepted
  app.get('/dashboard/:slug/cash-pending', needLogin, (req, res) => {
    res.json(orders.filter((o) => o.slug === req.params.slug && o.status === 'Cash pending')
      .map((o) => ({ id: o.id, customer: o.customer, total: o.total })));
  });

  app.post(['/dashboard/:slug/accept/:id', '/dashboard/:slug/reject/:id'], needLogin, (req, res) => {
    const o = orders.find((v) => v.id === req.params.id && v.slug === req.params.slug);
    if (o && ['Cash pending'].includes(o.status)) {
      o.status = req.path.includes('/accept/') ? 'Paid' : 'Rejected by shop';
      if (o.status === 'Paid') printOrder(o).then(saveData);
      saveData();
    }
    res.redirect('/dashboard/' + req.params.slug + '#orders');
  });

// ---------- Landing page (landing.js) and registration ----------
app.use('/media', express.static(path.join(__dirname, 'public')));
require('./landing')({ app, shops, orders, esc, bg: BG });
app.get('/register', (req, res) => {
  res.send(layout('GigaPrint', `
  <div class="hero">
    <div>
      <h1>Scan. Upload. Pay. Print.</h1>
      <div class="bar"></div>
      <p class="mu">Put one QR code on your shop door. Customers send their files, see the exact price from your rates, and pay online. It prints by itself, and you get a WhatsApp notification.</p>
      <div class="chips"><span class="chip">Your own rates</span><span class="chip">Fits your printer</span><span class="chip">Prints after payment</span></div>
    </div>
    <form class="card" method="POST" action="/register">
      <h2 data-i="regTitle"></h2>
      <label data-i="shopName"></label><input name="name" required>
      <label data-i="email"></label><input name="email" type="email" required>
      <label data-i="waNum"></label><input name="whatsapp" placeholder="919848000000" required>
      <label data-i="location"></label><input name="location" maxlength="100" required>
      <label data-i="printerIp"></label><input ${IP_ATTR}>
      <label data-i="createPw"></label><input name="password" type="password" minlength="6" required>
      ${printerFields(null)}
      ${langField(null)}
      <p class="mu">A one-time registration fee of Rs ${FEE} is paid on the next step.</p>
      <div class="row"><button class="btn pink" data-i="createBtn"></button></div>
      <p>Already registered? <a href="/login">Log in</a></p>
    </form>
  </div>`, 'en'));
});

// ---------- Owner login and logout ----------
app.get('/login/:slug', (req, res) => {
  const s = shops[req.params.slug];
  if (!s) return res.status(404).send(layout('Not found', '<div class="card">Shop not found.</div>', 'en'));
  const first = !s.pwHash; // shops made before logins existed set their password on first visit
  const err = req.query.e ? `<p class="err" data-i="${req.query.e === 'short' ? 'pwShort' : 'wrongPw'}"></p>` : '';
  res.send(layout('Login', `
  <div class="card" style="max-width:440px;margin:30px auto">
    <h2 data-i="${first ? 'createPwTitle' : 'loginTitle'}"></h2>
    <p><strong>${esc(s.name)}</strong></p>
    <form method="POST" action="/login/${req.params.slug}">
      <label data-i="${first ? 'createPw' : 'password'}"></label>
      <input type="password" name="password" minlength="${first ? 6 : 1}" required autofocus>
      ${err}
      <div class="row"><button class="btn pink" data-i="${first ? 'createPwBtn' : 'loginBtn'}"></button></div>
    </form>
    <p><a href="/forgot/${req.params.slug}">Forgot password?</a></p>
  </div>`, s.lang));
});

// Owners who forgot the password ask the admin for a new one
app.get(['/forgot', '/forgot/:slug'], (req, res) => {
  let f = {};
  try { f = JSON.parse(fs.readFileSync(path.join(__dirname, 'site.json'), 'utf8')).founder || {}; } catch (e) { /* no contact details yet */ }
  const contact = [f.phone && `Phone: <a href="tel:${esc(f.phone)}">${esc(f.phone)}</a>`, f.email && `Email: <a href="mailto:${esc(f.email)}">${esc(f.email)}</a>`].filter(Boolean).join('<br>');
  res.send(layout('Forgot password', `<div class="card" style="max-width:440px;margin:30px auto"><h2>Forgot your password?</h2>
    <p>Contact the GigaPrint admin with your shop name and registered email. The admin will give you a new password.</p>
    <p>${contact}</p><a href="/login">Back to log in</a></div>`, 'en'));
});

app.post('/login/:slug', (req, res) => {
  const slug = req.params.slug, s = shops[slug];
  if (!s) return res.sendStatus(404);
  const pw = String(req.body.password || '');
  if (!s.pwHash) {
    if (pw.length < 6) return res.redirect('/login/' + slug + '?e=short');
    setPassword(s, pw); saveData();
    startSession(res, slug);
    return res.redirect('/dashboard/' + slug);
  }
  if (!checkPassword(s, pw)) return res.redirect('/login/' + slug + '?e=bad');
  startSession(res, slug);
  res.redirect('/dashboard/' + slug);
});

app.post('/logout/:slug', (req, res) => {
  const t = parseCookies(req).gp_s;
  if (t) { delete sessions[t]; saveData(); }
  res.setHeader('Set-Cookie', 'gp_s=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.redirect('/login/' + req.params.slug);
});

// ---------- Customer scan page and upload (scan.js) ----------
const scan = require('./scan')({ app, shops, LANGS, esc, parseRange, imageToPdf });

// Customer page checks this to know when the print is done
app.get('/order-status/:id', (req, res) => {
  const o = orders.find((x) => x.id === req.params.id);
  if (!o) return res.sendStatus(404);
  res.json({ status: o.status });
});

// ---------- Monthly totals: use only the saved order records, not the files ----------
const monthKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const monthLabel = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5)) - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
const monthShort = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5)) - 1, 1).toLocaleString('en-IN', { month: 'short' });

function monthSummary(slug, key) {
  const r = { orders: 0, copies: 0, bwPages: 0, colorPages: 0, singlePages: 0, doublePages: 0, bwAmount: 0, colorAmount: 0, total: 0 };
  orders.forEach((o) => {
    if (o.slug !== slug || !o.counted || !o.createdAt || monthKey(o.createdAt) !== key) return;
    const p = o.pages * o.copies;
    r.orders++; r.copies += o.copies; r.total += o.total;
    if (o.mode === 'color') { r.colorPages += p; r.colorAmount += o.total; } else { r.bwPages += p; r.bwAmount += o.total; }
    if (o.sides === 'double') r.doublePages += p; else r.singlePages += p;
  });
  return r;
}

// ---------- Owner dashboard: slides with buttons at the top (login needed) ----------
app.get('/dashboard/:slug', needLogin, async (req, res) => {
  const slug = req.params.slug, s = shops[slug];
  const mine = orders.filter((o) => o.slug === slug && !hidden(o));
  const rows = mine.map((o) => `<tr>
    <td>${o.id}</td><td>${esc(o.customer)}</td><td>${esc(o.file)}</td>
    <td>${o.pages} x ${o.copies}</td><td data-o="${o.mode}+${o.sides}"></td>
    <td>Rs ${o.total.toFixed(2)}</td>
    <td><span class="tag ${o.status === 'Printed' ? 'ok' : /failed|expired/.test(o.status) ? 'no' : ''}" data-o="${STK[o.status] || o.status}">${esc(o.status)}</span></td>
    <td>${/pending|Verify/.test(o.status) ? decideButtons(slug, o) : o.status === 'Printing...' || !o.path ? '' : `<form method="POST" action="/dashboard/${slug}/reprint/${o.id}"><button class="btn" style="padding:6px 12px" data-o="reprint"></button></form>`}</td></tr>`).join('');

  // Income figures
  const now = new Date();
  const curKey = monthKey(now);
  const keys = [...new Set([curKey, ...mine.filter((o) => o.createdAt).map((o) => monthKey(o.createdAt))])].sort().reverse();
  const key = keys.includes(req.query.m) ? req.query.m : curKey;
  const sm = monthSummary(slug, key);
  const smNow = monthSummary(slug, curKey);
  const todayIncome = mine
    .filter((o) => o.counted && o.createdAt && new Date(o.createdAt).toDateString() === now.toDateString())
    .reduce((a, o) => a + o.total, 0);
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthEnd = key === curKey && now.getDate() === lastDay;

  // Bars for the last 6 months
  const last6 = [];
  for (let i = 5; i >= 0; i--) last6.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  const vals = last6.map((k) => monthSummary(slug, k).total);
  const max = Math.max(...vals, 1);
  const bars = last6.map((k, i) => {
    const h = vals[i] ? Math.max(8, Math.round((vals[i] / max) * 130)) : 3;
    return `<div class="bcol"><div class="bval">Rs ${Math.round(vals[i])}</div><div class="bbar ${k === key ? 'sel' : ''}" style="height:${h}px"></div><div class="blab">${monthShort(k)}</div></div>`;
  }).join('');

  const link = `${BASE}/scan/${slug}`;
  const qr = await QRCode.toDataURL(link, { width: 220 });
  const stat = (k, v, cls) => `<div class="card stat"><div class="mu" data-i="${k}"></div><div class="total" style="font-size:${cls || '1.7rem'}">${v}</div></div>`;
  const initial = esc((s.name || '?').trim().charAt(0).toUpperCase());

  res.send(layout('Dashboard', `
  <div class="dhead">
    <div class="pwrap">
      <div class="avatar">${s.ownerPhoto ? `<img src="/dashboard/${slug}/photo?v=${s.ownerPhoto}" alt="Owner">` : initial}</div>
      <button type="button" class="cam" aria-label="Change profile photo" title="Change profile photo" onclick="this.focus();document.getElementById('op').click()">📷</button>
      <form method="POST" action="/dashboard/${slug}/photo" enctype="multipart/form-data">
        <input id="op" name="ownerPhoto" type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="if(this.files[0]){if(this.files[0].size>5242880){alert('Choose a photo under 5 MB.');this.value=''}else this.form.submit()}">
      </form>
    </div>
    <div class="grow"><h1>${esc(s.name)}</h1><div class="mu">${esc(s.email)}</div></div>
    ${req.query.saved ? '<span class="chip saved" data-o="saved"></span>' : ''}
    ${req.query.e === 'photo' ? '<p class="err">Choose a JPG, PNG or WEBP photo under 5 MB.</p>' : ''}
    <span class="tag" id="ps">Checking printer…</span>
    <script>
      (function () {
        var el = document.getElementById('ps');
        function set(cls, text) { el.className = 'tag ' + cls; el.textContent = text; }
        function check() {
          fetch('/dashboard/${slug}/printer-status').then(function (r) { return r.json(); })
            .then(function (d) { if (d.connected) set('ok', '🟢 Printer connected'); else set('no', '🔴 Printer not connected'); })
            .catch(function () { set('', 'Status unknown'); });
        }
        check(); setInterval(check, 15000);
      })();
    </script>
    <form method="POST" action="/logout/${slug}"><button class="btn ghost" data-i="logout"></button></form>
  </div>

  <div id="cashAlert" class="card" role="alert" hidden style="border:3px solid #e91e63;font-weight:700;cursor:pointer"></div>
  <script>
    (function () {
      var box = document.getElementById('cashAlert'), title = document.title;
      function check() {
        fetch('/dashboard/${slug}/cash-pending').then(function (r) { return r.json(); }).then(function (list) {
          box.hidden = !list.length;
          box.textContent = list.map(function (o) { return '💵 Cash order ' + o.id + ' from ' + (o.customer || 'Customer') + ': Rs ' + o.total.toFixed(2); }).join(' | ') + ' (tap to view)';
          document.title = list.length ? '(' + list.length + ') Cash order - ' + title : title;
        }).catch(function () {});
      }
      box.onclick = function () { location.hash = 'orders'; location.reload(); };
      check(); setInterval(check, 5000);
    })();
  </script>

  <div class="tabs" role="tablist">
    <button class="nv" id="pv" type="button" aria-label="Previous">&#8249;</button>
    <button class="tb" role="tab" data-t="orders" data-i="tabOrders" type="button"></button>
    <button class="tb" role="tab" data-t="income" data-i="tabIncome" type="button"></button>
    <button class="tb" role="tab" data-t="rates" data-i="tabRates" type="button"></button>
    <button class="tb" role="tab" data-t="profile" data-i="tabProfile" type="button"></button>
    <button class="nv" id="nx" type="button" aria-label="Next">&#8250;</button>
  </div>

  <div class="panel" id="p-orders">
    <div class="three">
      ${stat('todayIncome', 'Rs ' + todayIncome.toFixed(2))}
      ${stat('monthIncome', 'Rs ' + smNow.total.toFixed(2))}
      ${stat('allOrders', mine.length)}
    </div>
    <div class="card"><h2 data-i="ordersH"></h2><div class="tw"><table>
      <tr><th data-i="thOrder"></th><th data-i="cust"></th><th data-i="thFile"></th><th data-i="thPages"></th><th data-i="type"></th><th data-i="total"></th><th data-i="thStatus"></th><th></th></tr>
      ${rows || '<tr><td colspan="8" class="mu" data-o="noOrders"></td></tr>'}
    </table></div></div>
  </div>

  <div class="panel" id="p-income">
    <div class="card">
      <h2 data-i="monthHead"></h2>
      ${monthEnd ? '<div class="chips" style="margin:0 0 10px"><span class="chip" data-o="endBanner"></span></div>' : ''}
      <label for="mm" data-i="month"></label>
      <select id="mm" onchange="location.href='/dashboard/${slug}?m=' + this.value + '#income'">${keys.map((k) => `<option value="${k}" ${k === key ? 'selected' : ''}>${monthLabel(k)}</option>`).join('')}</select>
      <div class="two" style="margin-top:14px">
        ${stat('sAmount', 'Rs ' + sm.total.toFixed(2), '2.2rem')}
        ${stat('sOrders', sm.orders)}
        ${stat('sPages', sm.bwPages + sm.colorPages)}
        ${stat('sCopies', sm.copies)}
        ${stat('sBw', sm.bwPages + ' (Rs ' + sm.bwAmount.toFixed(2) + ')')}
        ${stat('sColor', sm.colorPages + ' (Rs ' + sm.colorAmount.toFixed(2) + ')')}
        ${stat('sSingle', sm.singlePages)}
        ${stat('sDouble', sm.doublePages)}
      </div>
      <p class="mu" style="margin-top:4px" data-i="keptNote"></p>
    </div>
    <div class="card"><h2 data-i="sixMonths"></h2><div class="bars">${bars}</div></div>
  </div>

  <div class="panel" id="p-rates">
    <form class="card" method="POST" action="/dashboard/${slug}/rates">
      <h2 data-i="myPrinter"></h2>
      ${printerFields(s)}
      <div class="row"><button class="btn pink" data-i="saveBtn"></button></div>
    </form>
  </div>

  <div class="panel" id="p-profile">
    <form class="card" method="POST" action="/dashboard/${slug}/profile" autocomplete="off">
      <input type="text" name="fakeusernameremembered" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;opacity:0;height:0;width:0;border:0;padding:0">
      <input type="password" name="fakepasswordremembered" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;opacity:0;height:0;width:0;border:0;padding:0">
      <h2 data-i="profileHead"></h2>
      <div class="mu">📅 Registered on: ${s.registeredAt ? new Date(s.registeredAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'Not recorded'}</div>
      <label data-i="shopName"></label><input name="name" value="${esc(s.name)}" required>
      <label data-i="email"></label><input name="email" type="email" value="${esc(s.email)}" required>
      <label data-i="waNum"></label><input name="whatsapp" value="${esc(s.whatsapp)}" required>
      <label data-i="location"></label><input name="location" maxlength="100" value="${esc(s.location || '')}" required>
      <label data-i="printerIp"></label><input ${IP_ATTR} value="${esc(s.printerIp || '')}">
      ${req.query.e === 'ip' ? '<p class="err">Enter a valid printer IP address, like 192.168.1.50. An address starting with 169.254 means the printer is not connected to your router yet.</p>' : ''}
      ${langField(s)}
      <label>Your Razorpay Key ID</label><input name="rzpKey" value="${esc(s.rzpKey || '')}" placeholder="rzp_test_..." autocomplete="off">
      ${req.query.e === 'rzp' ? '<p class="err">That is not a Razorpay Key ID. It should look like rzp_test_... or rzp_live_..., copied from your Razorpay dashboard\'s API Keys page &mdash; not a script or embed code.</p>' : ''}
      ${req.query.e === 'env' ? '<p class="err">Server setup is incomplete: add KEY_ENCRYPT_SECRET to the .env file and restart the server.</p>' : ''}
      ${req.query.e === 'nosecret' ? '<p class="err">Enter the Key Secret that belongs to this Key ID.</p>' : ''}
      <label>Your Razorpay Key Secret ${canPay(s) ? '(saved. Leave empty to keep it)' : ''}</label><input name="rzpSecret" type="password" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')">
      <label data-i="newPw"></label><input name="newPw" type="password" minlength="6" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')">
      ${req.query.e === 'short' ? '<p class="err" data-i="pwShort"></p>' : ''}
      <div class="row"><button class="btn pink" data-i="profileSaveBtn"></button></div>
    </form>
    <div class="card" style="text-align:center">
      <h2 data-i="custLink"></h2>
      <img src="${qr}" width="180" alt="QR code">
      <p><a href="${link}">${link}</a></p>
    </div>
  </div>

  <script>
    (function () {
      var TABS = ['orders', 'income', 'rates', 'profile'], cur = 0;
      var $ = function (id) { return document.getElementById(id); };
      function show(i, animate) {
        var prev = cur; cur = i;
        TABS.forEach(function (t, k) {
          var p = $('p-' + t), b = document.querySelector('.tb[data-t="' + t + '"]');
          p.classList.remove('on', 'fwd', 'back');
          b.classList.toggle('act', k === i);
          b.setAttribute('aria-selected', k === i ? 'true' : 'false');
          if (k === i) { p.classList.add('on'); if (animate) p.classList.add(i >= prev ? 'fwd' : 'back'); }
        });
        history.replaceState(null, '', location.pathname + location.search + '#' + TABS[i]);
        window.scrollTo(0, 0);
      }
      document.querySelectorAll('.tb').forEach(function (b) {
        b.onclick = function () { show(TABS.indexOf(b.getAttribute('data-t')), true); };
      });
      $('pv').onclick = function () { if (cur > 0) show(cur - 1, true); };
      $('nx').onclick = function () { if (cur < TABS.length - 1) show(cur + 1, true); };
      document.addEventListener('keydown', function (e) {
        var tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
        if (e.key === 'ArrowRight' && cur < TABS.length - 1) show(cur + 1, true);
        if (e.key === 'ArrowLeft' && cur > 0) show(cur - 1, true);
      });
      var i0 = TABS.indexOf(location.hash.slice(1));
      show(i0 < 0 ? 0 : i0, false);
      // Refresh every 20 seconds so new orders appear, but never while the owner is typing
      setInterval(function () { var a = document.activeElement; if (cur === 0 && (!a || a === document.body)) location.reload(); }, 20000);
    })();
  </script>`, s.lang));
});

app.post('/dashboard/:slug/rates', needLogin, (req, res) => {
  const s = shops[req.params.slug];
  Object.assign(s, readPrinter(req.body, s));
  saveData();
  res.redirect('/dashboard/' + req.params.slug + '?saved=1#rates');
});

// ---------- Shop owner and shop photos ----------
// Kept in photos/, not uploads/, so the old file cleanup never deletes them
fs.mkdirSync('photos', { recursive: true });
const photoUpload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }
}).single('ownerPhoto');

// The first bytes of the file show what it really is
const imageType = (file) => {
  const h = fs.readFileSync(file).subarray(0, 12).toString('hex');
  if (h.startsWith('ffd8ff')) return 'image/jpeg';
  if (h.startsWith('89504e47')) return 'image/png';
  if (h.startsWith('52494646') && h.slice(16) === '57454250') return 'image/webp';
  return '';
};
app.get('/dashboard/:slug/photo', needLogin, (req, res) => {
  const file = path.resolve('photos', req.params.slug + '-owner');
  if (!fs.existsSync(file)) return res.sendStatus(404);
  res.set({ 'Content-Type': imageType(file), 'X-Content-Type-Options': 'nosniff' }).send(fs.readFileSync(file));
});
app.post('/dashboard/:slug/photo', needLogin, (req, res) => photoUpload(req, res, (err) => {
  const back = '/dashboard/' + req.params.slug;
  if (err || !req.file || !imageType(req.file.path)) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    return res.redirect(back + '?e=photo');
  }
  fs.renameSync(req.file.path, path.resolve('photos', req.params.slug + '-owner'));
  shops[req.params.slug].ownerPhoto = Date.now();
  saveData();
  res.redirect(back + '?saved=1');
}));

// ---------- Is the printer on this network? ----------
// Works only when this server is on the same Wi-Fi as the printer
const { execFile } = require('child_process');
const run = (cmd, args) => new Promise((done) => execFile(cmd, args, { timeout: 5000 }, (e, out) => done(String(out || ''))));
const printerOnline = async (ip) => {
  if (!cleanIp(ip)) return false;
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '1000', ip] : ['-c', '1', '-W', '1', ip];
  return /ttl=/i.test(await run('ping', args));
};
app.get('/dashboard/:slug/printer-status', needLogin, async (req, res) => {
  res.json({ connected: await printerOnline(shops[req.params.slug].printerIp) });
});

app.post('/dashboard/:slug/profile', needLogin, (req, res) => {
  const s = shops[req.params.slug];
  const clean = (v, old) => (String(v || '').trim() || old);
  const printerIp = cleanIp(req.body.printerIp);
  if (!printerIp) return res.redirect('/dashboard/' + req.params.slug + '?e=ip#profile');
  if (LANGS[req.body.lang]) s.lang = req.body.lang;
  s.name = clean(req.body.name, s.name);
  s.email = clean(req.body.email, s.email);
  s.whatsapp = clean(req.body.whatsapp, s.whatsapp);
  s.printerIp = printerIp;
  s.location = clean(req.body.location, s.location).slice(0, 100);
  delete s.printerMac; // old field, no longer used
  delete s.printerId; // old field, no longer used
  const key = String(req.body.rzpKey || '').trim(), secret = String(req.body.rzpSecret || '').trim();
  if (!key) { delete s.rzpKey; delete s.rzpSecretEnc; }
  else if (/^rzp_(test|live)_[A-Za-z0-9]+$/.test(key)) {
    // Do not show "Saved" when the secret cannot be stored
    const problem = secret && !process.env.KEY_ENCRYPT_SECRET ? 'env'
      : !secret && (key !== s.rzpKey || !unlock(s.rzpSecretEnc)) ? 'nosecret' : '';
    if (problem) { saveData(); return res.redirect('/dashboard/' + req.params.slug + '?e=' + problem + '#profile'); }
    s.rzpKey = key;
    if (secret) s.rzpSecretEnc = lock(secret);
  } else {
    saveData();
    return res.redirect('/dashboard/' + req.params.slug + '?e=rzp#profile');
  }
  const np = String(req.body.newPw || '');
  if (np) {
    if (np.length < 6) { saveData(); return res.redirect('/dashboard/' + req.params.slug + '?e=short#profile'); }
    setPassword(s, np);
  }
  saveData();
  res.redirect('/dashboard/' + req.params.slug + '?saved=1#profile');
});

app.post('/dashboard/:slug/reprint/:id', needLogin, async (req, res) => {
  const o = orders.find((x) => x.id === req.params.id && x.slug === req.params.slug);
  if (o && o.path && !hidden(o) && o.status !== 'Printing...') { await printOrder(o); saveData(); }
  res.redirect('/dashboard/' + req.params.slug + '#orders');
});

// ---------- Auto-delete only the uploaded files after the timeout (order records and totals are kept) ----------
const MAX_AGE = Number(process.env.FILE_TIMEOUT_MINUTES || 60) * 60000;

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
cleanOldFiles();
setInterval(cleanOldFiles, 5 * 60 * 1000);


app.listen(3000, '0.0.0.0', () => console.log('GigaPrint running at ' + BASE));