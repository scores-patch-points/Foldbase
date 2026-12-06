// pim.mjs: mail, calendar and contacts for a space, done by a device the person owns and leaves on. That device keeps the app password in its own
// settings file (mode 0600), reads the person's provider over IMAP and CalDAV/CardDAV, writes what it finds into the space as entries, and carries
// out the requests the space holds (send this message, add this event, add this contact), writing back when each is done. Pages and the extension
// never see the password, and no server of ours is in the path.
//
//   node app/pim-setup.mjs --dir ./node           # asks for the address and app password once
//   node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:…" --pim
import fs from 'node:fs';
import path from 'node:path';
import { sha } from './engine.mjs';
import { emailOf } from './mime.mjs';
import { imapFetch as realImap, smtpSend as realSmtp } from './mail.mjs';
import { dav as realDav } from './dav.mjs';

const te = new TextEncoder();
export const idOf = (prefix, s) => prefix + sha(te.encode(String(s))).slice(0, 14);
// providers that publish their server addresses; anything else is entered by hand
export const PROVIDERS = {
  'gmail.com': { imap: ['imap.gmail.com', 993], smtp: ['smtp.gmail.com', 465] }, 'googlemail.com': { imap: ['imap.gmail.com', 993], smtp: ['smtp.gmail.com', 465] },
  'icloud.com': { imap: ['imap.mail.me.com', 993], smtp: ['smtp.mail.me.com', 587], dav: 'https://caldav.icloud.com/' }, 'me.com': { imap: ['imap.mail.me.com', 993], smtp: ['smtp.mail.me.com', 587], dav: 'https://caldav.icloud.com/' },
  'fastmail.com': { imap: ['imap.fastmail.com', 993], smtp: ['smtp.fastmail.com', 465], dav: 'https://caldav.fastmail.com/' }, 'yahoo.com': { imap: ['imap.mail.yahoo.com', 993], smtp: ['smtp.mail.yahoo.com', 465], dav: 'https://caldav.calendar.yahoo.com/' },
  'outlook.com': { imap: ['outlook.office365.com', 993], smtp: ['smtp-mail.outlook.com', 587] },
};
export function configFor(address, pass) {
  const p = PROVIDERS[String(address).split('@')[1]?.toLowerCase()] || {};
  return { mail: p.imap ? { user: address, pass, from: address, imap: { host: p.imap[0], port: p.imap[1] }, smtp: { host: p.smtp[0], port: p.smtp[1] } } : null, dav: p.dav ? { url: p.dav, user: address, pass } : null };
}
const file = (dir) => path.join(dir, 'pim.json'), stateFile = (dir) => path.join(dir, 'pim-state.json');
export function saveConfig(dir, cfg) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(dir), JSON.stringify(cfg, null, 2), { mode: 0o600 }); fs.chmodSync(file(dir), 0o600); }
export const loadConfig = (dir) => { try { return JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch (e) { return null; } };
const loadState = (dir) => { try { return JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')); } catch (e) { return {}; } };
const saveState = (dir, s) => fs.writeFileSync(stateFile(dir), JSON.stringify(s));

const view = (space) => space.view();
const latest = (space, op) => { const m = new Map(); for (const e of view(space)) if (e.op === op && e.body && e.body.id) m.set(e.body.id, e); return m; };
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));   // entries come back with their keys in another order
const errText = (e, cfg) => { let t = String((e && e.message) || e); for (const s of [cfg && cfg.mail && cfg.mail.pass, cfg && cfg.dav && cfg.dav.pass]) if (s) t = t.split(s).join('…'); return t.slice(0, 300); };

/** a request is ours to carry out when nothing says it is done and, once other helpers have had a moment to say the same, ours is the first claim
 *  (the smallest entry id: the same answer on every device that has seen them all). Two helpers that cannot reach each other at all can still both
 *  act; run one helper unless the devices share a route. */
export const CLAIM_WAIT_MS = 3000;   // typed gap: how long a helper lets others' claims arrive before acting
async function claim(space, id, wait) {
  const done = () => view(space).some((e) => e.op === 'pim-done+' && e.body.of === id);
  if (done()) return false;
  const mine = space.append('pim-claim+', { of: id, by: space.writer });
  try { await space.syncOnce(); } catch (e) { /* offline: the claim stands locally */ }
  await new Promise((r) => setTimeout(r, wait));
  try { await space.syncOnce(); } catch (e) { /* as above */ }
  if (done()) return false;
  const claims = view(space).filter((e) => e.op === 'pim-claim+' && e.body.of === id).map((e) => e.id).sort();
  return claims[0] === mine.id;
}

/** what is in the person's inbox that the space does not have yet */
export const ATT_MAX = 4 * 1024 * 1024, ATT_TOTAL = 12 * 1024 * 1024;   // typed gap: what one attachment, and one message, may weigh to be kept (relays take objects of limited size)
const typeOk = (t) => String(t || 'application/octet-stream').toLowerCase().slice(0, 100);
/** what a rule says to do with a new message (rules are about a sender: an address or @domain; nothing is read in the words) */
export function ruleFor(rules, from) {
  const a = String(from || '').toLowerCase(), dom = a.includes('@') ? a.slice(a.lastIndexOf('@')) : '';
  return rules.filter((r) => r.from && (r.from.toLowerCase() === a || r.from.toLowerCase() === dom));
}
function applyRules(space, rules, msgs) {
  for (const m of msgs) for (const r of ruleFor(rules, emailOf(m.from))) {
    if (r.do === 'archive') space.append('mail-st+', { of: m.id, s: 'archived' });
    else if (r.do === 'table' && r.table && r.fields) {
      const v = {}; const put = (k, x) => { if (r.fields[k]) v[r.fields[k]] = x; };
      put('from', m.from); put('subject', m.subj); put('date', m.date); put('text', String(m.text || '').replace(/\s+/g, ' ').slice(0, 500));   // regex-ok: tidy whitespace
      space.append('rows+', { tb: r.table, rows: [{ id: idOf('r', `${r.id}\u0000${m.id}`), v }], src: { name: 'mail rule' } });
    }
  }
}
export async function pullMail(space, cfg, state, deps) {
  if (!cfg.mail) return 0;
  const have = latest(space, 'mail+'), got = await deps.imapFetch({ host: cfg.mail.imap.host, port: cfg.mail.imap.port, user: cfg.mail.user, pass: cfg.mail.pass, folder: 'INBOX', limit: 50, sinceUid: state.uidValidity && state.uid ? state.uid : 0, keepFiles: ATT_MAX });
  let n = 0, top = state.uidValidity === got.uidValidity ? state.uid || 0 : 0; const fresh = [];
  for (const m of got.messages) {
    const id = idOf('m', m.messageId || `${got.uidValidity}:${m.uid}`); top = Math.max(top, m.uid);
    if (have.has(id)) continue;
    let budget = ATT_TOTAL;
    const att = (m.attachments || []).map((a) => {
      const o = { name: a.name, type: typeOk(a.type), size: a.size };
      if (a.data && a.data.length <= budget && space.blobs) { budget -= a.data.length; o.hash = sha(a.data); space.blobs.put(o.hash, a.data, o.type); }
      return o;
    });
    const body = { id, box: 'in', uid: m.uid, mid: m.messageId, re: m.inReplyTo, from: m.from, to: m.to, cc: m.cc, subj: m.subject, date: m.date, text: m.text, att };
    space.append('mail+', body); fresh.push(body); n++;
  }
  applyRules(space, view(space).filter((e) => e.op === 'rule+').map((e) => e.body), fresh);
  state.uid = top; state.uidValidity = got.uidValidity; return n;
}
export async function sendMail(space, cfg, deps, wait = CLAIM_WAIT_MS) {
  if (!cfg.mail) return { sent: 0, failed: 0 }; let sent = 0, failed = 0;
  for (const e of view(space).filter((x) => x.op === 'mail-out+')) {
    const b = e.body, files = (b.att || []).map((a) => ({ name: a.name, type: a.type, blob: space.blobs && space.blobs.get(a.hash) }));
    if (files.some((a) => !a.blob)) continue;   // a file that has not reached this device yet: the next pass
    if (!(await claim(space, b.id, wait))) continue;
    try {
      const r = await deps.smtpSend({ attachments: files.map((a) => ({ name: a.name, type: a.type, bytes: a.blob.bytes })), host: cfg.mail.smtp.host, port: cfg.mail.smtp.port, user: cfg.mail.user, pass: cfg.mail.pass, from: cfg.mail.from || cfg.mail.user, to: b.to, cc: b.cc || [], subject: b.subj, text: b.text, inReplyTo: b.re });
      if (!r.accepted) throw new Error(r.status || 'the server did not accept it');
      space.append('pim-done+', { of: b.id, ok: true, mid: r.messageId });
      space.append('mail+', { id: idOf('m', r.messageId), box: 'sent', mid: r.messageId, re: b.re, from: cfg.mail.from || cfg.mail.user, to: b.to, cc: b.cc || [], subj: b.subj, date: new Date().toISOString(), text: b.text, att: [], enc: b.enc || '' }); sent++;
    } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, cfg) }); failed++; }
  }
  return { sent, failed };
}
export async function syncDav(space, cfg, deps, wait = CLAIM_WAIT_MS) {
  if (!cfg.dav) return { events: 0, contacts: 0 };
  const server = deps.dav({ url: cfg.dav.url, user: cfg.dav.user, pass: cfg.dav.pass, allowInsecure: !!cfg.dav.allowInsecure }), got = await server.pull();
  const haveE = latest(space, 'cal+'), haveC = latest(space, 'ct+'); let events = 0, contacts = 0;
  for (const ev of got.events) { const id = idOf('e', `${ev.calendar}\u0000${ev.uid}`), body = { id, uid: ev.uid, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, place: ev.place, notes: ev.notes, repeats: ev.repeats, cancelled: ev.cancelled, cal: ev.calendar }; if (!haveE.has(id) || !same(haveE.get(id).body, body)) { space.append('cal+', body); events++; } }
  for (const c of got.contacts) { const id = idOf('c', `${c.book}\u0000${c.uid || c.name}`), body = { id, uid: c.uid, name: c.name, emails: c.emails, phones: c.phones, org: c.org, notes: c.notes, book: c.book }; if (!haveC.has(id) || !same(haveC.get(id).body, body)) { space.append('ct+', body); contacts++; } }
  const calHref = (name) => (got.calendars.find((c) => c.name === name) || got.calendars[0] || {}).href, bookHref = (name) => (got.books.find((b) => b.name === name) || got.books[0] || {}).href;
  for (const e of view(space).filter((x) => x.op === 'cal-out+')) { const b = e.body; if (!(await claim(space, b.id, wait))) continue;
    try { await server.addEvent(calHref(b.cal), { uid: b.id, title: b.title, start: b.start, end: b.end, allDay: b.allDay, place: b.place, notes: b.notes }); space.append('pim-done+', { of: b.id, ok: true }); } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, cfg) }); } }
  for (const e of view(space).filter((x) => x.op === 'ct-out+')) { const b = e.body; if (!(await claim(space, b.id, wait))) continue;
    try { await server.addContact(bookHref(b.book), { uid: b.id, name: b.name, emails: b.emails || [], phones: b.phones || [], org: b.org, notes: b.notes }); space.append('pim-done+', { of: b.id, ok: true }); } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, cfg) }); } }
  return { events, contacts };
}
/** one pass: pull the space's newest requests, carry them out, read the provider, publish. Each part fails alone. */
export async function pimPass(space, dir, deps = {}) {
  const d = { imapFetch: realImap, smtpSend: realSmtp, dav: realDav, ...deps }, cfg = loadConfig(dir); if (!cfg) return { error: 'not set up: run pim-setup.mjs' };
  const out = {}, state = loadState(dir);
  try { await space.syncOnce(); } catch (e) { /* offline: act on what is here */ }
  for (const [k, run] of [['sent', () => sendMail(space, cfg, d, d.claimWaitMs)], ['mail', () => pullMail(space, cfg, state, d)], ['dav', () => syncDav(space, cfg, d, d.claimWaitMs)]]) { try { out[k] = await run(); } catch (e) { out[k + 'Error'] = errText(e, cfg); } }
  saveState(dir, state);
  try { await space.syncOnce(); } catch (e) { /* the next pass publishes */ }
  return out;
}
