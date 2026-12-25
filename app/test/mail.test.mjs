// Mail over IMAP and SMTP, against small fake servers on this machine (nothing leaves it): what is sent arrives intact, what is read is decoded
// to words, an address cannot smuggle a line into the protocol, and the password is never shown in an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { smtpSend, imapFetch } from '../mail.mjs';
import { parseMessage } from '../mime.mjs';

const listen = (handler) => new Promise((res) => { const s = net.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); });
const lines = (sock, onLine) => { let b = ''; sock.on('data', (d) => { b += d.toString('latin1'); let i; while ((i = b.indexOf('\r\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 2); onLine(l); } }); return { raw(fn) { const old = b; b = ''; sock.removeAllListeners('data'); fn(old); } }; };

function fakeSmtp(box, { reject } = {}) {
  return listen((sock) => {
    sock.write('220 fake\r\n'); let step = 'cmd', data = [], user = '', pass = '', from = '', to = [];
    lines(sock, (l) => {
      if (step === 'data') { if (l === '.') { step = 'cmd'; box.push({ user, pass, from, to, data: data.join('\r\n') }); data = []; sock.write('250 queued\r\n'); } else data.push(l.startsWith('..') ? l.slice(1) : l); return; }
      if (step === 'user') { user = Buffer.from(l, 'base64').toString(); step = 'pass'; return sock.write('334 UGFzc3dvcmQ6\r\n'); }
      if (step === 'pass') { pass = Buffer.from(l, 'base64').toString(); step = 'cmd'; return sock.write(reject ? '535 bad credentials\r\n' : '235 ok\r\n'); }
      if (l.startsWith('EHLO')) return sock.write('250-fake\r\n250 AUTH LOGIN\r\n');
      if (l === 'AUTH LOGIN') { step = 'user'; return sock.write('334 VXNlcm5hbWU6\r\n'); }
      if (l.startsWith('MAIL FROM:')) { from = l.slice(10); return sock.write('250 ok\r\n'); }
      if (l.startsWith('RCPT TO:')) { to.push(l.slice(8)); return sock.write('250 ok\r\n'); }
      if (l === 'DATA') { step = 'data'; return sock.write('354 go\r\n'); }
      if (l === 'QUIT') return sock.end('221 bye\r\n');
      sock.write('500 what\r\n');
    });
  });
}
const rfc = (id, subject, body) => `From: Ada <ada@example.org>\r\nTo: me@example.org\r\nSubject: ${subject}\r\nDate: Tue, 01 Dec 2026 10:00:0${id} +0000\r\nMessage-ID: <m${id}@example.org>\r\n\r\n${body}`;
function fakeImap(messages, { validity = 77, badLogin = false } = {}) {
  return listen((sock) => {
    sock.write('* OK fake imap\r\n');
    lines(sock, (l) => {
      const [tag, cmd, ...rest] = l.split(' ');
      if (cmd === 'LOGIN') return sock.write(badLogin ? `${tag} NO [AUTHENTICATIONFAILED] invalid\r\n` : `${tag} OK logged in\r\n`);
      if (cmd === 'SELECT') return sock.write(`* 3 EXISTS\r\n* OK [UIDVALIDITY ${validity}] ok\r\n${tag} OK selected\r\n`);
      if (cmd === 'UID' && rest[0] === 'SEARCH') { const from = rest[1] === 'UID' ? Number(rest[2].split(':')[0]) : 1; return sock.write(`* SEARCH ${messages.map((m) => m.uid).filter((u) => u >= from).join(' ')}\r\n${tag} OK done\r\n`); }
      if (cmd === 'UID' && rest[0] === 'FETCH') { const m = messages.find((x) => x.uid === Number(rest[1])); const b = Buffer.from(m.raw, 'latin1'); return sock.write(Buffer.concat([Buffer.from(`* 1 FETCH (UID ${m.uid} BODY[] {${b.length}}\r\n`), b, Buffer.from(`)\r\n${tag} OK fetched\r\n`)])); }
      if (cmd === 'LOGOUT') return sock.end(`* BYE\r\n${tag} OK\r\n`);
      sock.write(`${tag} BAD ?\r\n`);
    });
  });
}
const at = (s) => ({ host: '127.0.0.1', port: s.address().port, plain: true });

test('1. a message is sent to everyone named, with their words intact, and the dot-stuffing and line breaks cannot be abused', async () => {
  const box = []; const s = await fakeSmtp(box);
  const r = await smtpSend({ ...at(s), user: 'me@example.org', pass: 'app pass word', from: 'Me <me@example.org>', to: ['A <a@x.org>', 'b@y.org'], cc: ['c@z.org'], subject: 'Café', text: 'héllo\n.\nQUIT\n..two dots' });
  assert.equal(r.accepted, true); assert.equal(box.length, 1);
  assert.deepEqual(box[0].to, ['<a@x.org>', '<b@y.org>', '<c@z.org>']); assert.equal(box[0].pass, 'app pass word');
  const got = parseMessage(box[0].data);
  assert.equal(got.subject, 'Café'); assert.equal(got.text, 'héllo\n.\nQUIT\n..two dots'); assert.equal(got.messageId, r.messageId);
  await assert.rejects(smtpSend({ ...at(s), user: 'u', pass: 'p', from: 'me@x.org', to: 'a@x.org\r\nRCPT TO:<evil@x.org>', subject: 's', text: 't' }), /line breaks/);
  await assert.rejects(smtpSend({ ...at(s), user: 'u', pass: 'p', from: 'me@x.org', to: 'a@x.org', subject: 's\r\nBcc: evil@x.org', text: 't' }), /line breaks/);
  assert.equal(box.length, 1, 'neither attempt reached the server as a message'); s.close();
});

test('2. a refused password says so without printing it', async () => {
  const s = await fakeSmtp([], { reject: true });
  await assert.rejects(smtpSend({ ...at(s), user: 'u', pass: 'SECRET-SERVICE-PASSWORD', from: 'u@x.org', to: 'a@x.org', text: 't' }), (e) => /sign-in/.test(e.message) && !e.message.includes('SECRET'));
  s.close();
  const i = await fakeImap([], { badLogin: true });
  await assert.rejects(imapFetch({ ...at(i), user: 'u', pass: 'SECRET-SERVICE-PASSWORD' }), (e) => /sign-in/.test(e.message) && !e.message.includes('SECRET')); i.close();
});

test('3. new mail is read in full, decoded, and only what is newer than the last one seen is fetched', async () => {
  const msgs = [{ uid: 5, raw: rfc(1, '=?utf-8?B?Q2Fmw6k=?=', 'one') }, { uid: 6, raw: rfc(2, 'two', 'Content-Type: text/html\r\n\r\n<p>second &amp; <b>last</b></p>'.replace(/^/, '')) }, { uid: 9, raw: rfc(3, 'three', 'third') }];
  msgs[1].raw = `From: B <b@example.org>\r\nSubject: two\r\nContent-Type: text/html; charset=utf-8\r\nMessage-ID: <m2@example.org>\r\n\r\n<p>second &amp; <b>last</b></p><script>alert(1)</script>`;
  const s = await fakeImap(msgs);
  const all = await imapFetch({ ...at(s), user: 'u', pass: 'p' });
  assert.equal(all.uidValidity, 77); assert.deepEqual(all.messages.map((m) => m.uid), [5, 6, 9]);
  assert.equal(all.messages[0].subject, 'Café'); assert.equal(all.messages[1].text, 'second & last', 'a page becomes its words; its script is gone');
  assert.equal(all.messages[2].messageId, 'm3@example.org');
  const newer = await imapFetch({ ...at(s), user: 'u', pass: 'p', sinceUid: 6 }); assert.deepEqual(newer.messages.map((m) => m.uid), [9]);
  const none = await imapFetch({ ...at(s), user: 'u', pass: 'p', sinceUid: 9 }); assert.deepEqual(none.messages, []);
  s.close();
});

test('4. a file goes out attached and comes back with the same bytes; one too large to keep is listed but not kept', async () => {
  const box = []; const s = await fakeSmtp(box); const bytes = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) % 256);
  await smtpSend({ ...at(s), user: 'u', pass: 'p', from: 'me@x.org', to: 'a@x.org', subject: 'with file', text: 'see attached', attachments: [{ name: 'données "x".bin', type: 'application/octet-stream', bytes }] });
  const kept = parseMessage(box[0].data, { keepFiles: 10000 }); assert.equal(kept.text, 'see attached'); assert.equal(kept.attachments.length, 1);
  assert.equal(kept.attachments[0].name, 'données _x_.bin'); assert.deepEqual([...kept.attachments[0].data], [...bytes]);
  const big = parseMessage(box[0].data, { keepFiles: 100 }); assert.equal(big.attachments[0].size, 3000); assert.equal(big.attachments[0].data, undefined);
  assert.equal(parseMessage(box[0].data).attachments[0].data, undefined, 'bytes are only decoded when asked for'); s.close();
});

test('after a long gap, more new mail than one look takes is all read, look by look', async () => {
  const s = await fakeImap(Array.from({ length: 23 }, (_, i) => ({ uid: 101 + i, raw: rfc(1, `n${i}`, 'x') })));
  const first = await imapFetch({ ...at(s), user: 'u', pass: 'p', limit: 10 });
  assert.deepEqual(first.messages.map((m) => m.uid), Array.from({ length: 10 }, (_, i) => 114 + i), 'control: the very first look takes the newest');
  const got = []; let mark = 100;
  for (let i = 0; i < 4; i++) { const r = await imapFetch({ ...at(s), user: 'u', pass: 'p', limit: 10, sinceUid: mark }); got.push(...r.messages.map((m) => m.uid)); mark = Math.max(mark, ...r.messages.map((m) => m.uid)); }
  assert.deepEqual(got, Array.from({ length: 23 }, (_, i) => 101 + i));
  s.close();
});
