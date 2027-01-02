// portal.mjs: outside people as nodes of their own, their data kept in the provider's log under keys they can take back (PORTALS.md).
//
// The person's node has its own signing key and box key, and a secret only they can make again (a passkey or a recovery key; portal-node.mjs).
// What the person writes is sealed under a data key K and signed; the provider keeps those sealed bytes in its own log. The provider gets K only
// from a GRANT the person keeps on the server, wrapped to the provider, and holds it in memory only. The person takes the grant away (and changes
// K) and the provider is left with ciphertext it cannot open. They can give it back. What the provider writes for them is sealed to their node.
//
// What goes: the person's own row and the rows TIED to them by row id, and of those only the columns marked shared. Never by name.
// Limit, for the whole design: whatever the provider read while it had the key, it may have copied. No key can take that back.
import { passFor, boxOf, PASS_HEADER } from './keys/def-ground/box.mjs';
import { paying } from './relay-work.mjs';
import { told, standing } from './publish-site.mjs';
import { newInboxKey, sealWith, openSealed } from './forms.mjs';
import { relayOrigin } from './doc-link.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
export const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
export const unhex = (h) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
export const random = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
export const b64u = (u) => b64(u).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const unb64u = (t) => unb64(t.replaceAll('-', '+').replaceAll('_', '/'));
export const sha = async (text) => hex(new Uint8Array(await subtle().digest('SHA-256', te.encode(text))));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

export class PortalError extends Error { constructor(code, message) { super(message); this.code = code; } }

/* ---- the server: named objects, each in a box whose pass only its writer holds ---- */
export const nameFor = async (...parts) => `blob/${await sha(`foldbase-portal/${parts.join('|')}`)}`;
const objectUrl = (relay, name) => `${relay}/o/${encodeURIComponent(name)}`;
const web = (...a) => fetch(...a);
const ask = async (fetcher, url, init) => { try { return await fetcher(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init }); } catch { throw new PortalError('offline', 'The server did not answer.'); } };
/** what is under this name, or null when nothing is */
export async function readObject(relay, name, fetcher = web) {
  const res = await ask(fetcher, objectUrl(relay, name));
  if (res.status === 404) return null;
  if (!res.ok) throw new PortalError('relay', 'The server did not answer.');
  return new Uint8Array(await res.arrayBuffer());
}
export async function eraseBox(relay, box, fetcher = web) {
  const res = await ask(fetcher, `${relay}/o`, { method: 'DELETE', headers: { [PASS_HEADER]: await passFor(box, relay) } });
  if (!res.ok) throw new PortalError('relay', 'The server did not take it away.');
}
export async function putObject(relay, box, name, bytes, fetcher = web) {
  const pass = await passFor(box, relay);
  const res = await paying((more) => ask(fetcher, objectUrl(relay, name), { method: 'PUT', headers: { [PASS_HEADER]: pass, ...more }, body: bytes }), async () => ({ box: await boxOf(pass), name, size: bytes.length }))
    .catch((e) => { throw e instanceof PortalError ? e : new PortalError('relay', 'The server is too busy to take it.'); });
  if (res.status === 507) throw new PortalError('full', (await res.text().catch(() => '')) || 'The server is full.');
  if (!res.ok) throw new PortalError(res.status === 403 ? 'owner-only' : 'relay', res.status === 403 ? 'This server does not take new accounts.' : 'The server did not take it.');
}
/** the box holds this and only this */
export async function replaceObject(relay, box, name, bytes, fetcher = web) {
  await eraseBox(relay, box, fetcher);
  await putObject(relay, box, name, bytes, fetcher);
}

