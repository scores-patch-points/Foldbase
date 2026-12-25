// pim.mjs: mail, calendar and contacts for a space, done by a device the person owns and leaves on. That device keeps the sign-in password in its own
// settings file (mode 0600), reads the person's provider over IMAP and CalDAV/CardDAV, writes what it finds into the space as entries, and carries
// out the requests the space holds (send this message, add this event, add this contact), writing back when each is done. Pages and the extension
// never see the password, and no server of ours is in the path.
//
//   node app/pim-setup.mjs --dir ./node           # asks for the address and password once
//   node app/headless.mjs --dir ./node --passphrase "$PW" --join "eodb-join:…" --pim
import fs from 'node:fs';
import path from 'node:path';
import { sha } from './engine.mjs';
import { emailOf } from './mime.mjs';
import { fetchUrl as realFetchUrl } from './fetchurl.mjs';
import { parseEvents, keepNewest } from './dav.mjs';
import { imapFetch as realImap, smtpSend as realSmtp, imapCheck as realImapCheck, smtpCheck as realSmtpCheck } from './mail.mjs';
import { dav as realDav } from './dav.mjs';
import { approvals, founderLevel, mayDeliver, specOf, trustOf } from './pim-trust.mjs';
import * as Seal from './keys/ins-figure/pim-seal.mjs';

