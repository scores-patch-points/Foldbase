// gmail-store.mjs: a space's sealed objects as messages in one folder of the person's own Gmail, with a Google app password (the owner, 25 Dec 2026: "use that to store data in the
// Google account any way possible"). See mailstore.mjs for what an object becomes. Messages are APPENDed over IMAP: nothing is sent, and nothing reaches the inbox. Removing one moves it
// to Gmail's trash, which empties itself after 30 days; plain IMAP deletion would only archive it.
//
// A route is written   gmail:<16 hex>   The number is random and says nothing (an address could be guessed from its hash), and it names this space's own folder under FOLDER, so that one mailbox
// can hold many people's spaces and none of them lists, tidies or deletes another's. A route is this DEVICE's (engine.mjs localRoutes): it is never in the log, in a link or in a file, so nobody
// a space is shared with learns of it. The address and app password are in the device's sealed store. What brings another of the person's devices here is a way in, kept in FOLDER (google-login.mjs).
//
// A message that was DELIVERED (it has a Received line) is never believed: only one filed into the folder by a signed-in device is a piece, so nobody can plant one by sending mail.
//
// The line is sealed on this device: by the page, through the pipe (sealed-net.mjs), or by Node itself.
// Google's published limits (support.google.com/a/answer/1071518, /answer/7126229): 15 connections to an account at once, 2,500 MB read and 500 MB written a day over IMAP.
// WHAT IS NOT MEASURED: a real account. Tested against a stand-in (test/mailstore.test.mjs), and against Google's own server as far as refusing a made-up sign-in.
import { mailCarrier, shardMessage, readShard, hex } from './mailstore.mjs';
import { GMAIL_IMAP, appPassword, countOf, imapLine, mailAddress } from './gmail-imap.mjs';

export const FOLDER = 'Foldbase (locked)';
const PAGE = 200, WAIT_MS = 120_000, IDLE_MS = 30_000, FRESH_MS = 180_000, SPARE_KB = 512 * 1024;   // typed in, not measured: a megabyte on a slow phone; hung up after half a quiet minute (Google allows 15 lines to an account, and the person's mail program needs some); looked at every three minutes; and never the last half gigabyte, since a full account stops receiving mail
export const gmailRoute = (id) => /^[0-9a-f]{16}$/.test(String(id || ''));   // regex-ok: a route's number
export const newGmailId = () => hex(crypto.getRandomValues(new Uint8Array(8)));
/** the folder a route's number names */
export const folderOf = (id) => `${FOLDER}/${id}`;
/** one account's one written form: Gmail ignores case, and dots before @gmail.com */
export function sameAddress(address) { const [name, host] = mailAddress(address).toLowerCase().split('@'); if (!host) return ''; return host === 'gmail.com' || host === 'googlemail.com' ? `${name.split('+')[0].replaceAll('.', '')}@gmail.com` : `${name}@${host}`; }

/** the way out: sealed by Node where this is Node, by the page and its pipe elsewhere */
async function dialGoogle(take, over) {
  const { host, port } = GMAIL_IMAP;
  if (typeof document !== 'undefined') return (await import('./sealed-net.mjs')).sealedLine(host, port, take, over);
  const tls = await import('node:tls');
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host, port, servername: host }, () => resolve({ send: (b) => { s.write(b); }, close: () => s.destroy() }));
    s.on('data', (d) => take(new Uint8Array(d))); s.on('error', () => { reject(new Error('Could not connect. Try again.')); over(); }); s.on('close', over);
  });
}

