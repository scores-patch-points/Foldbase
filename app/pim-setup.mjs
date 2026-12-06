// pim-setup.mjs: tell the helper device which mail, calendar and contacts to read. Run it on the device that will stay on.
//   node app/pim-setup.mjs --dir ./node
// The app password is typed here (or read from $EODB_APP_PASSWORD) and kept only in <dir>/pim.json, readable by you alone.
import readline from 'node:readline';
import { configFor, saveConfig, loadConfig } from './pim.mjs';

const argv = process.argv.slice(2), dir = argv[argv.indexOf('--dir') + 1] || '.';
const ask = (q, hidden) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) { rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; }
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a.trim()); });
});
const address = process.env.EODB_APP_ADDRESS || await ask('Email address: ');
const pass = process.env.EODB_APP_PASSWORD || await ask('App password (not your normal password; typed hidden): ', true);
const cfg = configFor(address, pass.replace(/\s+/g, ''));   // regex-ok: app passwords are shown in groups with spaces
if (!cfg.mail) {
  const host = await ask('IMAP server (e.g. imap.example.org): '), smtp = await ask('SMTP server (e.g. smtp.example.org): ');
  cfg.mail = { user: address, pass, from: address, imap: { host, port: 993 }, smtp: { host: smtp, port: 465 } };
}
if (!cfg.dav) { const url = await ask('Calendar and contacts address (https://…, empty to skip): '); if (url) cfg.dav = { url, user: address, pass }; }
saveConfig(dir, { ...(loadConfig(dir) || {}), ...cfg });
console.log(`Saved to ${dir}/pim.json. Mail: ${cfg.mail.imap.host} / ${cfg.mail.smtp.host}. Calendar and contacts: ${cfg.dav ? cfg.dav.url : 'not set'}.`);