const te = new TextEncoder();
export const idOf = (prefix, s) => prefix + sha(te.encode(String(s))).slice(0, 14);
// providers that publish their server addresses; anything else is entered by hand. Each has the page where its service passwords are made.
export const PROVIDERS = {
  icloud: { name: 'iCloud', domains: ['icloud.com', 'me.com', 'mac.com'], imap: ['imap.mail.me.com', 993], smtp: ['smtp.mail.me.com', 587], passwordPage: 'https://account.apple.com/account/manage', needs: 'Sign-In and Security, then create a password for this app.', dav: 'https://caldav.icloud.com/' },
  fastmail: { name: 'Fastmail', domains: ['fastmail.com', 'fastmail.fm'], imap: ['imap.fastmail.com', 993], smtp: ['smtp.fastmail.com', 465], passwordPage: 'https://app.fastmail.com/settings/security/devicekeys/new', needs: 'Choose Mail (IMAP/SMTP) and Calendars and Contacts (CalDAV/CardDAV).', dav: 'https://caldav.fastmail.com/' },
  yahoo: { name: 'Yahoo', domains: ['yahoo.com', 'ymail.com'], imap: ['imap.mail.yahoo.com', 993], smtp: ['smtp.mail.yahoo.com', 465], passwordPage: 'https://login.yahoo.com/account/security/app-passwords', needs: '', dav: 'https://caldav.calendar.yahoo.com/' },
  outlook: { name: 'Outlook.com', domains: ['outlook.com', 'hotmail.com', 'live.com'], imap: ['outlook.office365.com', 993], smtp: ['smtp-mail.outlook.com', 587], passwordPage: 'https://account.live.com/proofs/manage/additional', needs: 'Two-step verification must be on to make a service password.', dav: null },
};
export const providerOf = (address) => { const d = String(address).split('@')[1]?.toLowerCase(); return Object.entries(PROVIDERS).find(([, p]) => p.domains.includes(d)) || null; };
const hostOk = (h) => /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(String(h)) && String(h).includes('.') || /^localhost$/i.test(String(h));   // regex-ok: a host name
const portOk = (p) => Number.isInteger(+p) && +p > 0 && +p < 65536;
/** an account as the helper keeps it, from what the person gave (a provider's name, or servers by hand) */
export function accountFrom({ id, label, address, pass, provider, imap, smtp, dav, calOnly }) {
  const p = PROVIDERS[provider] || (providerOf(address) || [, null])[1];
  const i = imap || (p && { host: p.imap[0], port: p.imap[1] }), o = smtp || (p && { host: p.smtp[0], port: p.smtp[1] }), d = dav ? dav : p && p.dav ? { url: p.dav } : null;
  if (!address || !pass) throw new Error('an address and a password');
  if (calOnly) { if (!dav || !dav.url) throw new Error('the calendar address'); let u; try { u = new URL(dav.url); } catch (e) { throw new Error('the calendar address'); } if (!['https:', 'http:'].includes(u.protocol)) throw new Error('the calendar address'); return { id: id || idOf('a', address + dav.url), label: String(label || address).slice(0, 60), address, mail: null, dav: { url: dav.url, user: dav.user || address, pass: dav.pass || pass } }; }
  if (!i || !o || !hostOk(i.host) || !hostOk(o.host) || !portOk(i.port) || !portOk(o.port)) throw new Error('the incoming and outgoing mail servers');
  return { id: id || idOf('a', address), label: String(label || address).slice(0, 60), address, mail: { user: address, pass, from: address, imap: { host: i.host, port: +i.port }, smtp: { host: o.host, port: +o.port } }, dav: d && d.url ? { url: d.url, user: d.user || address, pass: d.pass || pass } : null };
}
const file = (dir) => path.join(dir, 'pim.json'), stateFile = (dir) => path.join(dir, 'pim-state.json');
/** the file holds { accounts: [...] }; an older single-account file { mail, dav } is read as the first account */
export function loadConfig(dir) {
  let raw; try { raw = JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch (e) { return { accounts: [] }; }
  if (Array.isArray(raw.accounts)) return { accounts: raw.accounts };
  return { accounts: raw.mail || raw.dav ? [{ id: 'a0', label: (raw.mail && raw.mail.user) || 'Account', address: (raw.mail && raw.mail.user) || (raw.dav && raw.dav.user) || '', mail: raw.mail || null, dav: raw.dav || null }] : [] };
}
export function saveConfig(dir, cfg) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(dir), JSON.stringify(cfg, null, 2), { mode: 0o600 }); fs.chmodSync(file(dir), 0o600); }
export function putAccount(dir, acct) { const c = loadConfig(dir), at = c.accounts.findIndex((a) => a.id === acct.id); if (at >= 0) c.accounts[at] = acct; else c.accounts.push(acct); saveConfig(dir, c); return c; }
export function dropAccount(dir, id) { const c = loadConfig(dir); c.accounts = c.accounts.filter((a) => a.id !== id); saveConfig(dir, c); return c; }
/** kept for the setup script: the account a person's address and password make, with the provider's servers when it has them */
export const configFor = (address, pass) => { const p = providerOf(address); return { mail: p ? accountFrom({ address, pass }).mail : null, dav: p && p[1].dav ? accountFrom({ address, pass }).dav : null }; };
const loadState = (dir) => { try { return JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')); } catch (e) { return {}; } };
const saveState = (dir, s) => fs.writeFileSync(stateFile(dir), JSON.stringify(s));

const view = (space) => Seal.openView(space);   // the log as this device may read it: what carries mail is sealed under the mail key (pim-seal.mjs), and comes open here only if this device holds it
const latest = (space, op) => { const m = new Map(); for (const e of view(space)) if (e.op === op && e.body && e.body.id) m.set(e.body.id, e); return m; };
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));   // entries come back with their keys in another order
const errText = (e, cfg) => { let t = String((e && e.message) || e); for (const a of (cfg && cfg.accounts) || (cfg ? [cfg] : [])) for (const s of [a.mail && a.mail.pass, a.dav && a.dav.pass]) if (s) t = t.split(s).join('…'); return t.slice(0, 300); };
const pick = (cfg, id) => cfg.accounts.find((a) => a.id === id && a.mail) || cfg.accounts.find((a) => a.mail);
const mkey = (acct, s) => (acct.id === 'a0' ? '' : acct.id + '|') + s;   // the first account keeps the ids it always had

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