const latin = new TextDecoder('latin1'), enc = new TextEncoder();
const carried = (words) => /^(Received|Delivered-To|Return-Path|X-Received):/im.test(words);   // regex-ok: header names only a delivered message has
export function gmailAdapter({ auth, folder = FOLDER, dial = dialGoogle, wait = WAIT_MS, idle = IDLE_MS, page = PAGE }) {
  let line = null, held = '', refused = '', trashBox = null;
  const signedOut = (words) => Object.assign(new Error(words), { code: 'signed-out' });
  const select = async (l, name = folder) => { const box = await l.run(`SELECT "${name}"`); l.count = countOf(box); l.born = (box.map((p) => /UIDVALIDITY (\d+)/.exec(p.text)).find(Boolean) || [])[1] || '0'; };   // regex-ok: IMAP status
  // a folder that is not there is empty: it is made by the first thing filed, never by looking
  const look = async (l) => { try { await select(l); l.none = false; } catch (e) { if (e.code !== 'refused') throw e; l.none = true; l.count = 0; l.born = '0'; } };
  const opened = async (l) => { l.spare = null; await look(l); };
  const make = async (l) => { for (const name of [...new Set([FOLDER, folder])]) try { await l.run(`CREATE "${name}"`); } catch (e) { if (e.code !== 'refused') throw e; /* it is there */ } await select(l); l.none = false; };
  const roomy = async (l) => {   // asked once on each line
    if (l.spare === null) { l.spare = Infinity; try { const q = (await l.run('GETQUOTAROOT INBOX')).map((p) => /STORAGE (\d+) (\d+)/i.exec(p.text)).find(Boolean); if (q) l.spare = Number(q[2]) - Number(q[1]); } catch (e) { if (e.code !== 'refused') throw e; } }   // regex-ok: IMAP quota line
    if (l.spare < SPARE_KB) throw full();
  };
  const full = () => Object.assign(new Error('Your Google storage is nearly full, so nothing more is kept there.'), { code: 'full', status: 507 });
  /* signed in with Google (`oauth`) instead of an app password: in a browser the page's short-lived token does for the password; in the desktop app, which hands the
     page no token, the app itself does the four calls below (globalThis.EODB_GOOGLE_HOST) */
  const hosted = async (op, more) => {
    const a = await auth(); if (!a || !a.oauth || !globalThis.EODB_GOOGLE_HOST) return null;
    return { value: await globalThis.EODB_GOOGLE_HOST({ op, folder, address: a.address, ...more }) };
  };
  const ask = async (work) => {
    let a = await auth();
    if (a && a.oauth) { const t = globalThis.EODB_GOOGLE_TOKEN; a = t ? { address: a.address, token: () => t(a.address) } : null; }
    if (!a || !mailAddress(a.address) || !(a.token || appPassword(a.pass))) throw signedOut('Sign in to Google on this device.');
    const mine = `${sameAddress(a.address)}|${a.token ? await a.token() : appPassword(a.pass)}`;
    if (mine === refused) throw signedOut('Google did not accept that sign-in. Make a new app password.');   // asked once: a refused password tried every minute gets an account locked
    if (!line || held !== mine) { line?.close(); held = mine; trashBox = null; line = imapLine({ address: mailAddress(a.address), pass: a.pass, token: a.token, dial, wait, idle, opened, again: 2 }); }
    try { return await line.ask(work); } catch (e) { if (e.code === 'signed-out') refused = mine; if (/OVERQUOTA/i.test(e.message)) throw full(); throw e; }   // regex-ok: IMAP response code
  };
  const uidOf = (l, id) => { const [born, uid] = String(id).split('.'); return born === l.born && /^\d+$/.test(uid || '') ? uid : null; };   // regex-ok: an IMAP number. A folder made again numbers from the start: an old id means nothing in it
  const theirs = (p) => carried(latin.decode(p.bytes[0] || new Uint8Array())) ? null : latin.decode(p.bytes[0] || new Uint8Array()).replace(/\r\n[ \t]+/g, ' ').split('\r\n').map((h) => /^X-Foldbase: 1 (\S+) (\d+\/\d+) /i.exec(h)).find(Boolean);   // regex-ok: our own header line
  return {
    shard: 1024 * 1024,   // a slow phone sends one again after a cut, so not much larger
    async account() { const a = await auth(); if (!a) throw signedOut('Sign in to Google on this device.'); return hex(await crypto.subtle.digest('SHA-256', enc.encode(`foldbase-gmail|${sameAddress(a.address)}`))); },
    insert: async (shard) => { const h = await hosted('insert', { shard }); if (h) return h.value; const raw = enc.encode(shardMessage(shard)); return ask(async (l) => {
      await roomy(l); if (l.none) await make(l);
      const done = await l.run(`APPEND "${folder}" (\\Seen)`, raw), at = /\[APPENDUID (\d+) (\d+)\]/.exec(done.said || '');   // regex-ok: IMAP response code
      if (at) return `${at[1]}.${at[2]}`;
      const found = await l.run(`UID SEARCH HEADER X-FOLDBASE "${shard.name} ${shard.index}/${shard.count}"`), uids = (found.map((p) => /^\* SEARCH([ \d]*)/.exec(p.text)).find(Boolean) || ['', ''])[1].trim().split(' ').map(Number).filter(Boolean);   // regex-ok: IMAP status
      if (!uids.length) throw new Error('Gmail did not file the message.'); return `${l.born}.${Math.max(...uids)}`;
    }); },
    page: async (token) => (await hosted('page', { token }))?.value ?? ask(async (l) => {
      let last = Number(token || 0);
      if (!token) { await look(l); last = l.count; }   // asked again, so that what other devices filed since is counted
      if (!last) return { items: [], next: '' };
      const first = Math.max(1, last - page + 1), got = await l.run(`FETCH ${first}:${last} (UID BODY.PEEK[HEADER.FIELDS (X-FOLDBASE RECEIVED DELIVERED-TO RETURN-PATH X-RECEIVED)])`);
      const items = got.filter((p) => p.bytes.length).map((p) => [Number((/\bUID (\d+)/.exec(p.text) || [])[1]), theirs(p)]).filter(([uid, m]) => uid && m).sort((a, b) => b[0] - a[0]).map(([uid, m]) => ({ id: `${l.born}.${uid}`, text: `fb:${m[1]} ${m[2]}` }));   // regex-ok: IMAP attribute
      return { items, next: first > 1 ? String(first - 1) : '' };
    }),
    read: async (id) => { const h = await hosted('read', { id }); if (h) return h.value; return ask(async (l) => { const uid = uidOf(l, id); if (!uid) return null; const p = (await l.run(`UID FETCH ${uid} (BODY.PEEK[])`)).find((x) => x.bytes.length); if (!p) return null; const raw = latin.decode(p.bytes[0]); return carried(raw.slice(0, raw.indexOf('\r\n\r\n') + 2)) ? null : readShard(raw); }); },
    /** to Gmail's trash; `forever`: and out of it at once (a way in that must stop working) */
    trash: async (id, { forever = false } = {}) => (await hosted('trash', { id, forever }))?.value ?? ask(async (l) => {
      const uid = uidOf(l, id); if (!uid) return;
      if (trashBox === null) { const boxes = await l.run('LIST "" "*"'); trashBox = (boxes.map((p) => /^\* LIST \([^)]*\\Trash[^)]*\) (?:"[^"]*"|NIL) "?((?:[^"\\]|\\.)+)"?$/i.exec(p.text)).find(Boolean) || [])[1] || ''; }   // regex-ok: IMAP LIST line; the trash has a different name in every language
      if (!trashBox) throw new Error('Gmail does not show its trash. In Gmail\u2019s settings, under Labels, let IMAP show the trash.');
      const moved = await l.run(`UID MOVE ${uid} "${trashBox}"`);
      if (!forever) return;
      const at = [moved.said, ...moved.map((p) => p.text)].map((t) => /\[COPYUID \d+ \d+ (\d+)\]/.exec(t || '')).find(Boolean);   // regex-ok: IMAP response code
      if (!at) throw new Error('Google keeps the old one in its trash for 30 days.');
      try { await l.run(`SELECT "${trashBox}"`); await l.run(`UID STORE ${at[1]} +FLAGS.SILENT (\\Deleted)`); await l.run(`UID EXPUNGE ${at[1]}`); } finally { await look(l); }
    }),
    close: () => line?.close(),
  };
}
/** Gmail as a route for a space. auth() -> { address, pass }, or null when this device is not signed in */
export function gmailCarrier({ auth, folder, dial, wait, idle, page, shard, fresh = FRESH_MS, concurrency = 2, cacheBytes } = {}) {
  const a = gmailAdapter({ auth, folder, dial, wait, idle, page });
  return { ...mailCarrier(a, { ...(shard ? { shard } : {}), fresh, concurrency, cacheBytes }), close: a.close };
}
