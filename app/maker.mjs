// maker.mjs: apps a person makes in Foldbase, for anyone (APP-BUILDER.md). Pure but for the calls to the relay; the screen is maker-ui.js, and what a visitor opens is use.html.
//
// An app is one page of HTML, from a template or the person's own. It is put on a relay sealed and signed; the link carries the key and the signer's fingerprint.
// WHOSE DATA. What a visitor enters is kept by the visitor: each is a node of their own (portal-node.mjs, AN APP'S SEAT) without being told so. The maker has a GRANT, and only while the visitor lets them.
//   the maker's log holds what was entered as the visitor sealed it; the key is read from the grant when it is needed and held in memory only
//   what the maker writes to them becomes theirs as well (portal-node.mjs takeIn): they can remove it, the maker cannot, and the maker's log keeps it only under the key of the moment (`write`)
//   nothing here writes what was entered into a table: a log forgets nothing, and then there would be nothing to take back
// Limit, as for portals: what the maker's device read while it had the key, it may have copied.
import { passFor, boxOf, claimFor, PASS_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER } from './keys/def-ground/box.mjs';
import { provider as ED } from './vendor/pharos/identity-pure.mjs';
import { PortalError, random, hex, unhex, b64, unb64, b64u, unb64u, sha, nameFor, readObject, eraseBox, putObject, replaceObject, newSignKeys, newBoxKeys, signed, checked, lockWith, unlockWith, sealTo, openWith, signNote, writtenBy, readGrant, readTheirs, openTheirs, publishView } from './portal.mjs';
import { relayOrigin } from './doc-link.mjs';
import { told } from './publish-site.mjs';

const te = new TextEncoder(), td = new TextDecoder(), web = (...a) => fetch(...a);
/** typed gaps: hand-set */
export const MOST_HTML = 1_000_000, MOST_SHOWN = 2000;