export const ATT_MAX = 4 * 1024 * 1024, ATT_TOTAL = 12 * 1024 * 1024;   // typed gap: what one attachment, and one message, may weigh to be kept (relays take objects of limited size)
const typeOk = (t) => String(t || 'application/octet-stream').toLowerCase().slice(0, 100);
/** what a rule says to do with a new message (rules are about a sender: an address or @domain; nothing is read in the words) */
export function ruleFor(rules, from) {
  const a = String(from || '').toLowerCase(), dom = a.includes('@') ? a.slice(a.lastIndexOf('@')) : '';
  return rules.filter((r) => r.from && (r.from.toLowerCase() === a || r.from.toLowerCase() === dom));
}
async function applyRules(space, rules, msgs) {
  for (const m of msgs) for (const r of ruleFor(rules, emailOf(m.from))) {
    if (r.do === 'archive') await Seal.put(space, 'mail-st+', { of: m.id, s: 'archived' });
    else if (r.do === 'table' && r.table && r.fields) {
      const v = {}; const put = (k, x) => { if (r.fields[k]) v[r.fields[k]] = x; };
      put('from', m.from); put('subject', m.subj); put('date', m.date); put('text', String(m.text || '').replace(/\s+/g, ' ').slice(0, 500));   // regex-ok: tidy whitespace
      space.append('rows+', { tb: r.table, rows: [{ id: idOf('r', `${r.id}\u0000${m.id}`), v }], src: { name: 'mail rule' } });
    }
  }
}
/** what is in the person's inbox that the space does not have yet */
const armored = (words) => String(words || '').trimStart().startsWith('-----BEGIN PGP MESSAGE-----');
export async function pullMail(space, acct, state, deps) {
  if (!acct.mail) return 0;
  const have = latest(space, 'mail+'), got = await deps.imapFetch({ host: acct.mail.imap.host, port: acct.mail.imap.port, user: acct.mail.user, pass: acct.mail.pass, folder: 'INBOX', limit: 50, sinceUid: state.uidValidity && state.uid ? state.uid : 0, keepFiles: ATT_MAX });
  let n = 0, top = state.uidValidity === got.uidValidity ? state.uid || 0 : 0; const fresh = [];
  for (const m of got.messages) {
    const id = idOf('m', mkey(acct, m.messageId || `${got.uidValidity}:${m.uid}`)); top = Math.max(top, m.uid);
    if (have.has(id)) continue;
    let budget = ATT_TOTAL;
    const att = [];
    for (const a of m.attachments || []) {
      const o = { name: a.name, type: typeOk(a.type), size: a.size };
      if (a.data && a.data.length <= budget && space.blobs) {
        budget -= a.data.length;
        if (Seal.generation(space)) { const p = await Seal.putPart(space, a.data); o.hash = p.h; o.k = p.k; }   // under a key of its own, which is inside the sealed entry (pim-seal.mjs)
        else { o.hash = sha(a.data); space.blobs.put(o.hash, a.data, o.type); }
      }
      att.push(o);
    }
    // the log names the words and holds none of them: they are sealed under a key of their own, so the message can be deleted for good
    const words = String(m.text || ''), part = await Seal.putPart(space, new TextEncoder().encode(words));
    const body = { id, acct: acct.id, box: 'in', uid: m.uid, mid: m.messageId, re: m.inReplyTo, from: m.from, to: m.to, cc: m.cc, subj: m.subject, date: m.date, part, pgp: armored(words), att };
    await Seal.put(space, 'mail+', body); fresh.push({ ...body, text: words }); n++;
  }
  await applyRules(space, view(space).filter((e) => e.op === 'rule+').map((e) => e.body), fresh);
  state.uid = top; state.uidValidity = got.uidValidity; return n;
}
export async function sendMail(space, cfg, deps, wait = CLAIM_WAIT_MS) {
  let sent = 0, failed = 0;
  for (const e of view(space).filter((x) => x.op === 'mail-out+')) {
    const b = e.body, acct = pick(cfg, b.acct); if (!acct) continue;   // not one of this helper's accounts: another helper's to send
    if (b.acct && acct.id !== b.acct) continue;
    const files = (b.att || []).map((a) => ({ name: a.name, type: a.type, blob: space.blobs && space.blobs.get(a.hash) }));
    if (files.some((a) => !a.blob)) continue;   // a file that has not reached this device yet: the next pass
    let words = b.text;
    if (b.part) { try { words = new TextDecoder().decode(await Seal.readPart(space, b.part)); } catch (e) { continue; } }   // its words have not reached this device yet: the next pass
    if (!Seal.ready(space)) continue;   // a key is in use here and this device lacks it: the sent copy could not be written, so it does not send what it could not keep (the next pass)
    if (!(await claim(space, b.id, wait))) continue;
    try {
      const r = await deps.smtpSend({ attachments: files.map((a) => ({ name: a.name, type: a.type, bytes: a.blob.bytes })), host: acct.mail.smtp.host, port: acct.mail.smtp.port, user: acct.mail.user, pass: acct.mail.pass, from: acct.mail.from || acct.mail.user, to: b.to, cc: b.cc || [], subject: b.subj, text: words, inReplyTo: b.re });
      if (!r.accepted) throw new Error(r.status || 'the server did not accept it');
      space.append('pim-done+', { of: b.id, ok: true, mid: r.messageId });
      sent++;   // it left: what follows is the copy for the Sent box, and a copy that cannot be kept never makes a sent message a failed one
      try { await Seal.put(space, 'mail+', { id: idOf('m', mkey(acct, r.messageId)), acct: acct.id, box: 'sent', mid: r.messageId, re: b.re, from: acct.mail.from || acct.mail.user, to: b.to, cc: b.cc || [], subj: b.subj, date: new Date().toISOString(), part: b.part || await Seal.putPart(space, new TextEncoder().encode(String(words || ''))), pgp: armored(words), att: (b.att || []).map((a) => ({ name: a.name, type: a.type })), enc: b.enc || '' }); } catch (copyErr) { if (!copyErr || copyErr.code !== 'NO_PIM_KEY') throw copyErr; }   // this device does not hold the key that came into use meanwhile: the send stands
    } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, cfg) }); failed++; }
  }
  return { sent, failed };
}
export async function syncDav(space, acct, deps, wait = CLAIM_WAIT_MS) {
  if (!acct.dav) return { events: 0, contacts: 0 };
  const server = deps.dav({ url: acct.dav.url, user: acct.dav.user, pass: acct.dav.pass, allowInsecure: !!acct.dav.allowInsecure }), got = await server.pull();
  const haveE = latest(space, 'cal+'), haveC = latest(space, 'ct+'); let events = 0, contacts = 0;
  for (const ev of got.events) { const id = idOf('e', mkey(acct, `${ev.calendar}\u0000${ev.uid}`)), body = { id, acct: acct.id, uid: ev.uid, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, place: ev.place, notes: ev.notes, repeats: ev.repeats, cancelled: ev.cancelled, cal: ev.calendar }; if (!haveE.has(id) || !same(haveE.get(id).body, body)) { await Seal.put(space, 'cal+', body); events++; } }
  for (const c of got.contacts) { const id = idOf('c', mkey(acct, `${c.book}\u0000${c.uid || c.name}`)), body = { id, acct: acct.id, uid: c.uid, name: c.name, emails: c.emails, phones: c.phones, org: c.org, notes: c.notes, book: c.book }; if (!haveC.has(id) || !same(haveC.get(id).body, body)) { await Seal.put(space, 'ct+', body); contacts++; } }
  const calHref = (name) => (got.calendars.find((c) => c.name === name) || got.calendars[0] || {}).href, bookHref = (name) => (got.books.find((b) => b.name === name) || got.books[0] || {}).href;
  const mine = (b) => (b.acct ? b.acct === acct.id : true);
  for (const e of view(space).filter((x) => x.op === 'cal-out+')) { const b = e.body; if (!mine(b) || !(await claim(space, b.id, wait))) continue;
    try { await server.addEvent(calHref(b.cal), { uid: b.id, title: b.title, start: b.start, end: b.end, allDay: b.allDay, place: b.place, notes: b.notes }); space.append('pim-done+', { of: b.id, ok: true }); } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, acct) }); } }
  for (const e of view(space).filter((x) => x.op === 'ct-out+')) { const b = e.body; if (!mine(b) || !(await claim(space, b.id, wait))) continue;
    try { await server.addContact(bookHref(b.book), { uid: b.id, name: b.name, emails: b.emails || [], phones: b.phones || [], org: b.org, notes: b.notes }); space.append('pim-done+', { of: b.id, ok: true }); } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err, acct) }); } }
  return { events, contacts };
}