/* ---- keys ---- */
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' }, HOW = { name: 'ECDSA', hash: 'SHA-256' };
const jwkPub = (p) => ({ kty: 'EC', crv: 'P-256', x: p.x, y: p.y, ext: true });
export async function newSignKeys() {
  const pair = await subtle().generateKey(CURVE, true, ['sign', 'verify']), pub = await subtle().exportKey('jwk', pair.publicKey);
  return { pub: { x: pub.x, y: pub.y }, priv: await subtle().exportKey('jwk', pair.privateKey) };
}
export async function newBoxKeys() { return newInboxKey(); }   // a hybrid key: { pub: 'xw1.…', priv: hex } (forms.mjs); the SIGNING keys below stay ECDSA, a signature and not a key agreement
/** signature (64) | bytes, the signature covering the name too, so that nothing can be moved to another name */
export async function signed(priv, name, bytes) {
  const key = await subtle().importKey('jwk', priv, CURVE, false, ['sign']);
  return join(new Uint8Array(await subtle().sign(HOW, key, join(te.encode(name), bytes))), bytes);
}
/** the bytes, if `pub` signed them under this name; else null */
export async function checked(pub, name, object) {
  if (!object || object.length <= 64) return null;
  const bytes = object.subarray(64), key = await subtle().importKey('jwk', jwkPub(pub), CURVE, false, ['verify']);
  return await subtle().verify(HOW, key, object.subarray(0, 64), join(te.encode(name), bytes)) ? bytes : null;
}
/** what an app's maker writes into one person's record, and the signature that says so: over the seat, so that it cannot be shown as written to somebody else */
const noteText = ({ id, t, v, at }) => te.encode(JSON.stringify([id, t, v, at]));
export const signNote = async (priv, seat, note) => b64((await signed(priv, `foldbase-note|${seat}`, noteText(note))).subarray(0, 64));
export async function writtenBy(pub, seat, note) { try { return typeof note.by === 'string' && !!(await checked(pub, `foldbase-note|${seat}`, join(unb64(note.by), noteText(note)))); } catch { return false; } }
const aes = (k) => subtle().importKey('raw', unhex(k), 'AES-GCM', false, ['encrypt', 'decrypt']);
/** iv | AES-GCM(value), padded to whole kilobytes so that its size says little */
export async function lockWith(k, label, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), text = JSON.stringify(value);
  const padded = text + ' '.repeat(1024 - (te.encode(text).length % 1024));
  return join(iv, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(label) }, await aes(k), te.encode(padded))));
}
export async function unlockWith(k, label, bytes) {
  try { return JSON.parse(td.decode(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: te.encode(label) }, await aes(k), bytes.subarray(12)))); } catch { return null; }
}
/** six digits both sides can read to each other: this invitation, this node */
export const codeFor = async (secret, signPub) => String(parseInt((await sha(`code|${secret}|${signPub.x}`)).slice(0, 8), 16) % 1_000_000).padStart(6, '0');
export const sealTo = (boxPub, label, value) => sealWith(boxPub, label, value);
export const openWith = (boxPriv, label, bytes) => openSealed(boxPriv, label, bytes);

