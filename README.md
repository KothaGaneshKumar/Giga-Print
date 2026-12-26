# GigaPrint

## Run it
1. Copy your own `.env`, `data.json`, `uploads/` and `photos/` into this folder.
2. `npm install`
3. `npm start`

## Where to edit
| To change | Open |
|---|---|
| Colors and layout | `public/css/main.css`, `public/css/admin.css` |
| Browser behaviour | `public/js/` |
| Page HTML | `src/views/` |
| URLs and what they do | `src/routes/` |
| Printing and printer IP | `src/services/printing.js`, `src/services/printer.js` |
| Payments, WhatsApp, login | `src/services/` |
| Text in each language | `src/i18n/*.json` |
| Printer models | `src/config/printerModels.js` |
| Settings | `src/config/index.js` and `.env` |

## Connect the printer by IP (Windows)
1. Find the IP on the printer's network status page. In your router, reserve that IP so it does not change.
2. Install the maker's driver.
3. Windows Settings > Bluetooth & devices > Printers & scanners > Add device > Add manually >
   "Add a printer using an IP address or hostname". Choose **TCP/IP Device** and type the IP.
   Do not use the automatically found (WSD) entry: it does not record the IP.
4. In the GigaPrint dashboard, open Profile, enter the same IP and save.
5. The dashboard should show "Printer connected". Place a test order.

The computer running GigaPrint must be on the same network as the printer.

## Forgot password emails (Gmail)
1. Turn on 2-Step Verification for the Gmail account that will send the OTPs.
2. Create an app password at https://myaccount.google.com/apppasswords
3. Add to `.env`: `SMTP_USER=yourname@gmail.com` and `SMTP_PASS=the-16-letter-app-password` (no spaces).
4. Restart the server.

Other mail services: also set `SMTP_HOST`, `SMTP_PORT` and `MAIL_FROM`.
