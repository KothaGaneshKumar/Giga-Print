// Sends the password reset code by email. Settings are in .env
const nodemailer = require('nodemailer');

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, OTP_DEBUG } = process.env;
const port = Number(SMTP_PORT || 465);
const mailer = SMTP_USER || SMTP_HOST
  ? nodemailer.createTransport({
      host: SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    })
  : null;

async function sendOtp(to, code) {
  if (OTP_DEBUG === '1') console.log('TEST ONLY - OTP for', to, 'is', code);
  if (!mailer) return console.log('OTP email not sent: SMTP_USER and SMTP_PASS are not set in .env');
  try {
    await mailer.sendMail({
      from: MAIL_FROM || SMTP_USER,
      to,
      subject: 'Your GigaPrint password reset OTP',
      text: `Your OTP is ${code}. It works for 10 minutes. Do not share it.\nIf you did not ask for this, ignore this email.`,
    });
  } catch (e) { console.log('Email error:', e.message); }
}

module.exports = { sendOtp };
