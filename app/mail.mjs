// mail.mjs: dependency-free email — SMTP send + IMAP fetch over TLS, using only node:net / node:tls.
// The server holds the service password; the browser never sees it.
// This is the Tier-2 connector: no app approval needed. The email automation node uses it, and so does serve.mjs's
// /mail/send and /mail/fetch, which call these functions.
import net from 'node:net';
import tls from 'node:tls';
import { Buffer } from 'node:buffer';
import { parseMessage, buildMessage, emailOf } from './mime.mjs';
import { torDial } from './tor.mjs';

// ---- a tiny byte-level reader over a socket (IMAP/SMTP are line protocols; IMAP also has {N} literals) -------
function lineReader(sock) {
  let buf = Buffer.alloc(0);
  const waiters = [];
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); const w = waiters.shift(); if (w) w(); });
  sock.on('error', () => { const w = waiters.shift(); if (w) w(); });
  sock.on('end', () => { const w = waiters.shift(); if (w) w(); });
  const ensure = () => new Promise((r) => waiters.push(r));
  return {
    async readLine() {
      for (;;) {
        const i = buf.indexOf('\r\n');
        if (i >= 0) { const line = buf.slice(0, i).toString('utf8'); buf = buf.slice(i + 2); return line; }
        await ensure();
      }
    },
    async readBytes(n) {
      for (;;) { if (buf.length >= n) { const b = buf.subarray(0, n); buf = buf.subarray(n); return Uint8Array.from(b); } await ensure(); }
    },
    async readLiteral(n) {
      for (;;) { if (buf.length >= n) { const b = buf.slice(0, n); buf = buf.slice(n); return b.toString('utf8'); } await ensure(); }
    },
    write: (s) => sock.write(s),
    end: () => sock.end(),
  };
}

/** close politely, and cut the line if the other side does not */
const closeSoon = (sock) => { try { sock.end(); } catch (e) { /* closed */ } setTimeout(() => sock.destroy(), 1000).unref(); };
function connect(host, port, tlsOpts, plain) {
  const viaTor = torDial(host, port);   // null unless this node sends this connection through Tor (tor.mjs)
  return new Promise((resolve, reject) => {
    if (viaTor) {
      viaTor.then((raw) => {
        if (plain) return resolve(raw);
        const sock = tls.connect({ socket: raw, servername: host, ...tlsOpts });
        sock.once('secureConnect', () => resolve(sock)); sock.on('error', reject);
      }).catch(reject);
      return;
    }
    const mod = plain ? net : tls;
    const sock = plain ? net.connect({ host, port }) : tls.connect({ host, port, servername: host, ...tlsOpts });
    sock.once('connect', () => resolve(sock));
    sock.once('secureConnect', () => resolve(sock));
    sock.on('error', reject);
  });
}

/** base64 without depending on a browser btoa (node has Buffer) */
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