/** links the space asks this device to bring in: fetched here (a browser cannot read most sites), stored as files, placed in the folder asked for */
export async function takeUrls(space, deps, wait = CLAIM_WAIT_MS) {
  let got = 0, failed = 0;
  const who = space.owner();   // this fetches from the owner's own connection, so it is done for the owner's devices and for nobody who merely shares the space
  for (const e of view(space).filter((x) => x.op === 'url-in+' && who.wrote(x))) {
    const b = e.body; if (!(await claim(space, b.id, wait))) continue;
    try {
      const r = await deps.fetchUrl(b.url, deps.fetchOpts || {}), hash = sha(r.bytes); if (b.name) r.name = String(b.name).replace(/[\\/\r\n]/g, '_').slice(0, 160);   // regex-ok: a file name
      if (space.blobs) { if (Array.isArray(b.nodes)) space.keepAt(hash, [...b.nodes, space.nodeId]); space.blobs.put(hash, r.bytes, r.type); }   // stored where whoever asked chose
      const fe = space.append('file+', { ws: b.ws || 'w1', hash, name: r.name, size: r.bytes.length, type: r.type, at: 'Today', url: r.url });
      if (b.folder) space.append('in=', { ref: hash, sec: 'files', folder: b.folder });
      space.append('pim-done+', { of: b.id, ok: true, file: fe.id }); got++;
    } catch (err) { space.append('pim-done+', { of: b.id, ok: false, err: errText(err).slice(0, 200) }); failed++; }
  }
  return { got, failed };
}

