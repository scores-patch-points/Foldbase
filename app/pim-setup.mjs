// pim-setup.mjs: add a mail, calendar and contacts account to the helper device from its own keyboard (the other way is from the app: Mail → Accounts,
// which seals the sign-in to this device's key). Run it on the device that will stay on; run it again for each account.
//   node app/pim-setup.mjs --dir ./node
// The service password is typed here (or read from $EODB_MAIL_PASSWORD) and kept only in <dir>/pim.json, readable by you alone.
import readline from 'node:readline';
import { accountFrom, putAccount, providerOf } from './pim.mjs';

const argv = process.argv.slice(2), dir = argv[argv.indexOf('--dir') + 1] || '.';
const ask = (q, hidden) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) { rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; }
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a.trim()); });
});
const address = process.env.EODB_APP_ADDRESS || await ask('Email address: ');
const known = providerOf(address);
if (known) console.log(`${known[1].name}: make a service password at ${known[1].passwordPage}${known[1].needs ? '\n  ' + known[1].needs : ''}`);
const pass = (process.env.EODB_MAIL_PASSWORD || await ask('Service password (not your normal password; typed hidden): ', true)).split(' ').join('');
const spec = { address, pass, label: address };
if (!known) {
  spec.imap = { host: await ask('Incoming (IMAP) server, e.g. imap.example.org: '), port: Number(await ask('  port [993]: ') || 993) };
  spec.smtp = { host: await ask('Outgoing (SMTP) server, e.g. smtp.example.org: '), port: Number(await ask('  port [465, or 587 for STARTTLS]: ') || 465) };
  const dav = await ask('Calendar and contacts address (https://…, empty to skip): '); if (dav) spec.dav = { url: dav };
}
const acct = accountFrom(spec); putAccount(dir, acct);
console.log(`Saved ${acct.address} to ${dir}/pim.json. Mail: ${acct.mail.imap.host} / ${acct.mail.smtp.host}. Calendar and contacts: ${acct.dav ? acct.dav.url : 'not set'}.`);
