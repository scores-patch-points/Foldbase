// gmail-imap.mjs: reading Gmail with a Google app password (the owner, 25 Dec 2026: "make integrating via Google app password dead simple and a default way").
// The same three reads as gmail-read.mjs's reader. The mailbox is opened read-only (EXAMINE), so nothing can be changed, and nothing is marked read.
// The password is kept in this account's sealed settings on this device. The line is sealed in the page (sealed-net.mjs).
import { parseMessage, decodeWords } from './mime.mjs';

export const GMAIL_IMAP = { host: 'imap.gmail.com', port: 993 };
const MOST = 1_500_000, WAIT_MS = 30000;   // typed in, not measured: a message longer than this is shown cut
/** what Google shows as four groups of four letters, without the spaces; '' when it is not one, so an ordinary password never leaves the page */
export const appPassword = (s) => { const p = String(s || '').replace(/\s+/g, ''); return /^[a-z]{16}$/i.test(p) ? p : ''; };   // regex-ok: Google's app password format
export const mailAddress = (s) => { const a = String(s || '').trim(); return /^[^\s@"\\]+@[^\s@"\\]+\.[^\s@"\\]+$/.test(a) ? a : ''; };   // regex-ok: address framing

const latin = new TextDecoder('latin1'), enc = new TextEncoder();
/** `dial(take, over)` -> { send, close } */
export function imapReader({ address, pass, dial, wait = WAIT_MS }) {
  if (!mailAddress(address) || !appPassword(pass)) throw new Error('An address and an app password.');
  let line = null, tag = 0, queue = Promise.resolve();
  const closed = () => Object.assign(new Error('The connection closed. Try again.'), { code: 'closed' });
  async function connect() {
    let buf = new Uint8Array(0), wake = null, over = false;
    const more = () => new Promise((r) => { wake = r; }), stir = () => { const w = wake; wake = null; if (w) w(); };
    const sock = await dial((b) => { const n = new Uint8Array(buf.length + b.length); n.set(buf); n.set(b, buf.length); buf = n; stir(); }, () => { over = true; stir(); });
    const readLine = async () => { for (;;) { for (let i = 1; i < buf.length; i++) if (buf[i] === 10 && buf[i - 1] === 13) { const l = latin.decode(buf.subarray(0, i - 1)); buf = buf.slice(i + 1); return l; } if (over) throw closed(); await more(); } };
    const readBytes = async (n) => { while (buf.length < n) { if (over) throw closed(); await more(); } const b = buf.slice(0, n); buf = buf.slice(n); return b; };
    const run = async (command) => {
      const t = `a${++tag}`, parts = []; sock.send(enc.encode(`${t} ${command}\r\n`));
      for (;;) {
        let text = await readLine(); const bytes = []; let m;
        while ((m = /\{(\d+)\}$/.exec(text))) { bytes.push(await readBytes(Number(m[1]))); text = text.slice(0, m.index) + '\u0000' + await readLine(); }   // regex-ok: IMAP literal
        if (text.startsWith(`${t} `)) { if (text.startsWith(`${t} OK`)) return parts; throw Object.assign(new Error(text.slice(t.length + 1)), { code: 'refused' }); }
        parts.push({ text, bytes });
      }
    };
    const l = { run, close: () => { over = true; stir(); sock.close(); }, dead: () => over };
    try {
      const hello = await readLine(); if (!hello.startsWith('* OK')) throw new Error('Gmail would not answer.');
      try { await run(`LOGIN "${address}" "${appPassword(pass)}"`); }
      catch (e) { if (e.code !== 'refused') throw e; throw Object.assign(new Error('Google did not accept that. Check the address, or make a new app password.'), { code: 'signed-out' }); }
      const box = await run('EXAMINE INBOX'); l.count = Number((box.map((p) => /^\* (\d+) EXISTS/.exec(p.text)).find(Boolean) || [])[1] || 0);   // regex-ok: IMAP status
      return l;
    } catch (e) { l.close(); throw e; }
  }
  // one thing at a time; a line that was cut (the pipe holds one for three minutes) is made again, once
  const ask = (work) => { const go = queue.then(async () => {
    for (let again = false; ; again = true) {
      let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('Gmail did not answer. Try again.'), { code: 'late' })), wait); });
      try { return await Promise.race([(async () => { if (!line || line.dead()) line = await connect(); return work(line); })(), late]); }
      catch (e) { if (e.code !== 'refused') { if (line) line.close(); line = null; } if (e.code !== 'closed' || again) throw e; }
      finally { clearTimeout(timer); }
    }
  }); queue = go.catch(() => {}); return go; };
  const field = (words, name) => { const lines = words.replace(/\r\n[ \t]+/g, ' ').split('\r\n'), at = lines.find((l) => l.toLowerCase().startsWith(`${name}:`)); return at ? decodeWords(at.slice(name.length + 1).trim()) : ''; };   // regex-ok: folded header lines
  return {
    address: () => ask(async () => address),
    async inbox({ page = '', max = 25 } = {}) {
      return ask(async (l) => {
        if (!page) { const box = await l.run('EXAMINE INBOX'); l.count = Number((box.map((p) => /^\* (\d+) EXISTS/.exec(p.text)).find(Boolean) || [])[1] || 0); }   // regex-ok: IMAP status
        const [last, below] = page ? page.split(':').map(Number) : [l.count, Infinity]; if (!last) return { items: [], next: '' };
        const first = Math.max(1, last - max + 1), got = await l.run(`FETCH ${first}:${last} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`);
        const items = got.filter((p) => p.bytes.length).map((p) => {
          const words = new TextDecoder().decode(p.bytes[0]), uid = Number((/\bUID (\d+)/.exec(p.text) || [])[1]), at = new Date((/INTERNALDATE "([^"]+)"/.exec(p.text) || [])[1] || field(words, 'date'));   // regex-ok: IMAP attributes
          return { id: String(uid), from: field(words, 'from'), subject: field(words, 'subject'), date: Number.isNaN(at.getTime()) ? '' : at.toISOString(), snippet: '', unread: !/\\Seen\b/.test(p.text) };   // regex-ok: IMAP flag
        }).filter((m) => Number(m.id) && Number(m.id) < below).sort((a, b) => b.id - a.id);
        return { items, next: first > 1 && items.length ? `${first - 1}:${items.at(-1).id}` : '' };
      });
    },
    message: (id) => ask(async (l) => {
      if (!/^\d+$/.test(String(id))) return null;   // regex-ok: an IMAP number
      const p = (await l.run(`UID FETCH ${id} (BODY.PEEK[]<0.${MOST}>)`)).find((x) => x.bytes.length); return p ? parseMessage(p.bytes[0]) : null;
    }),
    close: () => { if (line) line.close(); line = null; },
  };
}