/** calendars followed by their web address: fetched here, read as events, kept up to date (an event the feed no longer has is withdrawn) */
export const SUB_MS = 60 * 60 * 1000, SUB_MAX = 1500;   // typed gap: how often a followed calendar is looked at again, and how many events of it are kept
export async function syncSubs(space, state, deps, now = Date.now()) {
  const gone = new Set(view(space).filter((e) => e.op === 'retract').map((e) => e.body.of)), subs = view(space).filter((e) => e.op === 'calsrc+' && e.body.kind === 'ics' && !gone.has(e.id)), last = state.subs || (state.subs = {}); let events = 0;
  for (const s of subs) {
    const b = s.body; if (last[b.id] && now - last[b.id] < (deps.subMs ?? SUB_MS)) continue;
    try {
      const r = await deps.fetchUrl(String(b.url).replace(/^webcal/i, 'http'), deps.fetchOpts || {});   // regex-ok: a web address scheme
      const { kept: feed, found } = keepNewest(parseEvents(new TextDecoder().decode(r.bytes)), SUB_MAX), have = new Map(view(space).filter((e) => e.op === 'cal+' && e.body.src === b.id).map((e) => [e.body.id, e]));
      const keep = new Set();
      for (const ev of feed) { const id = idOf('e', `${b.id}\u0000${ev.uid}\u0000${ev.start}`); keep.add(id); const body = { id, src: b.id, uid: ev.uid, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, place: ev.place, notes: ev.notes, repeats: ev.repeats, cancelled: ev.cancelled, cal: b.name }; if (!have.has(id) || !same(have.get(id).body, body)) { await Seal.put(space, 'cal+', body); events++; } }
      const live = new Map(); for (const e of have.values()) if (!gone.has(e.id)) live.set(e.body.id, e);
      for (const [id, e] of live) if (!keep.has(id)) space.append('retract', { of: e.id });
      last[b.id] = now; await Seal.put(space, 'pim-acct=', { id: b.id, label: b.name, address: new URL(r.url).host, ok: true, err: '', at: now, sub: true, count: feed.length, found });
    } catch (err) { last[b.id] = now - (deps.subMs ?? SUB_MS) + 5 * 60 * 1000; await Seal.put(space, 'pim-acct=', { id: b.id, label: b.name, address: String(b.url).slice(0, 60), ok: false, err: errText(err), at: now, sub: true }); }
  }
  return { events };
}

/* ---- accounts arriving from the app: the sign-in is sealed to this device's key, so it was never in the log in the clear ---- */
const status = async (space, a, ok, err, extra = {}) => Seal.put(space, 'pim-acct=', { id: a.id, label: a.label || a.address || '', address: a.address || (a.mail && a.mail.user) || '', ok, err: err || '', at: Date.now(), mail: !!a.mail, dav: !!a.dav, ...extra });
/** announce this device as somewhere an account can be sent to */
export function announce(space) {
  const mine = view(space).filter((e) => e.op === 'pim-helper=' && e.body.dev === space.devicePub && space.authors(e).includes(space.devicePub)).at(-1);
  if (!space.boxPublic || (mine && mine.body.box === space.boxPublic && mine.body.name === (space.deviceName || ''))) return;
  space.append('pim-helper=', { dev: space.devicePub, box: space.boxPublic, name: space.deviceName || '' });
}
/** Is this device approved to hold accounts, under the key it has now? An approval names a device and the key it was approved with, and counts on its signature (pim-trust.mjs). */
/** a space opened to other people holds no one's mail: whoever joins reads all of it (engine setAudience refuses to open a space that already holds some). A helper that finds it so keeps out. */
const forOthers = (space) => typeof space.audience === 'function' && space.audience() !== 'me';
export function approvedHere(space) { if (forOthers(space)) return false; const a = approvals(view(space), trustOf(space)).get(space.devicePub); return !!a && a.box === space.boxPublic; }