// Where mail goes and comes from is the person's own provider: any server that offers IMAP and SMTP over TLS and accepts a service password.
// The password is held by the machine that runs this, in its own settings file; it is never put in the space, the log or a page.
const quote = (s) => '"' + String(s).replace(/(["\\])/g, '\\$1') + '"';   // regex-ok: IMAP quoted string
const noBreaks = (v) => !/[\r\n]/.test(String(v ?? ''));   // regex-ok: mail protocol framing

/** open an SMTP session: implicit TLS (465), or plain then STARTTLS (587), signed in. Returns { r (reader), cmd, sock }. */
async function smtpSession({ host, port, user, pass, plain, tlsOptions }) {
  const starttls = !plain && Number(port) === 587 || (plain && tlsOptions && tlsOptions.starttls);
  let sock = await connect(host, port, starttls && !plain ? null : tlsOptions, plain || starttls), r = lineReader(sock);
  const greeting = await r.readLine(); if (!greeting || !/^220/.test(greeting)) { closeSoon(sock); throw new Error('SMTP greeting: ' + greeting); }   // regex-ok: SMTP status
  const cmd = async (s, expect = '250') => { r.write(s + '\r\n'); let l = await r.readLine(); while (l && /^\d{3}-/.test(l)) l = await r.readLine(); if (!l || !l.startsWith(expect)) throw new Error('SMTP ' + (s.startsWith('AUTH') || s === b64(user) || s === b64(pass) ? 'sign-in' : s.split(' ')[0]) + ' -> ' + l); return l; };   // regex-ok: SMTP status
  try { await cmd('EHLO foldbase'); } catch (e) { closeSoon(sock); throw e; }
  if (starttls) {
    await cmd('STARTTLS', '220'); sock.removeAllListeners('data');
    const secure = await new Promise((res, rej) => { const t = tls.connect({ socket: sock, servername: host, ...(tlsOptions || {}) }); t.once('secureConnect', () => res(t)); t.once('error', rej); });
    sock = secure; r = lineReader(sock); await cmd('EHLO foldbase');
  }
  try { await cmd('AUTH LOGIN', '334'); await cmd(b64(user), '334'); await cmd(b64(pass), '235'); } catch (e) { closeSoon(sock); throw e; }
  return { r, cmd, sock };
}

/** send one email to one or more people. Returns { accepted, status, messageId }, or throws. `text` goes out as written: an armored encrypted message is just text. */
export async function smtpSend({ host, port = 465, user, pass, from, to, cc = [], subject = '', text, body, inReplyTo, messageId, attachments = [], plain = false, tlsOptions }) {
  const rcpt = [...[].concat(to || []), ...[].concat(cc || [])];
  if (!host || !user || !pass || !rcpt.length) throw new Error('smtpSend needs host, user, pass and someone to send to');
  if (![from, subject, inReplyTo, ...rcpt].every(noBreaks)) throw new Error('an address or subject cannot contain line breaks');
  const addrs = rcpt.map(emailOf); if (addrs.some((a) => !a)) throw new Error('one of the addresses is not an email address');
  const sender = emailOf(from || user) || user;
  const id = messageId || `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}@${(sender.split('@')[1] || 'local')}`;
  const data = buildMessage({ from: from || user, to: [].concat(to || []), cc: [].concat(cc || []), subject, text: text ?? body ?? '', messageId: id, inReplyTo, attachments });
  const { r, cmd, sock } = await smtpSession({ host, port, user, pass, plain, tlsOptions });
  try {
    await cmd('MAIL FROM:<' + sender + '>'); for (const a of addrs) await cmd('RCPT TO:<' + a + '>');
    await cmd('DATA', '354');
    r.write(data.split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n') + '\r\n.\r\n');
    let l = await r.readLine(); while (l && /^\d{3}-/.test(l)) l = await r.readLine();   // regex-ok: SMTP status
    r.write('QUIT\r\n');
    return { accepted: !!l && l.startsWith('250'), status: l || '', messageId: id };
  } finally { closeSoon(sock); }
}
/** can this address and password sign in to the outgoing server? (nothing is sent) */
export async function smtpCheck(o) { const { r, sock } = await smtpSession(o); try { r.write('QUIT\r\n'); } finally { closeSoon(sock); } return true; }
/** can this address and password sign in to the incoming server, and open the inbox? (nothing is read) */
export async function imapCheck({ host, port = 993, user, pass, plain = false, tlsOptions }) {
  const sock = await connect(host, port, tlsOptions, plain), r = lineReader(sock);
  try {
    const greeting = await r.readLine(); if (!greeting || !/^\* (OK|PREAUTH)/.test(greeting)) throw new Error('IMAP greeting: ' + greeting);   // regex-ok: IMAP status
    const run = async (t, s, hide) => { r.write(t + ' ' + s + '\r\n'); for (;;) { const l = await r.readLine(); if (l == null) throw new Error('IMAP closed during ' + hide); if (l.startsWith(t + ' ')) { if (/^[^ ]+ (NO|BAD)\b/.test(l)) throw new Error('IMAP ' + hide + ' -> ' + l.replace(/^[^ ]+ /, '')); return; } } };   // regex-ok: IMAP status
    await run('c1', `LOGIN ${quote(user)} ${quote(pass)}`, 'sign-in'); await run('c2', 'SELECT "INBOX"', 'inbox'); r.write('c3 LOGOUT\r\n'); return true;
  } finally { closeSoon(sock); }
}

/** the messages of a folder that are newer than `sinceUid` (the oldest `limit` of them, so the next look goes on from there; or the last `limit` when none is given), read in full and decoded to words.
 *  -> { uidValidity, messages: [{ uid, messageId, from, to, subject, date, text, attachments, ... }] } */
export async function imapFetch({ host, port = 993, user, pass, folder = 'INBOX', limit = 20, sinceUid = 0, keepFiles = 0, plain = false, tlsOptions }) {
  if (!host || !user || !pass) throw new Error('imapFetch needs host, user and pass');
  if (!noBreaks(folder)) throw new Error('that is not a folder name');
  const sock = await connect(host, port, tlsOptions, plain);
  const r = lineReader(sock);
  try {
    const greeting = await r.readLine(); if (!greeting || !/^\* (OK|PREAUTH)/.test(greeting)) throw new Error('IMAP greeting: ' + greeting);   // regex-ok: IMAP status
    let tag = 0;
    // read one command's whole answer, with {N} literals taken as bytes
    const run = async (s, hide) => {
      const t = 'a' + (++tag); r.write(t + ' ' + s + '\r\n'); const parts = [];
      for (;;) {
        let l = await r.readLine(); if (l == null) throw new Error('IMAP closed during ' + (hide || s.split(' ')[0]));
        const lits = []; let m;
        while ((m = /\{(\d+)\}$/.exec(l))) { lits.push(await r.readBytes(Number(m[1]))); l = await r.readLine(); if (l == null) throw new Error('IMAP closed'); parts.push({ line: l, lits: lits.splice(0) }); }   // regex-ok: IMAP literal
        parts.push({ line: l, lits: [] });
        if (l.startsWith(t + ' ')) { if (/^[^ ]+ (NO|BAD)\b/.test(l)) throw new Error('IMAP ' + (hide || s.split(' ')[0]) + ' -> ' + l.replace(/^[^ ]+ /, '')); return parts; }   // regex-ok: IMAP status
      }
    };
    await run(`LOGIN ${quote(user)} ${quote(pass)}`, 'sign-in');
    const sel = await run(`SELECT ${quote(folder)}`);
    const uidValidity = Number((/\[UIDVALIDITY (\d+)\]/.exec(sel.map((p) => p.line).join('\n')) || [])[1] || 0);   // regex-ok: IMAP status
    const found = await run(sinceUid ? `UID SEARCH UID ${Number(sinceUid) + 1}:*` : 'UID SEARCH ALL');
    let uids = ((found.map((p) => p.line).find((l) => l.startsWith('* SEARCH')) || '').split(' ').slice(2)).map(Number).filter((n) => n > sinceUid);
    // The first look takes the newest. After that the oldest unread come first: the caller's bookmark moves to the highest number it is given, so what a full batch leaves out must lie above it, not below.
    const most = Math.max(1, Number(limit) || 20); uids.sort((a, b) => a - b); uids = sinceUid ? uids.slice(0, most) : uids.slice(-most);
    const messages = [];
    for (const uid of uids) {   // one at a time: a big message cannot hold the others up
      const got = await run(`UID FETCH ${uid} (UID BODY.PEEK[])`);
      const lit = got.flatMap((p) => p.lits)[0]; if (!lit) continue;
      let m; try { m = parseMessage(lit, { keepFiles }); } catch (e) { m = { messageId: '', inReplyTo: '', from: '', to: [], cc: [], subject: '(this message could not be read)', date: '', text: '', attachments: [] }; }   // one bad message must not hold back the ones after it
      messages.push({ uid, ...m });
    }
    r.write('a' + (++tag) + ' LOGOUT\r\n');
    return { uidValidity, messages };
  } finally { r.end(); }
}