/* ---- the invitation ---- */
export async function newInvite({ relay, business }) {
  return { id: random(8), secret: random(16), relay: relayOrigin(relay), business: String(business || '').slice(0, 80), box: await newBoxKeys(), sign: await newSignKeys(), viewBox: random(32) };
}
/** what goes in the link: public halves only */
export const inviteUrl = (i, base) => `${new URL('portal.html', base).href}#j=${b64u(te.encode(JSON.stringify({ v: 2, i: i.id, s: i.secret, r: i.relay, b: i.business, x: i.box.pub, sx: i.sign.pub.x, sy: i.sign.pub.y })))}`;   // the box key is a hybrid key string (forms.mjs); the signing key stays two coordinates
export function readInvite(fragment) {
  const text = new URLSearchParams(String(fragment).replace(/^#/, '')).get('j');   // regex-ok: the leading # of an address
  let v; try { v = JSON.parse(td.decode(unb64u(text || ''))); } catch { v = null; }
  if (!v || v.v !== 2 || ![v.i, v.s, v.x, v.sx, v.sy].every((x) => typeof x === 'string') || !/^xw1\.[0-9a-f]{2432}$/.test(v.x)) throw new PortalError('bad', 'This invitation is not complete.');
  return { id: v.i, secret: v.s, relay: relayOrigin(v.r), business: String(v.b || ''), box: { pub: v.x }, sign: { pub: { x: v.sx, y: v.sy } } };
}
// where a grant is. Before the provider knows the person, at a name the invitation gives; afterwards at one that also takes their public key, so that
// someone who only holds the invitation cannot sit on it.
export const grantName = (invite, sign = null) => (sign ? nameFor('grant', invite.secret, sign.x) : nameFor('grant', invite.secret));
export const viewName = (invite, person) => nameFor('view', invite.secret, person.sign.x);

/* ---- the provider's side ---- */
/**
 * The person's grant as it stands: { k, data, sign, box, code }, or null when there is none (never joined, or taken back).
 * `known` is the node this seat already belongs to: a grant signed by anyone else is not one.
 */
export async function readGrant(invite, { known = null, fetcher = web } = {}) {
  const name = await grantName(invite, known?.sign), object = await readObject(invite.relay, name, fetcher);
  if (!object || object.length <= 64) return null;
  const inside = await openWith(invite.box.priv, invite.id, object.subarray(64));
  if (!inside || typeof inside.k !== 'string' || !inside.sign || !inside.box || typeof inside.data !== 'string') return null;
  const node = known || { sign: inside.sign, box: inside.box };
  if (node.sign.x !== inside.sign.x || !(await checked(node.sign, name, object))) return null;
  return { k: inside.k, data: inside.data, sign: node.sign, box: node.box, code: await codeFor(invite.secret, node.sign) };
}
/** what the person has there now, still sealed: the bytes the provider keeps, or null */
export async function readTheirs(invite, grant, { fetcher = web } = {}) {
  const object = await readObject(invite.relay, grant.data, fetcher);
  return object && (await checked(grant.sign, grant.data, object)) ? object : null;
}
/** opens what was kept, only with a grant in hand: { messages, ... } or null */
export async function openTheirs(grant, object) {
  const sealed = await checked(grant.sign, grant.data, object);
  return sealed ? unlockWith(grant.k, grant.data, sealed) : null;
}
/** show the person `view`, sealed to their node and signed by the provider */
export async function publishView(invite, node, view, { fetcher = web } = {}) {
  const name = await viewName(invite, node), sealed = await sealTo(node.box, invite.id, view);
  await replaceObject(invite.relay, invite.viewBox, name, await signed(invite.sign.priv, name, sealed), fetcher);
}
export const endView = (invite, { fetcher = web } = {}) => eraseBox(invite.relay, invite.viewBox, fetcher);

/* ---- what one person is given ---- */
/**
 * entries -> { portals, seats, theirs: Map(seat -> the newest sealed bytes kept for them), ties: Map("table:row" -> person row id), since: Map("table:row" -> the columns written after it was tied) }.
 * This decides what the app sends to people outside the space, by itself, so who wrote each entry counts (publish-site.mjs): what a portal shows, where a seat sends and whose a row is are the
 * owner's word alone. Anybody can end a person's access or untie a row. `owns`: from the space's owner().
 */
export function foldPortals(entries, { owns } = {}) {
  const { dead, undone } = standing(entries, told(owns)), portals = new Map(), seats = new Map(), theirs = new Map(), ties = new Map(), since = new Map(), ended = new Set();
  const invited = (b) => `${b.id}|${b.invite && b.invite.id}`;
  for (const e of entries) {
    const b = e.body;
    if (!b) continue;
    if (e.op === 'portal=') { if (owns(e) && !undone.has(e.id)) portals.set(b.id, b); }
    else if (e.op === 'seat=') {
      if (b.ended === true && !undone.has(e.id)) ended.add(invited(b));
      if (owns(e) && !undone.has(e.id)) seats.set(b.id, b);
    }
    else if (e.op === 'pdata=') { if (!dead.has(e.id)) theirs.set(b.id, b); }
    else if (e.op === 'tie=') {   // the latest mark decides, and doubt is "not tied"
      const key = `${b.tb}:${b.rid}`; since.delete(key);
      if (b.on === true && owns(e) && !dead.has(e.id)) ties.set(key, b.person); else if (b.on !== true || owns(e)) ties.delete(key);
    }
    else if (e.op === 'cell=' && ties.has(`${b.tb}:${b.rid}`) && !dead.has(e.id)) { const key = `${b.tb}:${b.rid}`; since.set(key, (since.get(key) || new Set()).add(b.fid)); }
  }
  for (const [id, seat] of seats) if (ended.has(invited(seat))) seats.set(id, { ...seat, ended: true });
  return { portals, seats, theirs, ties, since };
}
export const seatId = (portal, row) => `${portal}:${row}`;

/** does the row name nobody now, or somebody else in the people table? Then it is not sent to the person it was tied to. A name that is in no row of that table: written here since the row was tied, it is somebody
 *  else; otherwise the person's own name was changed, and the tie stands. It stands too when the column that names them is gone. */
export function namesAnother(people, t, rec, row, person, since) {
  if (!rec.link || !people || !t.columns.some((c) => c.id === rec.link)) return false;
  const nameAt = people.columns[0]?.id, said = (x) => String(x ?? '').trim().toLowerCase(), says = said(row.v[rec.link]), named = people.rows.filter((r) => said(r.v[nameAt]) === says);
  return says === '' || (named.length ? !named.some((r) => r.id === person) : !!since?.get(`${t.id}:${row.id}`)?.has(rec.link));
}
/** the person's own row and the rows tied to them, shared columns only. `db` is materialize(entries). */
export function recordsFor(db, portal, person, ties, since) {
  const table = (id) => db.tables.find((t) => t.id === id);
  const pick = (t, shared, rows) => {
    const fields = t.columns.filter((c) => shared.includes(c.id)).map((c) => ({ id: c.id, name: c.name, type: c.type === 'link' ? 'text' : c.type }));
    return { id: t.id, name: t.name, fields, rows: rows.map((r) => ({ id: r.id, v: Object.fromEntries(fields.map((f) => [f.id, r.v[f.id] ?? ''])) })) };
  };
  const people = table(portal.people.table), me = people?.rows.find((r) => r.id === person);
  if (!me) return { tables: [] };
  const tables = [pick(people, portal.people.fields, [me])];
  for (const rec of portal.records) {
    const t = table(rec.table);
    if (t) tables.push(pick(t, rec.fields, t.rows.filter((r) => ties.get(`${t.id}:${r.id}`) === person && !namesAnother(people, t, rec, r, person, since))));
  }
  return { tables };
}
/** rows that name this person in their link column and are not shared with anyone (tied to nobody, or to somebody the row no longer names): offered to be shared, never shared by themselves. And `moved`: rows tied to this
 *  person that no longer name them, so they are not sent. */
export function untiedFor(db, portal, person, ties, since) {
  const people = db.tables.find((t) => t.id === portal.people.table), me = people?.rows.find((r) => r.id === person);
  const name = me && String(me.v[people.columns[0]?.id] ?? '');
  if (!name) return [];
  return portal.records.flatMap((rec) => {
    const t = db.tables.find((x) => x.id === rec.table); if (!t || !rec.link) return [];
    return t.rows.flatMap((r) => {
      const tied = ties.get(`${t.id}:${r.id}`), free = !tied || namesAnother(people, t, rec, r, tied, since), moved = tied === me.id && free;
      return moved || (free && String(r.v[rec.link] ?? '') === name) ? [{ tb: t.id, rid: r.id, tableName: t.name, title: String(r.v[t.columns[0]?.id] ?? ''), ...(moved ? { moved: String(r.v[rec.link] ?? '') || 'nobody' } : {}) }] : [];
    });
  });
}

/* ---- examples: invented people, to see it work ---- */
const col = (n, t = 'text', shared = true) => ({ n, t, shared });
export const EXAMPLES = {
  crm: {
    name: 'CRM',
    from: 'Harbor Sign Co',
    people: { name: 'Contacts', fields: [col('Name'), col('Email', 'email'), col('Company'), col('Internal note', 'text', false)],
      rows: [['Maya Okafor', 'maya@example.com', 'Okafor Bakery', 'Prefers mornings'], ['Tom Berg', 'tom@example.com', 'Berg Cycles', 'Slow to pay']] },
    records: [{ name: 'Quotes', fields: [col('Quote'), col('Amount', 'currency'), col('Status'), col('Margin', 'number', false), col('Contact', 'link')],
      rows: [['Shop sign', 420, 'Sent', 160, 0], ['Menu boards', 260, 'Accepted', 90, 0], ['Workshop banner', 180, 'Sent', 60, 1]] }],
  },
  patients: {
    name: 'Patient portal',
    from: 'Elm Street Clinic',
    people: { name: 'Patients', fields: [col('Name'), col('Email', 'email'), col('Date of birth', 'date'), col('Clinician note', 'longtext', false)],
      rows: [['Sam Reyes', 'sam@example.com', '1987-03-14', 'Anxious about needles'], ['Noor Haddad', 'noor@example.com', '1994-11-02', 'Follow up on iron']] },
    records: [
      { name: 'Appointments', fields: [col('When', 'datetime'), col('With'), col('For'), col('Patient', 'link')], rows: [['2027-01-12 09:30', 'Dr Lind', 'Annual check', 0], ['2027-01-19 14:00', 'Nurse Pia', 'Blood test', 1]] },
      { name: 'Instructions', fields: [col('Title'), col('Text', 'longtext'), col('Patient', 'link')], rows: [['Before your blood test', 'No food for eight hours. Water is fine.', 1]] },
    ],
  },
  service: {
    name: 'Customer service',
    from: 'Brightline Support',
    people: { name: 'Customers', fields: [col('Name'), col('Email', 'email'), col('Plan'), col('Churn risk', 'text', false)],
      rows: [['Ines Duarte', 'ines@example.com', 'Yearly', 'Low'], ['Raj Patel', 'raj@example.com', 'Monthly', 'High']] },
    records: [{ name: 'Tickets', fields: [col('Subject'), col('Status'), col('Latest reply', 'longtext'), col('Customer', 'link')],
      rows: [['Cannot sign in', 'Waiting for you', 'Can you try the reset link and tell us what you see?', 0], ['Invoice for March', 'Solved', 'Sent to your email on the 3rd.', 1]] }],
  },
};
/** -> the entries [op, body] that make an example: a database, its tables and sample rows, the portal, and which rows are whose */
export function exampleEntries(kind, id = random(5)) {
  const ex = EXAMPLES[kind];
  if (!ex) throw new PortalError('bad', 'There is no such example.');
  const out = [], ws = `w${id}`, peopleId = `t${id}p`;
  out.push(['ws+', { id: ws, name: ex.name }]);
  const make = (tb, def, link) => {
    out.push(['tb+', { id: tb, ws, name: def.name, std: null }]);
    const fields = def.fields.map((f, i) => ({ ...f, id: `${tb}f${i}` }));
    for (const f of fields) out.push(['fld+', { tb, id: f.id, n: f.n, t: f.t, ...(f.t === 'link' ? { to: link } : {}) }]);
    const rows = def.rows.map((values, i) => ({ id: `${tb}r${i}`, values }));
    out.push(['rows+', { tb, rows: rows.map((r) => ({ id: r.id, v: Object.fromEntries(fields.map((f, i) => [f.id, f.t === 'link' ? ex.people.rows[r.values[i]][0] : r.values[i]])) })) }]);
    return { fields, rows };
  };
  const people = make(peopleId, ex.people);
  const portal = { id: `p${id}`, name: ex.name, from: ex.from, people: { table: peopleId, fields: people.fields.filter((f) => f.shared).map((f) => f.id) }, records: [] };
  const ties = [];
  ex.records.forEach((def, n) => {
    const tb = `t${id}r${n}`, { fields, rows } = make(tb, def, peopleId), at = fields.findIndex((f) => f.t === 'link');
    portal.records.push({ table: tb, link: fields[at]?.id || null, fields: fields.filter((f) => f.shared && f.t !== 'link').map((f) => f.id) });
    for (const r of rows) ties.push(['tie=', { portal: portal.id, tb, rid: r.id, person: `${peopleId}r${r.values[at]}`, on: true }]);
  });
  out.push(['portal=', portal], ...ties);
  return out;
}