/**
 * Take the accounts sent to this device. Only an approved helper takes any, and only from the founder's devices or another approved helper passing one on:
 * an entry anyone else wrote is ignored, not answered (an answer would be a way to write false things on the account's status). A helper whose approval
 * was taken back forgets the accounts the space gave it, and keeps any that its own person set up here by hand.
 */
export async function takeAccounts(space, dir, deps) {
  const out = { added: 0, failed: 0, removed: 0, refused: 0 }, L = view(space), trust = trustOf(space), appr = approvals(L, trust);
  if (!approvedHere(space)) {
    const was = L.some((e) => e.op === 'pim-ok=' && e.body?.dev === space.devicePub && e.body.on === true && founderLevel(e, trust));
    if (was) for (const a of loadConfig(dir).accounts.filter((x) => x.via === 'space')) { dropAccount(dir, a.id); await Seal.put(space, 'pim-acct=', { id: a.id, label: '', address: '', ok: false, err: '', removed: true, at: Date.now(), cred: 'revoked' }); out.removed++; }
    return { ...out, approved: false };
  }
  // what this device has answered already is what THIS device said it answered; an account withdrawn before it was taken is not taken, and a removal stands whoever withdraws it
  const seen = new Set(L.filter((e) => e.op === 'pim-acct=' && space.authors(e).includes(space.devicePub)).map((e) => `${e.body.id}|${e.body.cred || ''}`)), taken = new Set();
  const gone = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of));
  for (const e of L.filter((x) => x.op === 'pim-cred+' && x.body.to === space.devicePub)) {
    const b = e.body;
    if (!mayDeliver(e, appr, trust) || (!b.rm && gone.has(e.id))) { out.refused++; continue; }
    if (b.rm) taken.add(b.id); else if (taken.has(b.id)) continue; // a removal stands: an account passed on late does not bring it back
    if (seen.has(`${b.id}|${e.id}`)) continue;
    if (b.rm) { dropAccount(dir, b.id); await Seal.put(space, 'pim-acct=', { id: b.id, label: '', address: '', ok: false, err: '', removed: true, at: Date.now(), cred: e.id }); out.removed++; continue; }
    let acct;
    try {
      const p = JSON.parse(await space.openSealed(b.w)); acct = { ...accountFrom({ ...p, id: b.id }), via: 'space' };
      if (acct.mail) {
        await deps.imapCheck({ host: acct.mail.imap.host, port: acct.mail.imap.port, user: acct.mail.user, pass: acct.mail.pass, ...(deps.checkOpts || {}) });
        await deps.smtpCheck({ host: acct.mail.smtp.host, port: acct.mail.smtp.port, user: acct.mail.user, pass: acct.mail.pass, ...(deps.checkOpts || {}) });
      } else await deps.dav({ url: acct.dav.url, user: acct.dav.user, pass: acct.dav.pass, allowInsecure: !!acct.dav.allowInsecure }).check();
      putAccount(dir, acct); await status(space, acct, true, '', { cred: e.id }); out.added++;
    } catch (err) { await status(space, acct || { id: b.id, label: b.label || '' }, false, errText(err, { accounts: acct ? [acct] : [] }) || 'it did not open', { cred: e.id }); out.failed++; }
  }
  return out;
}

/**
 * Pass the accounts this helper was given on to the other approved helpers, once each: sealed to the key each was approved with, which must also be the key
 * the space verified for that device. This is how a helper approved later gets the accounts without the password being typed again. Only accounts that came
 * through the space are passed on (one set up by hand on this device stays here), and an account that has been removed is not.
 */