/* ---- what a template is made of ---- */
export const TYPES = [['text', 'Short text'], ['long', 'Long text'], ['number', 'Number'], ['email', 'Email'], ['tel', 'Phone'], ['date', 'Date'], ['time', 'Time'], ['choice', 'Pick one'], ['many', 'Pick several'], ['yes', 'Yes or no'], ['file', 'File']];
const q = (n, t = 'text', more = {}) => ({ n, t, ...more }), must = { must: true };
export const TEMPLATES = [
  { id: 'signup', name: 'Sign-up', icon: 'user', spec: { title: 'Summer picnic', line: 'Saturday 12 June, Riverside Park', send: 'I\u2019m coming', color: '#2f6f62', fields: [q('Name', 'text', must), q('How many', 'number'), q('Bringing', 'choice', { of: ['Food', 'Drinks', 'Games'] })] } },
  { id: 'booking', name: 'Booking', icon: 'calendar-blank', spec: { title: 'Book a visit', line: '', send: 'Ask for this time', color: '#3b5bdb', fields: [q('Name', 'text', must), q('Phone', 'tel'), q('Day', 'date', must), q('Time', 'time', must), q('What for', 'long')] } },
  { id: 'order', name: 'Orders', icon: 'archive', spec: { title: 'Order for Friday', line: '', send: 'Order', color: '#b4532a', fields: [q('Name', 'text', must), q('Item', 'choice', { of: ['Small loaf', 'Large loaf', 'Rolls'], must: true }), q('How many', 'number', must), q('Notes', 'long')] } },
  { id: 'feedback', name: 'Feedback', icon: 'chat-text', spec: { title: 'How was it?', line: '', send: 'Send', color: '#7048a8', fields: [q('Overall', 'choice', { of: ['Great', 'Fine', 'Not good'], must: true }), q('What should change', 'long')] } },
  { id: 'diary', name: 'Diary', icon: 'note-pencil', spec: { title: 'Daily diary', line: '', send: 'Add', color: '#1f7a8c', fields: [q('Day', 'date', must), q('How it went', 'long', must), q('Slept well', 'yes')] } },
  { id: 'record', name: 'Patient record', icon: 'shield-check', spec: { title: 'Riverside Clinic', line: 'Your health record', send: 'Add', color: '#0b6e75', fields: [q('Name', 'text', must), q('What is wrong', 'long'), q('Medicines', 'long'), q('Allergies', 'long')] },
    about: { name: 'Visit note', fields: [q('Seen by', 'text', must), q('What we found', 'long', must), q('Treatment', 'long'), q('Next visit', 'date')] } },
];
/** what the maker fills in about a person (`about`: { name, fields }): the kinds of question there are for that. Typed gap: no files */
export const ABOUT_TYPES = TYPES.filter(([k]) => k !== 'file');
/** its questions as they can be asked: each with a name, and no two with one */
export const aboutOf = (app) => { const a = app.about, seen = new Set(), fields = (a && Array.isArray(a.fields) ? a.fields : []).map((f) => ({ ...f, n: String(f.n || '').trim().slice(0, 120) })).filter((f) => f.n && !seen.has(f.n) && seen.add(f.n)); return fields.length ? { name: String(a.name || '').trim().slice(0, 80) || 'Note', fields } : null; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));   // regex-ok: HTML's own marks
const colour = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#2f6f62');   // regex-ok: a colour
/** black or white, whichever reads better on this colour (WCAG relative luminance) */
export function inkOn(c) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour(c).slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.05 ? '#ffffff' : '#000000';
}
function fieldHtml(f) {
  const n = esc(f.n), need = f.must ? ' required' : '', of = (f.of || []).map(esc);
  if (f.t === 'choice') return `<label>${n}<select name="${n}"${need}><option value=""></option>${of.map((o) => `<option>${o}</option>`).join('')}</select></label>`;
  if (f.t === 'many') return `<fieldset><legend>${n}</legend>${of.map((o) => `<label class="tick"><input type="checkbox" name="${n}" value="${o}">${o}</label>`).join('')}</fieldset>`;
  if (f.t === 'yes') return `<label class="tick"><input type="checkbox" name="${n}" value="Yes">${n}</label>`;
  if (f.t === 'long') return `<label>${n}<textarea name="${n}" rows="4"${need}></textarea></label>`;
  const type = { number: 'number" step="any', email: 'email', tel: 'tel', date: 'date', time: 'time', file: 'file' }[f.t] || 'text';
  return `<label>${n}<input type="${type}" name="${n}"${need}></label>`;
}
/** a template's page: ordinary HTML that anyone may go on from. It uses nothing a page of the person's own could not */
export function pageFor(spec) {
  const c = colour(spec.color);
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.title)}</title>
<style>
:root { color-scheme: light; --c: ${c}; --on: ${inkOn(c)}; }
* { box-sizing: border-box; }
body { margin: 0; font: 17px/1.5 system-ui, sans-serif; color: #1d1d1b; background: #f6f6f3; overflow-wrap: anywhere; }
main { max-width: 32rem; margin: 0 auto; padding: 2rem 1rem 4rem; display: grid; gap: 1.25rem; }
h1 { margin: 0; font-size: 1.9rem; line-height: 1.15; }
h1 + p { margin: -.75rem 0 0; color: #55554f; }
form { display: grid; gap: 1rem; }
label, legend { font-weight: 600; }
input, select, textarea { display: block; width: 100%; margin-top: .3rem; padding: .65rem .75rem; min-height: 44px; font: inherit; font-weight: 400; color: inherit; background: #fff; border: 1px solid #8a8a82; border-radius: 8px; }
fieldset { margin: 0; padding: 0; border: 0; }
.tick { display: flex; align-items: center; gap: .6rem; min-height: 44px; font-weight: 400; }
.tick input { width: 22px; min-height: 22px; margin: 0; accent-color: var(--c); }
button { min-height: 48px; padding: 0 1.25rem; font: inherit; font-weight: 600; color: var(--on); background: var(--c); border: 0; border-radius: 8px; cursor: pointer; }
:focus-visible { outline: 3px solid var(--c); outline-offset: 2px; }
.card { padding: .75rem 1rem; background: #fff; border-radius: 10px; }
.card dl { margin: 0; display: grid; grid-template-columns: minmax(5rem, max-content) 1fr; gap: .15rem 1rem; }
.card dt { color: #55554f; } .card dd { margin: 0; white-space: pre-wrap; }
.card button { min-height: 44px; padding: 0; font-weight: 400; color: #55554f; background: none; text-decoration: underline; }
#list, #shown, #replies { display: grid; gap: .75rem; }
</style></head>
<body><main>
<h1>${esc(spec.title)}</h1>
${spec.line ? `<p>${esc(spec.line)}</p>\n` : ''}<div id="shown"></div>
<div id="replies"></div>
<form name="${esc(spec.title)}">
${spec.fields.map(fieldHtml).join('\n')}
<button>${esc(spec.send || 'Send')}</button>
</form>
<div id="note" role="status"></div>
<div id="list"></div>
</main>
<script>
// foldbase.mine() is what this person entered, here or on any device of theirs; foldbase.shown() is the table the maker shows; foldbase.replies() is what the maker wrote to them or about them, which is theirs to remove
const card = (values, remove) => {
  const box = document.createElement('div'), dl = document.createElement('dl'); box.className = 'card';
  for (const [k, v] of Object.entries(values)) { if (v === '' || v == null) continue; const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = [].concat(v).map((x) => (x && x.name) || x).join(', '); dl.append(dt, dd); }
  box.append(dl);
  if (remove) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Remove'; b.onclick = remove; box.append(b); }
  return box;
};
const put = (id, nodes) => document.getElementById(id).replaceChildren(...nodes);
async function draw() {
  put('shown', (await foldbase.shown()).map((row) => card(row)));
  put('replies', (await foldbase.replies()).map((r) => card(r.values, () => foldbase.remove(r.id))));
  put('list', (await foldbase.mine()).reverse().map((r) => card(r.values, () => foldbase.remove(r.id))));
}
const note = document.getElementById('note');
document.querySelector('form').addEventListener('saved', () => { note.textContent = 'Saved'; });
document.querySelector('form').addEventListener('notsaved', (e) => { note.textContent = e.detail; });
foldbase.onchange(draw); draw();
</script>
</body></html>
`;
}
export const htmlOf = (app) => (app.spec ? pageFor(app.spec) : String(app.html || ''));

/* ---- the app and its keys ---- */
// keys, sealed to the owner's devices in the log (engine.mjs sealForOwners):
//   read   opens the app; it is in the link                 sign   signs it; its fingerprint is in the link         box   what visitors seal to
//   own    the box the app lies in: only its holder changes it   door   the box visitors leave notes in; every visitor has it   keep   what alone may take a note out of it
export async function newKeys(relay) {
  return { relay: relayOrigin(relay), read: random(32), sign: await newSignKeys(), box: await newBoxKeys(), own: random(32), door: random(32), keep: ED.generate() };
}
const printOf = (pub) => sha(`foldbase-app/1|${pub.x}|${pub.y}`);
const nameOf = (print) => nameFor('app', print);
/** where it is opened: the key, the signer's fingerprint and the relay, all after the # so that no server is sent them */
export async function appUrl(keys, base) { return `${new URL('use.html', base).href}#a=${b64u(new Uint8Array([...unhex(keys.read), ...unhex(await printOf(keys.sign.pub)), ...te.encode(keys.relay)]))}`; }
export function readLink(fragment) {
  const text = new URLSearchParams(String(fragment).replace(/^#/, '')).get('a');   // regex-ok: the leading # of an address
  try { const u = unb64u(text || ''); if (u.length < 72) throw 0; return { link: text, read: hex(u.subarray(0, 32)), print: hex(u.subarray(32, 64)), relay: relayOrigin(td.decode(u.subarray(64))) }; } catch { throw new PortalError('bad', 'This link is not complete.'); }
}

/* ---- on the relay ---- */
const keeper = async (keys, headers = {}) => { const pass = await passFor(keys.door, keys.relay), c = claimFor(keys.keep.priv, keys.keep.pub, await boxOf(pass)); return { [PASS_HEADER]: pass, [KEEPER_PUB_HEADER]: c.pub, [KEEPER_SIG_HEADER]: c.sig, ...headers }; };
const doorCall = async (keys, path, init, fetcher) => { try { return await fetcher(`${keys.relay}/o${path}`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init, headers: await keeper(keys) }); } catch { throw new PortalError('offline', 'The server did not answer.'); } };
const OPEN = `key/${'0'.repeat(64)}`;

/** put the app where its link opens it. `shown` is the rows everybody sees */
export async function publish(keys, { name, html, shown = [] }, { fetcher = web } = {}) {
  if (html.length > MOST_HTML) throw new PortalError('full', 'This page is too large.');
  // the door first, in the maker's name: whoever names a box first is its keeper (box.mjs), and the link is not out yet
  const claimed = (url, init = {}) => keeper(keys, init.headers).then((headers) => fetcher(url, { ...init, headers }));
  if ((await doorCall(keys, `/${encodeURIComponent(OPEN)}`, {}, fetcher)).status === 404) await putObject(keys.relay, keys.door, OPEN, te.encode('open'), claimed);
  const at = await nameOf(await printOf(keys.sign.pub)), body = { v: 1, at: Date.now(), name: String(name).slice(0, 80), html, shown: shown.slice(0, MOST_SHOWN), box: keys.box.pub, sign: keys.sign.pub, door: keys.door };
  await replaceObject(keys.relay, keys.own, at, await signed(keys.sign.priv, at, await lockWith(keys.read, at, body)), fetcher);
}
/** nobody opens it any more. What visitors entered stays theirs, and so do the grants they gave */
export const turnOff = (keys, { fetcher = web } = {}) => eraseBox(keys.relay, keys.own, fetcher);
/** what the link opens, checked: { key, link, relay, name, html, shown, box, sign, door, at } */
export async function openApp(fragment, { fetcher = web } = {}) {
  const l = readLink(fragment), at = await nameOf(l.print), object = await readObject(l.relay, at, fetcher);
  if (!object) throw new PortalError('off', 'This app is turned off.');
  const d = object.length > 64 ? await unlockWith(l.read, at, object.subarray(64)) : null;
  if (!d || !d.sign || (await printOf(d.sign)) !== l.print || !(await checked(d.sign, at, object))) throw new PortalError('forged', 'What is here was not put here by the app\u2019s maker.');
  return { key: l.print, link: l.link, relay: l.relay, name: String(d.name), html: String(d.html), shown: Array.isArray(d.shown) ? d.shown : [], box: d.box, sign: d.sign, door: d.door, at: d.at };
}

/* ---- the maker's side of what visitors entered ---- */
/** the notes at the door: [{ note, id, secret }]. One that is not a note is only { note } */
export async function atDoor(keys, { fetcher = web } = {}) {
  const r = await doorCall(keys, '', {}, fetcher); if (!r.ok) throw new PortalError('relay', 'The server did not answer.');
  const key = await printOf(keys.sign.pub), out = [];
  for (const note of (await r.json()).filter((n) => typeof n === 'string' && n.startsWith('key/') && n !== OPEN)) {
    const o = await doorCall(keys, `/${encodeURIComponent(note)}`, {}, fetcher); if (o.status === 404) continue; if (!o.ok) throw new PortalError('relay', 'The server did not answer.');
    const v = await openWith(keys.box.priv, `knock|${key}`, new Uint8Array(await o.arrayBuffer()));
    out.push(v && /^[0-9a-f]{16}$/.test(v.id) && /^[0-9a-f]{32}$/.test(v.secret) ? { note, id: v.id, secret: v.secret } : { note });   // regex-ok: id and key formats
  }
  return out;
}
export const takeNote = (keys, note, { fetcher = web } = {}) => doorCall(keys, `/${encodeURIComponent(note)}`, { method: 'DELETE' }, fetcher);
const inviteOf = (keys, seat) => ({ id: seat.id, secret: seat.secret, relay: keys.relay, box: keys.box, sign: keys.sign });
/** one visitor now: null when there is no grant (never given, or taken back), else { node, sealed, records }. `records` is null for the moment while they are changing it */
export async function visit(keys, seat, { fetcher = web } = {}) {
  const invite = inviteOf(keys, seat), grant = await readGrant(invite, { known: seat.node || null, fetcher });
  if (!grant) return null;
  const object = await readTheirs(invite, grant, { fetcher }), value = object && await openTheirs(grant, object);
  return { node: { sign: grant.sign, box: grant.box }, sealed: object && b64(object), ...(value ? await theirs(keys, seat, value) : { records: null, has: null }), grant };
}
/** what the maker's log kept, with the grant they have now: for when the server has lost the visitor's own */
export const openKept = async (keys, seat, grant, sealed) => { const v = await openTheirs(grant, unb64(sealed)); return v ? theirs(keys, seat, v) : null; };
/** { records, has }: a record the maker wrote has `ours`, by the signature and not by what the visitor says */
async function theirs(keys, seat, value) {
  const records = recordsIn(value); for (const r of records) { const o = value.records[r.id]; if (o.by && await writtenBy(keys.sign.pub, seat.id, { id: r.id, t: o.t, v: o.v, at: o.at, by: o.by })) r.ours = true; }
  return { records, has: new Set(Object.keys(value.records || {})) };
}
/**
 * something written into one visitor's record -> what the maker's log keeps of it: { id, at, to, read }
 *   to     for the visitor alone: put there again until they have it, without the maker reading it again
 *   read   for the maker, under the key the visitor gives NOW. Once they change, remove or take back anything there is another key, and this does not open: the maker has it from their record, or not at all
 */
export async function write(keys, seat, grant, v, t = 'Reply') {
  const note = { id: random(8), t: String(t).slice(0, 80), v, at: Date.now() }; note.by = await signNote(keys.sign.priv, seat.id, note);
  return { id: note.id, at: note.at, to: b64(await sealTo(seat.node.box, `${seat.id}|note`, note)), read: b64(await lockWith(grant.k, `note|${seat.id}|${note.id}`, { v: note.v })) };
}
export const openNote = async (grant, seat, n) => { try { return (await unlockWith(grant.k, `note|${seat.id}|${n.id}`, unb64(n.read)))?.v || null; } catch { return null; } };
/** the visitor does not have these yet. `has`: every id in their record, the removed ones too */
export const waiting = (notes, has) => (notes || []).filter((n) => !has.has(n.id));
/** put there what was written to one visitor and is waiting for them: only they can read it */
export const say = async (keys, seat, notes, { fetcher = web } = {}) => publishView({ ...inviteOf(keys, seat), viewBox: await sha(`foldbase-app-view|${keys.own}|${seat.id}`) }, seat.node, { notes: notes.map((n) => n.to) }, { fetcher });

const word = (v) => (typeof v === 'string' ? v.slice(0, 20000) : typeof v === 'number' || typeof v === 'boolean' ? v : v && typeof v === 'object' && typeof v.name === 'string' && typeof v.data === 'string' && v.data.startsWith('data:') ? { name: v.name.slice(0, 120), data: v.data } : v == null ? '' : JSON.stringify(v).slice(0, 2000));
/** a stranger's input: only values of these shapes, and only so many */
export function recordsIn(value) {
  if (!value || !value.records || typeof value.records !== 'object') return [];
  return Object.entries(value.records).filter(([, r]) => r && !r.gone && r.v && typeof r.v === 'object').slice(0, 5000)
    .map(([id, r]) => ({ id, t: String(r.t).slice(0, 80), at: Number(r.at) || 0, v: Object.fromEntries(Object.entries(r.v).slice(0, 200).map(([k, v]) => [k.slice(0, 120), Array.isArray(v) ? v.slice(0, 50).map(word) : word(v)])) })).sort((a, b) => a.at - b.at);
}

/* ---- in the log ---- */
/**
 * entries -> { apps: Map(id -> { id, name, spec, html, show, keys, live }), seats: Map(app -> Map(seat -> { id, app, who, sealed, at })), said: Map(app:seat -> { seal }) }
 *   live   what is out now, or null. Every press of Publish is an entry; what was changed since is a draft
 * Everybody in a space can write every kind of entry, so what goes out to strangers is what the owner's devices wrote and nothing else. Anybody can turn an app off.
 */
export function foldApps(entries, { owns } = {}) {
  told(owns);
  const apps = new Map(), seats = new Map(), said = new Map();
  for (const e of entries) {
    const b = e.body; if (!b) continue;
    if (e.op === 'madeapp=' && typeof b.id === 'string') {
      const had = apps.get(b.id);
      if (b.off === true) { if (had) had.live = null; continue; }
      if (!owns(e)) continue;
      if (b.gone === true) { apps.delete(b.id); continue; }
      const now = { id: b.id, name: String(b.name || ''), spec: b.spec || null, html: b.html || '', show: b.show || null, about: b.about || null, keys: b.keys || had?.keys || null };
      apps.set(b.id, { ...now, live: b.live === true ? now : had?.live || null });
    } else if (e.op === 'pdata=' && typeof b.app === 'string' && owns(e)) { if (!seats.has(b.app)) seats.set(b.app, new Map()); seats.get(b.app).set(b.id, { id: b.id, app: b.app, who: b.who, sealed: b.sealed, at: b.at }); }
    else if (e.op === 'madesay=' && owns(e)) said.set(b.id, b);
  }
  return { apps, seats, said };
}
/** the rows of a table everybody sees: the columns the maker chose, by name. `db` is materialize(entries) */
export function shownRows(db, show) {
  const t = show && db.tables.find((x) => x.id === show.tb); if (!t) return [];
  const cols = t.columns.filter((c) => show.fields.includes(c.id));
  return cols.length ? t.rows.slice(0, MOST_SHOWN).map((r) => Object.fromEntries(cols.map((c) => [c.name, r.v[c.id] ?? '']))) : [];
}