export async function shareAccounts(space, dir) {
  const L = view(space), trust = trustOf(space), appr = approvals(L, trust), mine = appr.get(space.devicePub);
  if (!mine || mine.box !== space.boxPublic) return 0;
  const said = L.filter((e) => e.op === 'pim-cred+' && e.body && mayDeliver(e, appr, trust));
  const members = space.members(), sent = new Set(said.filter((e) => !e.body.rm).map((e) => `${e.body.id}|${e.body.to}`));
  const removed = new Set(said.filter((e) => e.body.rm).map((e) => e.body.id));
  let n = 0;
  for (const a of loadConfig(dir).accounts) {
    if (a.via !== 'space' || removed.has(a.id)) continue;
    for (const [dev, ok] of appr) {
      const key = `${a.id}|${dev}`, m = members.find((x) => x.pub === dev);
      if (dev === space.devicePub || sent.has(key) || !m || m.box !== ok.box) continue;
      await Seal.put(space, 'pim-cred+', { id: a.id, to: dev, label: a.label, w: await space.sealFor(ok.box, JSON.stringify(specOf(a))), fwd: true });
      sent.add(key); n++;
    }
  }
  return n;
}

/** one pass: take new accounts, carry out requests, read each provider, publish. Each part of each account fails alone. */
export async function pimPass(space, dir, deps = {}) {
  const d = { fetchUrl: realFetchUrl, imapFetch: realImap, smtpSend: realSmtp, imapCheck: realImapCheck, smtpCheck: realSmtpCheck, dav: realDav, ...deps }, out = {}, state = loadState(dir);
  try { await space.syncOnce(); } catch (e) { /* offline: act on what is here */ }
  if (forOthers(space)) return { error: 'this space is for other people too, so no mail is read into it: whoever joins reads all of it. Use a space that only your own devices are in.' };
  try { announce(space); } catch (e) { /* the space is not ready to take it */ }
  // the mail key (pim-seal.mjs): take the one sealed to this device, make one if this device is the maker's own and mail is in use, and hand it to the devices now entitled
  try { await Seal.prime(space); const m = await Seal.maintain(space); if (m.made || m.wrapped) { await space.syncOnce().catch(() => {}); await Seal.prime(space); } } catch (e) { out.keyError = errText(e); }
  if (Seal.generation(space) && !Seal.holdsKey(space)) return { ...out, error: 'waiting for the mail key: a device of yours that is marked as yours gives it on its next look' };
  try { out.accounts = await takeAccounts(space, dir, d); } catch (e) { out.accountsError = errText(e); }
  try { out.shared = await shareAccounts(space, dir); } catch (e) { out.sharedError = errText(e); }
  try { out.urls = await takeUrls(space, d, d.claimWaitMs); } catch (e) { out.urlsError = errText(e); }
  try { out.subs = await syncSubs(space, state, d); } catch (e) { out.subsError = errText(e); }
  const cfg = loadConfig(dir); if (!cfg.accounts.length) { saveState(dir, state); try { await space.syncOnce(); } catch (e) { /* later */ } return { ...out, error: approvedHere(space) ? 'no account yet: add one in Mail → Accounts' : 'waiting to be approved: in Mail → Accounts, approve this device' }; }
  const last = state.status || (state.status = {});
  const note = async (a, ok, err) => { const k = ok ? 'ok' : err; if (last[a.id] !== k) { last[a.id] = k; await status(space, a, ok, err); } };
  try { out.sent = await sendMail(space, cfg, d, d.claimWaitMs); } catch (e) { out.sentError = errText(e, cfg); }
  out.mail = 0; out.dav = { events: 0, contacts: 0 };
  for (const a of cfg.accounts) {
    const st = (state[a.id] ||= a.id === 'a0' && state.uid ? { uid: state.uid, uidValidity: state.uidValidity } : {});
    try { out.mail += await pullMail(space, a, st, d); await note(a, true, ''); } catch (e) { out.mailError = errText(e, cfg); await note(a, false, out.mailError).catch(() => {}); }
    try { const r = await syncDav(space, a, d, d.claimWaitMs); out.dav.events += r.events; out.dav.contacts += r.contacts; } catch (e) { out.davError = errText(e, cfg); }
  }
  saveState(dir, state);
  try { await space.syncOnce(); } catch (e) { /* the next pass publishes */ }
  return out;
}
