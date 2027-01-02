// engine.mjs: the page's database as a real pharos. The page used an in-memory array `LOG` of its own entries; this keeps that array's SHAPE as a live
// VIEW over pharos entries, so the page's fold and UI are unchanged, while everything underneath is real: pharos entries (cell, kind, addr, of, seen,
// content-addressed ids), Ed25519 signatures through device-key grants, an encrypted store on OPFS or IndexedDB, and file contents kept encrypted too.
//
//   const space = await openSpace({ name, backend, blobBackend, cells });
//   const e = space.append('cell=', { tb, rid, fid, v });   // sync: woven and appended at once; saving to disk and signing follow within a moment
//   space.view()      -> [{ id, writer, seq, ts, op, body, sig, ok, addr, br }]   (the page's LOG, as the open branch shows it; with no branches, every entry)
//   await space.settle()  // wait until everything so far is signed and saved
import { claimOnce } from './once.mjs';
import * as Turn from './keys/sig-pattern/auto-rotate.mjs';
import * as core from './vendor/pharos/core.mjs';
import * as B from './vendor/pharos/browser-store.mjs';
import * as SEAL from './keys/seg-figure/sealed.mjs';
import * as I from './vendor/pharos/identity-pure.mjs';
import * as A from './vendor/pharos/access.mjs';
import * as C from './vendor/pharos/carrier.mjs';
import * as T from './vendor/pharos/transport.mjs';
import * as Loc from './vendor/pharos/locator.mjs';
import { vetRoute, hostsOf, isLoopbackRoute, internalHost, unreachableHere, routeHost, isOnionHost } from './route-policy.mjs';
import { ids as networkIds, nodeId as nodeIdOf } from './network-id.mjs';
import { plan as networkPlan } from './network-plan.mjs';
import { routeMemory, unreachable } from './route-memory.mjs';
import { deviceTrails } from './route-trails.mjs';
import { routeActivity } from './route-activity.mjs';
import { makeLane, wordOf, readAhead, turns as takeTurns } from './lane.mjs';
import * as Sw from './sweep.mjs';
import { makePlaceCare } from './place-care.mjs';
import { makeReaper, deleteLines, blobNameUnder } from './place-delete.mjs';
import * as Nostr from './nostr.mjs';
import { nostrShelf } from './nostr-shelf.mjs';
import * as Ap from './ap.mjs';
import * as At from './atproto.mjs';
import { outlookCarrier } from './outlook.mjs';
import { jmapCarrier } from './jmap.mjs';
import { gmailRoute } from './gmail-store.mjs';
import { googlePlace } from './google-login.mjs';
import { driveCarrier } from './gdrive.mjs';
import { matrixCarrier, matrixSession } from './matrix-shelf.mjs';
import { inboxAccounts } from './inbox/client.mjs';
import { gate } from './vendor/pharos/gate.mjs';
import { forgettable } from './forget.mjs';
import * as N from './net.mjs';
import { paying } from './relay-work.mjs';
import * as V from './veil.mjs';
import { keepEras, readEras } from './keys/rec-pattern/eras.mjs';
import { approvals } from './pim-trust.mjs';
import * as OwnList from './keys/con-figure/own-list.mjs';
import { fileRecords } from './keys/seg-figure/file-record.mjs';
import { deadSet } from './history.mjs';
import { ownerFields } from './owner-fields.mjs';
import { endings } from './hyphae/endings.mjs';
import * as OD from './owner-delete.mjs';   // deleting from another of one's devices, and what is hidden
import * as BX from './keys/def-ground/box.mjs';
import * as W from './writers.mjs';
import * as F from './space-file.mjs';
import { peerLinks } from './peers.mjs';
import { makePeersFirst } from './peers-first.mjs';
import { iceOf } from './turn.mjs';
import * as Beside from './keys/ins-figure/beside.mjs';
import { makeShadow, guard as guardShadow } from './commons-shadow.mjs';
import { makePacer } from './commons-pace.mjs';
import { makeLadder } from './commons-repair.mjs';
import { labelOf } from './commons-trace.mjs';
import * as G from './graph.mjs';
import { makeName } from './naming.mjs';
import * as Br from './branches.mjs';
import { keptList } from './viewkept.mjs';
import { rowsByWriter } from './whose.mjs';
import { fileHomes } from './file-homes.mjs';
import { syncMap, deviceOf as syncDeviceOf } from './syncmap.mjs';
import { openWitness } from './witness.mjs';
import { makeReadings } from './readings.mjs';
import * as E from './keys/ins-figure/envelope.mjs';
import * as PQ from './keys/con-figure/pq-wrap.mjs';
import { pinStatus } from './keys/eva-pattern/pin-head.mjs';
import { makePacer as makeIdlePacer } from './pacing.mjs';
import { makePulse } from './pulse.mjs';
import { watchRelay } from './push-watch.mjs';
import { liveNotes } from './live-note.mjs';
import * as Delta from './delta.mjs';
import { webdavCarrier } from './webdav-carrier.mjs';
import { deviceCode, sameCode, stillVerified } from './keys/ins-figure/welcome.mjs';
import { kindTable, HYPHAE_KINDS } from './hyphae/kinds.mjs';
import { bulkOf, piecesOf, partsIn } from './hyphae/bulk.mjs';
import { piecedBlobs, gearFor, packRecipe, unpackRecipe, PIECE_TYPE } from './pieced.mjs';
import { makeBulkLane } from './bulk-lane.mjs';
import { beatsShuffleNull } from './commons-dmd.mjs';
import { makeLineShare } from './hyphae/line-share.mjs';
import { makeBigFolders } from './big-folder.mjs';
import { privateFolder, ownStorage, isShared } from './bulk-places.mjs';
import { LANES } from './limits.mjs';
import { pruneSet } from './hyphae/prune.mjs';
import * as Rules from './hyphae/rules.mjs';
import * as Reseal from './hyphae/reseal.mjs';
import { makePeerReluctance, observeVerified } from './commons-peer.mjs';
import { orderDirectPeers } from './commons-transport.mjs';
import { APP_KINDS } from './kinds.mjs';
import { withApp } from './space-app.mjs';
import { serveFiles as serveSpaceFiles, listFiles as listSpaceFiles } from './file-gateway.mjs';
import { repack as runRepack, safety as safetyOf, liveFileEntries, operatorOf } from './repack.mjs';
import { makeRedundancy } from './redundancy.mjs';
import { shredFile, shredAudit as auditShred } from './shred.mjs';
import { makeSecurity, observationsOf } from './commons-security.mjs';
import { makeSuspect } from './suspect.mjs';
import { ahead as hashAhead, aheadOfStore } from './hash-ahead.mjs';
import { startOf, toKeep, stillWhole } from './read-whole.mjs';
import { DEPS, starterBundle } from './vaccine-makers.mjs';

// the page's operation names  ->  [pharos kind, cell]. Creating things is INS; setting a value on an existing thing is DEF (so two devices setting the
// same cell at once are reported as a held conflict, never silently resolved); a retraction is NUL; reading a file is EVA; linking a column to a
// vocabulary term is CON.
// The entry kinds: Hyphae's (hyphae/kinds.mjs) joined to Foldbase's (kinds.mjs). `openSpace({ kinds })` takes any list of descriptors in place of Foldbase's; with none given it is these. `OPS` is the default table,
// kept as an export for the catalog and tests that read it.
const DEFAULT_KINDS = kindTable(HYPHAE_KINDS, APP_KINDS);
export const OPS = DEFAULT_KINDS.ops;
const INFRA = new Set(['frame', 'kind', 'signature', 'capability', 'device-key', 'recovery', 'locator', 'safe-copy', 'ack', 'device-name', 'box-key', 'rekey']);
const HYPHAE_OWN = new Set(HYPHAE_KINDS.map((k) => k.kind));   // retractions, erasures, the founder's word on devices and rules, the account's records: never kept from a place for a while (peers-first.mjs)

const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
export const sha = (bytes) => hex(core.sha256(bytes));
export const keySecretOf = (what, key) => sha(new TextEncoder().encode(`eodb-key/1|${what}|${key}`));

// The page's own hashing silently dropped `undefined` fields; pharos refuses them (an undefined value has no canonical form). Normalise the same way the
// page did: undefined keys disappear, undefined array items and non-finite numbers become null, raw bytes stay bytes.
/** a device's own word about itself, as plain short text: another device wrote it, so what could reorder or hide text on a screen is taken out */
const ABOUT_KINDS = ['computer', 'phone', 'tablet', 'server'];
function aboutIn(body) {
  const a = body && body.about; if (!a || typeof a !== 'object') return null;
  const text = (v, n) => (typeof v === 'string' ? [...v.replace(/[\p{C}\u2028\u2029]/gu, '')].slice(0, n).join('').trim() : '');   // regex-ok: control and direction characters, not language
  const out = { computer: text(a.computer, 60), kind: ABOUT_KINDS.includes(a.kind) ? a.kind : '', system: text(a.system, 40) };
  return out.computer || out.kind || out.system ? out : null;
}
export function clean(v) {
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return v.map((x) => { const c = clean(x); return c === undefined ? null : c; });
  if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) { const c = clean(v[k]); if (c !== undefined) o[k] = c; } return o; }
  return null; // functions, symbols
}

const b64u = (str) => { const by = new TextEncoder().encode(str); let bin = ''; for (const x of by) bin += String.fromCharCode(x); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (t) => new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0)));
/* The short (v2) form of a share link, so its QR code stays coarse enough for a phone camera: the four 32-byte values are packed as raw bytes
   instead of hex inside base64 inside base64, and the invite is rebuilt from its seed and public key. A link whose invite is not the usual
   guest invite for this space stays in the long v1 form. */
const bytesB64u = (by) => { let bin = ''; for (const x of by) bin += String.fromCharCode(x); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64uBytes = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
const hexOf = (by) => [...by].map((x) => x.toString(16).padStart(2, '0')).join('');
const GUEST = { writer: 'guest.*', scope: ['*'], rights: ['read', 'write'], until: null };
const LINK_DAYS = 7;   // a scoped link joins for a week unless asked otherwise: a bearer link that never ends is the thing someone forgets
const weekFromNow = () => new Date(Date.now() + LINK_DAYS * 86400e3).toISOString();
const DEVICE_INVITE_MINUTES = 10;   // a per-device invite is shown once and scanned once: it outlives the showing, not the day
const soonFromNow = () => new Date(Date.now() + DEVICE_INVITE_MINUTES * 60e3).toISOString();
/** a link past its end, as THIS device's clock reads it: a fresh link on a device whose clock is ahead looks the same, and only the person can tell which, so the clock is named with the time it says */
const endedWords = () => `this link has ended: ask for a new one. If it is new, check this device's date and time: it says ${new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
/* A DEVICE LINK'S END IS THE END OF THE LINK, not of the device that came in by it. The other dated links (a person let in for an hour) end what they let in. A device link is told apart by what is signed:
   the maker's own invitation, to everything, dated at most DEVICE_INVITE_MINUTES after it was made. `cap` is from verifyAccess, `madeAt` the time on its entry. */
const isDeviceDoor = (cap, maker, madeAt) => !!cap.until && cap.grantedBy === maker && cap.writer === 'guest.*' && cap.scope.every((s) => s === '*') && Date.parse(cap.until) - Date.parse(madeAt) <= DEVICE_INVITE_MINUTES * 60e3 + 1000;
const MIRROR = { ...GUEST, rights: ['read'] };   // a mirror may read everything and write nothing
const TOR_WAIT_MS = 60_000;   // typed gap: how long one request over Tor is given (opening a way to an onion service alone can take many seconds)
const inviteOf = (log, seed, pub, grant = GUEST) => `pharos-invite:1:${b64u(JSON.stringify({ log, seed, pub, ...grant }))}`;
export function joinLink({ space, routes, key, root, invite, keys = [], eras = [], name, pin, ends }) {
  const i = A.parseInvite(invite), hex64 = (v) => /^[0-9a-f]{64}$/.test(v);   // regex-ok: key format
  if (pin !== undefined && !hex64(pin)) throw new core.PharosError('BAD_PIN', 'the pin in a link is an entry id: 64 hex digits');   // the id of the invite entry its maker wrote: PQ-FOLD-2026-12-22.md
  const is = (g) => JSON.stringify([i.writer, i.scope, i.rights]) === JSON.stringify(Object.values(g).slice(0, 3));   // an end date travels in the tail: a dated invite stays short enough for one QR code
  const usual = i.log === space && (is(GUEST) || is(MIRROR)) && (!i.until || typeof i.until === 'string') && [key, root, i.seed, i.pub].every(hex64);
  if (!usual) return `eodb-join:1:${b64u(JSON.stringify({ v: 1, space, routes, key, root, invite, ...(keys.length ? { keys } : {}), ...(eras.length ? { eras } : {}), ...(name ? { name } : {}), ...(pin ? { pin } : {}), ...(ends ? { ends } : {}) }))}`;
  const all4 = key + root + i.seed + i.pub, fixed = Uint8Array.from({ length: 128 }, (_, n) => parseInt(all4.slice(n * 2, n * 2 + 2), 16)), tail = ends ? [space, routes, keys, eras, name || '', (pin ? bytesB64u(Uint8Array.from({ length: 32 }, (_, n) => parseInt(pin.slice(n * 2, n * 2 + 2), 16))) : ''), i.until || '', ends] : i.until ? [space, routes, keys, eras, name || '', pin ? bytesB64u(Uint8Array.from({ length: 32 }, (_, n) => parseInt(pin.slice(n * 2, n * 2 + 2), 16))) : '', i.until] : pin ? [space, routes, keys, eras, name || '', bytesB64u(Uint8Array.from({ length: 32 }, (_, n) => parseInt(pin.slice(n * 2, n * 2 + 2), 16)))] : name ? [space, routes, keys, eras, name] : eras.length ? [space, routes, keys, eras] : keys.length ? [space, routes, keys] : [space, routes], rest = new TextEncoder().encode(JSON.stringify(tail));   // an older build reads the first two and ignores what follows
  const all = new Uint8Array(fixed.length + rest.length); all.set(fixed); all.set(rest, fixed.length);
  return `eodb-join:${is(MIRROR) ? 3 : 2}:${bytesB64u(all)}`;
}
function unpackV2(t, grant) {
  const by = b64uBytes(t); if (by.length <= 128) throw new Error('short');
  const [key, root, seed, pub] = [0, 32, 64, 96].map((o) => hexOf(by.subarray(o, o + 32)));
  const [space, routes, keys, eras, name, pin, until, ends] = JSON.parse(new TextDecoder().decode(by.subarray(128)));
  return { v: 2, space, routes, key, root, invite: inviteOf(space, seed, pub, typeof until === 'string' && until ? { ...grant, until } : grant), ...(typeof ends === 'string' && ends ? { ends } : {}), ...(Array.isArray(keys) && (keys.length || !ends) ? { keys } : {}), ...(Array.isArray(eras) && (eras.length || !ends) ? { eras } : {}), ...(typeof name === 'string' && name ? { name } : {}), ...(typeof pin === 'string' && pin.length === 43 ? (() => { try { const by = b64uBytes(pin); return by.length === 32 ? { pin: hexOf(by) } : {}; } catch (e) { return {}; } })() : {}) };   // the pin travels as 43 base64url characters in this layout (32 bytes), and is hex everywhere else
}
/** a share link: where the relay is, the key that seals the space's segments, the account key to trust, and a pharos invite for a guest device */
const IDENTITY = ['root-seed', 'device-seed', 'box-xw1', 'device-name', 'share', 'dm', 'space-key'];   // what a device is in a space (openSpace `adopt`)
const KEY_RING = 32;   // typed gap: a hand-set most of earlier network keys a link or a device keeps; a longer history of rotations drops the oldest
export function parseJoin(link) {
  const m = /^eodb-join:([123]):([A-Za-z0-9_-]+)$/.exec(String(link).trim()); if (!m) throw new core.PharosError('BAD_JOIN', 'not a share link');
  let b; try { b = m[1] === '1' ? JSON.parse(unb64u(m[2])) : unpackV2(m[2], m[1] === '3' ? MIRROR : GUEST); } catch (e) { throw new core.PharosError('BAD_JOIN', 'not a share link (malformed)'); }
  if (b && typeof b.relay === 'string' && !b.routes) b.routes = [`relay:${b.relay}`];
  if (!b || !Array.isArray(b.routes) || !b.routes.length || !b.routes.every((r) => typeof r === 'string' && /^[a-z]+:/.test(r)) || !/^[0-9a-f]{64}$/.test(b.key || '') || !/^[0-9a-f]{64}$/.test(b.root || '') || typeof b.invite !== 'string' || (b.space !== undefined && (typeof b.space !== 'string' || !b.space))) throw new core.PharosError('BAD_JOIN', 'not a share link (incomplete)');
  if (b.keys !== undefined && !(Array.isArray(b.keys) && b.keys.length <= KEY_RING && b.keys.every((k) => /^[0-9a-f]{64}$/.test(k)))) throw new core.PharosError('BAD_JOIN', 'not a share link (its earlier keys are malformed)');
  if (b.name !== undefined) b.name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : '';   // whoever gave the link named this device; empty is not a name
  if (!b.name) delete b.name;
  if (b.pin !== undefined && !(typeof b.pin === 'string' && /^[0-9a-f]{64}$/.test(b.pin))) throw new core.PharosError('BAD_JOIN', 'not a share link (its pin is malformed)');   // regex-ok: an id
  return b;
}

/* Checking an Ed25519 signature in plain JavaScript costs milliseconds, and the whole log is checked at every open. A signature that has
   verified once stays valid, so its fingerprint (key, signature, message) is remembered, and saved inside the encrypted store: the next
   unlock only checks what is new. Only successes are saved; one that failed is remembered while the app is open, or a log holding false ones would check them again at every look. */
const FAILED_MAX = 20_000;
const verified = new Set(), failed = new Set(), enc8 = new TextEncoder();
/* The fingerprint is a hash made in JavaScript, and every redraw asks again about the same few signatures (members(), each linked device's key): with no compiler (GrapheneOS's web view) that hashing was most of a redraw. So what verified while the app
   is open is also known by its very text, key, signature and message, which the browser compares itself. latin1 gives each byte its own character, so two messages are one text only when they are the same bytes. Typed gap: TOLD_MOST is hand-set. */
const TOLD_MOST = 4_000_000, told = new Set(), latin1 = new TextDecoder('latin1'); let toldSize = 0;
const tell = (text) => { if (text.length > TOLD_MOST >> 4) return; if (toldSize + text.length > TOLD_MOST) { told.clear(); toldSize = 0; } told.add(text); toldSize += text.length; };
function rememberVerified() {
  const base = I.provider;
  I.useCrypto({ ...base, verify(pub, bytes, sig) {
    const text = `${pub}|${sig}|${latin1.decode(bytes)}`; if (told.has(text)) return true;
    const head = enc8.encode(`${pub}|${sig}|`), all = new Uint8Array(head.length + bytes.length); all.set(head); all.set(bytes, head.length);
    const k = hex(core.sha256(all)); if (verified.has(k)) { tell(text); return true; } if (failed.has(k)) return false;
    const ok = base.verify(pub, bytes, sig); if (ok) { verified.add(k); tell(text); } else { if (failed.size >= FAILED_MAX) failed.clear(); failed.add(k); } return ok;
  } });
}
/* What may enter from the network, on top of the vendored gate. The gate lets signatures, capabilities and device keys in unexamined, so one
   malformed one could stop this space syncing or even opening; and it lets any device with write access retract the founder's schema or
   other devices' grants, or speak as the founder. Typed gap: the shape checks belong upstream in pharos (gate.mjs, access.mjs). */
const HEX = (n) => (v) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);   // regex-ok: key format
const strs = (a, max) => Array.isArray(a) && a.length <= max && a.every((x) => typeof x === 'string' && x.length <= 512);
// A public form carried by Matrix names a homeserver that every collecting device then calls. From a linked device that must not be an address inside
// someone's network. (Where an inbox is, is decided by inboxAccounts().)
const callsInside = (body) => {
  let hs; try { hs = JSON.parse(body.json).matrix?.inbox?.hs; } catch { return false; }
  if (hs === undefined) return false;
  try { const u = new URL(hs); return u.protocol !== 'https:' || internalHost(u.hostname); } catch { return true; }
};
const aiName = (name) => { if (name !== 'ai-audit' && name !== 'ai-leases') throw new Error('no such AI record'); return name; };
// what a person's own mail accounts leave in a space (pim.mjs): a space with any of it is not opened to other people (setAudience)
const PERSONAL_KINDS = new Set(['dm-pair', 'dm-invite', 'dm-in', 'dm-out', 'radio', 'radio-out', 'mesh', 'mesh-out', 'mesh-key', 'mail', 'mail-out', 'cal', 'cal-out', 'contact', 'contact-out', 'pim-cred', 'pim-key', 'pim-acct', 'acct-rec', 'acct-join', 'acct-journal', 'acct-ai', 'acct-way']);   // what a space holds that must stay among the person's own devices: their mail, and the list of those devices (the account's own log)
const FOUNDER_ONLY = new Set(['frame', 'kind', 'device-name', 'rekey', 'ice-set', 'device-set']);   // the last says where devices send and which are admins/always-on
// a file passed by hand (space-file.mjs) is a route only while someone is holding it: a sync pass never dials it
const BY_HAND = 'file:by-hand';
const isHand = (uri) => uri.startsWith('file:');
const DROP_MAX = 4096;   // the most a relay takes in a one-time drop (relay.mjs): more than that is not an introduction
// browser to browser (peers.mjs). One address stands for whichever devices of the space are connected right now.
const DIRECT = 'webrtc:peers';
const LANE_FILE = 1024 * 1024;   // typed gap: hand-set. A file up to this goes to each place beside the pass (lane.mjs)
const LATE_PIECE_MS = 20_000;   // typed gap: hand-set. A piece a place has not taken in this long is free for another
const FETCH_GRACE_MS = 8000;   // typed gap: hand-set. How long a place is left to give a piece before another is asked for it too
const LOOK_GRACE_MS = 500;   // typed gap: hand-set. How long a send waits for the OTHER places to say whether the key has changed (keyFirst)
const CALM_BEATS = 24;   // typed gap: hand-set. While nothing changes a full pass still runs every this many beats, and at least every PUSH_SAFETY_MS
const PUSH_SAFETY_MS = 60_000;   // typed gap: how long a place that pushes (push-watch.mjs) is left unasked at most
const isDirect = (uri) => uri.startsWith('webrtc:');
/* A NEW KEY FOR THOSE WHO STAY. Taking a device away means everything written afterwards is sealed under a key it never receives. Each
   device publishes a box key (signed by its device key, so nobody can swap it); the founder seals the new space key to each one that
   stays, in a `rekey` entry signed by the account key.
   THE KEY AGREEMENT IS pq-wrap.mjs's, and it has ONE suite: a box key is "xw1." and 1216 bytes (X-Wing: X25519 + ML-KEM-768). There is no older kind to write to: until 2026-12-22 a wrap to a device that
   had published a P-256 point was still written, and that was the one place a recorded rekey was not safe against a quantum adversary; the Fold had not launched, so that path was deleted (PQ-FOLD-2026-12-22.md, F3). */
const boxMsg = (log, b) => enc8.encode(`eodb-box/1|${log}|${b.device}|${b.box}`);
// a serving node's key for sealed model requests (infer.mjs), signed by its device key in the same way. Its own purpose, so neither signature is read as the other.
const inferMsg = (log, c) => enc8.encode(`eodb-infer-box/1|${log}|${c.pub}|${c.box}`);
// signed over a fixed order: the log keeps bodies in its own key order, not the writer's. A hybrid wrap signs its suite too (PQ.rekeyFields), so an older entry keeps the bytes it was signed over.
const rekeyMsg = (log, b) => enc8.encode(`eodb-rekey/1|${log}|${b.from}|${JSON.stringify(Object.keys(b.wraps).sort().map((k) => [k, ...PQ.rekeyFields(b.wraps[k])]))}`);
export const boxKeyValid = (log, b) => !!b && HEX(64)(b.device) && typeof b.box === 'string' && PQ.isWrapKey(b.box) && HEX(128)(b.sig) && I.verifyBytes(b.device, boxMsg(log, b), b.sig) && PQ.takesWrap(b.box);
const keyId = (key) => hex(core.sha256(enc8.encode(`eodb-keyid/1|${key}`))).slice(0, 32);
/** what a wrap is for, bound into a hybrid wrap so that one made for a key change does not open as a sealed message, nor the reverse (an older wrap carries no such binding) */
const rekeyAad = (log, from) => `eodb-rekey/1|${log}|${from}`, sealAad = (box) => `eodb-seal/1|${box}`;
// An invitation sealed to a device says, INSIDE the seal, who wrote it, its id, the device it is for and what it is for. The seal is bound only to the device's key (an older P-256
// one to nothing at all), and anyone can seal to a key, so a member could copy another member's sealed invitation and post it again as its own, under another id or purpose; the
// device listed it as from the copier (found 2026-12-14). A copy does not agree with the entry it rides in and is not listed. A link sealed bare, the shape before, says
// none of this and is not listed either: such an invitation is sent again. Typed gap: the other things sealed to a device in the log (pim-cred+, a "where" answer) are
// not bound to their writer this way yet; each needs its own look at what a copy could do.
const INVITE = 'eodb-invite/2';
const inviteText = (f) => JSON.stringify({ v: INVITE, by: f.by, id: f.id, to: f.to, purpose: f.purpose, link: f.link });
const inviteLink = (text, e) => {
  let f = null; try { f = JSON.parse(text); } catch (err) { return null; }
  return f && f.v === INVITE && f.by === e.by && f.id === e.body.id && f.to === e.body.to && f.purpose === e.body.purpose && typeof f.link === 'string' ? f.link : null;
};
const wrapKey = (box, payloadHex, aad) => PQ.wrapKey(box, payloadHex, { aad });
function scopeLookups(byId) {
  var tbWs = new Map(), docWs = new Map(), fileWs = new Map();
  byId.forEach(function (e) {
    if (!e || !e.body) return;
    if (e.kind === 'tb' && e.body.id && e.body.ws) tbWs.set(e.body.id, e.body.ws);
    else if (e.kind === 'doc' && e.body.id && e.body.ws) docWs.set(e.body.id, e.body.ws);
    else if (e.kind === 'file' && e.body.hash && e.body.ws) fileWs.set(e.body.hash, e.body.ws);
  });
  return { tbWs: tbWs, docWs: docWs, fileWs: fileWs };
}
function keptEntry(e, kept, byId, look) {
  if (!kept) return true;
  if (typeof e.kind === 'string' && INFRA.has(e.kind)) return true;
  if (typeof e.addr === 'string' && kept.prefixes.some(function (p) { return e.addr === p || e.addr.indexOf(p) === 0; })) return true;
  if (e.of && e.of.some(function (id) { return byId.has(id); })) return true;
  var b = e.body || {};
  if (typeof b.ws === 'string' && kept.dbs.indexOf(b.ws) >= 0) return true;
  if (typeof b.doc === 'string' && look.docWs.has(b.doc) && kept.dbs.indexOf(look.docWs.get(b.doc)) >= 0) return true;
  if (typeof b.tb === 'string' && look.tbWs.has(b.tb) && kept.dbs.indexOf(look.tbWs.get(b.tb)) >= 0) return true;
  if (typeof b.src === 'string' && look.tbWs.has(b.src) && kept.dbs.indexOf(look.tbWs.get(b.src)) >= 0) return true;
  if (typeof b.hash === 'string' && look.fileWs.has(b.hash) && kept.dbs.indexOf(look.fileWs.get(b.hash)) >= 0) return true;
  if (typeof b.ref === 'string' && ((look.fileWs.has(b.ref) && kept.dbs.indexOf(look.fileWs.get(b.ref)) >= 0) || (look.docWs.has(b.ref) && kept.dbs.indexOf(look.docWs.get(b.ref)) >= 0))) return true;
  return false;
}
const plain = (b) => !!b && typeof b === 'object' && !Array.isArray(b) && !(b instanceof Uint8Array);
const SELF_PROVEN = new Set(['signature', 'capability', 'device-key', 'box-key']);
/** what the maker set for everybody: only the maker takes it back */
const MAKERS_WORD = new Set(['locator', 'device-set', 'rule-set', 'profile', 'inbox', 'inbox-set']);
/** the entries a withdrawal is about: what it names, and, where that is itself a withdrawal, what that one took back (undefined: not here). Taking back a withdrawal puts the thing in force again. */
function aboutOf(e, get) {
  const out = [], seen = new Set(), todo = [...(e.of || [])];
  while (todo.length) { const id = todo.pop(); if (seen.has(id)) continue; seen.add(id); const t = get(id); out.push(t); if (t && t.kind === 'retract') for (const x of t.of || []) todo.push(x); }
  return out;
}
/** why an entry a device let in by a link wrote never counts, whoever signed it (null: nothing against it). Asked at the door, and of what a log already holds. */
function barredGuest(e, get) {
  if (!String(e.by).startsWith('guest.')) return null;
  if (!plain(e.body)) return 'malformed body';
  if (e.kind === 'locator' && !(typeof e.body.uri === 'string' && typeof e.body.scope === 'string')) return 'malformed body';
  if (e.kind === 'retract' && aboutOf(e, get).some((t) => t && MAKERS_WORD.has(t.kind) && !String(t.by).startsWith('guest.'))) return 'a linked device cannot withdraw what the maker set';
  return null;
}
const PROOF_MAX = 40_000;   // typed gap: hand-set, above a grant for 64 areas with the longest names. The ids an entry lists are counted apart
const oversize = (e) => JSON.stringify(e).length > PROOF_MAX + 80 * (e.seen.length + (e.kind === 'signature' ? e.body.ids.length : 0));
const capTrue = (log, b) => I.verifyBytes(b.grantedBy, enc8.encode(`pharos-cap/1\n${log}\n${b.subject}\n${b.writer}\n${[...b.scope].sort().join(',')}\n${[...b.rights].sort().join(',')}\n${b.from || ''}\n${b.until || ''}`), b.sig);   // the text access.mjs signs
/* The same check, by the same code, made while a piece is coming in and the screen has its turns, so that judging what came finds it made (rememberVerified). It decides nothing: an entry that is not shaped like a proof is left to `admission`.
   Not the browser's own Ed25519: what it takes and what ours takes differ at the edges, and two devices must never disagree about one signature. */
export const proveEarly = (log, e) => {
  const b = e && e.body; if (!b) return;
  if (e.kind === 'signature' && HEX(64)(b.key) && HEX(128)(b.sig) && strs(b.ids, 5000) && b.ids.length) I.verifyBytes(b.key, enc8.encode(`pharos-sig/1\n${log}\n${[...b.ids].sort().join('\n')}`), b.sig);
  else if (e.kind === 'capability' && HEX(64)(b.grantedBy) && HEX(128)(b.sig) && strs(b.scope, 64) && strs(b.rights, 3)) capTrue(log, b);
};
/** `addrOf(kind, body, address)`: is that an address this kind makes from this body? (only asked of what is written under a grant for a part of the space) */
export function admission(inner, h, keptFn, roots = {}, addrOf = null, isItem = () => false) {
  const shaped = (e) => {
    const b = e.body;
    if (e.of !== undefined && !strs(e.of, 5000)) return 'malformed links';
    if (e.kind === 'signature') return b && HEX(64)(b.key) && HEX(128)(b.sig) && strs(b.ids, 5000) && b.ids.length && I.verifyBytes(b.key, enc8.encode(`pharos-sig/1\n${h.name}\n${[...b.ids].sort().join('\n')}`), b.sig) && !oversize(e) ? null : 'malformed or false signature';
    if (e.kind === 'capability') return b && HEX(64)(b.subject) && HEX(64)(b.grantedBy) && HEX(128)(b.sig) && typeof b.writer === 'string' && strs(b.scope, 64) && strs(b.rights, 3) && [b.from, b.until].every((v) => v == null || typeof v === 'string') && !oversize(e) && capTrue(h.name, b) ? null : 'malformed or false grant';
    if (e.kind === 'box-key' && oversize(e)) return 'malformed key';
    if (e.kind === 'device-key') return 'grants here are capabilities';   // nothing of ours writes one, and the gate lets any through
    return null;
  };
  /** every key a chain of true grants reaches from the account, taken back since or not: what a removed device signed is still needed. A key outside it says nothing yet, and waits. */
  const known = (all) => {
    const from = new Map(), keys = new Set(Object.keys(roots)), todo = [...keys];
    for (const e of all) if (e.kind === 'capability' && !shaped(e)) (from.get(e.body.grantedBy) || from.set(e.body.grantedBy, []).get(e.body.grantedBy)).push(e.body);
    const granters = new Set(keys);
    while (todo.length) for (const c of from.get(todo.pop()) || []) { keys.add(c.subject); if (c.rights.includes('grant') && !granters.has(c.subject)) { granters.add(c.subject); todo.push(c.subject); } }
    return { keys, granters };
  };
  /** of `ents`, what is written under a grant for a part of the space and is about something outside that part: the address is the writer's to choose, so it has to be the one the entry's content makes */
  const outside = (ents, byId) => {
    const all = [...byId.values()], narrow = (c) => !c.scope.includes('*');
    if (!addrOf || !all.some((e) => e.kind === 'capability' && e.body && Array.isArray(e.body.scope) && e.body.writer !== undefined && narrow(e.body))) return [];
    const caps = A.verifyAccess(core.overlay(h.name, all), { roots }).caps, signed = W.signersOf(h.name, all, new Set(ents.map((e) => e.id)));
    return ents.filter((e) => {
      const keys = signed.get(e.id) || [], under = caps.filter((c) => keys.includes(c.subject) && W.grants(c, e));
      if (keys.some((k) => roots[k]) || !under.length || under.some((c) => !narrow(c))) return false;
      if (e.kind !== 'retract') return !addrOf(e.kind, e.body, e.addr);
      return !under.some((c) => e.of.every((id) => { const x = byId.get(id); return !!x && c.scope.some((p) => x.addr.startsWith(p)); }));
    });
  };
  const filter = (replica, cands) => {
    const why = new Map(), byId = new Map(core.entries(replica).concat(cands).map((e) => [e.id, e]));
    var kk = keptFn ? keptFn() : null;
    var look = kk ? scopeLookups(byId) : null;
    const who = Object.keys(roots).length ? known(byId.values()) : null;
    const fine = cands.filter((e) => {
      let no = shaped(e); const guest = String(e.by).startsWith('guest.');
      if (!no && kk && !keptEntry(e, kk, byId, look)) no = 'outside what this device keeps';
      if (!no && who) {
        if (e.kind === 'capability' && !who.granters.has(e.body.grantedBy)) no = 'signed by a key that holds no right to grant here';
        else if (e.kind === 'signature' && !who.keys.has(e.body.key)) no = 'signed by a key that holds no grant here';
        else if (e.kind === 'box-key' && plain(e.body) && !who.keys.has(e.body.device)) no = 'a key for a device that holds no grant here';
      }
      if (!no && guest) no = barredGuest(e, (id) => byId.get(id));
      if (!no && guest) {
        if (FOUNDER_ONLY.has(e.kind)) no = 'only the founder writes this';
        else if (e.kind === 'tombstone' || e.kind === 'kept-at') no = 'a linked device cannot erase or move stored content';
        else if (e.kind === 'retract' && aboutOf(e, (id) => byId.get(id)).some((t) => t && (t.kind === 'capability' || FOUNDER_ONLY.has(t.kind)))) no = 'a linked device cannot withdraw grants or the schema';
        else if (e.kind === 'retract' && aboutOf(e, (id) => byId.get(id)).some((t) => t && !String(t.by).startsWith('guest.'))) no = 'a linked device cannot withdraw another writer\'s entry';
        else if (e.kind === 'retract' && aboutOf(e, (id) => byId.get(id)).some((t) => t && isItem(t.kind) && OD.deviceName(t.by) !== OD.deviceName(e.by))) no = 'a linked device deletes only what it added';
        else if (e.kind === 'retract' && aboutOf(e, (id) => byId.get(id)).some((t) => !t)) no = 'what it withdraws has not arrived';   // judged when it has: let in now, it would hold against a target it may not touch
        else if ((e.kind === 'form' || e.kind === 'form-set') && callsInside(e.body)) no = 'a linked device cannot send others to a private address';
        else if (e.kind === 'profile' && !String(e.body && e.body.account).startsWith(String(e.by).split('.')[1])) no = 'a device may only describe itself';
      }
      if (no) why.set(e.id, no); return !no;
    });
    // a box key proves itself (signed by the device key it names), so a view-only device, which may write nothing else, can publish one
    const boxes = fine.filter((e) => e.kind === 'box-key');
    const r = inner.filter(replica, fine.filter((e) => e.kind !== 'box-key')); for (const [id, w] of why) r.why.set(id, w);
    for (const e of fine) if (r.why.get(e.id) === A.NOT_SEEN) r.ok.add(e.id);   // written under a grant with dates: held, so that one of the maker's devices can sign for it in time (recompute), and neither counted nor shown until one has
    for (const id of W.misnamedArriving(h.name, fine, [...byId.values()], roots)) if (r.ok.delete(id)) r.why.set(id, W.NOT_THEIRS);   // whose a name is (writers.mjs)
    for (const e of outside(fine.filter((x) => r.ok.has(x.id) && !SELF_PROVEN.has(x.kind)), byId)) { r.ok.delete(e.id); r.why.set(e.id, 'outside the key\'s scope'); }
    for (const e of boxes) if (boxKeyValid(h.name, e.body)) r.ok.add(e.id); else r.why.set(e.id, 'not signed by the device it names');
    return r;
  };
  const admit = async (...a) => inner(...a); admit.filter = filter; return admit;
}
export async function openSpace({ name = 'eodb', backend, blobBackend, cells, tab, passphrase, iterations, join, file, rtc, autosync = true, syncMs = 2500, bulk = {}, idlePace = false, push = true, quick = true, retryMs, adapters = {}, live, names = [], cache = null, holdEverything = false, dm = null, beside = null, reach, commons = false, pace = false, repair = false, hiding = false, veil = false, eras = {}, rotation = {}, retellMs = 3_600_000, kinds = null, extend = kinds ? [] : [withApp], vaccineMakers = [], software = [], myDevices = [], redundancy = false, placeCare = false, peersFirst = true, myStore = '', carry = null, shelf = {}, google = null, adopt = null, as = null, pieces = true, trails = deviceTrails, copies = 0, soon: soonJoin = false } = {}) {   // `soon`: a join opens as soon as one place has brought what it needs, and does not wait for the others
  // `copies`: a file's pieces are spread so that each is at this many places that fail apart, not at all of them (0: all of them)
  // this space's table of entry kinds: Hyphae's, and the app's (Foldbase's unless the caller gives its own)
  const K = kinds ? kindTable(HYPHAE_KINDS, kinds) : DEFAULT_KINDS, OPS = K.ops, KIND_OP = K.kindOp, BK = bulkOf(K);   // BK: which entries hold bytes outside the log, and where they are kept: asked of the table (hyphae/bulk.mjs)
  // a kind's `scope` hook (kinds.mjs): whether an entry is a database, and which address prefixes it puts in a link made for chosen databases
  const scopeHook = (op, name) => { const d = K.descriptor(op); return d && d.scope && d.scope[name] ? d.scope[name] : null; };
  /** could this kind have made this address from this body? The part a kind draws fresh each time (its nonce) may be anything */
  const addressed = (kind, body, addr) => {
    if (kind === 'locator') return addr === `locator:${body.scope}:${body.uri}`;
    const d = K.descriptor(KIND_OP[kind]); if (!d) return false;
    let parts; try { parts = d.addr(body, () => '\n').split('\n'); } catch (e) { return false; }
    return parts.length === 1 ? addr === parts[0] : addr.startsWith(parts[0]) && addr.endsWith(parts.at(-1)) && addr.length > parts.join('').length;
  };
  /** a thing a person makes and deletes (the descriptor says so) */
  const isItem = (kind) => !!K.descriptor(KIND_OP[kind])?.item;
  const databaseOf = (e) => { const f = e && e.body ? scopeHook(e.op, 'database') : null; return f ? f(e.body) : null; };
  // `reach` ({ onion, torOnly }) is what THIS node can reach, said by the program that runs it (headless.mjs) and by nothing else: no entry, link or file
  // changes it. It only ever narrows what is dialed (route-policy.mjs). It does not itself send anything through Tor: tor.mjs does that, for the process.
  // `directOnly`: one of the person's devices to another and no other way, whatever a link or the log names. `introduce`: () -> relays (addresses) where two of them may leave each other the sealed note that lets them
  // connect (`intro` below). Nothing of the space is ever put there or asked for there: they are not places of it, and are in no link, list or entry.
  const torOnly = !!(reach && reach.torOnly), meeting = () => (reach && reach.directOnly && typeof reach.introduce === 'function' && !torOnly ? reach.introduce() : []), refusedHere = (uri) => unreachableHere(uri, reach);
  const waitFor = (uri) => (reach && (torOnly || isOnionHost(routeHost(uri) || '')) ? TOR_WAIT_MS : undefined);
  if (!backend || !blobBackend || !cells) throw new Error('openSpace needs backend, blobBackend and cells');
  core.configure({ cells }); I.usePure(); rememberVerified();
  // both stores stretch the password, each with its own salt: done side by side, an unlock pays for one
  const [store, blobStore] = await Promise.all([B.openBrowserStore({ name, backend, passphrase, iterations }), B.openBrowserStore({ name: `${name}-blobs`, backend: blobBackend, passphrase, iterations })]);
  try { const v = await store.getSecret('verified-sigs'); if (v) for (let i = 0; i + 32 <= v.length; i += 32) verified.add(hex(v.subarray(i, i + 32))); } catch (e) { /* unreadable: check everything again */ }
  let savedCount = -1, saving = false;
  const saveVerified = async () => { if (saving || verified.size === savedCount) return; saving = true; try { const n = verified.size, all = [...verified]; await store.putSecret('verified-sigs', unhex(all.join(''))); savedCount = n; } catch (e) { /* only a cache */ } finally { saving = false; } };

  // identity: an account (root) key and this device's key, kept encrypted beside the data. The root grants the device; the device signs.
  // (The root seed sits next to the device seed for now, so one stolen unlocked profile holds both; recovery and device-only storage are later work.)
  const seedOf = async (label) => { let s = await store.getSecret(label); let key; if (s) key = I.keyFromSeed(hex(s)); else { key = I.generateKey(); await store.putSecret(label, unhex(key.priv.slice(0, 64))); } return key; };
  const te = new TextEncoder(), td = new TextDecoder();
  // ONE IDENTITY ON SEVERAL OF A PERSON'S DEVICES (`adopt`: exportIdentity's answer, from the sealed list): this store is given the keys another of their devices has in this space, so whoever is at the other end sees one device
  // whichever of them answers. Only into an empty store. Until what the space holds has arrived, a restart goes on waiting for it instead of starting a second history under the same keys.
  if (adopt) {
    if (store.list().length || await store.getSecret('device-seed') || !adopt.secrets || !adopt.secrets.share) { store.close(); blobStore.close(); throw new core.PharosError('BAD_JOIN', 'these keys can only be put into an empty space'); }
    for (const [k, v] of Object.entries(adopt.secrets)) if (IDENTITY.includes(k)) await store.putSecret(k, b64uBytes(v));
    await store.putSecret('adopting', new Uint8Array([1]));
  }
  // `as`: { device, box }, 32 bytes each in hex, for a join: two of a person's devices that take the same way in, worked out from the same secret, come in as one device and not as two (connect.mjs)
  if (as && join && !(await store.getSecret('device-seed'))) { await store.putSecret('device-seed', unhex(as.device)); await store.putSecret('box-xw1', unhex(as.box)); }
  const adopting = !!(await store.getSecret('adopting').catch(() => null))?.[0];
  let share = null; const savedShare = await store.getSecret('share'); if (savedShare) share = JSON.parse(td.decode(savedShare));
  // the address behind a route that is a relay with boxes (box.mjs), else null
  const boxedBase = (uri) => { const i = uri.indexOf(':'), scheme = uri.slice(0, i), rest = uri.slice(i + 1); return scheme === 'relay' || scheme === 'http' ? rest : scheme === 'lora' ? rest.split('?')[0] : null; };
  // a mailbox reached with no token shows each key its own box (mailbox.mjs): it follows the key as a relay's box does
  const openBox = (uri) => !adapters.mailbox && uri.startsWith('mailbox:') && !N.parseMailboxRoute(uri).token;
  const keyed = (uri) => boxedBase(uri) !== null || openBox(uri) || uri.startsWith('nostrbox:');   // a public Nostr relay as a place: its name there is made from the key
  // keys for relays that let only their owner start a box: kept with this device's secrets, never in the log or a link
  let relayKeys = {}; try { const v = await store.getSecret('relay-keys'); if (v) relayKeys = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  const isGmail = (uri) => String(uri).startsWith('gmail:') && gmailRoute(String(uri).slice('gmail:'.length));
  // routes that exist only on THIS device (a bridge on 127.0.0.1 with its own token): kept with this device's secrets, never in the log, a link or a file. Another member could not use one, and the token is nobody else's.
  let localRoutes = []; try { const v = await store.getSecret('local-routes'); if (v) localRoutes = JSON.parse(td.decode(v)).filter((u) => isLoopbackRoute(u) || isGmail(u)); } catch (e) { /* none */ }
  // the person's own Google account as a place (gmail-store.mjs): { id, address, pass }, in this device's sealed store and nowhere else. `google` hands one over when a space is opened by a way in kept there.
  // `oauth`: signed in at Google. `hold`, where there is one, is what gets a new hour's token (gmail-read.mjs renew): as strong as an app password, and kept in the same place
  const googleOf = ({ id, address, pass, oauth = false, hold = null }) => ({ id, address: String(address), ...(oauth ? { oauth: true, ...(hold && hold.refresh ? { hold: { clientId: String(hold.clientId), clientSecret: String(hold.clientSecret), refresh: String(hold.refresh) } } : {}) } : { pass: String(pass) }) });
  let driveIn = null; try { const v = await store.getSecret('drive-signin'); if (v && v.length) driveIn = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  let googleIn = null; try { const v = await store.getSecret('google-signin'); if (v && v.length) googleIn = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  if (google) { googleIn = googleOf(google); await store.putSecret('google-signin', te.encode(JSON.stringify(googleIn))); if (!localRoutes.includes(`gmail:${google.id}`)) { localRoutes.push(`gmail:${google.id}`); await store.putSecret('local-routes', te.encode(JSON.stringify(localRoutes))); } }
  // what this device is (a node, or a server that stays on and keeps a full copy) and what the places only this device has are for: kept with this device's secrets
  let nodeRole = 'node', roleSaid = false; try { const v = await store.getSecret('node-role'); if (v && v.length) { roleSaid = true; if (td.decode(v) === 'server') nodeRole = 'server'; } } catch (e) { /* none */ }
  let localRoles = {}; try { const v = await store.getSecret('place-roles'); if (v) { const o = JSON.parse(td.decode(v)); for (const [u, r] of Object.entries(o)) if (r === 'dead-drop' || r === 'personal') localRoles[u] = r; } } catch (e) { /* none */ }
  // what this device keeps of the space: null is the whole space (the default; nothing changes). Set once, when joining on a narrowed link.
  let kept = null;
  try { const s = await store.getSecret('kept-scopes'); if (s) { const k = JSON.parse(td.decode(s)); if (k && Array.isArray(k.prefixes) && k.prefixes.length) kept = { dbs: Array.isArray(k.dbs) ? k.dbs : [], prefixes: k.prefixes }; } } catch (e) { /* whole space */ }
  let holdAll = holdEverything || nodeRole === 'server';   // a server keeps every file, as a headless node does
  // A link may only ever fill an EMPTY space: opening one over a space that already holds keys or entries would turn that space into the
  // link maker's guest and send them everything in it.
  if (!share && join && (store.list().length || await store.getSecret('root-seed'))) { store.close(); blobStore.close(); throw new core.PharosError('BAD_JOIN', 'this link cannot be opened into a space that already holds your data'); }
  if (!share && join && !file && !google && parseJoin(join).routes.every(isHand)) { store.close(); blobStore.close(); throw new core.PharosError('BAD_JOIN', 'this link goes with a file: open the file instead'); }
  // A link's end, checked here only as a courtesy to whoever opens it late: an app can leave this out. What closes an ended link is the change of key (closeDoors).
  if (!share && join && !file) { const ends = parseJoin(join).ends; if (ends && Date.parse(ends) < Date.now()) { store.close(); blobStore.close(); throw new core.PharosError('LINK_ENDED', endedWords()); } }
  if (!share && join) { const j = parseJoin(join); try { var keptScope = A.parseInvite(j.invite).scope || []; if (!(keptScope.length === 1 && keptScope[0] === '*') && keptScope.length) { var kp = keptScope.filter(function (s) { return typeof s === 'string'; }); var kw = kp.filter(function (s) { return s.indexOf('ws:') === 0 && s.indexOf(':', 3) < 0; }).map(function (s) { return s.slice(3); }); kept = { dbs: kw.slice(), prefixes: kp }; await store.putSecret('kept-scopes', te.encode(JSON.stringify(kept))); } } catch (e) { /* a bad invite fails the join itself */ } share = { role: 'guest', routes: j.routes, key: j.key, root: j.root, invite: j.invite, ...(j.space ? { space: j.space } : {}), ...(j.keys && j.keys.length ? { oldKeys: j.keys } : {}), ...(readEras(j.eras).length ? { eras: readEras(j.eras) } : {}), ...(j.name ? { joinName: j.name } : {}), ...(j.pin ? { pin: j.pin } : {}) }; await store.putSecret('share', te.encode(JSON.stringify(share))); }
  const guest = !!share && share.role === 'guest';
  // A space shared before boxes finds its box empty. Every device sends what it wrote; the one that made the space also sends everything else it holds,
  // once (`refill`), so that what a device now gone had written is there for whoever joins later.
  if (share && share.box !== 1) { share.box = 1; share.refill = !guest && share.routes.some((r) => boxedBase(r) !== null); await store.putSecret('share', te.encode(JSON.stringify(share))); }
  const linkReads = guest && !A.parseInvite(share.invite).rights.includes('write'); let mirror = linkReads;   // a device that arrived on a link that carries read only may write once the founder's own grant says so (recompute)
  // A DM is a space of its own, with a key only its members hold. This device made it one (`dm`), said how many devices it is for, and, once they are all in, closes: the invitation is taken back, so
  // that a link that leaked, or an administrator, cannot be added afterwards. Kept with this device's secrets.
  let dmState = null; try { const v = await store.getSecret('dm'); if (v) dmState = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  if (dm && !dmState) { dmState = { expect: Math.max(1, Number(dm.expect) || 1), closed: false }; await store.putSecret('dm', te.encode(JSON.stringify(dmState))); }
  // Devices whose short code this person has compared with the person it belongs to, by voice: { devicePub: the key to be written to that was compared }. Kept with this device's secrets, never in the log: it is
  // this device's judgement, and another device's word that a key is right would be no better than the log's.
  let verifiedMembers = {}; try { const v = await store.getSecret('verified-members'); if (v) verifiedMembers = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  let removedHere = new Set(); try { const v = await store.getSecret('removed-here'); if (v) removedHere = new Set(JSON.parse(td.decode(v))); } catch (e) { /* none */ }
  let goneRev = 0, goneKept = { at: '', v: null };
  const inferSigs = new Map();   // a serving node's card -> whether its signature is its key's: checked once (infer.mjs reads the cards at every look)
  const mustWrite = () => { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys: it can look but not change anything, and never again as itself'); if (share && share.removed) throw new core.PharosError('REMOVED', 'this device was removed from the space'); if (mirror) throw new core.PharosError('READ_ONLY', 'this device is a mirror: it can look but not change anything'); };
  // every revocation goes through here: pharos's revoke weaves the retraction BEFORE it signs it, so a key that refuses to sign (a dead device's) would
  // still leave an unsigned retraction in the log. The refusal comes first. (Typed gap, pharos access.mjs: sign before weaving, and this guard is not needed.)
  const retract = (id, why) => { mustWrite(); return A.revoke(h, root, id, why); };
  // branching histories: what is kept of the open line's view (the log only grows, so its length says whether it is still current), and the choice itself
  let viewKept = { n: -1, open: null, out: null };
  // what a cache of the log is kept against: the trail only grows, and letting entries go from memory (core.thin) stamps the handle anew. The count of entries() is not enough: as many let go as were written leaves it the same.
  const logStamp = () => `${core.trail(h).length}:${h.thinned || 0}`;
  const keepOpen = () => { store.putSecret('branch', te.encode(openBranch)).catch(() => {}); };
  /** a retraction belongs to a branch only when what it takes back is the person's data; taking back a branch or a device's machinery is for every view */
  // every entry the core holds by id, machinery included, for walking back through the past (branches.mjs visibility); the log only grows, so its length says whether it is current
  let graphKept = { n: -1, map: null };
  const graphOf = () => { const all = core.trail(h); if (graphKept.n !== all.length) graphKept = { n: all.length, map: new Map(all.map((e) => [e.id, e])) }; return graphKept.map; };
  const branchableTarget = (id) => { const t = core.entries(h).find((e) => e.id === id); return !t || Br.isBranchable(KIND_OP[t.kind]); };
  const root = guest ? null : await seedOf('root-seed'), dev = await seedOf('device-seed');
  const devId = dev.pub.slice(0, 8), tabId = tab || globalThis.crypto.getRandomValues(new Uint8Array(2)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
  const writer = guest ? `guest.${devId}.${tabId}` : `${devId}.${tabId}`, roots = guest ? { [share.root]: true } : { [root.pub]: true };

  // this device's box key, for receiving a new space key: a HYBRID key (X-Wing, pq-wrap.mjs), one secret of 32 bytes kept as 'box-xw1'. An older build also kept a P-256 key in 'box-private' and 'box-public'; those slots are
  // not read any more (a device that had one makes a hybrid key now), and a kill still empties them so nothing of an older build is left behind (PQ-FOLD-2026-12-22.md, F3).
  let boxSecret = null /* the X-Wing secret */, boxPub = null;
  try {
    // an empty slot is a slot a kill emptied (killSelf): as if it had never been, so a device restarted after a kill makes a box key of its own
    let xw = await store.getSecret('box-xw1'); if (!xw?.length) { xw = PQ.newBox().secret; await store.putSecret('box-xw1', xw); } boxSecret = xw; boxPub = PQ.boxPublic(xw);
  } catch (e) { /* a runtime that cannot make or read a box key cannot receive a new key: it is treated as not updated */ }
  /** open a wrap made to this device (a wrap that does not open throws) */
  const openWrap = async (w, aad) => { const r = await PQ.unwrapKey(boxSecret, w, { aad }); if (r === null) throw new core.PharosError('NO_OPEN', 'that wrap does not open with this device\'s key'); return r; };

  // the device's human-readable name (node-naming): spun up once at creation, kept beside the seed, and (for a founder) woven
  // into the log so peers see it. The Ed25519 key stays the UUID; this is the readable handle rendered in its deterministic colour.
  let deviceName = await store.getSecret('device-name');
  if (!deviceName) { deviceName = te.encode((share && share.joinName) || makeName(names)); await store.putSecret('device-name', deviceName); }   // whoever shared the link may have already named this device; otherwise it picks its own
  deviceName = td.decode(deviceName);
  // which line of the history this device has open (a branch id, or main): this device's own choice, never in the log
  let openBranch = Br.MAIN;
  try { const b = await store.getSecret('branch'); if (b) openBranch = td.decode(b) || Br.MAIN; } catch (e) { /* none kept: main */ }

  // A guest does not make a frame, schema or account: it receives the founder's (the log is the database), then takes its own grant from the invite key.
  // The log's name is part of what every entry is verified against, so a guest must open the log under the FOUNDER's name, which the link carries
  // (`space`). Where it is stored on this device (`name`) is the caller's choice, so joining a space called "Work" never collides with a local "Work".
  // A link made before the name was carried has no `space`: the guest falls back to its own name, as before.
  const logName = (guest && share.space) || (share && share.logName) || name;   // logName: the founder's own keys on another of their devices (adopt)
  await aheadOfStore(store);
  const h = core.open(logName, { writer, store, frame: !guest && !adopting });
  const first = !guest && !core.entries(h).some((e) => e.kind === 'capability');
  if (!guest && !adopting) {
    I.ensureKinds(h); A.ensureKinds(h);
    const have = new Set(core.entries(h).filter((e) => e.kind === 'kind' && e.body).map((e) => e.body.name));
    for (const [op, [kind, cell]] of Object.entries(OPS)) if (kind !== 'retract' && !have.has(kind)) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
    const granted = core.fold(h).entries.some((e) => e.kind === 'capability' && e.body && e.body.subject === dev.pub);
    if (!granted) A.grantCap(h, root, { subject: dev.pub, writer: `${devId}.*`, scope: '*', rights: ['read', 'write', 'grant'] });
    if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'device-name')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:device-name', body: { name: 'device-name', cell: 'INS·Figure' } });
    for (const k of ['box-key', 'rekey']) if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === k)) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell: 'DEF·Figure' } });
    if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'profile')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:profile', body: { name: 'profile', cell: 'DEF·Figure' } });
    // a device that joined can say what it is only if the kind is declared, and only the device that made the network may declare one: so it is declared here (as locator.mjs does)
    if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'locator')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:locator', body: { name: 'locator', cell: 'DEF·Pattern' } });
    if (!core.fold(h).entries.some((e) => e.kind === 'device-name' && e.body && e.body.device === dev.pub)) core.weave(h, { cell: 'INS·Figure', kind: 'device-name', addr: `device-name:${dev.pub.slice(0, 16)}`, body: { device: dev.pub, name: deviceName } });
  }

  // verification: done in full once at open, then incrementally for what this device signs
  let capsNow = [];   // the grants in force, as of the last verification
  let signedKept = { n: -1, map: null };   // entry id -> the keys whose signature over it is right (writers.mjs); the log only grows, so its length says whether it is current
  const signedBy = () => { const all = core.trail(h); if (signedKept.n !== all.length) signedKept = { n: all.length, map: W.signersOf(h.name, all) }; return signedKept.map; };
  let okSet = new Set(), waitingNow = new Set(), sigOf = new Map(), signing = null, timer = null, listeners = new Set(), statusListeners = new Set();
  // self-removal (an ant that leaves the nest): withdrawn (stop syncing/serving, keep secrets, reversible, in memory only so a restart resumes) and dead (withdrawn and the device keys destroyed, irreversible). Only ever about this device, never another.
  let withdrawn = null, dead = null;
  // stigmergic peer reluctance (trail evaporation, not exile): per-writer reluctance from MY verification, never shared, never a verdict. A writer whose entries stop verifying gets tried last, not refused; good behavior evaporates it.
  const peerReluctance = makePeerReluctance();
  // entries THIS device wrote: signed with its key, or written here and not signed yet. The writer's name alone would not show it (any linked device
  // can be granted any guest.* name).
  const mineIds = new Set();
  /* An entry whose signer is KNOWN not to be allowed (a grant that was taken away, a key that may not speak as that writer) is never shown, as against one not yet signed or vouched for, which is shown as before. Without this, reading an earlier
     epoch (the key ring) would let a removed device that wrote under its old key put rows in front of the devices that stayed. */
  let refused = new Set();
  // fields only the owner's devices may read (owner-fields.mjs): what this device has opened, by entry, and the entries that hold nothing for it
  const OF = ownerFields(K), readable = new Map(), notForMe = new Set();
  const openOwnerFields = async () => {
    if (!spaceMade) return 0;
    const ids = [];
    for (const e of core.entries(h)) {
      const op = KIND_OP[e.kind]; if (!op || !OF.has(op) || readable.has(e.id) || notForMe.has(e.id)) continue;
      const body = await OF.open(op, e.body, (wraps) => space.openForMe(wraps));
      if (body) { readable.set(e.id, body); ids.push(e.id); } else notForMe.add(e.id);
    }
    if (ids.length) keptAll.touched(ids);
    return ids.length;
  };
  // a device marked as the owner's after a field was sealed is not among its readers: an owner's device that can read it writes it again, to everyone who is one now
  let resealedAt = '';
  const resealOwnerFields = async () => {
    if (!spaceMade) return 0;
    const held = `${core.trail(h).length}:${ownRev}`; if (held === resealedAt) return 0;
    resealedAt = held;
    const who = space.owner(); if (!who.here || mirror) return 0;
    const { keys } = ownerState(), now = new Set([dev.pub]);
    for (const e of core.entries(h)) if (e.kind === 'box-key' && e.body && keys.has(e.body.device) && boxKeyValid(h.name, e.body)) now.add(e.body.device);
    const newest = new Map();
    for (const e of space.viewAll()) if (OF.has(e.op)) newest.set(e.addr, e);
    let n = 0;
    for (const e of newest.values()) {
      const raw = graphOf().get(e.id), body = readable.get(e.id);
      if (!raw || !body || !who.wrote(e)) continue;
      if (![...now].some((pub) => OF.seals(e.op, raw.body).some((seal) => !(OwnList.isSaid(seal) ? sealedTo.get(seal.box) || now : new Set(Object.keys(seal))).has(pub)))) continue;
      await space.appendSealed(OF.again(e.op), body); n++;
    }
    return n;
  };
  const NOT_ALLOWED = ['signer not authorized', 'key may not speak as this writer', 'key has no write right', "outside the key's scope", 'capability not yet valid', 'capability expired'];
  // the page's LOG, kept between calls and extended at the end (viewkept.mjs): `viewAll` and `view` were an object for every entry of the log each time they were asked. stale(): who is refused or has vouched changed; touched(ids): signing did.
  let spaceMade = false;   // a join syncs before `space` below exists: until it does, nobody's signature is read through it and nothing is opened
  const heeded = endings({ get: (id) => graphOf().get(id), authors: (e) => (spaceMade ? space.authors(e) : []), owners: () => ownerState().keys });   // a deletion for good by somebody who may not make it is not in the view (hyphae/endings.mjs)
  // kinds of entry this version has no table row for: a newer Foldbase wrote them. They are held and passed on, and not shown; report().newer says so, and the page says it once and looks for an update
  const strange = new Set(), known = (e) => { if (KIND_OP[e.kind]) return true; if (typeof e.kind === 'string' && !refused.has(e.id)) strange.add(e.kind); return false; };
  const keptAll = keptList({ entries: () => core.entries(h), include: (e) => !INFRA.has(e.kind) && known(e) && !refused.has(e.id) && heeded(e), shape: (e, seq) => shape(e, seq), count: (x) => x.op === 'branch+' });
  const inMyName = (by) => String(by).startsWith(guest ? `guest.${devId}.` : `${devId}.`);
  /* A GRANT WITH A START OR AN END, such as a link that joins for a week. The date on an entry is its writer's to choose, so what is written under such a grant counts only once one of the maker's devices has signed for it too
     (access.mjs NOT_SEEN). This is where the maker's device does that: for what has reached it while the grant is open, by its own clock. What reaches it afterwards is held and not shown, however it is dated.
     It signs for what a person wrote and for deletions of that, and nothing else: its signature under a withdrawal of anything more could lend that withdrawal the maker's authority. */
  const signInTime = (v) => {
    if (guest || dead || !v.waiting.length) return 0;
    const now = new Date().toISOString(), byId = new Map(core.entries(h).map((e) => [e.id, e])), wrote = (e) => !!e && !INFRA.has(e.kind) && e.kind !== 'retract';
    const open = v.waiting.filter((w) => w.during.some((d) => (!d.from || now >= d.from) && (!d.until || now <= d.until))).map((w) => byId.get(w.id)).filter((e) => !!e && !W.misnamed([e], signedBy(), roots, v.caps).size);
    const ids = open.filter((e) => wrote(e) || (!!e && e.kind === 'retract' && e.of.length > 0 && e.of.every((t) => wrote(byId.get(t))))).map((e) => e.id);
    return ids.length ? I.signIds(h, dev, ids).signed : 0;
  };
  /* The maker's device gives whoever came in by a device link while it was open a grant of its own, with no end. A removed device, or a link taken back, has no grant left in `v.caps`, so nothing is given. */
  const doorGrants = (caps, maker) => { const at = new Map(core.entries(h).map((e) => [e.id, e.at])), doors = new Map(caps.filter((c) => isDeviceDoor(c, maker, at.get(c.id))).map((c) => [c.subject, c])); return caps.filter((c) => doors.has(c.grantedBy) && c.writer === `guest.${String(c.subject).slice(0, 8)}.*` && at.get(c.id) <= doors.get(c.grantedBy).until); };
  const awaitingMaker = (caps) => guest && doorGrants(caps, share.root).some((c) => c.subject === dev.pub);
  const admitByDoor = (v) => {
    if (guest || dead || !share || !root) return false;
    let woven = false;
    for (const c of doorGrants(v.caps, root.pub)) {
      const lasting = (x) => x.subject === c.subject && x.grantedBy === root.pub && !x.from && !x.until;
      if (ownDoors().has(c.grantedBy) && !(share.ownDevs || []).includes(c.subject)) { share.ownDevs = [...(share.ownDevs || []), c.subject]; store.putSecret('share', te.encode(JSON.stringify(share))).catch(() => {}); }
      if (v.caps.some(lasting)) continue;
      // one taken back before cannot be given again word for word (a revocation is of the grant, not the entry): each new one says '*' once more
      const before = core.entries(h).filter((e) => e.kind === 'capability' && e.body && lasting(e.body)).length;
      A.grantCap(h, root, { subject: c.subject, writer: c.writer, scope: Array(before + 1).fill('*'), rights: c.rights.filter((r) => r !== 'grant' || rulesNow().add === 'members') });
      v.caps.push({ subject: c.subject, grantedBy: root.pub, from: null, until: null }); woven = true;
    }
    if (woven) queueMicrotask(() => soon());   // not at once: the first recompute of an opening space comes before `soon` is made
    return woven;
  };
  /* FORGETTING, from memory only (forget.mjs, core.thin): what no longer changes anything leaves a stand-in, so the order stays. The bytes on this device are not touched: a restart, or core.wake, puts everything back.
     Nothing goes before the history a link pinned has been proved by whole entries, and what this device wrote goes only once a place holds it. NO_FORGET (Node) turns it off. */
  const goneMine = new Set();   // let go here, and this device's to send (its own, or carried): a place that lacks one is given the whole log again (core.awake)
  const forgetNow = () => {
    if (!okSet || !okSet.size || globalThis.process?.env?.NO_FORGET) return 0;
    const pin = pinNow(); if (pin && pin.state !== 'verified') return 0;
    const have = share ? delivered() : null, ents = core.entries(h), held = new Set(ents.map((e) => e.id)), stood = new Set(core.trail(h).filter((e) => e.gone).map((e) => e.id));
    const gone = forgettable(ents, { kinds: { ...K, goneBefore: (id) => stood.has(id) && !held.has(id) }, counted: okSet, epoch: share ? keyId(share.key) : null, sent: (e) => !have || !inMyName(e.by) || have.has(e.id) });
    if (!gone.size) return 0;
    for (const e of ents) if (gone.has(e.id) && (String(e.by).startsWith(MINE) || carried.has(e.id))) goneMine.add(e.id);
    return core.thin(h, gone);
  };
  const recompute = () => {
    if (spaceMade) forgetNow();
    keptAll.stale();
    let v = A.verifyAccess(h, { roots }); if (admitByDoor(v)) v = A.verifyAccess(h, { roots }); if (signInTime(v)) v = A.verifyAccess(h, { roots });
    const all = core.entries(h), byId = new Map(all.map((e) => [e.id, e])), wrong = W.misnamed(all, signedBy(), roots, v.caps);
    for (const e of all) if (barredGuest(e, (id) => byId.get(id))) wrong.add(e.id);   // held from before the door refused it
    if (wrong.size) v = A.verifyAccess(core.overlay(h.name, all.filter((e) => !wrong.has(e.id))), { roots });   // judged again without them: a retraction among them takes nothing back
    capsNow = v.caps; okSet = new Set(v.counted); waitingNow = new Set(v.waiting.map((w) => w.id)); sigOf = new Map();
    for (const e of all) if (e.kind === 'signature' && e.body) for (const id of Array.isArray(e.body.ids) ? e.body.ids : []) { if (!sigOf.has(id)) sigOf.set(id, e.body.sig); if (e.body.key === dev.pub && (!byId.has(id) || inMyName(byId.get(id).by))) mineIds.add(id); }   // signing for somebody's entry does not make it this device's
    refused = new Set([...wrong, ...v.uncounted.filter((u) => NOT_ALLOWED.includes(u.why) || (u.why === A.NOT_SEEN && !mineIds.has(u.id))).filter((u) => !(u.why === 'capability expired' && mineIds.has(u.id) && awaitingMaker(v.caps))).map((u) => u.id)]);
    mirror = linkReads && !capsNow.some((c) => c.subject === dev.pub && c.rights.includes('write'));
    observeVerified(peerReluctance, { entries: all, counted: v.counted, uncounted: v.uncounted }); saveVerified();
  };
  /* What this device signs as its own: an entry in its name that nobody else has signed. Its own are unsigned until it signs them, and one from outside always arrives with its writer's signature. Signing by name alone (identity.mjs signNew)
     would put this device's signature, and so its standing, under whatever somebody else chose to write in its name: the holder of an ended link would write as anyone who is still in. */
  const signMine = () => {
    const all = core.entries(h), done = new Set(), theirs = new Set();
    for (const e of all) if (e.kind === 'signature' && e.body && Array.isArray(e.body.ids)) for (const id of e.body.ids) { if (e.body.key === dev.pub) done.add(id); else if (!(root && e.body.key === root.pub)) theirs.add(id); }
    return I.signIds(h, dev, all.filter((e) => e.by === writer && e.kind !== 'signature' && e.kind !== 'device-key' && !done.has(e.id) && !theirs.has(e.id)).map((e) => e.id));
  };
  const signNow = () => { if (dead) return 0; if (!core.entries(h).some((e) => e.kind === 'frame')) return 0;   // a dead device signs nothing; a guest has no frame until it has received the founder's
    const r = signMine(); if (r.signed) { const e = r.entry || core.entries(h).filter((x) => x.kind === 'signature').at(-1); const valid = I.verifyBytes(dev.pub, new TextEncoder().encode(`pharos-sig/1\n${h.name}\n${[...e.body.ids].sort().join('\n')}`), e.body.sig); if (valid) { for (const id of e.body.ids) { okSet.add(id); sigOf.set(id, e.body.sig); mineIds.add(id); } keptAll.touched(e.body.ids); const just = new Set(e.body.ids); if (core.entries(h).some((y) => y.kind === 'retract' && just.has(y.id))) recompute(); } } return r.signed; };
  signNow(); recompute();
  // left unsigned by a tab that closed at once: before anything has come from the network, an unsigned entry under this device's name was written here
  for (const e of core.entries(h)) if (!sigOf.has(e.id) && String(e.by).startsWith(guest ? `guest.${devId}.` : `${devId}.`)) mineIds.add(e.id);
  const changed = () => { for (const f of listeners) try { f(); } catch (err) { /* a listener must not break the engine */ } };       // the DATA changed (another tab wrote)
  const status = () => { for (const f of statusListeners) try { f(); } catch (err) { /* ditto */ } };                                      // only signing or saving progressed
  let wakeIdle = null;   // set when the sync loop starts (pacing.mjs): this device wrote, so it looks at its full rate for a while
  let pulse = null;      // HIDING (pulse.mjs), off by default: every place is spoken to on one common beat, whatever this device did or the place answered
  // TOLD, NOT ASKED. A change is told to whoever is connected, instead of waiting for their next look. This device runs a pass soon after it wrote something (once the entry is signed), and soon after something
  // arrived over a direct link, so a connected pair see each other's changes in a fraction of a second. The clock (startSync) stays as the safety net for a notice that never came. Only when syncing is on at all
  // (`autosync`); passes do not overlap (syncOnce queues), so a burst of changes is one pass. Typed gap: the 50 ms that lets a burst gather is hand-set.
  let wakeTimer = null, lane = null, byHandNow = 0, laneTook = 0;   // lane: the quick lane (lane.mjs), once the sync loop has started;  byHandNow: a file passed by hand is being taken;  laneTook: how often the lane has taken something in
  const wake = () => { if (!autosync || shut || !share || wakeTimer) return; wakeTimer = setTimeout(() => { wakeTimer = null; if (shut) return; if (lane && laneOpen()) linksNow().catch(() => {}).then(() => lane.all()).catch(() => {}); syncOnce(pulse ? { devices: true, auto: true } : { auto: true }).catch(() => {}); }, 50); if (wakeTimer.unref) wakeTimer.unref(); };   // hiding: a write goes at once to devices and direct links, and to the places on their next tick
  let sayAgain = null;   // one's own edits said over in the row's writer's name (whose.mjs). Nothing until the space is open: a pass runs before that, to join
  let big = null;   // the lane large files go by (bulk-lane.mjs): a change made here goes before what is under way there
  const soon = () => { if (big) big.small(); if (wakeIdle) wakeIdle(); if (timer) return; timer = setTimeout(() => { timer = null; signNow(); status(); wake(); }, 120); };
  store.watch(() => { recompute(); changed(); openOwn().then((n) => { if (n) changed(); }, () => {}); openOwnerFields().then((n) => { if (n) changed(); }, () => {}); });                  // another tab wrote: re-verify and tell the page
  const stopListen = store.listen();

  // ---- connection: the user is never asked how. A space has ROUTES (blind relays and the rest below); the share link carries the first ones, the log carries
  // any announced later (locator entries), and this uses all of them at once: it writes to every route, reads from every route, repairs a route that fell
  // behind, and shrugs off one that is down. More kinds of route (a shared folder, say) plug into `adapters`. A file passed by hand is one of them, used
  // when the person makes one or opens one (exportFile, importFile).
  let inHand = null;   // the file being made or read right now
  const routeHealth = new Map(); // uri -> { ok, error, at }
  const listFailed = new Set();   // places whose last LISTING failed: when one answers again, what was waiting out a retry for it is tried at once (clearWaits)
  // A private trace of this device's own routes, compared with what the typed rules do. SHADOW ONLY and OFF by default (`commons: true`): it records, it never decides, it is never
  // written to the log or sent anywhere, and whatever it does inside it cannot reach the engine (guardShadow). See commons-shadow.mjs.
  const shadow = commons ? guardShadow(commons === true ? makeShadow() : commons) : null, tnow = () => (globalThis.performance && globalThis.performance.now ? globalThis.performance.now() : Date.now());
  // Per-route pacing of TIMER-DRIVEN passes (commons-pace.mjs), off by default (`pace: true` or `{ ceiling }`). It decides when to look at a route, never what to believe or what to write.
  const pacer = pace && !hiding ? makePacer(pace === true ? {} : pace) : null;   // (pace, idlePace and repair are OFF while `hiding`: each changes WHEN a place is spoken to by what the place answered or what this device did, and under the pulse that is the one thing that must not show: see pulse.mjs)
  // A ladder for REPAIR (commons-repair.mjs), off by default (`repair: true`): a name sent to a route and never shown by it is re-sent less and less often. It touches only the repair path
  // of a timer-driven pass: this device's own writes (deliver), and any pass someone asked for, are never held back.
  const ladder = repair && !hiding ? makeLadder(repair === true ? {} : repair) : null;
  // SUSPECT PLACES (suspect.mjs): a place that served an invalid object is suspect, one that only lags is lagging and is repaired, not blamed. ADVICE ONLY, and it rides with the trace (`commons`) because telling a lagging place from
  // a refusing one needs its `sticks`. It weaves nothing and drops nothing; a failure inside it is swallowed. Private to this device, in memory. Surfaced in `routeList()` and `networkSummary()`.
  const suspects = shadow ? makeSuspect({ self: new Set([writer]), witness: () => witness.state(), label: (uri) => placeName(uri), sticks: (uri) => { const row = (shadow.report() || []).find((x) => x.route === labelOf(uri)); return row && row.sticks ? row.sticks.verdict || null : null; } }) : null;
  const relayBase = (uri) => (uri.startsWith('relay:') ? uri.slice(6) : uri.startsWith('http:') ? uri.slice(5) : '');
  // The connection type is invisible: a route is just a URI whose scheme names a transport that can store opaque blobs.
  // Every raw transport is sealed above (AES-GCM), so a relay, a generic HTTP store, a WebDAV share, or a tiny-frame
  // LoRa gateway are interchangeable. Add a scheme here and any device can use it by putting that URI in a share link.
  // A relay, or a LoRa gateway in front of one, is spoken to with the pass of the space's key (`keyHex`: the current one, or the one before it while
  // handing over).
  // who is signed in is asked at every call, not when the route is made: a sign-in often comes after it, and may name another account (and, for a server on this computer, http)
  const matrixRoute = (host) => {
    let made = null, as = '';
    const now = () => { const s = matrixSession(host), hs = s?.hs || 'https://' + host, who = `${hs} ${s?.userId || ''}`;
      if (!made || as !== who) { made = matrixCarrier({ hs, userId: s?.userId || null, token: async () => matrixSession(host)?.token || null }); as = who; } return made; };
    return { list: async () => now().list(), get: async (name) => now().get(name), putNew: async (name, bytes) => now().putNew(name, bytes) };
  };
  // only the device that made the space can have a relay remove anything of it (keys/def-ground/box.mjs): its claim for a box, made from this device's own root key
  const keeperOf = (base, keyHex) => (root && keyHex ? (async () => BX.claimFor(root.priv, root.pub, await BX.boxOf(await BX.passFor(keyHex, base))))() : null);
  // the person's pool (relay-pools.mjs), handed in by the page on a device that is the owner's: what this space keeps at a relay is counted with the rest of theirs
  let poolKey = null; const poolSaid = new Map();
  const poolOf = async (base, keyHex) => { if (!poolKey || !keyHex) return null; const box = await BX.boxOf(await BX.passFor(keyHex, base)), at = poolKey.pub + box; if (!poolSaid.has(at)) poolSaid.set(at, BX.poolFor(poolKey, box)); return poolSaid.get(at); };
  const nearHere = { uri: '', at: null, slow: false };   // this computer's own public address, and the way to it that does not leave this computer (setReach)
  const viaRelay = (uri, keyHex = share && share.key) => {
    const base = boxedBase(uri), plain = N.httpCarrier(base, { spaceKey: keyHex, ownerKey: () => relayKeys[BX.relayOrigin(base)], keeper: () => keeperOf(base, keyHex), pool: () => poolOf(base, keyHex), waitMs: waitFor(uri), near: () => (nearHere.uri === uri ? nearHere.at : null) });
    if (!uri.startsWith('lora:')) return plain;
    const p = new URLSearchParams(uri.split('?')[1] || ''); const mtu = Number(p.get('mtu')) || 200; const duty = p.has('duty') ? Number(p.get('duty')) : 0.01;
    return N.chunkedCarrier(N.politeCarrier(plain, { dutyCycle: duty }), { mtu });
  };
  // A mailbox's own token opens every space on it, so it goes into no link and no log: what goes there is a token for this space's room only (keys/def-ground/box.mjs). The one that may also remove stays here.
  // A mailbox from before such tokens refuses one, and is used as it was given. One that does not answer now is taken to know them.
  let placeKeys = {}; try { const v = await store.getSecret('mailbox-keys'); if (v) placeKeys = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  const forThisSpace = async (rs) => Promise.all(rs.map(async (uri) => {
    if (typeof uri !== 'string' || !uri.startsWith('mailbox:') || adapters.mailbox || (share && share.routes.includes(uri))) return uri;
    const { base, token } = N.parseMailboxRoute(uri); if (!token || BX.isSpaceToken(token)) return uri;
    const id = hex(core.sha256(te.encode(`foldbase-mailbox-space/1|${root ? root.pub : share.root}|${logName}`))).slice(0, 32), own = `mailbox:${base}#${await BX.spaceToken(token, id, 'use')}`;
    if (!(share && share.routes.includes(own))) try { await N.mailboxCarrier(base, N.parseMailboxRoute(own).token, { waitMs: waitFor(uri) }).list(); } catch (e) { if (e.status === 401) return uri; }   // 403 is a mailbox that answers only on its own network: it said nothing of the token
    if (root && !placeKeys[own]) { placeKeys[own] = await BX.spaceToken(token, id, 'keep'); await store.putSecret('mailbox-keys', te.encode(JSON.stringify(placeKeys))); }
    return own;
  }));
  const mailboxUnder = (uri, keyHex) => { const { base, token: given } = N.parseMailboxRoute(uri), token = placeKeys[uri] || given; return N.mailboxCarrier(base, token, { waitMs: waitFor(uri), myStore, spaceKey: () => keyHex || (share && share.key), pool: () => poolOf(base, keyHex || (share && share.key)) }); };
  /** a public Nostr relay as a place for sealed changes (nostr-shelf.mjs), one for each key: it remembers what it has read, so that asking again is little */
  const nostrShelves = new Map();
  const shelfUnder = (uri, keyHex) => { const at = `${uri} ${keyHex}`; let s = nostrShelves.get(at); if (!s) { s = nostrShelf(uri.slice('nostrbox:'.length), { spaceKey: keyHex, ...shelf }); nostrShelves.set(at, s); } return s; };
  /** the route as it was reached under an earlier key: the box that key opens */
  const underKey = (uri, k) => Object.assign(uri.startsWith('nostrbox:') ? Object.create(shelfUnder(uri, k)) : openBox(uri) ? mailboxUnder(uri, k) : viaRelay(uri, k), { routeUri: boxedBase(uri) ?? uri });
  // sign-ins for WebDAV folders: kept with this device's secrets, never in the log, a link or a file (each device gives its own)
  let davSignIns = {}; try { const v = await store.getSecret('webdav-signins'); if (v) davSignIns = JSON.parse(td.decode(v)); } catch (e) { /* none */ }
  const rawAdapters = {
    webdav: (uri) => webdavCarrier(uri.slice('webdav:'.length), { auth: () => davSignIns[uri.slice('webdav:'.length)] }),
    relay: (uri) => viaRelay(uri),
    http: (uri) => viaRelay(uri),
    mailbox: (uri) => mailboxUnder(uri),   // a mailbox server (app/mailbox/mailbox.mjs); the token rides in the route after #
    lora: (uri) => viaRelay(uri),
    nostrbox: (uri) => (share && share.key ? shelfUnder(uri, share.key) : null),   // a public Nostr relay that keeps the sealed changes (nostr-shelf.mjs)
    outlook: (uri) => outlookCarrier(uri.slice('outlook:'.length)),   // the person's own Microsoft 365 / Outlook mailbox, through Graph
    jmap: (uri) => jmapCarrier(uri.slice('jmap:'.length)),   // a JMAP mailbox (Fastmail)
    gmail: (uri) => googlePlace(uri.slice('gmail:'.length), () => (googleIn && uri === `gmail:${googleIn.id}` ? googleIn : null)),   // a folder of the person's own Gmail, by app password (gmail-store.mjs)
    gdrive: (uri) => driveCarrier(uri.slice('gdrive:'.length)),   // the person's own Google Drive, in the app's hidden folder, through their own Google app (gdrive.mjs)
    matrix: (uri) => matrixRoute(uri.slice('matrix:'.length)),   // the person's own Matrix server, as sealed bytes in one private room (matrix-shelf.mjs); sign in on each device with the same account
    file: (uri) => inHand,   // a file passed by hand: null unless one is being made or read
    webrtc: (uri) => direct(),   // the devices connected browser to browser: null where there are no peer connections
    ...adapters,
  };
  // ---- browser to browser. Asked for by the app (`rtc`), and only where the browser has peer connections.
  // OFF until it is turned on, on this device, for this space: devices connected this way see each other's network address. It is turned on by the person, or by `forage` below in a network
  // that is the person's own devices and only while they have not said otherwise ('off' stands). The choice is a secret of this device's own store: nothing in the log, a link, a file or from
  // another device sets it, and until it is on nothing is dialled, nothing is left for another device on a relay, and nobody's introduction is looked for.
  const canDirect = !!rtc && !torOnly && typeof globalThis.RTCPeerConnection === 'function';
  let hub = null, shut = false, iceSet = () => [];   // iceSet: the space's own TURN setting, read once there is a space to read it from (a device met beside this one is dialled before that)
  // LIVE NOTES. What devices connected directly tell each other while they are connected (who has a document open), heard now or never: not in the log, not in a file, not on a relay, not kept here.
  // `peer` is the device the connection was made with (its introduction is signed); what the note says about itself is the other device's word and is read as that.
  const liveListeners = new Set();
  const liveIn = (peer, tab, note) => { if (!note || typeof note !== 'object' || Array.isArray(note)) return; for (const f of [...liveListeners]) { try { f({ peer, tab, note }); } catch (e) { /* a listener must not stop the others */ } } };
  let chosen = false, chosenAt = 0, saidOff = false, directAuto = false, choiceSaved = Promise.resolve();   // directAuto: on because `forage` turned it on, not because the person did
  const directOn = () => !shut && canDirect && chosen && !!share && !share.removed;
  // asked again at every pass, so that turning it off in one window closes the others' connections too
  async function readChoice() {
    if (!canDirect) return;
    const at = chosenAt; let on = false;
    try { await choiceSaved; const v = await store.getSecret('direct'); on = !!v && (td.decode(v) === 'on' || td.decode(v) === 'auto'); directAuto = !!v && td.decode(v) === 'auto'; } catch (e) { /* unreadable: off */ }
    if (at !== chosenAt) return;   // chosen here meanwhile: that word stands
    chosen = on && !saidOff; if (!chosen) hubDown();
  }
  // where this device stands against the pin its link carried (PQ-FOLD-2026-12-22.md): looked at again only when the log has changed, and kept once verified. The id is whatever the link's maker gave; a link from an attacker pins the attacker's history.
  let pinMemo = { n: -1, st: null };
  const pinNow = () => { if (!share || !share.pin) return null; if (pinMemo.st && pinMemo.st.state === 'verified') return pinMemo.st; const ents = core.trail(h); if (pinMemo.n !== ents.length) { pinMemo = { n: ents.length, st: { id: share.pin, ...pinStatus(share.pin, ents, { idOf: core.entryId }) } }; } return pinMemo.st; };
  /** a device that joined with a pin does not change anything, and does not pass the space on, until the pin verifies: it may read and sync (it has to, to verify) but not write or make a link. Not applied to the device's own bookkeeping (its box key, its name), which a joining device must do to be let in at all. */
  const pinHold = () => {
    const p = pinNow(); if (!p || p.state === 'verified') return;
    const why = { pending: 'The history this link was made from has not arrived here yet', incomplete: 'Part of the history this link was made from is missing here', damaged: 'Part of the history this link was made from is not what it says it is' }[p.state] || 'The history this link was made from has not been confirmed';
    throw Object.assign(new core.PharosError('PIN_UNVERIFIED', `${why}, so this device will not change anything or share this space on until it has been confirmed. Let it finish syncing. If it stays like this, the link or a place it reads from may not be genuine.`), { state: p.state, pin: p.id });
  };
  // live notes by a relay's open socket, for devices that are not connected straight (live-note.mjs)
  const byRelay = liveNotes({ pub: dev.pub, tab: tabId, sealer: N.liveSealer(async () => N.importKey(await spaceKeyHexOf())), sign: (b) => I.signBytes(dev.priv, b), verify: (pub, b, sig) => HEX(64)(pub) && HEX(128)(sig) && I.verifyBytes(pub, b, sig), member: (pub) => (members().find((m) => m.pub === pub) || {}).id || null });
  const sayByRelay = async (note) => { const L = [...watchers.values()].filter((w) => w.live()); if (!L.length) return; const text = await byRelay.pack(note); if (text) for (const w of L) w.send(text); };
  const direct = () => (directOn() ? hub || (hub = peerLinks({
    self: { pub: dev.pub, tab: tabId, sign: (text) => I.signBytes(dev.priv, te.encode(text)) },
    verify: (pub, text, sig) => HEX(128)(sig) && I.verifyBytes(pub, te.encode(text), sig),
    members: rtc.meet ? () => members().filter(rtc.meet) : members, intro, holds, held: heldAnswer, ice: () => (rtc.ice ? rtc.ice(iceSet()) : iceSet()), arrived: () => wake(), live: liveIn, liveSealer: () => N.liveSealer(async () => N.importKey(await spaceKeyHexOf())), linked: () => wake(),   // a new connection is used at once: what the other device lacks is sent now, not at the next timed pass
    gone: (link) => { routeHealth.delete(link.uri); for (const [k, x] of stuck) if (x.uri === link.uri) stuck.delete(k); status(); },
    ...Object.fromEntries(['pollMs', 'listenMs', 'listenFirstMs', 'answerMs', 'callMs', 'waits', 'retryOpenMs', 'retryQuietMs', 'retryCapMs', 'limits'].filter((k) => rtc[k] !== undefined).map((k) => [k, rtc[k]])),
  })) : null);
  const watchers = new Map(), askedAt = new Map();   // push-watch.mjs (watchPlaces below): uri and key -> watcher;  uri -> when a pass last asked it
  const unwatchPlaces = () => { for (const w of watchers.values()) w.close(); watchers.clear(); };
  const hubDown = () => { if (hub) { hub.close(); hub = null; } };   // only the straight connections: a relay's socket has nothing to do with whether those are on (closing it here dropped it at every quiet look, 2026-12-31)
  const hangUp = () => { unwatchPlaces(); hubDown(); };
  // the other devices that hold a grant here
  const members = () => {
    const found = new Map();
    for (const c of capsNow) { const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(c.writer); if (m && m[1] !== devId && String(c.subject).startsWith(m[1])) found.set(c.subject, { id: m[1], pub: c.subject }); }   // regex-ok: writer format
    return [...found.values()];
  };
  // a one-time drop on one relay: sealed under the space key, collected once, gone within minutes, never part of the log (the relay's /pair)
  const drop = (base, label) => {
    const at = base.replace(/\/+$/, '');   // regex-ok: url
    const parts = async () => { const k = await spaceKeyHexOf(); return { url: `${at}/pair/${hex(core.sha256(te.encode(`eodb-signal/1|${k}|${label}`))).slice(0, 32)}`, key: await N.importKey(k) }; };
    return {
      async put(bytes) { const { url, key } = await parts(), out = await N.sealBytes(key, 'eodb-signal/1', label, bytes);
        const send = (headers) => fetch(url, { method: 'PUT', headers, body: out, signal: AbortSignal.timeout(5000) }), mine = await space.relayHeaders(url);
        // a crowded relay asks some work for a drop (relay-pairs.mjs)
        const r = await paying((more) => send({ ...mine, ...more }).catch((e) => { if (e.name !== 'TypeError') throw e; return send(more); }), async () => ({ box: 'pair', name: url.slice(-32), size: out.length })); if (!r.ok) throw new Error(`the relay would not take the introduction (${r.status})`); },
      async take() { const { url, key } = await parts(); const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) }); if (r.status === 404) { r.body?.cancel().catch(() => {}); return null; }   // an answer left unread keeps the connection until the limit above
        if (!r.ok) throw new Error(`the relay did not answer (${r.status})`);
        const b = new Uint8Array(await r.arrayBuffer()); if (b.length > DROP_MAX) return null; try { return await N.openBytes(key, 'eodb-signal/1', label, b); } catch (e) { return null; } },
    };
  };
  // What each route is doing now, for the Devices page's map (route-activity.mjs). Attempts are counted where they are made: `guard` and `track` for the routes that carry the space, `intro` for the notes that introduce devices.
  const activity = routeActivity();
  // WHAT ARRIVED FROM WHOM, AND BY WHICH WAY: when a route hands over a piece written by another device that holds something not held here yet, that is noted for that device and that route. It is the one
  // thing seen about what connects two devices (a route that merely answers says nothing about whether the other device uses it). Kept with this device's secrets, never in the log.
  let arrivals = {}, arrivalsNew = false;
  try { const v = await store.getSecret('arrivals'); if (v) arrivals = JSON.parse(td.decode(v)); } catch (e) { /* only a record: begun again */ }
  const saw = (uri, name, bytes) => {
    const p = C.parseName(name), m = p && /^(?:guest\.)?([0-9a-f]{8})\./.exec(p.writer); if (!m || m[1] === devId) return;   // regex-ok: writer format
    try { const held = graphOf(); if (!C.segmentEntries(name, bytes).ents.some((e) => !held.has(e.id))) return; } catch (e) { return; }
    (arrivals[m[1]] ||= {})[isDirect(uri) ? DIRECT : uri] = Date.now(); arrivalsNew = true;
  };
  // PAIR BY HAND. The same signed introduction as the relay's drop, carried by the person as a text code, so two devices that hold each other's grants can connect with no relay at all. It is sealed
  // under the space key with the kind of message in what is authenticated (`eodb-hand/1|offer`), so a code seen by anyone else shows nothing (it holds the sender's network addresses) and an
  // offer cannot be passed off as an answer. Text, because a person carries it: a message, AirDrop, a note.
  const HAND = 'FBH1.';
  const handText = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const handBytes = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const handSeal = async (kind, bytes) => {
    const key = await N.importKey(await spaceKeyHexOf());
    return HAND + handText(await N.sealBytes(key, 'eodb-hand/1', kind, bytes));
  };
  const handOpen = async (kind, text) => {
    const t = String(text || '').trim().replace(/\s+/g, '');   // regex-ok: whitespace in a pasted code, not language
    if (!t.startsWith(HAND)) return null;
    try { const b = handBytes(t.slice(HAND.length)), key = await N.importKey(await spaceKeyHexOf()); return await N.openBytes(key, 'eodb-hand/1', kind, b); }
    catch (e) { return null; }
  };
  // any relay of the space will do to introduce two devices: none is special
  const introducers = () => (share ? [...new Set([...share.routes, ...learnedVetted()])].filter((u) => !(share.dropped || []).includes(u) && !refusedHere(u)).map(relayBase).concat(meeting()).filter(Boolean) : []);
  // A NOSTR RELAY AS AN INTRODUCER (`nostr:wss://…`). It holds nothing of the space and is no shelf: two devices that cannot reach one relay of the space's own can still find each other through a public one. The same sealed
  // introduction as a drop, left as an addressable event (kind 30078) under a name only the space's devices can work out, with an expiry, signed by a THROWAWAY key made for that one note, so a relay cannot link
  // two introductions to one device or one space. A relay cannot be made to forget it (a deletion is only a request), so each device remembers which events it has taken and never takes one twice, and one older than the
  // wait is never used. nostr.mjs.
  const nostrPool = new Map(), nostrTaken = new Set();
  const nostrAt = (url) => nostrPool.get(url) || nostrPool.set(url, Nostr.relay(url)).get(url);
  const nostrRelays = () => (share ? [...new Set([...new Set([...share.routes, ...learnedVetted()])].filter((u) => /^nostr(box)?:/.test(u) && !(share.dropped || []).includes(u) && !refusedHere(u)).map((u) => u.slice(u.indexOf(':') + 1).split('#')[0]))] : []);   // regex-ok: a route's scheme. One that keeps changes introduces devices too
  // AN ACTIVITYPUB DROP AND AN ATPROTO DROP AS INTRODUCERS (`ap:https://…`, `atproto:https://…`). The same sealed
  // introduction as a Nostr note, left under a hash name only the space's devices compute, with an expiry. Like Nostr
  // they hold nothing of the space — but unlike Nostr's throwaway keys, the production servers authenticate the poster
  // as a long-lived account (actor / DID), so they can link introductions to it. Reach through a public server costs
  // that link; the sealed bytes stay sealed either way. ap.mjs, atproto.mjs.
  const apPool = new Map(), apTaken = new Set(), atPool = new Map(), atTaken = new Set();
  const apAt = (url) => apPool.get(url) || apPool.set(url, Ap.apEndpoint(url)).get(url);
  const atAt = (url) => atPool.get(url) || atPool.set(url, At.atEndpoint(url)).get(url);
  const dropRelays = (scheme) => (share ? [...new Set([...share.routes, ...learnedVetted()])].filter((u) => u.startsWith(scheme + ':') && !(share.dropped || []).includes(u) && !refusedHere(u)).map((u) => u.slice(scheme.length + 1)) : []);
  const apRelays = () => dropRelays('ap'), atRelays = () => dropRelays('atproto');
  const canIntroduce = () => introducers().length > 0 || nostrRelays().length > 0 || apRelays().length > 0 || atRelays().length > 0;
  const nostrDrop = (url, label) => {
    const parts = async () => { const k = await spaceKeyHexOf(); return { d: hex(core.sha256(te.encode(`eodb-signal/1|${k}|${label}`))).slice(0, 32), key: await N.importKey(k) }; };
    const aad = te.encode(`eodb-signal/1|${label}`), TTL = 600;
    return {
      async put(bytes) {
        const { d, key } = await parts(), iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), now = Math.floor(Date.now() / 1000);
        const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bytes)), out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
        await nostrAt(url).publish(Nostr.makeEvent({ sk: Nostr.newKey(), kind: Nostr.INTRO_KIND, tags: [['d', d], ['expiration', String(now + TTL)]], content: handText(out) }));
      },
      async take() {
        const { d, key } = await parts(), now = Math.floor(Date.now() / 1000);
        const found = await nostrAt(url).query({ kinds: [Nostr.INTRO_KIND], '#d': [d], since: now - TTL, limit: 20 });
        for (const e of found.sort((x, y) => y.created_at - x.created_at)) {
          if (nostrTaken.has(e.id) || !Nostr.fresh(e, now, TTL) || e.content.length > DROP_MAX * 2) continue;
          nostrTaken.add(e.id); if (nostrTaken.size > 500) nostrTaken.delete(nostrTaken.values().next().value);
          try { const b = handBytes(e.content); return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: aad }, key, b.slice(12))); } catch (err) { /* not sealed under this space's key: skipped */ }
        }
        return null;
      },
    };
  };
  // Every kind of introducer the space has gets the note, and every kind is looked in: the two devices may not reach the same one.
  // `sealedDrop` is the shared shape: seal under the space key, name by hash, expire in TTL, remember what was taken.
  // Nostr signs each note with a throwaway key (the relay cannot link notes); AP/ATProto authenticate the poster as a
  // long-lived account instead (their servers cannot carry a throwaway) — the bytes are sealed the same either way.
  const sealedDrop = (send, recv, taken, label) => {
    const parts = async () => { const k = await spaceKeyHexOf(); return { d: hex(core.sha256(te.encode(`eodb-signal/1|${k}|${label}`))).slice(0, 32), key: await N.importKey(k) }; };
    const aad = te.encode(`eodb-signal/1|${label}`), TTL = 600;
    return {
      async put(bytes) {
        const { d, key } = await parts(), iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), now = Math.floor(Date.now() / 1000);
        const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bytes)), out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
        await send({ d, exp: now + TTL, ct: handText(out) });
      },
      async take() {
        const { d, key } = await parts(), now = Math.floor(Date.now() / 1000);
        for (const e of await recv(d, now - TTL)) {
          if (!e || taken.has(e.id) || !Number.isFinite(e.exp) || e.exp <= now || e.exp > now + TTL || String(e.ct || '').length > DROP_MAX * 2) continue;
          taken.add(e.id); if (taken.size > 500) taken.delete(taken.values().next().value);
          try { const b = handBytes(e.ct); return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: aad }, key, b.slice(12))); } catch (err) { /* not sealed under this space's key: skipped */ }
        }
        return null;
      },
    };
  };
  const apDrop = (url, label) => sealedDrop((n) => apAt(url).put(n), (d, since) => apAt(url).notes(d, since), apTaken, label);
  const atDrop = (url, label) => sealedDrop((n) => atAt(url).put(n), (d, since) => atAt(url).query(d, since), atTaken, label);
  const uriOf = (base) => [...(share ? share.routes : []), ...learnedVetted()].find((u) => (u.startsWith('relay:') && u.slice(6) === base) || (u.startsWith('http:') && u.slice(5) === base)) || `relay:${base}`;
  const intro = {
    // `back`: the relay an offer was taken from. The caller looks for the answer only there, and the two devices need not list their relays in the same order, so it is tried first.
    async put(label, bytes, back) {
      let via = null, last = new Error('no relay to introduce through');
      const bases = introducers(), order = bases.includes(back) ? [back, ...bases.filter((x) => x !== back)] : bases;
      for (const base of order) { try { await activity.run(uriOf(base), 'drop', () => drop(base, `direct|${label}`).put(bytes), { intro: true }); via = base; break; } catch (e) { last = e; } }
      for (const [relays, make, name] of [[nostrRelays(), nostrDrop, 'nostr'], [apRelays(), apDrop, 'ap'], [atRelays(), atDrop, 'atproto']]) {
        const sent = await Promise.allSettled(relays.map((url) => activity.run(`${name}:${url}`, 'drop', () => make(url, `direct|${label}`).put(bytes), { intro: true })));
        if (sent.some((r) => r.status === 'fulfilled')) via = via || name; else if (sent.length) last = sent[0].reason;
      }
      if (via) return via; throw last;
    },
    async take(label, via) {
      for (const base of via && via !== 'nostr' && via !== 'ap' && via !== 'atproto' ? [via] : introducers()) { try { const bytes = await activity.run(uriOf(base), 'take', () => drop(base, `direct|${label}`).take(), { intro: true }); if (bytes) return { bytes, via: base }; } catch (e) { /* that relay is away */ } }
      for (const [relays, make, name] of [[nostrRelays(), nostrDrop, 'nostr'], [apRelays(), apDrop, 'ap'], [atRelays(), atDrop, 'atproto']]) {
        for (const url of relays) { try { const bytes = await activity.run(`${name}:${url}`, 'take', () => make(url, `direct|${label}`).take(), { intro: true }); if (bytes) return { bytes, via: name }; } catch (e) { /* that introducer is away */ } }
      }
      return null;
    },
  };
  // VIDEO INTRODUCTIONS this device has answered (media.mjs), each until it could no longer pass for new. Kept on the device, so a reload does not forget them, and read again every time, for another window of it.
  const ANSWERED_MAX = 2000;   // typed gap: hand-set. At this many nothing new is answered until some have lapsed: forgetting one early would let it be answered again
  let answeredTurn = Promise.resolve();
  const answeredOnce = (nonce, until) => {
    const work = async () => {
      const now = Date.now(); let seen = [];
      try { const v = await store.getSecret('video-answered'); if (v) seen = JSON.parse(td.decode(v)).filter((x) => x[1] > now); } catch (e) { seen = []; /* unreadable: begun again */ }
      if (seen.length >= ANSWERED_MAX || seen.some((x) => x[0] === nonce)) return false;
      await store.putSecret('video-answered', te.encode(JSON.stringify([...seen, [nonce, until]])));
      return true;
    };
    const locks = globalThis.navigator && globalThis.navigator.locks;
    const done = answeredTurn.then(() => (locks ? locks.request(`foldbase-video-answered:${name}:${devId}`, work) : work()));
    answeredTurn = done.then(() => {}, () => {}); return done;
  };
  // the objects already here, so that a connected device does not send them again
  const holds = async () => [...syncState.known, ...segmentIds.keys(), ...(blobApiRef ? await Promise.all([...blobApiRef.all().map(([hash]) => hash), ...erasedHashes].map(blobName)) : [])];
  await readChoice();
  // PEERS FIRST (peers-first.mjs): a change waits for the pocket's own devices to sign that they have it, and goes to a place only if some device cannot be reached. Only the app's ordinary entries can wait.
  const pf = peersFirst && canDirect ? await makePeersFirst({
    log: () => logName, self: { pub: dev.pub, sign: (text) => I.signBytes(dev.priv, te.encode(text)) }, verify: (pub, text, sig) => HEX(128)(sig) && I.verifyBytes(pub, te.encode(text), sig),
    members: () => members().map((m) => m.pub), has: (id) => graphOf().has(id), keep: { get: () => store.getSecret('peers-first'), put: (b) => store.putSecret('peers-first', b) }, ...(peersFirst === true ? {} : peersFirst),
  }) : null;
  const linkedPubs = () => { const pubOf = new Map(members().map((m) => [m.id, m.pub])); return new Set((hub ? hub.links() : []).map((l) => pubOf.get(l.peer)).filter(Boolean)); };
  async function heldAnswer(ids) {
    if (!pf) return { receipts: [], near: [] };
    await store.flush();   // signed for only once it is saved
    return { receipts: pf.answer(ids), near: [...linkedPubs()] };
  }
  const holdable = (e) => !!KIND_OP[e.kind] && !INFRA.has(e.kind) && !HYPHAE_OWN.has(e.kind);
  const waitsIn = (hold, e) => hold.has(e.id) || (e.kind === 'signature' && !!e.body && Array.isArray(e.body.ids) && e.body.ids.length > 0 && e.body.ids.every((id) => hold.has(id)));
  let askAgain = null;
  /** what does not go to a place in this pass, or null when everything does */
  async function peersFirstHold(rs) {
    if (!pf) return null;
    pf.key(keyId(share.key)); if (share.refill) return null;
    const places = rs.filter((r) => !r.direct && !r.live); if (!places.length) return null;
    const there = (e) => places.some((r) => heldBy.get(r.uri)?.has(e.id)), own = mine(false, false).filter(holdable);   // what one place has is carried to the others, so it waits for nobody
    pf.settled(own.filter(there).map((e) => e.id));
    const ids = own.filter((e) => !there(e)).map((e) => e.id); if (!ids.length) return null;
    const near = new Set(), ask = pf.unknown(ids);
    if (ask.length && hub) await Promise.all(hub.links().map(async (l) => {
      try { const a = await l.held(ask); if (!a) return; pf.take(a.receipts); if (Array.isArray(a.near)) for (const p of a.near) if (typeof p === 'string') near.add(p); } catch (e) { /* that connection is on its way out */ }
    }));
    for (const p of linkedPubs()) near.add(p);   // after asking: a device that did not answer has been dropped by now
    const { hold, again } = pf.plan(ids, near);
    await pf.save();
    if (again !== null && autosync && !shut && !askAgain) { askAgain = setTimeout(() => { askAgain = null; if (shut) return; if (lane && laneOpen()) lane.all().catch(() => {}); syncOnce().catch(() => {}); }, again); if (askAgain.unref) askAgain.unref(); }
    return hold;
  }
  let spaceKey = null; const getKey = async () => spaceKey || (spaceKey = await N.importKey(share.key));
  // the key new pieces of the log are wrapped under, which changes on a schedule while the space key stays (keys/rec-pattern/eras.mjs). `eras` ({ everyMs, now }) is for tests and for a caller with a schedule of its own.
  const era = keepEras({
    log: logName, me: dev.pub, share: () => share, keep: async (fields) => { share = { ...share, ...fields }; await saveShare(); },
    founder: guest ? null : { secret: () => root.priv, sign: (bytes) => I.signBytes(root.priv, bytes), devices: () => eraReaders() },
    verify: (bytes, sig) => HEX(128)(sig) && I.verifyBytes(guest ? share.root : root.pub, bytes, sig), openWrap, wrapTo: wrapKey, wrapFields: PQ.rekeyFields, importKey: N.importKey, sealed: N.sealedCarrier, ...eras, ...(hiding && !hiding.offbeat ? { everyMs: Infinity } : {}),   // on the common pulse a record could not be left for the others, so this device ends no era
  });
  // the space key (raw hex): exists once the space is shared, or is minted on demand for a solo founder. File keys derive from it.
  let spaceKeyHex = null;
  const spaceKeyHexOf = async () => {
    if (spaceKeyHex) return spaceKeyHex;
    if (share && share.key) return spaceKeyHex = share.key;
    const s = await store.getSecret('space-key');
    if (s) return spaceKeyHex = td.decode(s);
    spaceKeyHex = N.newSpaceKey();
    await store.putSecret('space-key', te.encode(spaceKeyHex));
    return spaceKeyHex;
  };
  // A locator is DATA in a log every member can write to, so it is not trusted to name where this node connects. `learned()` is every announced uri (used to
  // avoid re-announcing); `learnedVetted()` is what may be DIALED: announced by a verified, non-guest writer, and passing the route policy (route-policy.mjs).
  const learned = () => { try { return Loc.locators(h, 'space').map((l) => l.uri).filter((u) => typeof u === 'string'); } catch (err) { return []; } };
  /** the places the maker's own devices told of and have not taken back, newest word for each. A guest's word about a place is not among them. */
  const toldByMaker = () => { const by = new Map(core.entries(h).filter((e) => e.kind === 'locator').map((e) => [e.id, e])), mine = (e) => !String(e.by).startsWith('guest.') && (okSet.has(e.id) || e.by === writer), out = new Map();
    for (const e of core.fold(h, { kind: 'locator' }).entries) { if (!plain(e.body) || e.body.scope !== 'space' || !mine(by.get(e.id) || e)) continue; const had = out.get(e.body.uri); if (!had || e.at > had.at || (e.at === had.at && e.id > had.id)) out.set(e.body.uri, e); }
    return [...out.values()].map((e) => ({ ...e.body, id: e.id })); };
  const refusedLearned = new Map();
  const learnedVetted = () => {
    const out = [], by = new Map(core.entries(h).filter((e) => e.kind === 'locator').map((e) => [e.id, e]));
    let locs = []; try { const maker = new Map(toldByMaker().map((l) => [l.uri, l])); locs = Loc.locators(h, 'space').filter((l) => typeof l.uri === 'string').map((l) => maker.get(l.uri) || l); } catch (err) { /* none */ }   // a guest naming the maker's place again does not make it a guest's
    const trusted = hostsOf(share ? share.routes : []);
    // a computer's own address (setReach) is a new one each time: once it has told a newer one, an older is used only while it still answers
    const reaches = core.fold(h, { kind: 'locator' }).entries.filter((e) => plain(e.body) && e.body.caps && e.body.caps.added === 'reach' && okSet.has(e.id) && !String(by.get(e.id)?.by || 'guest.').startsWith('guest.')).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1)), newest = reaches[0]?.body.uri, outdated = new Set(reaches.map((e) => e.body.uri).filter((u) => u !== newest && !routeHealth.get(u)?.ok));
    for (const l of locs) {
      if (outdated.has(l.uri)) continue;
      if (share && share.routes.includes(l.uri)) continue;                                  // already a link route: dialed as the person chose it
      const e = by.get(l.id), why = !e ? 'unknown author' : String(e.by).startsWith('guest.') ? 'announced by a guest' : !okSet.has(e.id) ? 'announcement not verified by an owner-rooted grant' : (vetRoute(l.uri, { origin: 'log', trusted, onion: reach && reach.onion }).why || refusedHere(l.uri));
      if (why) refusedLearned.set(l.uri, why); else { refusedLearned.delete(l.uri); out.push(l.uri); }
    }
    for (const [uri, why] of refusedLearned) routeHealth.set(uri, { ok: false, error: `refused: ${why}`, at: Date.now() });
    return out;
  };
  const needsKey = new Set();   // relays that refused to start a box without their owner's key
  // WHAT THIS DEVICE LEARNS ABOUT EACH ROUTE, and the hold on one that has not answered (route-memory.mjs). A route is wrapped ONCE at the bottom (`guard`), where the transport is called, so every
  // path to it is counted and held back alike: the sealed carrier above it, blob sync, key objects, compaction. Wrapped higher up, a path that reaches the raw route (blob sync lists it every
  // pass) would go on waiting out a dead one.
  const memory = routeMemory({ base: retryMs || syncMs, keep: { load: async () => { const v = await store.getSecret('route-waits'); return v ? JSON.parse(td.decode(v)) : null; }, save: (o) => store.putSecret('route-waits', te.encode(JSON.stringify(o))) } });   // `retryMs`: the shortest wait before a route that did not answer twice is asked again; unset, the pass interval. What its outages have been is this device's own record
  if (hiding) { memory.allow = () => true; pulse = makePulse({ ...(typeof hiding === 'object' ? hiding : {}), secret: async () => hex(core.sha256(te.encode(`eodb-cover-key/1|${await spaceKeyHexOf()}|${h.writer}`))), digest: () => syncOnce().catch(() => ({})), nameBytes: 12 + 8 + h.writer.length + 22, active: () => !(shut || withdrawn || dead || !share || share.removed), interest: (n) => { const p = C.parseName(n); return !p || p.writer !== h.writer; } }); }   // a place that did not answer is not left alone for a while: that silence would be the failure showing on the wire
  // WHAT HAS CHANGED AT THE PLACES, as this device sees it: a list that differs from the last one, something put or removed, a place that began or stopped answering. While this number and the log stand still
  // a full pass would do nothing, so none runs (`calm`).
  let stir = 0; const lastList = new Map(), written = new Map();   // uri -> { word, at };  uri -> how many writes went to it: a list from before the last of them is not used again (listedOnce)
  const listedNow = (uri, names) => { const word = Array.isArray(names) ? wordOf(names) : '', had = lastList.get(uri); if (!had || had.word !== word) stir++; lastList.set(uri, { word, at: Date.now() }); };
  const guard = (uri, c) => {
    if (!c || typeof c.list !== 'function') return c;
    const go = async (op, call, args) => {
      if (!memory.allow(uri)) throw Object.assign(new Error(memory.why(uri)), { backoff: true });   // fails at once, so the others are not held up behind it
      const put = op === 'putNew' ? { kind: /^(blob|b1)\//.test(args[0]) ? 'file' : 'log', size: args[1]?.length || 0 } : null;   // regex-ok: object name format
      const t0 = Date.now();
      const done = activity.begin(uri, op);
      try { const r = await call(); if (put) trails.delivered(uri, put.kind, put.size, Date.now() - t0); else if (op === 'get' && r) trails.found(uri, r.length || r.byteLength || 0, Date.now() - t0); memory.answered(uri, op === 'list' ? Date.now() - t0 : undefined); done(null, op !== 'get' || !!r); if (op === 'list') listedNow(uri, r); else if (op !== 'get' && op !== 'fetchable') { stir++; written.set(uri, (written.get(uri) || 0) + 1); } return r; }
      catch (e) { if (unreachable(e)) { memory.missed(uri, e); trails.missed(uri); } else { memory.answered(uri); if (put && e.status === 507) trails.refused(uri, put.kind, put.size); } done(unreachable(e) || op === 'list' ? e : null); throw e; }
    };
    const g = Object.create(c); g.routeUri = boxedBase(uri) ?? uri;   // its own address: what salts the names sealed on a route with no account (net.mjs)
    for (const k of ['list', 'get', 'putNew', 'del', 'erase', 'fetchable', 'compact', 'compactIfDue']) if (typeof c[k] === 'function') g[k] = (...a) => go(k, () => c[k](...a), a);
    return g;
  };
  // What the page is told of a route: whether it answered, and why not. It counts what goes through the sealed carrier, as it always has: one file that will not go is told of as that file
  // (`stuck`), not as a route that is down.
  /** is the person at this page? It is in front, and was touched in the last minute (typed gap: a minute) */
  let touched = -Infinity; const personHere = () => !!globalThis.document && document.visibilityState === 'visible' && performance.now() - touched < 60_000; if (globalThis.document && globalThis.addEventListener) for (const k of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(k, () => { touched = performance.now(); }, { passive: true, capture: true });
  let frameIs = 0; if (globalThis.requestAnimationFrame) { const at = []; const tick = (t) => { at.push(t); if (at.length < 32) return requestAnimationFrame(tick); const gaps = at.slice(1).map((x, i) => x - at[i]).sort((x, y) => x - y); frameIs = gaps[gaps.length >> 1]; }; requestAnimationFrame(tick); }   // how long this screen shows one picture, measured
  const lineShare = makeLineShare({ beats: beatsShuffleNull, someone: () => personHere(), frame: () => frameIs });   // how the connection feels, from these same looks: large files give way by it (hyphae/line-share.mjs)
  const track = (uri, c) => { const mark = (ok, err) => { if (err && err.status === 409) return;   // "that name is taken" is an answer, not a place that is down
    if (err && err.status === 403 && boxedBase(uri) !== null) needsKey.add(uri); if (routeHealth.get(uri)?.ok !== ok) stir++; routeHealth.set(uri, { ok, error: ok ? null : String(err && err.message || err), ...(!ok && err && err.code === 'signed-out' ? { signedOut: true } : {}), at: Date.now() }); };
    return { ...(c.verify === false ? { verify: false } : {}), version: (n) => (c.version ? c.version(n) : undefined), list: async () => { const t0 = shadow ? tnow() : 0, t1 = performance.now(), large = lineShare.moving; try { const r = await c.list(); lineShare.heard(uri, performance.now() - t1, large); mark(true); if (listFailed.delete(uri)) clearWaits(uri); if (shadow) shadow.listed(uri, r, tnow() - t0); if (pacer) pacer.listed(uri, Array.isArray(r) ? r.length : 0); if (ladder) ladder.listed(uri, Array.isArray(r) ? r : []); return r; } catch (e) { mark(false, e); listFailed.add(uri); if (shadow) shadow.failed(uri, e); throw e; } }, get: async (n) => { try { const r = await c.get(n); mark(true); if (r && C.parseName(n)) { const ids = []; await hashAhead(r, { each: (e) => { ids.push(startOf(e.id)); proveEarly(h.name, e); } }); if (share) readAs.set(n, { key: keyId(share.key), ids }); saw(uri, n, r); } if (shadow) shadow.answered(uri); return r; } catch (e) { mark(false, e); if (shadow) shadow.failed(uri, e); throw e; } }, putNew: async (n, b) => { try { const r = await c.putNew(n, b); needsKey.delete(uri); mark(true); if (shadow) { shadow.answered(uri); shadow.pushed(uri, n); } if (pacer) pacer.put(uri, n); if (ladder) ladder.pushed(uri, n); return r; } catch (e) { mark(false, e); if (shadow) shadow.failed(uri, e); if (ladder && e && e.status === 409) ladder.pushed(uri, n); /* the route holds another version under this name and does not list it: a send that did not show */ throw e; } } }; };
  // the same carrier with its calls counted, for the connections that are not guarded (a device connected straight, a phone beside this one)
  const watched = (uri, c) => { const w = Object.create(c); for (const k of ['list', 'get', 'putNew']) if (typeof c[k] === 'function') w[k] = (...a) => activity.run(uri, k, () => c[k](...a)); return w; };
  const resetKeys = () => { cutKey = null; spaceKey = null; spaceKeyHex = null; nameKey = null; blobNames.clear(); if (hub) hub.reset(); for (const uri of [...made.keys()]) if (keyed(uri)) made.delete(uri); };   // a new key opens a new box, and connected devices meet again under it
  let blobApiRef = null, cutKey = null, cutGear = null;
  const readAs = new Map();   // a piece's name -> the key it was read under, and the entries it held (the start of each id)
  let readTimer = null;
  const syncState = { timer: null, busy: false, last: null, error: null, quarantined: 0, known: new Set(), policy: null };
  const made = new Map();
  let liveSeen = [], behind = []; const told = new Set();
  /**
   * ONE LISTING PER PASS. A pass asks a route "what do you hold?" in several places (taking in, measuring the gaps, passing on, keeping files). The answer
   * cannot change between them except by what this pass itself writes, so it is asked once and any write to the route ends the memory of it. This is not a
   * saving of convenience: on a shared radio (lora:) every ask is airtime, and on a relay it is a request a device repeats forever even when nothing
   * changes. The routes are made again each pass, so a remembered answer never outlives the pass that asked.
   * For every route that keeps things. A join makes many passes one after another, and without this a quiet pass asked 6, 14 and 24 times with one, two
   * and three relays (measured 29 Dec 2026, relays on one machine).
   */
  const listedOnce = (raw, uri) => {
    if (!raw || typeof raw.list !== 'function') return raw;
    let held = null, heldAt = 0;
    const once = Object.assign(Object.create(raw), { list: (...a) => (a.length ? raw.list(...a) : (held && heldAt === (written.get(uri) || 0) ? held : (heldAt = written.get(uri) || 0, held = Promise.resolve(raw.list()).catch((e) => { held = null; throw e; })))) });
    for (const m of ['putNew', 'put', 'del', 'erase', 'delete', 'remove', 'compact', 'compactIfDue']) if (typeof raw[m] === 'function') once[m] = (...a) => { held = null; return raw[m](...a); };
    if (typeof raw.get === 'function') once.get = async (...a) => { try { return await raw.get(...a); } catch (e) { if (unreachable(e) || (e && e.backoff)) held = null; throw e; } };   // a place that stopped answering is asked again, not taken as well because it once listed
    return once;
  };
  // THE VEIL (veil.mjs), writing is off by default (`veil: true`): every object a route holds is one of the sizes of a ladder. It sits above the seal, so the real length is inside the sealed bytes; `overhead` is what sealing adds. Reading is always on, so a device without it reads one with it.
  const veiled = (c, uri) => V.veil(c, { overhead: V.SEALED_OVERHEAD, salt: N.routeSalt(boxedBase(uri) ?? uri), pad: !!veil, ...(veil && veil.buckets ? { buckets: veil.buckets } : {}) });
  /* WHEN A DEVICE THAT JOINED MAY SEAL AND SEND. A change of key is news read from a place. Until it has been read, the key this device holds is the old one, which is also a removed device's (after a
     removal) or opens with the space key alone (after an era has ended), so what it sealed and sent would be theirs to read. So before the first thing it puts on any route, it looks:
       - a key change is waiting for it: nothing is sent under this key again. The pass goes on reading, follows the change (followRekey), and the next pass sends under the new key;
       - an era has ended: its record is taken now, so that what follows is sealed under the new era;
       - a place does not answer the look: nothing is sent to it, since it is not known what it holds.
     A pass with nothing to put never looks. With no place answering, a device connected here is still sent to: cut off from every place, there is nobody to hear it from. */
  let keyNews = null;           // the id of a key this device has seen a change away from
  const lookedAt = new Set();   // pieces read and found to hold no change of key, so that a look does not read them again
  const newKeyIn = (e) => e.kind === 'rekey' && !!e.body && e.body.from === keyId(share.key) && HEX(128)(e.body.sig) && I.verifyBytes(share.root, rekeyMsg(h.name, e.body), e.body.sig);
  const keyMoved = () => { if (keyNews !== keyId(share.key) && core.entries(h).some(newKeyIn)) keyNews = keyId(share.key); return keyNews === keyId(share.key); };
  /** look at one route. true if it did not answer */
  async function lookForNews(r) {
    const id = keyId(share.key), place = !r.direct && !r.live;
    if (keyMoved()) return false;
    try {
      if (place && r.raw) await era.listed(r, await (r.records || r.raw).list());
      for (const n of await r.carrier.list()) {
        const p = C.parseName(n), at = `${id} ${n}`;
        if (!p || syncState.known.has(n) || lookedAt.has(at) || p.writer.startsWith(MINE) || (place && p.writer.startsWith('guest.'))) continue;   // at a place, a key change is put there by the device that made the space
        const bytes = await r.carrier.get(n);
        if (!bytes || C.hash8(bytes) !== p.hash8) continue;
        if (C.segmentEntries(n, bytes).ents.some(newKeyIn)) { keyNews = id; break; }
        lookedAt.add(at);
      }
      return false;
    } catch (e) { return place; }
  }
  /** Every place is looked at, at the same time. What is sent to one place waits for that place's own answer; for the others' only LOOK_GRACE_MS: one that takes longer counts as one that did not answer, for this send. */
  function keyFirst(rs) {
    let looks = null;
    const look = () => (looks ||= new Map([...rs.filter((r) => !r.direct && !r.live), ...rs.filter((r) => r.direct || r.live)].map((r) => [r.uri, lookForNews(r)])));   // the places first: that is where the news is left
    const after = async (r) => {
      const all = look(); let t; const others = Promise.all(all.values()), late = new Promise((done) => { t = setTimeout(done, LOOK_GRACE_MS); });
      const deaf = await all.get(r.uri); await Promise.race([others, late]); clearTimeout(t); return deaf;
    };
    for (const r of rs) {
      const may = async () => {
        const deaf = await after(r);
        if (keyMoved()) throw Object.assign(new core.PharosError('KEY_FIRST', 'the key of this network has changed: that is read before anything more is sent'), { later: true });
        if (deaf) throw new core.PharosError('KEY_FIRST', 'it did not answer when asked whether the key had changed');
      };
      for (const k of ['carrier', 'raw']) {
        const c = r[k]; if (!c || typeof c.putNew !== 'function') continue;
        const w = Object.assign(Object.create(Object.getPrototypeOf(c)), c); w.putNew = async (n, b) => { await may(); return c.putNew(n, b); };   // the same carrier, own and inherited as it was (witness.tap spreads it)
        r[k] = w;
      }
      r.look = () => after(r);
    }
    return rs;
  }
  async function routes({ buffered = false, places = false, links = false } = {}) {   // `places`: only those that keep things;  `links`: only the devices connected straight
    const uris = links ? (share && directOn() ? [DIRECT] : []) : [...new Set([...(share ? share.routes : []), ...learnedVetted(), ...(share ? localRoutes : []), ...(directOn() && !places ? [DIRECT] : [])])].filter((u) => !(share && share.dropped && share.dropped.includes(u))), out = [];
    const key = share ? await getKey() : null;
    for (const uri of uris) { const scheme = uri.split(':')[0]; const make = rawAdapters[scheme]; if (!make || isHand(uri)) continue;
      const no = refusedHere(uri); if (no) { routeHealth.set(uri, { ok: false, error: `refused: ${no}`, at: Date.now() }); continue; }   // a link's route too
      // connected browsers: devices, so they are sent to and taken from, but nothing stays there (`direct`: what they hold is in their memory)
      if (isDirect(uri)) { const peers = await make(uri); const links = orderDirectPeers(peers ? peers.links() : [], { myDevices, reluctanceOf: (id) => peerReluctance.level(id) }); for (const l of links) out.push({ uri: l.uri, raw: watched(l.uri, l.raw), node: l.node, live: true, direct: true, carrier: track(l.uri, N.segmentCarrier(watched(l.uri, l.raw), key, keyId(share.key), null, era.keys)) }); continue; }
      try { const made1 = made.get(uri) || guard(uri, await make(uri, share && share.key)); made.set(uri, made1); const sealer = share ? N.nameSealer(share.key) : null, sealed = sealer ? N.sealedBlobNames(made1, sealer) : made1, raw = listedOnce(sealed, uri); out.push({ uri, raw, carrier: track(uri, key ? veiled(N.segmentCarrier(raw, key, keyId(share.key), sealer, era.keys), uri) : raw) }); } catch (e) { routeHealth.set(uri, { ok: false, error: String(e.message || e), at: Date.now() }); } }
    // `live(key)` names the routes that exist only while someone is there (nearby.mjs: a phone beside this one). They are never saved, put in a link or
    // learned from the log, and one that has gone is forgotten, so that it does not go on counting as connected.
    if (live && share && !torOnly && !places) {
      const met = await live(share.key, guest ? [] : (share.handover || []).map((x) => x.key)), here = met.filter((p) => !p.old);
      behind = met.filter((p) => p.old);   // met on an earlier key: given the news of the change (handOver) and nothing else
      for (const uri of liveSeen) if (!here.some((p) => p.uri === uri)) routeHealth.delete(uri);
      liveSeen = here.map((p) => p.uri);
      for (const p of here) out.push({ uri: p.uri, raw: watched(p.uri, p.carrier), live: true, carrier: track(p.uri, N.segmentCarrier(watched(p.uri, p.carrier), key, keyId(share.key), null, era.keys)) });
    }
    // THE COMMON CARRY (carry.mjs): this device's beat of sealed cells, shared by every node. Never saved, never in a link; reached straight, since it keeps its own beat
    if (carry && share && key && !places) { const c = carry.carrier(share.key); out.push({ uri: 'carry:pool', raw: c, live: true, carrier: track('carry:pool', N.segmentCarrier(c, key, keyId(share.key), null, era.keys)) }); }
    return guest && share && !share.removed && !buffered ? keyFirst(out) : out;   // `buffered`: the caller puts the pulse between these and the wire, and guards what comes out of it
  }
  // File contents travel as sealed objects. Their NAMES are a keyed hash of the file's hash (blob/<hmac>), per space: two spaces on one server never
  // collide, and the server cannot tell which file an object is or whether two spaces hold the same one. Each object is sealed under ITS OWN file key
  // (derived from the space key), so a file-share recipient who holds only that file's key can read exactly that blob. A received object is accepted
  // only if its bytes hash to the file hash we expected.
  let nameKey = null; const blobNames = new Map();
  const keyedName = async (what) => {
    if (!nameKey) { const raw = core.sha256(new TextEncoder().encode(`eodb-blob-name/1|${await spaceKeyHexOf()}`)); nameKey = await globalThis.crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); }
    return 'blob/' + hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', nameKey, new TextEncoder().encode(what))));
  };
  const blobName = async (hash) => blobNames.get(hash) || blobNames.set(hash, await keyedName(`blob|${hash}`)).get(hash);
  const referencedHashes = () => BK.referenced(space.viewAll());
  /** the hashes deleted for good that stay deleted: not one a live entry names (it was added again), nor the words read out of such a file */
  const staysErased = () => {
    if (!erasedHashes.size) return erasedHashes;
    const view = space.viewAll(), dead = deadSet(view), back = new Set(), words = [];
    for (const e of view) if (!dead.has(e.id)) {
      const h = bytesNamedBy(e); if (h) back.add(h);
      const d = e.body && K.descriptor(e.op), p = d && d.bulk && d.bulk.placedWith && d.bulk.placedWith(e.body); if (p) words.push(p);
    }
    for (const p of words) if (back.has(p.from)) back.add(p.hash);
    for (const [whole, pieces] of piecesOf(view)) if (back.has(whole)) for (const p of pieces) back.add(p);
    return new Set([...erasedHashes].filter((h) => !back.has(h)));
  };

  // WHERE A FILE IS STORED. A node is somewhere that can hold a copy: a route (r:<hash of its address>) or a device (d:<its id>). A `keep=` entry
  // names the nodes a file is stored on; with none, it is stored on all of them. A route not named is never sent it; a device not named does not
  // fetch it unless asked. Whoever added it holds it anyway.
  const routeNode = (uri) => `r:${sha(te.encode(`eodb-node/1|${uri}`)).slice(0, 16)}`, selfNode = `d:${devId}`;
  /** hash -> the nodes it is stored on, or null for all. The text read out of a file is stored where the file is. */
  const placements = () => BK.placements(space.viewAll());
  const sendsTo = (nodes, uri, node) => !nodes || nodes.includes(node || routeNode(uri));

  // A file that a route will not take, or will not give, is noted and the others carry on; `stuck` is what the person is told about.
  const stuck = new Map(), wanted = new Set(), absent = new Map();   // `${uri} ${hash}` -> { uri, hash, to: 'send' | 'get', why, tries, until };  files asked for here
  const RETRY_MS = [0, 30_000, 120_000, 600_000];   // typed gap: how long before a file that failed is tried again, longer each time
  // A failure that passes by itself (no connection, a timeout, a place that answers 503) is tried again soon and then every two minutes; one that will not (too large, a copy that cannot be opened) keeps the long wait above.
  // typed gap: both are hand-set. Measured 10 Dec 2026, one transient failure for 160 s: the file arrived 592 s after the place worked again (a file the person opened) and 593 s (one this device was sending) on the long wait alone.
  const RETRY_TRANSIENT_MS = [0, 5_000, 15_000, 30_000, 60_000, 120_000];
  const whyNot = (e) => (e.status === 413 ? 'it says this is too large, or it is full' : e.status === 507 ? 'it has no more room for files of this Foldbase' : e.status ? `it answered with error ${e.status}` : e.name === 'AbortError' ? 'it took too long to answer' : e instanceof TypeError ? 'the connection to it failed' : String(e.message || e));
  const noteStuck = (uri, hash, to, e) => { const k = `${uri} ${hash}`; absent.delete(k); const tries = stuck.has(k) ? stuck.get(k).tries : 0; stuck.set(k, { uri, hash, to, why: whyNot(e), tries: tries + 1, until: Date.now() + (unreachable(e) ? RETRY_TRANSIENT_MS : RETRY_MS)[Math.min(tries, (unreachable(e) ? RETRY_TRANSIENT_MS : RETRY_MS).length - 1)] }); };
  /** a place that did not answer for one piece of a file is not asked for the file's other pieces: they wait with it. A file in pieces is then one failure to that place, as a whole one is; counted piece by piece, the place itself was rested for minutes (route-memory.mjs) */
  const restWithIt = (uri, hash, to, e, waits, rest) => {   // `rest`: those left alone for the whole of this pass, for the first wait is none
    if (!unreachable(e)) return;
    for (const x of space.viewAll()) for (const [, parts] of partsIn(x.body)) if (parts.some(([p]) => p === hash)) for (const [p] of parts) if (p !== hash && !rest.has(p) && waits(p)) { rest.add(p); if (!waitingStill(`${uri} ${p}`)) noteStuck(uri, p, to, e); }
  };
  const waitingStill = (k) => stuck.has(k) && stuck.get(k).until > Date.now();
  /** a wait for a file was set by failures; when the cause has gone (the person is back online, or the place answered a listing again) it ends, and the file is tried on the next pass. `uri`: only that place's. */
  const clearWaits = (uri) => { for (const x of stuck.values()) if (!uri || x.uri === uri) x.until = 0; };
  const fileKeyOf = async (keyHex, hash) => N.importKey(await N.deriveFileKeyHex(keyHex, hash));
  const sourceMemory = new Map();   // what is known of each route's speed, kept between files
  // a file's content key is in a record of its own at each place (keys/seg-figure/file-record.mjs): deleting the file for good removes the record
  const records = fileRecords({
    eras: () => readEras(share && share.eras), fileKeyHex: N.deriveFileKeyHex, importKey: N.importKey, sealed: (raw, key) => V.veil(N.sealedCarrier(raw, key, { aad: 'eodb-file-record/1' }), { overhead: V.SEALED_OVERHEAD, pad: !!veil }),
    local: { get: async (h) => { const v = await blobStore.getSecret(`filekey:${h}`); return v && v.length === 32 ? hex(v) : null; }, put: (h, k) => blobStore.putSecret(`filekey:${h}`, unhex(k)), drop: (h) => blobStore.putSecret(`filekey:${h}`, new Uint8Array(0)) },
  });
  /** take these files' records away from every place that will remove them: { removed, kept: [{ uri, why }] } */
  async function dropRecords(hashes) {
    const out = { removed: 0, kept: [] };
    if (!share || !hashes.length) return out;
    const keyHex = await spaceKeyHexOf();
    for (const r of await routes()) {
      if (r.direct || r.live || !r.raw) continue;
      if (!r.raw.del) { out.kept.push({ uri: r.uri, why: 'this kind of place cannot be asked to remove anything' }); continue; }
      try {   // under the space key in use, and under each earlier one: a place may still hold the file as it was before a key change
        for (const k of [keyHex, ...(share.oldKeys || [])]) {
          const raw = k === keyHex ? r.raw : N.sealedBlobNames(keyed(r.uri) && !adapters[r.uri.slice(0, r.uri.indexOf(':'))] ? underKey(r.uri, k) : made.get(r.uri), N.nameSealer(k));
          for (const h of hashes) await records.remove(raw, k, h);
        }
        out.removed++;
      } catch (e) { out.kept.push({ uri: r.uri, why: whyNot(e) }); }
    }
    for (const h of hashes) await records.forget(h);
    return out;
  }
  const rewrapped = new Set();
  /** once an era has changed, the files' records at each place are made again under it (the founder's device, once for each place and era) */
  async function rewrapRecords(rs) {
    if (guest || !share) return;
    const newest = readEras(share.eras).filter((e) => e[0] === keyId(share.key)).reduce((n, e) => Math.max(n, e[1]), 0); if (!newest) return;
    for (const r of rs) {
      const at = `${r.uri} ${newest}`; if (rewrapped.has(at) || r.direct || r.live || !r.raw || !r.raw.del) continue;
      try { await records.rewrap(r.raw, share.key, referencedHashes(), new Set(await r.raw.list())); rewrapped.add(at); } catch (e) { /* a place that is away: the next pass */ }
    }
  }
  const bytesNamedBy = BK.named;
  /* CONTENT THAT CAN BE DELETED FOR GOOD (an email's text). The log names it and holds none of it. The bytes are sealed under a random key of their
     own and stored like any file: they may sit anywhere, even where nothing can be removed. The KEY is the one thing ever removed, so it is kept only
     by devices and on routes that can remove it (`del`). A tombstone destroys every copy of the key that honours it; the bytes left are unreadable. */
  // a sealed mail entry (pim-seal.mjs) hides its words and attachments inside, and names the hashes of the bytes it holds outside, so that they travel and are erased like any file
  const sealedBlobs = BK.sealed;
  const keyedContent = BK.keyed;
  const contentKeys = new Map(), removable = new Map(), removed = new Set();
  const contentKey = async (h) => { if (!contentKeys.has(h)) { const k = await blobStore.getSecret(`content:${h}`); if (!SEAL.isLive(k)) return null; contentKeys.set(h, new Uint8Array(k)); } return contentKeys.get(h); };
  const keyObject = async (h) => `key/${(await keyedName(`content-key|${h}`)).slice('blob/'.length)}`;
  const keyRoute = async (raw, keyHex, h) => V.veil(N.sealedCarrier(raw, await fileKeyOf(keyHex, h), { aad: 'eodb-content-key/1' }), { overhead: V.SEALED_OVERHEAD, pad: !!veil });
  /** whether a place can have a file's key removed from it, and by whom: 'here' this device may, 'maker' only the device that made the space may, false nobody can */
  const canRemove = async (r) => {
    if (isHand(r.uri) || r.direct || r.live) return 'here';   // another device destroys its own copy when it sees the delete; a file handed over is the person's own
    if (!r.raw || !r.raw.del) return false;
    if (!removable.has(r.uri)) { try { await r.raw.del(`key/${'0'.repeat(64)}`); removable.set(r.uri, 'here'); } catch (e) { if (![403, 404, 405, 501].includes(e.status)) throw e; removable.set(r.uri, e.status === 403 ? 'maker' : false); } }
    return removable.get(r.uri);
  };
  /** the key of content that can be deleted for good: this device's, else asked of the places */
  async function contentKeyFrom(h) {
    let raw = await contentKey(h);
    const keyHex = raw ? null : await spaceKeyHexOf();
    if (keyHex) for (const r of await routes()) {
      if (!r.raw) continue;
      try { raw = await (await keyRoute(r.raw, keyHex, h)).get(await keyObject(h)); } catch (e) { raw = null; }
      if (raw) { await blobStore.putSecret(`content:${h}`, raw); contentKeys.set(h, raw); break; }
    }
    return raw;
  }
  /** the content that is there to be read, and the content deleted for good */
  const contentState = () => {
    const view = space.viewAll(), tombed = new Set(view.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of)), live = new Set(), dead = new Set();
    for (const e of view) { const h = keyedContent(e); if (h) (tombed.has(e.id) ? dead : live).add(h); }
    for (const h of live) dead.delete(h);
    return { live, dead };
  };
  async function syncKeys(r, keyHex, names) {
    const { live, dead } = contentState(); if (!live.size && !dead.size) return;
    const can = await canRemove(r); if (!can) return;
    if (r.raw.del && can === 'here') for (const h of dead) if (!removed.has(`${r.uri} ${h}`)) { await r.raw.del(await keyObject(h)); removed.add(`${r.uri} ${h}`); }
    // a node that holds everything holds the keys too, and so does one given a file by hand
    if (holdAll || isHand(r.uri)) for (const h of live) {
      if (await contentKey(h)) continue;
      const key = await (await keyRoute(r.raw, keyHex, h)).get(await keyObject(h));
      if (key) { await blobStore.putSecret(`content:${h}`, key); contentKeys.set(h, key); }
    }
    for (const h of live) {
      const key = await contentKey(h); if (!key) continue;
      const name = await keyObject(h); if (names.has(name)) continue;
      try { await (await keyRoute(r.raw, keyHex, h)).putNew(name, key); } catch (e) { if (e.status !== 409) throw e; }
    }
  }
  const SEALED_TYPE = 'application/x-foldbase-sealed';   // bytes sealed under a key of their own before they were kept as a file
  const PAGED_TYPE = 'application/vnd.sqlite3', PAGED_PIECE = 64 * 1024;   // a database is read a page at a time, so it is cut small. typed gap: a hand-set size
  // which files get a record of their own at which place: not one going to a phone, a connected browser or a file passed by hand, not one at a place that could never remove it, and not content that already has a removable key
  const recordsAt = async (r) => !r.direct && !r.live && !isHand(r.uri) && (await canRemove(r).catch(() => false));
  // SPREADING (`copies`), as a torrent does: a place takes the next piece nobody else holds or is giving it, so a faster one takes more; a refused or late piece is free for another.
  const spreadAt = new Map();   // hash -> (route -> { t } while it is being put, { done } once it is there)
  const failsWith = (uri) => (isLoopbackRoute(uri) ? uri : operatorOf(uri));
  const holdersOf = (hash) => spreadAt.get(hash) || spreadAt.set(hash, new Map()).get(hash);
  const enoughElsewhere = (hash, uri) => new Set([...holdersOf(hash)].filter(([u, c]) => u !== uri && (c.done || Date.now() - c.t < LATE_PIECE_MS)).map(([u]) => failsWith(u)).filter(Boolean)).size >= copies;
  async function sendBlobs(r, keyHex, names, placed, listed = null, most = Infinity, only = null) {
    const { uri, raw, node } = r; let recorded = null;   // asked only once there is a file to send: finding out whether a place removes things is itself a request to it
    const b = blobApiRef, sent = new Set(), rest = new Set(); let moved = 0;
    // smallest first, so that a large file does not keep the small ones waiting
    // a shared place is not sent a large file, nor files past what one space may keep there in all (limits.mjs LANES): it refuses them too. What it has of this space's files already counts
    const shared = isShared(uri), over = new Set();
    if (shared) {   // files are counted whole, smallest first, whether kept whole or as pieces: a piece goes when any file that has it may
      const files = new Map(b.all().map(([h, v]) => [h, [[h, v.bytes.length]]])), fits = new Set();
      for (const e of space.viewAll()) for (const [whole, parts] of partsIn(e.body)) { const have = parts.filter((p) => b.has(p[0])); for (const [p] of have) files.delete(p); if (have.length) files.set(whole, have); }
      const size = (l) => l.reduce((n, x) => n + x[1], 0); let there = 0;
      for (const l of [...files.values()].filter((l) => l.every(([h]) => sendsTo(placed(h), uri, node))).sort((x, y) => size(x) - size(y))) {
        const n = size(l); there += n; for (const [h] of l) (n > LANES.sharedFile || there > LANES.sharedSpace ? over : fits).add(h);
      }
      for (const h of fits) over.delete(h);
    }
    for (const [hash, v] of b.all().sort((x, y) => x[1].bytes.length - y[1].bytes.length)) {
      if (v.bytes.length > most || (only && !only.has(hash))) continue;
      const k = `${uri} ${hash}`;
      if (over.has(hash) && !names.has(await blobName(hash))) {
        if (!stuck.has(k)) stuck.set(k, { uri, hash, to: 'send', why: 'it is too big for the shared network: choose where it should live', tries: 0, until: Infinity });
        continue;
      }
      if (!sendsTo(placed(hash), uri, node)) { stuck.delete(k); continue; }
      const n = await blobName(hash), spreading = copies > 0 && !r.direct && !r.live && !isHand(uri);
      if (names.has(n)) { stuck.delete(k); if (spreading) holdersOf(hash).set(uri, { done: true }); continue; }
      if (spreading) holdersOf(hash).delete(uri);   // it does not list it, whatever was thought
      if (spreading && enoughElsewhere(hash, uri)) { stuck.delete(k); continue; }
      if (raw.maxFile && v.bytes.length > raw.maxFile) continue;   // too large to hold in another browser's memory: it goes by the other routes
      if (rest.has(hash) || waitingStill(k)) continue;
      const t = te.encode(v.type || ''); const out = new Uint8Array(1 + t.length + v.bytes.length); out[0] = t.length; out.set(t, 1); out.set(v.bytes, 1 + t.length);
      // a place that lately said it is full is not offered files for a while (route-trails.mjs). Only files: what else is put there asks for itself
      if (!trails.allow(uri, 'file', v.bytes.length)) { noteStuck(uri, hash, 'send', Object.assign(new Error('it has no more room'), { status: 507 })); continue; }
      if (spreading) holdersOf(hash).set(uri, { t: Date.now() });
      try { if (recorded === null) recorded = await recordsAt(r); await N.putFile(raw, recorded && v.type !== SEALED_TYPE ? await records.forSending(raw, keyHex, hash, listed) : await fileKeyOf(keyHex, hash), n, out, { pieceName: (size, i) => keyedName(`piece/2|${hash}|${size}|${i}`), held: names, pieceMax: v.type === PAGED_TYPE ? PAGED_PIECE : undefined, pad: !!veil }); stuck.delete(k); sent.add(hash); moved++; if (spreading) holdersOf(hash).set(uri, { done: true }); }
      catch (e) { if (spreading) holdersOf(hash).delete(uri); if (!e.later) { noteStuck(uri, hash, 'send', e); restWithIt(uri, hash, 'send', e, (p) => b.has(p) && !sent.has(p), rest); } }
    }
    return moved;
  }
  const fetching = new Map();   // hash -> the read of it under way: another place waits a moment for that one before reading it too
  const taking = new Map();   // hash -> when the lane began to take it from some place: another place is tried only if that one is slow
  async function getBlobs(r, keyHex, names, placed, listed = null, inLane = false) {
    const { uri, raw } = r, b = blobApiRef, erased = staysErased(), rest = new Set(); let moved = 0;
    const asked = new Set([...wanted].flatMap((h) => [h, ...b.units(h)]));
    const queue = [...referencedHashes()], later = new Set();
    for (const hash of queue) {   // several places gather at once: what another is reading is left to it, and looked at again at the end
      if (b.has(hash) || erased.has(hash) || b.recipes(hash).length) continue;
      const k = `${uri} ${hash}`, nodes = placed(hash);
      // A node never takes a file just because it can: only one asked for here, one a `keep=` entry stores on this device, one in a file handed
      // to it, or any if this device was opened to hold everything.
      if (!asked.has(hash) && !(nodes ? nodes.includes(selfNode) : holdAll || isHand(uri))) { stuck.delete(k); continue; }
      const n = await blobName(hash); if (!names.has(n)) { stuck.delete(k); if (asked.has(hash)) absent.set(k, Date.now()); continue; }   // asked, and this place does not have it
      absent.delete(k);
      if (rest.has(hash) || waitingStill(k) || (inLane && Date.now() - (taking.get(hash) || 0) < LOOK_GRACE_MS)) continue;
      if (fetching.has(hash)) { if (!later.has(hash)) { later.add(hash); queue.push(hash); continue; } await Promise.race([fetching.get(hash), new Promise((ok) => setTimeout(ok, FETCH_GRACE_MS))]); if (b.has(hash)) continue; }
      taking.set(hash, Date.now()); let read; fetching.set(hash, new Promise((ok) => { read = ok; }));
      try {
        const fk = r.direct || r.live || isHand(uri) ? { key: await fileKeyOf(keyHex, hash), ring: null } : await records.forReading(raw, keyHex, hash, listed), got = await N.getFile(raw, fk.key, n, fk.ring), tl = got ? got[0] : 0, bytes = got && got.slice(1 + tl);
        if (!got || sha(bytes) !== hash) throw new Error('the copy there cannot be opened, or is not this file');
        b.put(hash, bytes, td.decode(got.subarray(1, 1 + tl)), { again: true }); stuck.delete(k); moved++;
      } catch (e) { noteStuck(uri, hash, 'get', e); restWithIt(uri, hash, 'get', e, (p) => !b.has(p) && !erased.has(p), rest); }
      finally { taking.delete(hash); fetching.delete(hash); read(); }
    }
    return moved;
  }
  const objectNames = (names) => new Set(names.filter((n) => /^blob\/[0-9a-f]{64}$/.test(n)));   // regex-ok: object name format
  let sweeper = null, organ = null, care = null, reaper = null;   // reaper: takes what was deleted for good away from the places (place-delete.mjs).  care: when the places are swept (place-care.mjs), off unless `placeCare` is asked for.  organ: the redundancy organ (redundancy.mjs), off unless `redundancy` is asked for
  const syncBlobs = (r, inLane = false) => inTurn(`files ${r.uri}`, () => blobsAt(r, inLane));
  async function blobsAt(r, inLane) {
    if (!blobApiRef) return 0;
    const keyHex = await spaceKeyHexOf(); if (!keyHex) return 0;
    if (sweeper) await sweeper();   // what was deleted for good is gone from here before anything is sent
    const listed = await r.raw.list(), names = objectNames(listed), placed = placements();
    const held = new Set(listed);
    if (reaper) { try { await reaper.at(r, held); } catch (e) { /* tried again at the next pass */ } }
    if (await era.listed(r, listed)) queueMicrotask(() => { syncOnce(); });   // a new era's record for this device (keys/rec-pattern/eras.mjs)
    const sent = await sendBlobs(r, keyHex, names, placed, held, inLane ? LANE_FILE : Infinity);
    try { await syncKeys(r, keyHex, held); } catch (e) { /* a route that cannot take or remove a key now is asked again next time */ }
    return sent + (await getBlobs(r, keyHex, r.raw.fetchable ? objectNames(await r.raw.fetchable()) : names, placed, held, inLane));
  }
  const placeName = (uri) => { if (uri.startsWith('outlook:')) return 'Microsoft 365'; if (uri.startsWith('jmap:')) return 'Fastmail'; if (uri.startsWith('gmail:')) return 'Google'; if (uri.startsWith('gdrive:')) return 'Google Drive'; const m = /https?:\/\/([^/\s#?]+)/.exec(uri); return m ? m[1] : uri.split(':')[0]; };   // regex-ok: the host in an address
  /** the files that did not get through: { hash, name, uri, where, to: 'send' | 'get', why }. A file since deleted is not listed. */
  const fileProblems = () => {
    const b = blobApiRef; if (!b || !share || !stuck.size) return [];
    const view = space.viewAll(), gone = new Set(view.filter((e) => e.op === 'retract').map((e) => e.body.of)), live = new Set(space.routeList().map((r) => r.uri)), placed = placements();
    const names = new Map(), files = new Set(), readFrom = new Map(), voice = new Set();
    for (const e of view) { if (e.op === 'file+') { files.add(e.body.hash); if (!gone.has(e.id)) names.set(e.body.hash, e.body.name); } else if (e.op === 'read' && e.body.textHash) readFrom.set(e.body.textHash, e.body.hash); else if (e.op === 'voice+') voice.add(e.body.hash); }
    const nameOf = (hash) => (names.has(hash) ? names.get(hash) : files.has(hash) ? null : readFrom.has(hash) ? (names.has(readFrom.get(hash)) ? `the text read from ${names.get(readFrom.get(hash))}` : null) : voice.has(hash) ? 'a voice note' : `file ${hash.slice(0, 8)}`);
    const wholeOf = new Map(); for (const [w, pieces] of piecesOf(view)) for (const p of pieces) if (!wholeOf.has(p) || names.has(w)) wholeOf.set(p, w);
    const seen = new Set();
    return [...stuck.values()].filter((x) => live.has(x.uri) && (x.to === 'send' ? b.has(x.hash) && sendsTo(placed(x.hash), x.uri) : !b.has(x.hash)))
      .map((x) => (wholeOf.has(x.hash) ? { ...x, hash: wholeOf.get(x.hash) } : x)).filter((x) => { const k = `${x.uri} ${x.hash} ${x.to}`; return !seen.has(k) && seen.add(k); })
      .map((x) => ({ hash: x.hash, name: nameOf(x.hash), uri: x.uri, where: placeName(x.uri), to: x.to, why: x.why })).filter((x) => x.name !== null);
  };
  /** what each place said when this file was asked for here: { have, wanted, asked: [{ uri, where, said }] }. Opening a file asks for it (fetchFile) and it stays asked for, so a place that has it later is taken from
   *  without asking again; this says, meanwhile, who was asked and what they answered, so "no place has it" can name the places. A place that failed says why; one that could not be reached says so;
   *  one that answered without the file says it does not have it. */
  const fileTrail = (hash) => {
    const units = blobApiRef ? blobApiRef.units(hash) : [hash];
    const asked = space.routeList().map((r) => {
      if (r.uri === DIRECT) {
        const failed = [...stuck.values()].find((x) => units.includes(x.hash) && isDirect(x.uri)), none = [...absent.keys()].some((k) => units.includes(k.split(' ')[1]) && isDirect(k.split(' ')[0]));
        return { uri: r.uri, where: 'devices connected directly', kind: failed ? 'failed' : none ? 'absent' : r.peers ? 'not-asked' : 'unreachable', said: failed ? failed.why : none ? 'do not have it' : r.peers ? 'were not asked yet' : 'none is connected right now' };
      }
      const f = units.map((u) => stuck.get(`${r.uri} ${u}`)).find(Boolean), none = units.some((u) => absent.has(`${r.uri} ${u}`));
      return { uri: r.uri, where: placeName(r.uri), kind: f ? 'failed' : r.ok === false ? 'unreachable' : none ? 'absent' : 'not-asked', said: f ? f.why : r.ok === false ? `could not be reached${r.error ? `: ${r.error}` : ''}` : none ? 'does not have it' : 'has not been asked yet' };
    });
    return { have: !!(blobApiRef && blobApiRef.has(hash)), wanted: wanted.has(hash), asked };
  };
  /** where each file whose bytes are not here stands, for a list to say in words: { [hash]: { state, why? } }. A file that is here is left out (it is ready). Read from the same things the pass reads, never kept apart:
   *    arriving  this device will take it (asked for, kept on this device, or this device holds everything) and no place has refused it or been found without it
   *    stuck     it will be taken and cannot be now: a place failed (`why` says how), or every place asked is out of reach or does not have it, or no place is connected at all
   *    listed    named in the log and not asked for here: it comes when it is opened, or when someone keeps it on this device
   *  Not known: how much of a file has come. A file is taken whole, so there is no "2 of 3" to report, and none is made up. */
  const fileStates = () => {
    const b = blobApiRef; if (!b) return {};
    const placed = placements(), problems = new Map(); for (const p of fileProblems()) if (p.to === 'get' && !problems.has(p.hash)) problems.set(p.hash, p);
    const erased = staysErased(), out = {}, large = big ? big.all() : new Map();   // where a large file stands is the lane's to say (big.standing)
    const inside = new Set(); for (const [, pieces] of piecesOf(space.viewAll())) for (const p of pieces) inside.add(p);   // a piece is not a file: its file says where it stands
    for (const hash of referencedHashes()) {
      if (b.has(hash) || erased.has(hash) || large.has(hash) || inside.has(hash)) continue;
      const nodes = placed(hash);
      if (!(wanted.has(hash) || (nodes ? nodes.includes(selfNode) : holdAll))) { out[hash] = { state: 'listed' }; continue; }
      const p = problems.get(hash); if (p) { out[hash] = { state: 'stuck', where: p.where, why: p.why }; continue; }
      const asked = fileTrail(hash).asked;
      if (!asked.length) out[hash] = { state: 'stuck', why: 'this device is not connected to any place that could have it' };
      else if (asked.every((a) => a.kind === 'absent' || a.kind === 'unreachable')) out[hash] = { state: 'stuck', why: asked.every((a) => a.kind === 'unreachable') ? 'no place can be reached right now' : 'no place that can be reached has it yet' };
      else out[hash] = { state: 'arriving' };
    }
    return out;
  };
  /* DELIVERY. Every open takes a new writer id, so "send what this writer has not sent" strands whatever an earlier session wrote and had
     not delivered. Instead: each route is asked what it holds from ANY of this device's lanes, and whatever this device authored and the route
     lacks is sent under the current lane, whoever wrote it first. So nothing is stranded by a reload, a failed send, or a route that lost its
     data. What a segment holds is read from the segment itself (its name proves nothing: anyone who reaches a relay can put a name there),
     once, and remembered. Typed gap: this belongs in pharos carrier.publish, which counts names under one writer. */
  const MINE = guest ? `guest.${devId}.` : `${devId}.`, SEGMENT_BYTES = 256 * 1024;   // typed gap: a hand-set size, kept well under a relay's object limit
  let mapMemo = null;   // what linkMap last worked out from the whole log
  const segmentIds = new Map(), heldBy = new Map();   // segment name -> entry ids it holds;  route uri -> ids of ours it was last seen to hold
  const fleeting = new Set();   // segment names seen only on a connected device
  try { const v = await store.getSecret('segments'); if (v) for (const [n, ids] of JSON.parse(td.decode(v))) segmentIds.set(n, ids); } catch (e) { /* only a cache: read them again */ }
  let segmentsSaved = segmentIds.size;
  /* WHAT WAS READ WHOLE IS NOT FETCHED AGAIN. `known` began empty at every open, so a phone fetched and checked its whole history each time it was opened. The pieces read whole are kept with what each held, and one
     counts as known at the next open only if the log here has all of it: a piece that waits for its grant, or whose entries this device lost, is fetched again as before. Under the key in use only. */
  let readSaved = 0;
  try { const v = share && await store.getSecret('read-whole'); if (v && v.length) for (const [n, x] of stillWhole(JSON.parse(td.decode(v)), keyId(share.key), core.trail(h))) { syncState.known.add(n); readAs.set(n, x); } readSaved = readAs.size; } catch (e) { /* only a cache: fetched again */ }
  const keepRead = async () => {
    readTimer = null; if (shut || !share) return;
    const keep = toKeep(readAs, syncState.known, keyId(share.key)); if (keep.read.length === readSaved) return;
    try { await store.putSecret('read-whole', te.encode(JSON.stringify(keep))); readSaved = keep.read.length; } catch (e) { /* only a cache */ }
  };
  const readSoon = () => { if (!readTimer && !shut) { readTimer = setTimeout(keepRead, 3000); readTimer.unref?.(); } };   // typed gap: 3 s, so that a run of arrivals is written once
  const witness = await openWitness({ get: () => store.getSecret('witness'), put: (b) => store.putSecret('witness', b), label: placeName, writer: h.writer, entries: () => core.entries(h), sign: () => signNow(), remember: async (n, ids, r) => { segmentIds.set(n, ids); if (r.carrier.verify !== false) await note(r, n); },
    weave: (op, body) => { mustWrite(); const [kind, cell] = OPS[op]; return core.weave(h, { cell, kind, addr: K.addr(op, body), body }); } });   // witness.mjs: what this device has READ of each writer's log, kept with its other small state; and its newest head (what it says of its own lane), made there, not woken for
  // What came here by hand, or straight from another device, may not be on any server: this device passes it on as if it were its own.
  const idSet = async (label) => { const out = new Set(); try { const v = await store.getSecret(label); if (v) for (const id of JSON.parse(td.decode(v))) out.add(id); } catch (e) { /* none */ } return out; };
  const carried = await idSet('carried'), inAFile = await idSet('in-a-file');
  const keepIds = (label, set) => store.putSecret(label, te.encode(JSON.stringify([...set])));
  // After a key change the founder is the custodian: the whole history must be readable under the new key, for devices added later.
  const mine = (everything, custody, from = core.entries(h)) => { const seen = new Set(), all = everything || (custody === undefined ? (!guest && share && (share.rotated || share.refill)) : custody); return from.filter((e) => (all || String(e.by).startsWith(MINE) || carried.has(e.id)) && !seen.has(e.id) && seen.add(e.id)); };
  // a space with no way to reach it but a file passed by hand. A route someone else wrote into the log counts only if this device would dial it.
  const handOnly = () => !!share && share.routes.length > 0 && share.routes.every(isHand) && learnedVetted().every((u) => isHand(u) || (share.dropped || []).includes(u));
  // a network reached only by devices connecting straight to each other (beside.mjs) has nothing to dial until one has connected: that is waiting for a device, not a fault
  const waitingForDevices = () => !!share && directOn() && ![...new Set([...share.routes, ...learnedVetted(), ...localRoutes])].some((u) => !isHand(u) && !isDirect(u) && !(share.dropped || []).includes(u));
  const delivered = () => { const out = new Set(); if (heldBy.size) for (const s of heldBy.values()) for (const id of s) out.add(id); else for (const ids of segmentIds.values()) for (const id of ids) out.add(id); return out; };
  // "not yet sent" is about this device's own work: what it was handed by another device is passed on, but that device has it already
  const undelivered = () => { const have = handOnly() ? inAFile : delivered(); return mine().filter((e) => !INFRA.has(e.kind) && !carried.has(e.id) && !have.has(e.id)).length; };
  // A box opened by a new key starts empty, so segment numbers carry on past those this device has used: a name used again would be taken for the old one
  // and skipped. What carries over is counted from what was sent here, not from the names seen at a removal: anyone with a box's pass can put a name there.
  let used = 0, heard = false;   // heard: this pass saw a segment from the device that made the space
  /* THE KEY RING. A key change makes a new epoch key; what was sealed under the earlier ones stays where it is. Devices that stay keep the keys they had, and a link made afterwards carries them (`oldKeys`), so
     an old object is read under its own epoch and is NOT sent again: removing someone no longer means sealing and sending the whole history once more. This is for a route with no box of its own (a mailbox, a
     drive: whoever reaches the account reaches the route). A relay with boxes opens a new box for a new key, which is how a removed device is kept out of it, so history still goes there (`custody`). */
  const ringMade = new Map();
  const ringable = (r) => !!share && !r.direct && !r.live && (share.oldKeys || []).length > 0 && !keyed(r.uri) && made.has(r.uri);
  async function ringFor(r) {
    if (!ringable(r)) return [];
    const base = made.get(r.uri), out = [];
    for (const k of [...share.oldKeys].reverse()) {
      const id = `${r.uri} ${k}`; let e = ringMade.get(id);
      if (!e || e.base !== base) { const sealer = N.nameSealer(k), raw = N.sealedBlobNames(base, sealer); e = { base, carrier: veiled(N.segmentCarrier(raw, await N.importKey(k), keyId(k), sealer, era.past), r.uri) }; ringMade.set(id, e); }
      out.push(e.carrier);
    }
    return out;
  }
  /* A RELAY THAT LOST WHAT IT HELD (restarted, or the box erased by whoever claimed it first). This device normally sends only what it wrote, and the others send theirs: but they may be away. So the device that
     made the space remembers the names each relay listed, and when one of them is gone it puts back everything it holds there, whoever wrote it, until that has been sent. */
  let listedAt = null, listedNew = false; const restoring = new Set();
  async function lostSomething(r, names) {
    if (guest || mirror || hiding || r.direct || r.live || boxedBase(r.uri) === null) return false;
    if (!listedAt) { listedAt = new Map(); try { const v = await store.getSecret('listed'); if (v) for (const [k, x] of JSON.parse(td.decode(v))) listedAt.set(k, new Set(x)); } catch (e) { /* only a record: begun again */ } }
    const k = `${keyId(share.key)} ${r.uri}`, now = new Set(names.filter((n) => C.parseName(n))), before = listedAt.get(k);
    if (before && [...before].some((n) => !now.has(n))) restoring.add(r.uri);
    if (!before || before.size !== now.size || [...now].some((n) => !before.has(n))) { listedAt.set(k, now); listedNew = true; }
    return restoring.has(r.uri);
  }
  async function rememberListed() {
    if (!listedNew) return;
    const now = `${keyId(share.key)} `;
    try { await store.putSecret('listed', te.encode(JSON.stringify([...listedAt].filter(([k]) => k.startsWith(now)).map(([k, v]) => [k, [...v]])))); listedNew = false; } catch (e) { /* only a record */ }
  }
  const custodyFor = (r) => !guest && !!share && (restoring.has(r.uri) || !!share.refill || (!!share.rotated && !ringable(r)));
  /* TRUST, BUT CHECK. A name this device wrote is believed to be held, but a listed name says nothing about the bytes under it: a piece CHANGED in the place keeps its name, and a deleted one does
     not. So each of this device's names is read again and compared with the checksum in its name (the read is the same one made for a name not yet known): at once when the place says that what it
     holds under the name may have changed (`carrier.version`: for a mailbox, the ids of its messages, which cannot be edited, only replaced), else one at a time, the least lately read first. A
     name that fails is dropped from what is held, so what it held is sent again under a new name, as for a piece that was deleted. Typed gap: VERIFY_MS is a hand-set rate, not measured. A route
     that cannot be read back (a drop that only sends to others, `verify === false`) is not asked, nor is one that is only a device beside this one (`live`) or a connected browser (`direct`): what they hold comes and goes. */
  const VERIFY_MS = 60_000, checked = new Map(), checkedAt = new Map(), lastCheck = new Map(), repaired = new Set();   // `${uri} ${name}` -> the version it was last right at ('-' if the place has none);  when;  uri -> when it last read one;  names that were found changed
  try { const v = await store.getSecret('checked'); if (v) for (const [k, x] of JSON.parse(td.decode(v))) checked.set(k, x); } catch (e) { /* only a cache: read again */ }
  let checkedSaved = checked.size;
  const versionOf = async (carrier, n) => { try { const v = carrier.version ? await carrier.version(n) : undefined; return v === undefined || v === null ? '-' : String(v); } catch (e) { return '-'; } };
  const note = async (r, n) => { checked.set(`${r.uri} ${n}`, await versionOf(r.carrier, n)); checkedAt.set(`${r.uri} ${n}`, Date.now()); };
  const inTurn = takeTurns();   // one delivery, and one round of files, at a time for each place
  const deliver = (r, hold = null) => inTurn(`log ${r.uri}`, async () => { if (await keyElsewhere()) throw Object.assign(new Error('the key changed in another window'), { later: true }); return deliverTo(r, hold); });
  async function deliverTo(r, hold) {
    const held = new Set(); let top = used; const here = [];
    const listed = await r.carrier.list(), lost = await lostSomething(r, listed);
    for (const n of listed) {
      const p = C.parseName(n); if (!p) continue;
      if (!p.writer.startsWith('guest.')) heard = true;
      if (!lost && !p.writer.startsWith(MINE)) continue;   // putting back: what the others have there already counts too
      if (share.skip && share.skip.includes(n)) continue;
      if (p.writer === h.writer) top = Math.max(top, p.seq);   // a name that is listed is taken, whether or not it can be read
      here.push([n, p]);
    }
    // what this device wrote under an earlier epoch is still there, and counts as held
    for (const rc of await ringFor(r)) {
      let names; try { names = await rc.list(); } catch (e) { continue; }
      for (const n of names) {
        const p = C.parseName(n); if (!p || !p.writer.startsWith(MINE)) continue; let ids = segmentIds.get(n);
        if (!ids) { let bytes; try { bytes = await rc.get(n); } catch (e) { continue; } if (!bytes || C.hash8(bytes) !== p.hash8) continue; ids = C.segmentEntries(n, bytes).ents.map((e) => e.id); segmentIds.set(n, ids); }
        for (const id of ids) held.add(id); if (p.writer === h.writer) top = Math.max(top, p.seq);
      }
    }
    // which of the names already known are read again now
    const canCheck = !r.direct && !r.live && r.carrier.verify !== false, key = (n) => `${r.uri} ${n}`, versions = new Map();
    if (canCheck) for (const [n] of here) if (segmentIds.has(n)) versions.set(n, await versionOf(r.carrier, n));
    const due = new Set(); let unsure = [];
    for (const [n] of here) {
      const v = versions.get(n); if (v === undefined) continue; const rec = checked.get(key(n));
      if (v !== '-' && rec !== undefined && rec !== '-' && rec !== v) due.add(n);   // the place says it changed
      else if (!(v !== '-' && rec === v)) unsure.push(n);   // no word from the place either way
    }
    if (!due.size && unsure.length && Date.now() - (lastCheck.get(r.uri) || 0) >= VERIFY_MS) { unsure.sort((a, b) => (checkedAt.get(key(a)) || 0) - (checkedAt.get(key(b)) || 0)); due.add(unsure[0]); lastCheck.set(r.uri, Date.now()); }
    const ahead = readAhead(here.filter(([n]) => !segmentIds.has(n)).map(([n]) => n), r.carrier);   // several under way at once: one after another, each waited for the line
    for (const [n, p] of here) {
      let ids = segmentIds.get(n);
      if (!r.direct) fleeting.delete(n);
      if (ids && due.has(n)) {
        let bytes, answered = true; try { bytes = await r.carrier.get(n); } catch (e) { answered = false; }   // a read that failed says nothing about the piece: it is not taken for damage, and not asked again until the next time
        if (answered) {
          if (!bytes || C.hash8(bytes) !== p.hash8) { segmentIds.delete(n); checked.delete(key(n)); repaired.add(n); continue; }   // answered, and not what was written: not held
          await note(r, n);
        }
      }
      if (!ids) { const bytes = await ahead.get(n); if (!bytes || C.hash8(bytes) !== p.hash8) continue; ids = C.segmentEntries(n, bytes).ents.map((e) => e.id); segmentIds.set(n, ids); if (r.direct) fleeting.add(n); else if (canCheck) await note(r, n); }
      for (const id of ids) held.add(id);
    }
    heldBy.set(r.uri, held);
    if (!r.direct && !r.live) noticeEmptied(r.uri, here);
    // a phone beside this one may have no other way to get what others wrote, so it is offered everything held here. A connected browser also
    // reaches the relay, and is sent this device's own and what came by file or from a connected device (`carried`).
    // The repair ladder (commons-repair.mjs): an entry already sent to this route and not shown by it waits before it is sent again; the first send of an entry is never held back.
    const watched = ladder && !r.live && !r.direct; if (watched) ladder.shown(r.uri, held);
    const waits = hold && hold.size && !r.direct && !r.live ? (e) => waitsIn(hold, e) : () => false;
    // a place that lacks something let go from memory here, and is to be given it, is given it whole: read back from this device's bytes
    const every = r.live && !r.direct, custody = custodyFor(r), whole = (every || custody ? core.trail(h).some((e) => e.gone && !held.has(e.id)) : [...goneMine].some((id) => !held.has(id))) ? core.awake(h) : undefined;
    const sent = await send(r.carrier, mine(every, custody, whole).filter((e) => !held.has(e.id) && !waits(e) && !(watched && ladder.waitingEntry(r.uri, e.id))), top, held, r.direct, canCheck ? (n) => note(r, n) : null, watched ? r.uri : null);
    restoring.delete(r.uri);
    return sent;
  }
  async function send(carrier, missing, top, held, inMemory, onPut = null, ladderUri = null) {
    let sent = 0;
    while (sent < missing.length) {
      const batch = []; let size = 0;
      while (sent + batch.length < missing.length) { const e = missing[sent + batch.length], n = core.recordBytes([e]).length; if (batch.length && size + n > SEGMENT_BYTES) break; batch.push(e); size += n; }
      // Each place is given a name of its own, though this costs a copy at each place for each place. One name everywhere halves what is kept at two places, and lets somebody who sees both match one with
      // the other by the time alone (test/join-attack 7c): the copies are what keeps that down.
      const bytes = core.recordBytes(batch);
      const next = () => { top = Math.max(top, used); if (top >= 999999) top = 0; used = ++top; return `${h.writer}/${String(top).padStart(6, '0')}-${batch.length}-${C.hash8(bytes)}.seg`; };
      let name;
      // a name is never reused: one already taken (by what an earlier key sealed, say) is stepped past
      // (a name holds six digits: past 999999 nobody can read it, so a name planted there starts the count again)
      for (let tries = 0; ; tries++) { name = next(); try { await carrier.putNew(name, bytes); break; } catch (e) { if (!(e && e.status === 409) || tries >= 64) throw e; } }
      top = C.parseName(name).seq;
      used = Math.max(used, top); if (onPut) { try { await onPut(name); } catch (e) { /* only a note */ } }
      if (ladder && ladderUri) ladder.sentEntries(ladderUri, batch.map((e) => e.id));
      if (held) { segmentIds.set(name, batch.map((e) => e.id)); if (inMemory) fleeting.add(name); for (const e of batch) held.add(e.id); } sent += batch.length;
    }
    return sent;
  }
  const saveShare = async () => { const mine = share, text = JSON.stringify(share); if (mine && await keyElsewhere(mine.key)) return; await store.putSecret('share', te.encode(text)); };   // a window left behind by a key change never saves the old key over the new one
  /** another window of this device changed the key: what it saved names ours among the old ones. -> what it saved, or null */
  async function keyElsewhere(key = share && share.key) {
    if (!key) return null; const saved = await store.getSecret('share'); if (!saved) return null;
    const s = JSON.parse(td.decode(saved)); return s && s.key !== key && (s.oldKeys || []).includes(key) ? s : null;
  }
  /** move to it before anything is sent: whoever was taken out in that window still holds the key this one has */
  async function followWindow() {
    const s = await keyElsewhere(); if (!s) return false;
    share = s; resetKeys(); segmentIds.clear(); heldBy.clear(); syncState.known = new Set(s.skip || []); syncState.policy = null;
    await store.refresh(); recompute(); return true;
  }
  /** after a key change: tell those who stayed, under the key they still hold. Kept until some route has taken it. */
  /** the entries this device has already put on a route under one epoch's carrier */
  async function heldUnder(carrier) {
    const ids = new Set();
    for (const n of await carrier.list()) {
      const p = C.parseName(n); if (!p || !p.writer.startsWith(MINE)) continue; let got = segmentIds.get(n);
      if (!got) { let bytes; try { bytes = await carrier.get(n); } catch (e) { continue; } if (!bytes || C.hash8(bytes) !== p.hash8) continue; got = C.segmentEntries(n, bytes).ents.map((e) => e.id); segmentIds.set(n, got); }
      for (const id of got) ids.add(id);
    }
    return ids;
  }
  async function handOver(rs) {
    if (guest || !share.handover || !share.handover.length) return;
    for (const step of [...share.handover]) {
      const wanted = new Set(step.ids), entries = mine().filter((e) => wanted.has(e.id)), key = await N.importKey(step.key); let done = false;
      // A phone met on that very key is given it, once; that is not the end of it, since others may still be about. A live route on the current key is
      // passed over: a phone there has already moved, so handing it the old one's news would reach nobody who needs it.
      for (const p of behind) { const k = `${p.uri} ${step.key}`; if (p.old !== step.key || told.has(k)) continue; try { await send(N.segmentCarrier(p.carrier, key, keyId(step.key)), entries, used); told.add(k); } catch (e) { /* next pass */ } }
      for (const r of rs.filter((x) => !x.live)) {
        try {
          const old = keyed(r.uri) && !adapters[r.uri.slice(0, r.uri.indexOf(':'))] ? underKey(r.uri, step.key) : r.raw, carrier = veiled(N.segmentCarrier(old, key, keyId(step.key), N.nameSealer(step.key), era.past), r.uri);
          // on a route that keeps its old epoch (the key ring) what this device already put there under that key is not put there again: only what is new since (the key change itself, the grants, the revocations)
          const have = ringable(r) ? await heldUnder(carrier) : new Set();
          await send(carrier, entries.filter((e) => !have.has(e.id)), used); done = true;
        } catch (e) { /* tried again next pass */ }
      }
      if (done) { share.handover = share.handover.filter((x) => x !== step); await saveShare(); }
    }
  }
  /* THE NEWS IS LEFT THERE, NOT JUST SENT THERE ONCE. A device that has not heard of a key change looks only in the box of the key it holds, and that box can be emptied: a relay may keep
     everything in memory, and lets go of a box nobody touches for long enough. So for every earlier key this device still has, it sees that the change away from that key is still where it was left,
     and puts it again if not. Only the change and the signature over it go: whoever went holds the earlier keys too, was sent the same once, and is in none of the wraps made after them. Made
     from the log and `oldKeys`, so it reaches a device stranded before this was written. `share.handover` above still carries the first, fuller telling.
     Looked at on the first pass after opening, again when the place is seen to have lost something of this device's, and else every `retellMs`. Typed gap: that hour is hand-set. */
  const lookedAgain = new Map(), mineThere = new Map();   // `${uri} ${key}` -> when last found in place;  uri -> this device's names seen there
  let retold = null;   // `${uri} ${key id}` -> the name of the object this device put there with that change in it
  function noticeEmptied(uri, here) {
    const names = new Set(here.map(([n]) => n)), before = mineThere.get(uri);
    mineThere.set(uri, names);
    if (before && [...before].some((n) => !names.has(n))) for (const k of [...lookedAgain.keys()]) if (k.startsWith(`${uri} `)) lookedAgain.delete(k);
  }
  async function tellAgain(rs) {
    if (guest || !share.oldKeys || !share.oldKeys.length) return;
    const pending = new Set((share.handover || []).map((x) => x.key));
    if (!retold) { retold = new Map(); try { const v = await store.getSecret('retold'); if (v) retold = new Map(JSON.parse(td.decode(v))); } catch (e) { /* only a note: the worst is one more copy */ } }
    let noted = false;
    for (const r of rs.filter((x) => !x.live && !x.direct)) {
      for (const k of share.oldKeys) {
        const at = `${r.uri} ${k}`, id = keyId(k);
        if (k === share.key || pending.has(k) || Date.now() - (lookedAgain.get(at) ?? -Infinity) < retellMs) continue;
        const all = core.entries(h), change = all.find((e) => e.kind === 'rekey' && e.body && e.body.from === id && HEX(128)(e.body.sig) && I.verifyBytes(root.pub, rekeyMsg(h.name, e.body), e.body.sig));
        if (!change) continue;
        const news = [change, ...all.filter((e) => e.kind === 'signature' && String(e.by).startsWith(MINE) && e.body && Array.isArray(e.body.ids) && e.body.ids.includes(change.id))];
        try {
          const old = keyed(r.uri) && !adapters[r.uri.slice(0, r.uri.indexOf(':'))] ? underKey(r.uri, k) : r.raw, carrier = veiled(N.segmentCarrier(old, await N.importKey(k), id, N.nameSealer(k), era.past), r.uri);
          const slot = `${r.uri} ${id}`, name = retold.get(slot);
          let there = false;
          if (name && (await carrier.list()).includes(name)) { const bytes = await carrier.get(name); there = !!bytes && C.hash8(bytes) === C.parseName(name).hash8; }   // whoever holds the old key can write there: the bytes are checked, not only the name
          if (!there) await send(carrier, news, used, undefined, false, (n) => { retold.set(slot, n); noted = true; });
          lookedAgain.set(at, Date.now());
        } catch (e) { break; }   // a place that is down is asked again at the next pass
      }
    }
    if (noted) { try { await store.putSecret('retold', te.encode(JSON.stringify([...retold]))); } catch (e) { /* only a note */ } }
  }
  /** was this entry written by the device that made the space? By its signature: the account grants a name that is no guest's to that device alone. */
  function byMaker() {
    const account = root ? root.pub : share.root, keys = new Set(capsNow.filter((c) => c.grantedBy === account && !String(c.writer).startsWith('guest.')).map((c) => c.subject));
    return (e) => space.authors(e).some((k) => keys.has(k));
  }
  /** what the founder has said about devices, newest last: that a mirror is always on, that a device is an administrator (it may read what administrators read: see oversight.mjs), that a device is theirs. A yes that anybody takes back is off; a no is turned round only by a later yes of the founder's. */
  function deviceMarks() {
    const all = core.entries(h), made = byMaker(), takenBack = new Set(all.filter((e) => e.kind === 'retract' && !refused.has(e.id) && !String(e.by).startsWith('guest.')).flatMap((e) => e.of || [])), out = { alwaysOn: new Map(), admin: new Map(), mine: new Map(), ours: new Map() };   // ours: which devices came in by the maker's codes for its own (ownDevices); read only where this side already knows the Foldbase is the person's
    for (const e of all) {
      if (e.kind !== 'device-set' || !plain(e.body) || !made(e)) continue;
      for (const [k, m] of Object.entries(out)) if (k in e.body) m.set(e.body.device, e.body[k] === true && !takenBack.has(e.id));
    }
    return out;
  }
  /** the owner's keys (each with the writer names it speaks under) and which entries they signed, for `owner()`. Kept until the log or the grants change. */
  /* THE SEALED LIST (keys/con-figure/own-list.mjs): which devices are the person's, and what those keep for each other, written so that only they read it. `ownVals`: what this device reads there now, by its signers.
     A list from before (dev= marks in the clear) is read only until there is a sealed one, which takes it over (tendOwn). */
  const ownOpened = new Map(); let ownVals = new Map(), ownRev = 0, ownBusy = Promise.resolve(), ownSeen = -1, ownThere = false;
  const makerKeys = () => { const account = root ? root.pub : share && share.root; return new Set(capsNow.filter((c) => c.grantedBy === account && !String(c.writer).startsWith('guest.')).map((c) => c.subject)); };
  async function openOwn() {
    if (!spaceMade || !boxSecret || !(root || share)) return false;
    const trail = core.trail(h).length; if (trail === ownSeen) return false; ownSeen = trail;
    const makers = makerKeys(), list = core.entries(h).filter((e) => e.kind === 'own' && plain(e.body)); ownThere = list.some((e) => space.authors(e).some((k) => makers.has(k)));
    for (const e of list) if (!ownOpened.has(e.id)) ownOpened.set(e.id, await OwnList.openSaid(e.body, boxSecret, space.rootPub));
    const next = OwnList.readSaid(list.filter((e) => ownOpened.get(e.id)).map((e) => ({ id: e.id, by: space.authors(e), said: ownOpened.get(e.id) })), makers);
    for (const [k, v] of ownVals) if (v.waiting && !(next.get(k) && next.get(k).at >= v.at)) next.set(k, v);   // said here a moment ago, still being written
    const was = JSON.stringify([...ownVals]); ownVals = next; if (JSON.stringify([...next]) === was) return false; ownRev++; return true;
  }
  /** the person's devices as this one knows them: { own, mine, alwaysOn } as sets, and `listed`: they come from a sealed list */
  function nodeMarks() {
    const v = ownVals.get('nodes')?.v; if (v) return { listed: true, own: new Set(v.own || []), mine: new Set(v.mine || []), alwaysOn: new Set(v.alwaysOn || []) };
    if (ownThere) return { listed: false, own: new Set(), mine: new Set(), alwaysOn: new Set() };   // there is a list and it is not for this device
    const m = deviceMarks(), on = (x) => new Set([...x].filter(([, yes]) => yes).map(([pub]) => pub)); return { listed: false, own: on(m.ours), mine: on(m.mine), alwaysOn: on(m.alwaysOn) };
  }
  function ownBoxes(more = []) { const own = new Set([...makerKeys(), ...nodeMarks().own, ...nodeMarks().mine, ...more]), out = boxPub ? { [dev.pub]: boxPub } : {}; for (const e of core.entries(h)) if (e.kind === 'box-key' && e.body && own.has(e.body.device) && capsNow.some((c) => c.subject === e.body.device) && boxKeyValid(h.name, e.body)) out[e.body.device] = e.body.box; return out; }
  /** who can read `k`: the person's devices. Who is on the list (`nodes`), and nothing else of it, also goes to a helper one of them approved to keep the mail (pim-trust.mjs): it has to know whose approval counts.
   *  One told once goes on being told, or it would go on believing an old list */
  function readersOf(k) {
    if (k.startsWith('ask:')) { const who = new Set([...makerKeys(), k.slice(4)]); return Object.fromEntries(Object.entries(ownBoxes()).filter(([pub]) => who.has(pub))); }   // the maker and that device only
    if (k !== 'nodes' || guest || !share) return ownBoxes();
    const m = nodeMarks(), now = [...approvals(space.view(), { owned: new Set([...makerKeys(), ...m.own, ...m.mine]), authors: (e) => space.authors(e) }).keys()].filter((p) => !(share.helpers || []).includes(p));
    if (now.length) { share.helpers = [...(share.helpers || []), ...now]; saveShare().catch(() => {}); }
    return ownBoxes(share.helpers || []);
  }
  /** the devices whose word is the owner's, by the box keys they published: what is sealed for them */
  function ownerBoxes() { const { keys } = ownerState(), out = {}; for (const e of core.entries(h)) if (e.kind === 'box-key' && e.body && keys.has(e.body.device) && boxKeyValid(h.name, e.body)) out[e.body.device] = e.body.box; if (boxPub) out[dev.pub] = boxPub; return out; }
  const sealedTo = new Map();   // a seal this device opened -> the devices it was made for
  /** the maker's word on a device, into the sealed list. A mark in the clear from before is taken back in the clear too, for a device still on an older version */
  function putMark(what, pub, on) {
    const m = nodeMarks(), v = { own: [...m.own], mine: [...m.mine], alwaysOn: [...m.alwaysOn] }; v[what] = [...new Set([...v[what].filter((p) => p !== pub), ...(on ? [pub] : [])])].sort();
    if (!on && deviceMarks()[what].get(pub) === true) space.append('dev=', { device: pub, [what]: false });
    if (what === 'mine' && !on && ownVals.get(OD.askName(pub))?.v) saySealed(OD.askName(pub), null).catch(() => {});
    const done = saySealed('nodes', v); done.catch(() => {}); return done;
  }
  /* DELETING FROM ANOTHER OF ONE'S DEVICES (owner-delete.mjs). `askSecret`: this device is one the maker marked, and asks; the maker carries it out under its own key. Nothing of it is in the shared log. */
  const askSecret = () => (guest && ownVals.get(OD.askName(dev.pub))?.v) || null;
  const asking = await OD.asking({ store, changed: () => { goneRev++; changed(); }, view: () => space.view(), append: (op, body) => space.append(op, body), settle: () => space.settle(), get: (id) => graphOf().get(id),
    about: (of) => aboutOf({ of: [of] }, (id) => graphOf().get(id)), barred: (kind) => kind === 'capability' || FOUNDER_ONLY.has(kind) || MAKERS_WORD.has(kind), writer: () => writer, secret: askSecret, routes: () => share.routes,
    ready: () => spaceMade && !mirror && !!share && !dead && !share.removed && !dmState, maker: () => !guest, secretsOfMine: () => [...nodeMarks().mine].map((p) => ownVals.get(OD.askName(p))?.v).filter(Boolean) });
  function saySealed(k, v) {   // known here at once, written in turn
    const at = Math.max(Date.now(), (ownVals.get(k)?.at || 0) + 1), said = { k, at, v }; ownVals.set(k, { ...said, waiting: true }); ownRev++;
    const done = ownBusy.then(async () => { const body = await OwnList.sealSaid(said, readersOf(k), space.rootPub), [kind, cell] = OPS['own='], e = core.weave(h, { cell, kind, addr: K.addr('own=', body), body }); mineIds.add(e.id); ownOpened.set(e.id, { ...said, for: Object.keys(readersOf(k)).sort() }); ownSeen = -1; soon(); });
    ownBusy = done.catch(() => {}); return done;
  }
  /** the device that made the Foldbase keeps the list: who is on it, and that each can read what was put by before they came. Runs after a pass; writes only what changed */
  async function tendOwn() {
    if (!spaceMade || guest || mirror || !share || dead || share.removed || dmState) return false;
    const marks = nodeMarks(), here = new Set(capsNow.map((c) => c.subject));
    const keep = (set) => [...set].filter((p) => here.has(p) && p !== dev.pub).sort();
    const want = { own: keep(new Set([...space.ownDevices().own, ...marks.own])), mine: keep(marks.mine), alwaysOn: keep(marks.alwaysOn) }, was = ownVals.get('nodes');
    if (!was && !want.own.length && !want.mine.length && !want.alwaysOn.length) return false;
    let wrote = false; if (!was || JSON.stringify(was.v) !== JSON.stringify(want)) { await saySealed('nodes', want); wrote = true; }
    for (const pub of want.mine) if (!ownVals.get(OD.askName(pub))?.v && readersOf(OD.askName(pub))[pub]) { await saySealed(OD.askName(pub), OD.newAskSecret()); wrote = true; }
    for (const [k, x] of [...ownVals]) if (!x.waiting && x.v !== null && (x.for || []).join() !== Object.keys(readersOf(k)).sort().join()) { await saySealed(k, x.v); wrote = true; }
    return wrote;
  }
  let ownerKept = { n: -1, caps: null };
  function ownerState() {
    const all = core.entries(h), stamp = logStamp();
    if (ownerKept.n === stamp && ownerKept.caps === capsNow && ownerKept.rev === ownRev) return ownerKept;
    const account = root ? root.pub : share.root, keys = new Map(), writes = new Set(), signed = new Map();
    for (const c of capsNow) {
      if (!c.rights.includes('write')) continue;
      writes.add(c.subject);
      const own = `${String(c.subject).slice(0, 8)}.`;
      if (c.grantedBy === account && c.writer === `${own}*`) keys.set(c.subject, own);   // the device that made the space
    }
    const signatures = all.filter((e) => e.kind === 'signature' && e.body && Array.isArray(e.body.ids));
    const read = (from) => { for (const s of signatures) {
      const k = s.body.key; if (!from.has(k) || !I.verifyBytes(k, enc8.encode(`pharos-sig/1\n${h.name}\n${[...s.body.ids].sort().join('\n')}`), s.body.sig)) continue;
      for (const id of s.body.ids) (signed.get(id) || signed.set(id, []).get(id)).push(k);
    } };
    read(keys);
    // the devices it has marked as the owner's. A mark that anybody has taken back is off; only a later mark of the maker's turns it on again.
    const takenBack = new Set(all.filter((e) => e.kind === 'retract' && !refused.has(e.id)).flatMap((e) => e.of || [])), marked = new Map();
    for (const e of all) {
      if (e.kind !== 'device-set' || !plain(e.body) || !('mine' in e.body) || typeof e.body.device !== 'string') continue;
      const by = String(e.by), ks = signed.get(e.id);
      if (!(ks ? ks.some((k) => by.startsWith(keys.get(k))) : keys.has(dev.pub) && mineIds.has(e.id) && !sigOf.has(e.id) && by.startsWith(keys.get(dev.pub)))) continue;
      marked.set(e.body.device, e.body.mine === true && !takenBack.has(e.id));
    }
    if (ownVals.has('nodes') || ownThere) { marked.clear(); for (const pub of nodeMarks().mine) marked.set(pub, true); }   // the sealed list has taken those over
    const others = new Map();
    for (const [pub, on] of marked) if (on && writes.has(pub) && !keys.has(pub)) others.set(pub, `guest.${pub.slice(0, 8)}.`);
    read(others);
    for (const [pub, name] of others) keys.set(pub, name);
    return (ownerKept = { n: stamp, caps: capsNow, rev: ownRev, keys, signed });
  }
  /** the conversation closes once every device it was made for is in: the invitation is taken back, and each device that joined keeps a grant of its own */
  async function closeDm() {
    if (!dmState || dmState.closed || guest || !share) return false;
    const here = space.devices().filter((d) => !d.mirror); if (here.length < dmState.expect) return false;
    const before = A.verifyAccess(h, { roots }).caps; regrant(before, linkKeysOf(before, linksFrom(before)), new Set(here.map((d) => d.pub)));
    for (const e of core.entries(h).filter((x) => x.kind === 'capability' && x.body && x.body.grantedBy === root.pub && x.body.writer === 'guest.*')) retract(e.id, 'conversation closed');
    dmState = { ...dmState, closed: true }; await store.putSecret('dm', te.encode(JSON.stringify(dmState))); signNow(); recompute(); changed(); return true;
  }
  function ensureBox() {
    if (core.entries(h).some((e) => e.kind === 'box-key' && e.body && e.body.device === dev.pub)) return;   // a device that made the network publishes one too: a member may want to DM or invite it
    if (!boxPub) return;
    const body = { device: dev.pub, box: boxPub }; body.sig = I.signBytes(dev.priv, boxMsg(h.name, body));
    try { core.weave(h, { cell: 'DEF·Figure', kind: 'box-key', addr: `box-key:${devId}`, body }); soon(); } catch (e) { /* the founder has not declared the kind yet */ }
  }
  /** a device that stays reads the founder's key change and moves to the new key; one that was left out learns it is out */
  async function followRekey(rs) {
    if (!guest || share.removed) return false;
    const e = core.entries(h).find((x) => x.kind === 'rekey' && x.body && x.body.from === keyId(share.key) && HEX(128)(x.body.sig) && I.verifyBytes(share.root, rekeyMsg(h.name, x.body), x.body.sig));
    if (!e) return false;
    const w = e.body.wraps[dev.pub];
    if (!w) { share.removed = true; await saveShare(); clearInterval(syncState.timer); hangUp(); return false; }
    const next = await openWrap(w, rekeyAad(h.name, e.body.from));
    // only what this device actually read or wrote under the old key is known to be old: the list may already hold segments under the new one
    const old = new Set([...(share.skip || []), ...syncState.known, ...[...segmentIds.keys()].filter((n) => !fleeting.has(n))]);
    share = { ...share, key: next, oldKeys: [...(share.oldKeys || []), share.key].slice(-KEY_RING), skip: [...old], refreshDue: true, ...(share.copyMade ? { copyOld: true } : {}) }; await saveShare(); resetKeys(); segmentIds.clear(); heldBy.clear(); syncState.known = new Set(old); syncState.policy = null;
    return true;
  }
  async function rememberSegments() {
    const keep = [...segmentIds].filter(([n]) => !fleeting.has(n)); if (keep.length !== segmentsSaved) { try { await store.putSecret('segments', te.encode(JSON.stringify(keep))); segmentsSaved = keep.length; } catch (e) { /* only a cache */ } }
    if (checked.size !== checkedSaved) { try { await store.putSecret('checked', te.encode(JSON.stringify([...checked]))); checkedSaved = checked.size; } catch (e) { /* only a cache */ } }
  }
  /* Asked for while a pass is already running (an unlock starts one behind the screen), a caller gets the pass AFTER it, which sees everything
     it wrote: never an empty answer that looks like "nothing new". At most one pass waits. */
  let running = null, queued = null, queuedPaced = true, queuedAuto = true;
  // `gate` (space.setGate): asked before each pass. If it says no, nothing is sent or fetched this time, and the pass says why. Set by a person who only wants to sync while their VPN is on.
  let syncGate = null;   // (not `gate`: that name is the pharos admission gate, imported above)
  function syncOnce(opts) {
    if (!share) return Promise.resolve(null);
    if (withdrawn || dead) return Promise.resolve({ published: 0, fetched: 0, quarantined: 0, routes: 0, skipped: true, withdrawn: true });
    if (syncGate) return Promise.resolve().then(syncGate).then((ok) => (ok ? syncPass(opts) : { error: 'paused: not on your VPN', paused: true }), () => ({ error: 'paused: not on your VPN', paused: true }));
    return syncPass(opts);
  }
  function syncPass(opts) {
    const paced = !!(opts && opts.paced), auto = !!(opts && opts.auto);   // auto: the engine started this pass itself (its timer, or something changed), nobody asked for it
    if (running) { queuedPaced = queued ? (queuedPaced && paced) : paced; queuedAuto = queued ? (queuedAuto && auto) : auto; return (queued ||= running.then(() => { queued = null; return syncOnce({ paced: queuedPaced, auto: queuedAuto }); })); }   // someone who asked for a FULL pass is never given a paced one, or one that leaves a place out
    return (running = pass({ paced, auto, devices: !!(opts && opts.devices), timer: !!(opts && opts.timer) }).finally(() => { running = null; }));
  }
  // a file by hand waits its turn: it and a sync pass never take from outside at the same time
  async function alone(work) {
    while (running) await running;
    byHandNow++; await lane?.done(); while (running) await running;
    const done = work().finally(() => { byHandNow--; });
    running = done.then(() => {}, () => {}).finally(() => { running = null; });
    return done;
  }
  const entryIds = () => new Set(core.trail(h).map((e) => e.id));
  /** the log in a file: taken in through the same sealing and the same admission check as a relay's. A key change in it is followed, then the
   *  rest is read with the new key. -> what could be opened, what was inside, and what is new here */
  async function takeIn(source) {
    const had = entryIds(), opened = new Set(), inside = new Set();
    let ours = false;
    inHand = source.carrier;
    try {
      const raw = rawAdapters.file(BY_HAND);
      for (;;) {
        const sealed = N.segmentCarrier(raw, await getKey(), keyId(share.key));
        const noting = { list: () => sealed.list(), get: async (n) => { const b = await sealed.get(n); if (b && C.parseName(n)) { opened.add(n); for (const e of C.segmentEntries(n, b).ents) inside.add(e.id); } return b; } };
        if (!syncState.policy) syncState.policy = admission(gate(h, { roots }), h, function () { return kept; }, roots, addressed, isItem);
        await C.fetch(h, noting, { policy: syncState.policy, known: new Set(opened) });
        recompute();
        if (!(await followRekey())) break;
      }
      ours = opened.size > 0 || !!(await F.openList(raw, await getKey()));
    } finally { inHand = null; }
    if (!ours) throw new core.PharosError('OTHER_SPACE', 'this file does not belong to this space, or this device does not hold the key it was saved with');
    const fresh = [...entryIds()].filter((id) => !had.has(id));
    if (fresh.length && !mirror) { for (const id of fresh) carried.add(id); await keepIds('carried', carried); }
    return { opened, inside, fresh: new Set(fresh) };
  }
  // a relay with boxes refuses a list that carries no pass; one still on the old code answers it
  const hasBoxes = async (uri) => { try { await N.httpCarrier(boxedBase(uri), { waitMs: waitFor(uri) }).list(); return false; } catch (e) { return e.status === 401; } };
  // the places there are, as the network window counts them (routeList), without the object it is a method of: a pass can run while the space is still being opened. `ok` is null for a place not yet asked.
  const placesNow = () => (!share ? [] : [...new Set([...share.routes, ...learned(), ...localRoutes])].filter((u) => !isHand(u) && !isDirect(u) && !(share.dropped || []).includes(u)).map((uri) => ({ uri, ok: routeHealth.has(uri) ? !!routeHealth.get(uri).ok : null, refused: String(routeHealth.get(uri)?.error || '').startsWith('refused:') })).filter((r) => !r.refused));
  /** a computer's own address on a slow tunnel (setReach) is used only when no other place that keeps things answered last time: a slow place in every pass would hold up all the others */
  const lastResort = (rs) => {
    const slow = new Set(toldByMaker().filter((l) => l.caps && l.caps.added === 'reach' && l.caps.slow).map((l) => l.uri)); if (!slow.size) return rs;
    return rs.some((r) => !r.direct && !r.live && !slow.has(r.uri) && routeHealth.get(r.uri)?.ok) ? rs.filter((r) => !slow.has(r.uri) || r.uri === nearHere.uri) : rs;
  };
  async function pass(opts) {
    if (share.removed) { hangUp(); return { error: (syncState.error = 'this device was removed from the space') }; }
    syncState.busy = true; let visited = []; const laneBegan = laneTook;
    try {
      await followWindow();
      await readChoice();   // direct connections may have been turned off, or on, in another window of this device
      if (autosync) await endOver();   // a link whose time is over: the key changes before this pass sends anything
      const peers = direct(); if (peers) peers.tick(canIntroduce());   // meet devices not yet connected; they are used from the pass after
      if (ladder) ladder.begin(!!(opts && opts.paced));   // the ladder counts every timer-driven pass, including one pacing skips, so a wait is never longer than its passes; a pass someone asked for is let through whole
      forgetEnded();
      const everyRs = lastResort(trails.order(memory.order(await routes({ buffered: !!pulse }), (r) => r.direct || r.live))); let rs = everyRs;   // `rs` is what this pass visits; `everyRs` is every route there is
      // PACING (commons-pace.mjs). Only a timer-driven pass (`syncOnce({ paced: true })`) may skip a route that is not due, and never while this device has entries nobody holds yet
      // (a write is never paced) or a live link is up. A pass asked for with no options is always full. A quiet route is still visited at least every `ceiling` passes.
      if (pacer && opts && opts.paced) {
        pacer.begin();
        if (rs.length && !rs.some((r) => r.direct || r.live) && undelivered() === 0) {
          const due = rs.filter((r) => pacer.due(r.uri));
          if (!due.length) return { published: 0, fetched: 0, quarantined: 0, routes: 0, skipped: true };
          rs = due;
        }
      }
      if (suspects && opts && opts.auto && !share.refill && !(share.handover || []).length) rs = suspects.rest(rs);   // a place that served something invalid is asked less often (never while a key change is still being passed on)
      if (pulse) { rs = pulse.take(everyRs, { epoch: keyId(share.key), devices: !!(opts && opts.devices) }); if (!rs.length && everyRs.length) return { published: 0, fetched: 0, quarantined: 0, routes: 0, skipped: true }; if (guest && !share.removed) rs = keyFirst(rs); }   // the key is looked for through the buffer, never straight (a look on the wire is off the beat). hiding: a place is reached through its buffer, never straight; the beat alone reaches the wire
      if (opts && opts.timer && rs.length && !syncState.error && !share.refill && !(share.handover || []).length && !behind.length && undelivered() === 0) {
        rs = rs.filter((r) => !quietPushed(r.uri));
        if (!rs.length) return { published: 0, fetched: 0, quarantined: 0, routes: 0, skipped: true };
      }
      for (const r of rs) askedAt.set(r.uri, Date.now());
      const began = `${stir} ${localWord()}`;
      visited = rs; if (suspects) rs = suspects.wrap(rs);   // suspect.mjs: what each place serves is checked as it is read (same bytes on, nothing written)
      if (!rs.length) {
        if (behind.length) await handOver(rs);
        if (!handOnly() && !waitingForDevices()) throw new Error(['no usable route to the other devices', ...new Set([...routeHealth.keys()].map(refusedHere).filter(Boolean))].join('; '));   // and why, where this node's own reach is the reason
        ensureBox(); signNow(); await store.flush(); syncState.error = null; status(); return { published: 0, fetched: 0, quarantined: 0, routes: 0, byHand: true };   // nothing to dial: it travels when a file does
      }
      // a connected browser holds what it was sent in memory only, so it is read after the others and never copied from
      const wired = rs.filter((r) => r.direct);
      const all = T.union(rs.filter((r) => !r.direct).map((r) => r.carrier), { minOk: 1 }); if (!syncState.policy) syncState.policy = admission(gate(h, { roots }), h, function () { return kept; }, roots, addressed, isItem);
      for (const n of share.skip || []) syncState.known.add(n);
      ensureBox(); await ownBusy; signNow(); await store.flush();
      await era.before(rs);
      await rewrapRecords(rs);
      await handOver(rs);
      await tellAgain(rs);
      // a send that fails must not stop this device receiving: it is reported at the end
      let published = 0, sendError = null, sentSomewhere = false, hold; const reached = []; heard = false;
      const giveTo = async (r) => {
        try { const n = await deliver(r.direct || r.live ? r : witness.tap(r, keyId(share.key)), hold); published = Math.max(published, n); sentSomewhere = true; if (boxedBase(r.uri) !== null) reached.push(r.uri); } catch (e) { heldBy.has(r.uri) || heldBy.set(r.uri, new Set()); if (!e.later) sendError = e; }
      };
      for (const r of rs.filter((x) => x.direct || x.live)) await giveTo(r);   // the pocket's own devices first, then the places (peers-first.mjs), all at the same time
      hold = await peersFirstHold(rs);
      await Promise.all(rs.filter((x) => !x.direct && !x.live).map(giveTo));
      await witness.head({ epoch: keyId(share.key) });   // a new data piece went to a place that keeps: its writer's newest head, in a lane beside it (witness.mjs; never throws)
      // `refill` is spent only on a relay that has boxes: one still on the old code takes it all, and its boxes would start empty once it is updated
      if (share.refill) for (const uri of reached) if (await hasBoxes(uri)) { share.refill = false; await saveShare(); break; }   // other relays get it from this one below
      // A guest whose relays hold nothing from the device that made the space: that device has not filled its box yet, or it changed the key before there
      // were boxes and this one cannot learn the new one. Said, not left looking in step.
      if (rs.length === everyRs.length) syncState.alone = guest && reached.length > 0 && !heard;   // only a pass that looked everywhere can say nobody is there
      await rememberSegments(); await rememberListed();
      emptyShelves().catch(() => {}); tendFileLinks().catch(() => {});   // beside the pass: nothing waits for it
      if (!sendError) await scrubOld();   // only once what is here has gone to the places under the new key
      const ringed = []; for (const r of rs.filter((x) => !x.direct)) ringed.push(...await ringFor(r));
      const reading = witness.watch(ringed.length ? T.union([...rs.filter((r) => !r.direct).map((r) => r.carrier), ...ringed], { minOk: 1 }) : all, syncState.known);
      const got = await C.fetch(h, reading.carrier, { policy: syncState.policy, known: reading.known });   // read under every epoch; only the current one is written to
      if (laneBegan === laneTook) for (const [k, n] of laneRead.splice(0)) if (k === share.key) reading.known.add(n);   // what the lane read before this pass counts as read; if it took anything during the pass, this pass's lists are older than the log, and the next one judges
      readSoon();
      const places = placesNow();
      await witness.after({ epoch: keyId(share.key), full: rs.length === everyRs.length && laneBegan === laneTook, asked: places.length, answered: places.filter((r) => r.ok === true && !listFailed.has(r.uri)).length });
      // then from connected browsers, by the same check. What only they had is passed on from here to the routes that keep things.
      if (wired.length) {
        const had = entryIds(), more = await C.fetch(h, T.union(wired.map((r) => r.carrier)), { policy: syncState.policy, known: syncState.known });
        if (more.entries && !mirror) { for (const id of entryIds()) if (!had.has(id)) carried.add(id); await keepIds('carried', carried); if (pf) wake(); }   // passed on, and signed for, without waiting for the clock
        got.entries += more.entries; if (more.segments) got.quarantined = more.quarantined;
      }
      const placesOnly = hold && hold.size ? T.union(rs.filter((x) => !x.direct && !x.live).map((x) => x.carrier), { minOk: 1 }) : all;   // while something waits, a phone beside this one is not a way for it into a place
      const bridge = async (r) => { try { witness.bridged(r.uri, await T.bridge(r.direct || r.live ? all : placesOnly, ladder && !r.direct && !r.live ? ladder.gate(r.uri, r.carrier) : r.carrier), !r.direct && !r.live); } catch (e) { /* a route that is down is repaired next time */ } };   // every route ends up holding everything that does not wait; a place that was behind is told of by witness.state()
      if (!(guest && keyMoved())) for (const r of rs) await bridge(r);
      let blobsMoved = 0; const files = async (r) => { try { blobsMoved += await syncBlobs(r); } catch (e) { /* ditto */ } }; for (const r of rs) await files(r);                        // and so does every file kept there; one it will not take is noted (fileProblems)
      // what came from connected browsers is let go from memory once it is on disk; if it cannot be saved yet it is kept
      if (wired.length) { try { await store.flush(); if (blobApiRef) await blobApiRef.settled(); const here = new Set(await holds()); for (const r of wired) r.raw.letGo(here); } catch (e) { /* kept */ } }
      // what was taken in is judged whatever happens next: a pass that fails below would otherwise leave it unjudged, and nothing fetches it a second time
      if (got.entries) { recompute(); await openOwn(); await openOwnerFields(); changed(); }
      else if (forgetNow()) { keptAll.stale(); changed(); }   // what this pass put at a place, and the heads it passed, may now be let go from memory
      if (!everyRs.some((r) => routeHealth.get(r.uri) && routeHealth.get(r.uri).ok)) throw new Error('every route failed');   // judged on EVERY route's last answer: a paced pass that happened to visit only a dead one has not found that all are
      syncState.last = Date.now(); syncState.error = null; syncState.quarantined = got.quarantined;
      if (arrivalsNew) { arrivalsNew = false; await store.putSecret('arrivals', te.encode(JSON.stringify(arrivals))).catch(() => { arrivalsNew = true; }); }
      if (syncState.idler) syncState.idler.pass({ found: got.entries > 0 });   // a pass that failed (above) says nothing about quiet and is not counted
      if (await openOwn()) changed(); if (await tendOwn()) { await openOwn(); signNow(); queueMicrotask(() => { syncOnce(); }); }
      await asking.tend().catch(() => {});
      if (!mirror && !dead && sayAgain && sayAgain()) { changed(); signNow(); queueMicrotask(() => { syncOnce(); }); }
      if (await resealOwnerFields()) changed();
      if (suspects) suspects.close({ h, roots });   // what this pass's places served is settled against what the log says of it (suspect.mjs)
      if (dmState && !dmState.closed && !guest) await closeDm().catch(() => {});
      if (await era.after(rs, got)) queueMicrotask(() => { syncOnce(); });
      if (await followRekey(rs)) { recompute(); changed(); queueMicrotask(() => { syncOnce(); }); }
      else if (share.removed) { changed(); syncState.error = 'this device was removed from the space'; }
      else if (got.entries) ensureBox();
      if (sendError && !sentSomewhere && rs.length === everyRs.length) syncState.error = `could not send: ${String(sendError.message || sendError)}`;   // a partial pass runs only when nothing waits to be sent, so a failure to reach the routes it visited loses nothing
      const unsynced = fileProblems();
      if (organ) organ.nudge({ fetched: got.entries, published });   // advice only: it reads, it may add copies, it never writes to the log (redundancy.mjs)
      if (care) care.look(everyRs);   // a place with no reading yet is swept once, behind the pass
      settledAt = `${stir} ${localWord()}` === began && !syncState.error && !(hold && hold.size) && !newlyBad(got.bad) ? { word: began, at: Date.now() } : null;
      status(); return { published, fetched: got.entries, quarantined: got.quarantined, routes: rs.length, ...(syncState.error ? { error: syncState.error } : {}), ...(unsynced.length ? { unsynced } : {}) };
    } catch (e) { syncState.error = String(e && e.message || e); status(); return { error: syncState.error }; } finally { syncState.busy = false; if (pacer) for (const r of visited) if (!r.direct && !r.live) pacer.visited(r.uri); }
  }
  /* THE QUICK LANE (lane.mjs): one place at a time does the pass's own steps for itself (give it what it lacks, take what it has, judge it, small files), at the same time as the others and beside a pass. What was
     written is given to every place at once; what a place brings is applied when it comes. Off where a pass is meant to be the only one speaking, or the order of things matters more than time: `laneOpen`. */
  let settledAt = null; const laneRead = [], laneDone = new Map(), badSeen = new Map();   // laneRead: names read by the lane, for the witness at the next pass;  laneDone: uri -> what stood when the lane last finished there
  const localWord = () => `${logStamp()} ${keyId(share.key)} ${blobApiRef ? blobApiRef.all().length : 0} ${wanted.size} ${share.routes.length + localRoutes.length} ${(share.dropped || []).length}`;
  /** did this pass meet a piece it could not use that it has not met three times already? A piece that never comes right must not keep every device asking */
  const newlyBad = (bad) => { let fresh = false; for (const b of bad || []) { const n = (badSeen.get(b.name) || 0) + 1; badSeen.set(b.name, n); if (n <= 3) fresh = true; } while (badSeen.size > 512) badSeen.delete(badSeen.keys().next().value); return fresh; };
  const laneOpen = () => !!lane && !!share && !share.removed && !shut && !withdrawn && !dead && !syncGate && !byHandNow && !share.refill && !(share.handover || []).length && !(guest && keyMoved());
  /** nothing has changed here or at any place since a pass that found nothing to do, so the next one would do nothing */
  const calm = () => laneOpen() && !!settledAt && settledAt.word === `${stir} ${localWord()}` && Date.now() - settledAt.at < Math.min(PUSH_SAFETY_MS, CALM_BEATS * syncState.base) && !syncState.error && !behind.length && !liveSeen.length && !carry
    && !linksOver() && !placesNow().some((r) => r.uri.startsWith('lora:')) && ![...stuck.values()].some((x) => x.until <= Date.now());
  const lanePlaces = async () => (laneOpen() ? lastResort(memory.order(await routes({ places: true }))).filter((r) => !r.uri.startsWith('lora:') && !(suspects && suspects.waitFor(r.uri) > 0)) : []);   // a shared radio carries no more than the pass asks of it; a suspect place waits (suspect.mjs)
  const filesBeside = new Set();
  /** the devices connected straight, beside a pass: each is given what it lacks and what they sent is taken in, at once. Without it a change waited for the pass under way, and was held back from the places meanwhile (peers-first.mjs) */
  const linksNow = () => (hub && hub.links().length ? inTurn('links', async () => {
    if (!laneOpen()) return;
    const key = share.key, wired = (await routes({ links: true })).filter((r) => r.direct); if (!wired.length) return;
    await store.flush();
    await Promise.all(wired.map((r) => deliver(r).catch(() => {})));
    if (!laneOpen() || share.key !== key || !syncState.policy) return;   // no pass has run yet: the first one reads
    const had = entryIds(), got = await C.fetch(h, T.union(wired.map((r) => r.carrier)), { policy: syncState.policy, known: syncState.known });
    if (got.segments) laneTook++;
    if (got.entries) { if (!mirror) { for (const id of entryIds()) if (!had.has(id)) carried.add(id); await keepIds('carried', carried); } recompute(); await openOwn(); await openOwnerFields(); changed(); status(); }
  }) : Promise.resolve());
  async function laneWork(r) {
    const key = share.key, id = keyId(key), names = await r.carrier.list(), stands = `${lastList.get(r.uri)?.word} ${logStamp()} ${id} ${blobApiRef ? blobApiRef.all().length : 0} ${wanted.size}`;
    askedAt.set(r.uri, Date.now());
    if (!laneOpen() || laneDone.get(r.uri) === stands) { if (calm()) syncState.last = Date.now(); return null; }
    const same = () => { if (!laneOpen() || share.key !== key) throw Object.assign(new Error('the key changed meanwhile'), { later: true }); };   // nothing is put under a key that is no longer the one in use
    const tapped = (suspects && suspects.tap(r.uri, r.carrier)) || r.carrier, carrier = { ...tapped, putNew: async (n, b) => { same(); return tapped.putNew(n, b); } };
    // taken first: a key change among it is known before anything is sent
    for (const n of share.skip || []) syncState.known.add(n);
    if (!syncState.policy) syncState.policy = admission(gate(h, { roots }), h, function () { return kept; }, roots, addressed, isItem);
    const known = syncState.known, got = await C.fetch(h, readAhead(names.filter((n) => { const p = C.parseName(n); return p && p.writer !== h.writer && !known.has(n); }), { list: () => names, get: carrier.get }), { policy: syncState.policy, known: { has: (n) => known.has(n), add: (n) => { known.add(n); if (share.key === key) laneRead.push([key, n]); } } });
    if (got.segments) laneTook++;
    if (got.entries) { recompute(); await openOwn(); await openOwnerFields(); changed(); status(); }
    let failed = null;
    try { same(); const hold = undelivered() ? await peersFirstHold(await lanePlaces()) : null; await deliver(witness.tap({ ...r, carrier }, id), hold); } catch (e) { failed = e; }
    if (!failed) laneDone.set(r.uri, stands);
    status();
    if (!filesBeside.has(r.uri) && laneOpen() && share.key === key) { filesBeside.add(r.uri); syncBlobs(r, true).catch(() => {}).finally(() => { filesBeside.delete(r.uri); }); }
    if (got.segments && laneOpen() && syncState.loop) syncOnce({ auto: true }).catch(() => {});   // what came may ask for more than the lane does: a key, a grant, a file, a place that lacks it
    return { news: got.entries > 0 };
  }
  // The long-term copy (mailstore.mjs): a mailbox route packs its loose messages into one pack when that saves more messages than it writes. Checked after each timed pass, which has
  // just listed the folder, so the check costs nothing more; one tidy at a time; a failure leaves the loose messages where they were and is tried again at the next pass.
  let tidying = null;
  const tidy = ({ force = false, auto = false } = {}) => tidying ||= (async () => {
    const out = [];
    try { for (const r of await routes()) { if (!r.raw || typeof r.raw.compact !== 'function') continue; try { out.push({ uri: r.uri, ...(auto ? await r.raw.compactIfDue() : await r.raw.compact({ force })) }); } catch (e) { out.push({ uri: r.uri, error: String((e && e.message) || e) }); } } } finally { tidying = null; }
    return out;
  })();
  /* TOLD BY THE PLACE (push-watch.mjs). A relay that offers it keeps a socket open and says "something new". The clock's own passes then leave that place unasked while
     the socket is live, nothing is waiting to be sent and nothing went wrong, for at most PUSH_SAFETY_MS (in case a notice never came). A notice runs a full pass; a
     socket that drops is polled again at the next tick. Never where the socket would not go the way the requests go (Tor, a VPN gate, a caller's own adapter) or
     would show what the common pulse hides. */
  const watchable = (uri) => push && !hiding && !torOnly && !syncGate && !pacer && !idlePace && (uri.startsWith('relay:') || uri.startsWith('http:')) && !adapters[uri.slice(0, uri.indexOf(':'))] && !waitFor(uri) && !refusedHere(uri) && !isOnionHost(routeHost(uri) || '');   // a socket to a .onion name is not made over Tor here, so none is tried
  const watchKey = (uri) => `${uri} ${share.key}`;
  function watchPlaces() {
    const uris = share && !share.removed && !shut && syncState.loop ? [...new Set([...share.routes, ...learnedVetted(), ...localRoutes])].filter((u) => !(share.dropped || []).includes(u) && watchable(u)) : [];
    const want = new Map(uris.map((u) => [watchKey(u), u]));
    for (const [k, w] of [...watchers]) if (!want.has(k)) { watchers.delete(k); w.close(); }
    for (const [k, uri] of want) if (!watchers.has(k)) watchers.set(k, watchRelay(boxedBase(uri), { spaceKey: share.key, onLive: (text) => { byRelay.open(text).then((m) => { if (m) liveIn(m.peer, m.tab, m.note); }); }, onNotice: () => { askedAt.delete(uri); if (lane && laneOpen()) lane.ask([uri]).catch(() => {}); else wake(); } }));
  }
  const quietPushed = (uri) => watchable(uri) && !!watchers.get(watchKey(uri))?.live() && Date.now() - (askedAt.get(uri) ?? 0) < PUSH_SAFETY_MS;
  /* The loop that looks at the routes. The device's own syncMs is how often it looks at most; pacing.mjs (opt-in: `idlePace`) may make it look less often while this device finds nothing, and
     never more often (a trail advises, a floor is the device's own). Without it the cadence is the fixed one. The timer only ever moves SOONER when the device writes; it is set again after each pass. */
  let idler = null;
  const arm = (ms) => {
    if (shut || !share || share.removed || !syncState.loop) return;
    const at = Date.now() + ms;
    if (syncState.timer && syncState.due <= at) return;
    clearTimeout(syncState.timer); syncState.due = at;
    syncState.timer = setTimeout(tick, ms); if (syncState.timer.unref) syncState.timer.unref();
  };
  const tick = async () => {
    syncState.timer = null; syncState.due = 0;
    const began = Date.now();
    try { watchPlaces(); if (calm()) { await readChoice(); direct()?.tick(canIntroduce()); await space.maybeRotate(); arm(syncState.base); return; } await syncOnce({ auto: true, timer: true, paced: !!(pacer || ladder) }); await space.maybeRotate(); await tidy({ auto: true }); } catch (e) { /* a pass reports its own errors; a failed tidy is tried again at the next pass */ }
    arm(Math.max(0, (idler ? idler.every() : syncState.base) - (Date.now() - began)));
  };
  const beat = () => { if (shut || !lane) return; if (laneOpen()) lane.look().catch(() => {}); laneTimer = setTimeout(beat, syncState.base); laneTimer.unref?.(); };
  let laneTimer = null;
  const startSync = (ms) => {
    if (!share || syncState.loop) return;
    syncState.loop = true; syncState.base = ms; if (pulse) { pulse.start(); return; }   // hiding: the pulse keeps the beat, not this timer
    watchPlaces();
    idler = idlePace && !hiding ? makeIdlePacer(ms, typeof idlePace === 'object' ? idlePace : {}) : null; syncState.idler = idler;
    if (idler) wakeIdle = () => { idler.touch(); arm(ms); };
    if (autosync && quick && !pacer && !ladder && !idler && !lane) { lane = makeLane({ routes: lanePlaces, work: laneWork, rests: (uri) => !!memory.state(uri)?.retryIn || quietPushed(uri) || Date.now() - (lastList.get(uri)?.at || 0) < syncState.base / 4 }); laneTimer = setTimeout(beat, 0); laneTimer.unref?.(); }
    arm(ms);
  };
  const abandon = () => { shut = true; lane?.close(); clearTimeout(laneTimer); clearTimeout(readTimer); if (pulse) pulse.stop(); clearInterval(syncState.timer); hangUp(); stopListen(); store.close(); blobStore.close(); };   // an open that fails must not leave channels and timers running
  try {
  if (guest && core.entries(h).some((e) => e.kind === 'frame') && core.fold(h).entries.some((e) => e.kind === 'capability' && e.body && e.body.subject === dev.pub)) {
    setTimeout(() => { syncOnce(); }, 0);
  } else if (adopting && !guest) {
    let wrong = null;
    for (let i = 0; i < 20 && !core.entries(h).some((e) => e.kind === 'frame'); i++) { const r = await syncOnce(); wrong = r && r.error; if (!core.entries(h).some((e) => e.kind === 'frame')) await new Promise((res) => setTimeout(res, 400)); }   // typed gap: how long is hand-set
    if (!core.entries(h).some((e) => e.kind === 'frame')) throw new core.PharosError('NO_ROUTE', `what this space holds has not arrived yet${wrong ? `: ${wrong}` : ''}`);
    signNow(); recompute(); await store.flush(); await store.putSecret('adopting', new Uint8Array(0));
  } else if (guest) {
    // receive the founder's frame, kinds and grants first; then take this device's own grant from the invite key.
    // Another device may not have published, or the relay may lag a moment, so retry a few times before giving up.
    let frame = false, routeErr = null, quarantinedSeen = 0;
    if (file) {
      const source = await F.readSpaceFile(file);
      await alone(() => takeIn(source));
      frame = core.entries(h).some((e) => e.kind === 'frame');
      if (!frame) throw new core.PharosError('BAD_FILE', 'this file does not hold the space its link is for');
    }
    // FIRST MEETING BESIDE ANOTHER DEVICE (beside.mjs). This device has the link and nothing else: no relay, and so not the founder's frame it must have before it can open. So it meets the device that
    // is showing the code first, here, and the frame comes over that connection. `beside.shown(text)` is given the code to show back, and what comes next may take as long as the person takes to scan it.
    let tries = 6;
    if (beside && !file) {
      const i = Beside.readInvite(beside.text);
      if (!i || parseJoin(i.link).key !== share.key) throw new core.PharosError('BAD_CODE', 'that code is not for the network in this link');
      chosen = true; await store.putSecret('direct', te.encode('on'));   // opening a network this way is the choice to let devices connect straight
      // Straight to the device that showed the code, when the network between the two allows it. When it does not (a VPN, two networks, a browser with no direct connections) the link's other places bring the same
      // frame. Both are tried from the first moment and whichever brings it first is the way in: a person is waiting on this screen.
      const elsewhere = share.routes.some((r) => !isHand(r) && !isDirect(r)), peers = direct();
      const none = () => new core.PharosError('DIRECT_OFF', 'this browser cannot make direct connections');
      if (!peers && !elsewhere) throw none();
      let straight = false, failed = peers ? null : none();
      if (peers) {
        const j = await peers.joinBeside(i.offer, i.secret, { waitMs: beside.waitMs || 600_000 });
        j.done.then(() => { straight = true; }, (x) => { failed = x; });
        j.answer.then(async (a) => { const text = await handSeal('beside-answer', a); if (!shut && beside.shown) beside.shown(text, { in: frame }); }).catch((x) => { failed = x; });   // sent even when the other way was quicker, so the two can still connect straight; `in`: there is nothing left to wait for on screen
      }
      const t0 = Date.now(), head = beside.headStartMs ?? 0;
      for (;;) {
        if (straight) break;
        if (failed && !elsewhere) throw failed;
        if (elsewhere && (failed || Date.now() - t0 >= head)) {
          const r = await syncOnce(); routeErr = r && r.error ? r.error : null;
          frame = core.entries(h).some((x) => x.kind === 'frame');
          if (frame) break;
        }
        if (Date.now() - t0 > (beside.waitMs || 600_000)) { if (failed) throw failed; break; }
        await new Promise((res) => setTimeout(res, elsewhere ? 400 : 100));
      }
      tries = beside.tries || 60;   // the other device sends what it holds when it sees the link: that can take longer than a relay's first answer
    }
    for (let attempt = 0; attempt < tries && !frame; attempt++) {
      const pass = syncOnce(), framed = () => core.entries(h).some((e) => e.kind === 'frame');
      const r = await (soonJoin ? Promise.race([pass, takeNow(framed).then((ok) => (ok ? null : pass))]) : pass);
      routeErr = r && r.error ? r.error : null; quarantinedSeen += (r && r.quarantined) || 0;
      frame = core.entries(h).some((e) => e.kind === 'frame');
      if (!frame && attempt < tries - 1) await new Promise((res) => setTimeout(res, 500));
    }
    if (!frame) {
      if (routeErr) throw new core.PharosError('NO_ROUTE', `cannot reach the shared space: ${routeErr}`);
      if (quarantinedSeen && !share.space) throw new core.PharosError('NOT_VERIFIED', `the shared space was found but none of it could be verified here. The link does not say which space it is (it was made by an older version), so this device opened it as "${name}": ask for a new link`);
      throw new core.PharosError('NOT_PUBLISHED', 'the shared space has not been published yet: ask the person who shared it to open it once, then try again');
    }
    if (!core.fold(h).entries.some((e) => e.kind === 'capability' && e.body && e.body.subject === dev.pub)) {
      const inv = A.parseInvite(share.invite), K = I.keyFromSeed(inv.seed);
      if (inv.until && inv.until < new Date().toISOString()) throw new core.PharosError('LINK_EXPIRED', endedWords());
      A.grantCap(h, K, { subject: dev.pub, writer: `guest.${devId}.*`, scope: inv.scope, rights: inv.rights, until: inv.until });
    }
    signNow(); recompute();
    if (file) { ensureBox(); await store.flush(); if (autosync) setTimeout(() => { syncOnce(); }, 0); }   // opened from a file: no server is waited for
    else if (beside) { await store.flush(); setTimeout(() => { if (!shut) syncOnce(); }, 0); }   // a scanned code: everything needed to open is here, so this device's own grant goes out behind the open
    else if (soonJoin) { await store.flush(); setTimeout(() => { if (!shut) syncOnce().catch(() => {}); }, 0); }   // the same: what it holds is saved, and its own grant goes out behind
    else await syncOnce();
  }
  } catch (e) { abandon(); throw e; }

  // file contents: kept in memory for the page's synchronous reads, and persisted encrypted. A file is stored SEALED: under a random key of its own
  // (sealed.mjs), kept in the store's secret area apart from the log, so deleting it for good is destroying that key (shredding). A file stored before
  // that was kept as plain [type length][type][bytes] (b-<hash>.bin); it still opens, but its stored bytes cannot be destroyed, only hidden.
  const blobs = new Map(), plainOnDisk = new Set(), erasedHashes = new Set(), writing = new Set(), failedWrites = new Map();   // failedWrites: hash -> why a file could not be saved yet
  // A file deleted for good and later added again by the person is kept in a new place with a new key (`turn` 1, 2, ...): the old bytes stay shut for good.
  const turns = new Map(), placeOf = (hash) => (turns.get(hash) ? `${hash}~${turns.get(hash)}` : hash), keyName = (hash) => `objkey:${placeOf(hash)}`;
  await Promise.all(blobStore.list().filter((f) => f.startsWith('b-')).map(async (f) => {   // a plain file deleted for good has a destroyed-key mark: its bytes are still on disk but it is not opened again
    const hash = f.slice(2, -4), mark = await blobStore.getSecret(`objkey:${hash}`).catch(() => null);
    plainOnDisk.add(hash);
    if (mark && mark.length === 0) erasedHashes.add(hash); else blobs.set(hash, SEAL.unpack(blobStore.read(f, 0, blobStore.stat(f).size)));
  }));
  await Promise.all(blobStore.list().filter((f) => f.startsWith('s-')).map(async (f) => {   // each is opened with its own key; a shredded one has none and stays shut
    const [hash, turn = 0] = f.slice(2, -4).split('~'); turns.set(hash, Math.max(turns.get(hash) || 0, Number(turn)));
    try { const packed = await SEAL.open(blobStore.read(f, 0, blobStore.stat(f).size), await blobStore.getSecret(`objkey:${f.slice(2, -4)}`), hash); if (packed) blobs.set(hash, SEAL.unpack(packed)); else erasedHashes.add(hash); } catch (e) { /* unreadable: left alone */ }
  }));
  for (const hash of blobs.keys()) erasedHashes.delete(hash);   // added again after it was deleted: only its latest place still opens
  const persist = (hash) => {
    const b = blobs.get(hash); if (!b) { failedWrites.delete(hash); return; }
    const done = (async () => { const key = SEAL.newKey(); await blobStore.putSecret(keyName(hash), key); blobStore.append(`s-${placeOf(hash)}.bin`, await SEAL.seal(SEAL.pack(b.type, b.bytes), key, hash)); failedWrites.delete(hash); })().catch((err) => { failedWrites.set(hash, err); }).finally(() => writing.delete(done));
    writing.add(done);
  };
  const rawBlobs = {
    has: (hash) => blobs.has(hash), get: (hash) => blobs.get(hash), all: () => [...blobs.entries()], forget: (hash) => { blobs.delete(hash); },
    /** kept plain before sealing existed: it can be hidden for good, but its stored bytes cannot be destroyed */
    isPlain: (hash) => plainOnDisk.has(hash),
    /** what its bytes are called in the store */
    streamOf: (hash) => (blobStore.list().includes(`s-${placeOf(hash)}.bin`) ? `s-${placeOf(hash)}.bin` : `b-${hash}.bin`),
    /** keep a file: at once in memory, then sealed under a new key of its own and saved (the key first, so the ciphertext is never saved without one) */
    /** `again`: the person is adding this file now (or another device says they did), so one deleted for good before is a file again. Without it a deleted file stays deleted: a copy left at a place cannot bring it back. */
    put(hash, bytes, type = '', { again = false } = {}) {
      if (blobs.has(hash) || (erasedHashes.has(hash) && !again)) return false;
      if (erasedHashes.delete(hash)) turns.set(hash, (turns.get(hash) || 0) + 1);
      blobs.set(hash, { bytes, type }); persist(hash);
      return true;
    },
    /** resolves when every file given to put() has been saved; one that could not be saved is tried again, and if it still cannot, this says why */
    async settled() {
      for (const hash of [...failedWrites.keys()]) persist(hash);
      while (writing.size) await Promise.all([...writing]);
      const first = [...failedWrites.values()][0]; if (first) throw first;
    },
    /** delete a file's bytes for good: destroy its key (the ciphertext left on disk is unreadable) and forget it. A file stored before sealing can only be forgotten. */
    async erase(hash) {
      erasedHashes.add(hash); blobs.delete(hash); failedWrites.delete(hash);
      while (writing.size) await Promise.all([...writing]);   // still being saved: its key must be down before it can be destroyed, or the save would finish afterwards and the file would be back at the next start
      if (plainOnDisk.has(hash)) { for (const k of new Set([`objkey:${hash}`, keyName(hash)])) await blobStore.putSecret(k, SEAL.destroyedKey); return { shredded: false, plainOnDisk: true }; }   // kept plain before sealing existed: hidden for good, but its stored bytes cannot be destroyed
      const key = await blobStore.getSecret(keyName(hash)); if (!SEAL.isLive(key)) return { shredded: false, plainOnDisk: false, had: false };
      await blobStore.putSecret(keyName(hash), SEAL.destroyedKey);
      return { shredded: true, plainOnDisk: false };
    },
  };
  // large files are kept as pieces, each once (pieced.mjs). The cut table comes from the space's key; before there is one, from a secret of this device's own
  let cutOwn = await blobStore.getSecret('cut-secret'); if (!cutOwn || cutOwn.length !== 32) { cutOwn = globalThis.crypto.getRandomValues(new Uint8Array(32)); await blobStore.putSecret('cut-secret', cutOwn); }
  // the desktop's project disks (desktop/disk.cjs): where one is and what seals it come from a secret of this device's own
  let diskOwn = await blobStore.getSecret('disk-secret'); if (!diskOwn || diskOwn.length !== 32) { diskOwn = globalThis.crypto.getRandomValues(new Uint8Array(32)); await blobStore.putSecret('disk-secret', diskOwn); }
  const recipesSaved = new Map();
  for (const f of blobStore.list().filter((x) => x.startsWith('r-'))) { const rec = unpackRecipe(blobStore.read(f, 0, blobStore.stat(f).size)); if (rec) recipesSaved.set(f.slice(2, -4), rec); }
  const blobApi = piecedBlobs(rawBlobs, {
    view: () => space.viewAll(), erased: erasedHashes, saved: recipesSaved,
    gear: () => { const k = (share && share.key) || hex(cutOwn); if (k !== cutKey) { cutKey = k; cutGear = gearFor(k); } return cutGear; },
    skip: (type) => !pieces || type === 'application/x-foldbase-sealed' || type === 'application/vnd.sqlite3',   // sealed under a key of its own; a database is read a page at a time. `pieces: false`: keep every file whole
    keep: (hash, rec) => { if (!blobStore.list().includes(`r-${hash}.bin`)) blobStore.append(`r-${hash}.bin`, packRecipe(rec)); },   // TYPED GAP: the store cannot take a stream away, so a recipe stays (encrypted) after its file is deleted
  });
  blobApiRef = blobApi;
  /** the map of how in step each device is (syncmap.mjs). `everyone` is for tests only. */
  function buildSyncMap(everyone) {
      const net = space.network(), isApp = (e) => !INFRA.has(e.kind) && !!KIND_OP[e.kind];
      // the devices the space has let in, from the grants in force: a device that has never written is still one of them
      const mayWrite = new Map();   // device -> whether any grant of it carries the right to write
      for (const c of capsNow) { const m = /^(guest\.)?([0-9a-f]{8})\.\*$/.exec(String(c.writer)); if (m) { const d = `${m[1] || ''}${m[2]}`; mayWrite.set(d, mayWrite.get(d) || (Array.isArray(c.rights) && c.rights.includes('write'))); } }   // regex-ok: the writer-name format of a grant, not language
      // WHOSE devices (the person's, in their words: a device they set up themselves and can prove is theirs by a code that one device shows and the other is given): this one; the mirrors the founder linked
      // (some are marked always-on servers); and any device whose code the person has checked on THIS one (members()/verifyMember: a code made from the device's key, kept here, and void if its key changes).
      // Another person's device is not listed and its id is not returned: the map must not be a way to learn who else is in a space. A device that writes is not listed until its code has been checked.
      const own = new Set(net.self ? [net.self] : []);
      if (!everyone) {
        if (!guest && share) for (const d of space.devices()) if (d.mirror) own.add(`guest.${d.id}`);
        const present = new Set([...mayWrite.keys(), ...core.entries(h).map((e) => syncDeviceOf(e.by))]);   // the form a device's name takes in the log: a joined device is guest.<id>, the one that made the space is <id>
        for (const m of space.members()) if (!m.self && m.verified && !m.changed) for (const k of [m.id, `guest.${m.id}`]) if (present.has(k)) own.add(k);
      }
      const known = [...mayWrite.keys()].filter((d) => everyone || own.has(d)), readOnly = [...mayWrite].filter(([d, w]) => !w && (everyone || own.has(d))).map(([d]) => d);   // a mirror writes almost nothing, so what it has seen cannot be read from here
      return syncMap({ entries: core.trail(h), self: net.self, known, readOnly, names: net.names, isApp, report: space.report().share, routes: net.routes, only: everyone ? null : own });
  }
  // HOW MANY APP ENTRIES THE LOG HOLDS, which is the place a write is given. Derived, and checked against the streams every time: each stream is read only past where it was last read (a stream that grew
  // by our own signatures, or by another device's entries, costs only its new tail), an id is counted once however many streams carry it, and a stream that was replaced, shrank or went is a reason to count
  // from nothing. This used to be a pass over every entry on every write (17% of a write at 4,000 entries, measured) and before that a Set of every id (39%): a write's cost should not follow the log's size.
  const held = { at: new Map(), ids: new Set(), n: 0 };
  const heldCount = () => {
    if (held.thinned !== h.thinned) { held.at.clear(); held.ids.clear(); held.n = 0; held.thinned = h.thinned; }   // something was let go from memory since (core.thin): counted again, as the page now sees it
    let read = 0;
    for (const f of h.store.list()) {
      let c; try { c = core.streamInfo(h, f); } catch (err) { continue; }   // vanished between listing and reading
      read++;
      const was = held.at.get(f);
      if (was && (was.ents !== c.ents || c.ents.length < was.n)) { held.at.clear(); held.ids.clear(); held.n = 0; return heldCount(); }   // replaced or shorter: not the stream we counted
      for (let i = was ? was.n : 0; i < c.ents.length; i++) { const x = c.ents[i]; if (!INFRA.has(x.kind) && KIND_OP[x.kind] && !held.ids.has(x.id)) { held.ids.add(x.id); held.n++; } }
      held.at.set(f, { ents: c.ents, n: c.ents.length });
    }
    if (held.at.size !== read) { held.at.clear(); held.ids.clear(); held.n = 0; return heldCount(); }   // a stream we had counted is gone (after the clear the sizes agree, so this ends)
    return held.n;
  };
  const space = {
    writer, rootPub: root ? root.pub : share.root, devicePub: dev.pub, name, logName, blobs: blobApi, sha, first,
    /** read parts of a file kept somewhere else without keeping it here: only the pieces that cover what is asked cross. Resolves to
     *  { name, type, size, read(from, to), sources() }, or throws with `gap`: 'unknown-file', 'deleted' or 'no-copy'. To keep a file off this device,
     *  name the nodes it is stored on in a `keep=` entry. */
    async openRemoteFile(hash, { onFetch } = {}) {
      const gap = (g, why) => Object.assign(new Error(why), { gap: g });
      const view = space.viewAll(), dead = deadSet(view), said = view.filter((e) => bytesNamedBy(e) === hash);
      if (!said.length) throw gap('unknown-file', 'no entry here says there is such a file');
      const live = said.find((e) => !dead.has(e.id));
      if (!live || staysErased().has(hash)) throw gap('deleted', 'the file was deleted');
      const keyHex = await spaceKeyHexOf(), { name = '', size } = live.op === 'file+' ? live.body : {}, type = live.body.type || live.body.mime || '';
      // `live()` says whether, by what this device has folded since, the file is still there to be read
      const still = () => { const v = space.viewAll(), d = deadSet(v); return !staysErased().has(hash) && v.some((e) => bytesNamedBy(e) === hash && !d.has(e.id)); };
      if (big && big.has(hash)) return { ...(await big.open(hash)), live: still };   // a large file is read from where it lives (bulk-lane.mjs)
      const here = blobs.get(hash);   // a copy kept here is read first
      if (here) return { name, type, size: here.bytes.length, live: still, read: async (from, to) => here.bytes.slice(Math.max(0, from), Math.max(0, to)) };
      const made = blobApi.has(hash) && blobApi.get(hash);
      if (made) return { name, type, size: made.bytes.length, live: still, read: async (from, to) => made.bytes.slice(Math.max(0, from), Math.max(0, to)) };
      // every place that may hold it is read as one: pieces come from whichever answers soonest. A backup (a mailbox, a drive)
      // is asked only for what nothing else has: other devices and the person's own relay or mailbox come first.
      const backup = (uri) => uri.startsWith('outlook:') || uri.startsWith('jmap:') || uri.startsWith('gmail:') || uri.startsWith('gdrive:');
      const recipe = blobApi.recipes(hash)[0];
      if (recipe) {   // a file kept as pieces: only the pieces that cover what is asked for are opened
        const opened = new Map(), sources = new Set(), starts = []; let length = 0; for (const [, len] of recipe) { starts.push(length); length += len; }
        const piece = (p) => opened.get(p) || opened.set(p, openBytes(p).catch((e) => { opened.delete(p); throw e; })).get(p);
        const open = { name, type, size: length, live: still, sources: () => [...sources], read: async (from, to) => {
          from = Math.max(0, from); to = Math.min(length, to); const out = new Uint8Array(Math.max(0, to - from));
          for (let i = 0; i < recipe.length && starts[i] < to; i++) {
            const [p, len] = recipe[i], a = Math.max(0, from - starts[i]), b = Math.min(len, to - starts[i]); if (a >= b) continue;
            const f = await piece(p); out.set(await f.read(a, b), starts[i] + a - from); for (const s of f.sources?.() || []) sources.add(s);
          }
          return out;
        } };
        return open;
      }
      async function openBytes(hash, size) {   // one blob: the file when it is kept whole, else one piece of it
      const here = blobs.get(hash); if (here) return { size: here.bytes.length, read: async (from, to) => here.bytes.slice(Math.max(0, from), Math.max(0, to)) };
      if (keyHex) {
        const every = (await routes()).filter((r) => r.raw), from = (rs) => N.manyCarrier(rs.map((r) => ({ raw: r.raw, key: r.uri, backup: backup(r.uri) || !!(suspects && suspects.waitFor(r.uri) > 0) })), { memory: sourceMemory });
        const all = from(every);
        try {
          const fk = await records.forReading(from(every.filter((r) => !r.direct && !r.live)), keyHex, hash), f = await N.openFile(cache ? cache.carrier(all, hash) : all, fk.key, await blobName(hash), { onFetch, ring: fk.ring });
          // the payload is the type's length, the type, then the file
          const head = !f ? 0 : size === undefined ? 1 + (await f.read(0, 1))[0] : f.size - size, length = f ? f.size - head : 0;
          if (head >= 1 && head <= 256) return { name, type, size: length, live: still, sources: all.seen, read: (from, to) => f.read(head + Math.max(0, from), head + Math.min(length, to)) };
        } catch (e) { /* nothing that can be reached gives it */ }
      }
      throw gap('no-copy', 'no route that can be reached holds this file');
      }
      return openBytes(hash, size);
    },
    /** where each live file's bytes can be listed, by route. Best-effort: a route that cannot be listed is skipped,
     *  and presence means the name is there, not that the bytes still verify (the verify step reads them for real). */
    async locations() {
      const out = {}, live = new Map();
      for (const e of liveFileEntries(space.viewAll())) {
        if (!live.has(e.body.hash)) live.set(e.body.hash, e.body);
      }
      const names = new Map();
      for (const [hash] of live) { try { names.set(hash, await Promise.all(blobApi.units(hash).map(blobName))); } catch (e) { /* no key, no names */ } }
      for (const r of await routes()) {
        if (r.direct) continue;
        let listed = null;
        try { listed = new Set(await r.carrier.list()); } catch (e) { continue; }
        for (const [hash, n] of names) if (n.every((x) => listed.has(x))) (out[hash] || (out[hash] = [])).push(r.uri);
      }
      return out;
    },
    /** put one file's bytes at one place, whatever a `keep=` entry says about where it is stored. The redundancy organ's copy (redundancy.mjs): it adds a copy and writes nothing to the log. Resolves { ok, already?, why? } */
    async copyFileTo(uri, hash) {
      const r = (await routes()).find((x) => x.uri === uri && !x.direct && !x.live), keyHex = await spaceKeyHexOf();
      if (!r || !keyHex || !blobApiRef) return { ok: false, why: !r ? 'no such place' : 'no key' };
      if (!blobApiRef.has(hash)) return { ok: false, code: 'bytes-not-here', why: 'the bytes are not on this device' };
      const units = new Set(blobApiRef.units(hash)), wanting = await Promise.all([...units].map(blobName)), all = (l) => wanting.every((n) => objectNames(l).has(n));
      const listed = await r.raw.list(); if (all(listed)) return { ok: true, already: true };
      if (r.look) await r.look();   // before anything is sealed for it (keyFirst)
      for (const u of units) { const waiting = stuck.get(`${uri} ${u}`); if (waiting) waiting.until = 0; }   // asked for now: a wait left by an earlier failure does not hold it back (and a new failure lengthens it as before)
      await sendBlobs(r, keyHex, objectNames(listed), (h) => (units.has(h) ? null : []));
      try { await syncKeys(r, keyHex, new Set(listed)); } catch (e) { /* asked again next time */ }
      const x = [...units].map((u) => stuck.get(`${uri} ${u}`)).find(Boolean); if (x) return { ok: false, why: x.why };
      return all(await r.raw.list()) ? { ok: true } : { ok: false, why: 'the place does not list it after the send' };
    },
    /** read one file back from ONE place, every piece: true only if that place can really give it (a name in a list is not a copy) */
    async checkFileAt(uri, hash, { step = 1024 * 1024 } = {}) {
      const r = (await routes()).find((x) => x.uri === uri && x.raw && !x.direct && !x.live), keyHex = await spaceKeyHexOf();
      if (!r || !keyHex) return false;
      try {
        const one = N.manyCarrier([{ raw: r.raw, key: r.uri }]);
        for (const u of blobApi.units(hash)) {
          const fk = await records.forReading(one, keyHex, u), f = await N.openFile(one, fk.key, await blobName(u), { ring: fk.ring });
          if (!f) return false;
          for (let at = 0; at < f.size; at += step) await f.read(at, Math.min(f.size, at + step));
        }
        return true;
      } catch (e) { return false; }
    },
    /** prove every live file opens under the CURRENT epoch alone: full reads, no old-key fallbacks (files have none:
     *  their names and keys derive from the current key). Run after a rotation and its re-upload, before pruneEpochs. */
    async verifyEpoch({ step = 1024 * 1024 } = {}) {
      const ok = [], failed = [];
      const seen = new Set();
      for (const e of liveFileEntries(space.viewAll())) {
        if (seen.has(e.body.hash)) continue;
        seen.add(e.body.hash);
        try {
          const f = await space.openRemoteFile(e.body.hash);
          for (let at = 0; at < f.size; at += step) await f.read(at, Math.min(f.size, at + step));
          ok.push(e.body.hash);
        } catch (err) { failed.push({ hash: e.body.hash, why: String((err && err.message) || err) }); }
      }
      return { checked: ok.length + failed.length, ok, failed };
    },
    /** keep content that can be deleted for good: sealed under a key of its own. Resolves to what a log entry may name: { h, n } */
    async putSealed(bytes) {
      mustWrite();
      const subtle = globalThis.crypto.subtle, raw = globalThis.crypto.getRandomValues(new Uint8Array(32)), iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']), bytes));
      const box = new Uint8Array(12 + sealed.length); box.set(iv); box.set(sealed, 12);
      const h = sha(box);
      await blobStore.putSecret(`content:${h}`, raw); contentKeys.set(h, raw);   // the key first, so the bytes are never kept without one
      blobApi.put(h, box, 'application/x-foldbase-sealed'); await blobApi.settled();
      return { h, n: bytes.length };
    },
    /** the files this device may read now: the latest live file+ entry per name, tombstoned names gone */
    files() { return listSpaceFiles(space); },
    /** serve those files as real files: a localhost WebDAV volume a program like Adobe can open, streamed by range,
     *  writes weaving new versions. Resolves to { base, webdav, file(name), close() }. Nothing here keeps a copy. */
    serveFiles(opts) { return serveSpaceFiles(space, opts); },
    diskKey(project) { const h = (what) => hex(core.sha256(te.encode(`${hex(diskOwn)}\u0000${what}\u0000${project}`))); return { id: h('id').slice(0, 32), key: h('key') }; },
    /** one maintenance pass: rotate the epoch, verify the new one serves, prune the old keys, evict what the
     *  demand ledger calls cold where something else holds it, and tier the rest. Returns the four-number report. */
    repack(policy) { return runRepack(space, policy); },
    /** am I safe to go offline? Per file: independent-host copies, local holding, pins, coldness, reasons. Read-only. */
    safety(policy) { return safetyOf(space, policy); },
    /** open content named by an entry, from here or from wherever it is. Throws with `gap`: 'deleted', 'no-key' or 'no-copy' */
    async readSealed(part) {
      const gap = (g, why) => Object.assign(new Error(why), { gap: g });
      if (contentState().dead.has(part.h)) throw gap('deleted', 'it was deleted');
      const file = await space.openRemoteFile(part.h);
      const raw = await contentKeyFrom(part.h);
      if (!raw) throw gap('no-key', 'its key is not here and nothing that can be reached has it');
      const box = await file.read(0, file.size), subtle = globalThis.crypto.subtle;
      return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']), box.subarray(12)));
    },
    /** weave one page operation; returns it in the page's shape. Sync: the entry exists at once; signing and saving follow. `of` links it causally. */
    get mirror() { return mirror; },
    append(op, body, of, { branch } = {}) {
      mustWrite(); pinHold();
      if (!OPS[op]) throw new core.PharosError('UNKNOWN_OP', `unknown operation "${op}"`);
      const left = asking.intercept(op, body); if (left) return left;
      body = clean(body);
      const had = branch === undefined && !mirror && theirRows.alreadySaid(op, body); if (had) return had;
      const parts = body && blobApi.partsFor(body); if (parts) body = { ...body, parts };
      const bare = OF.clear(op, body); if (bare) throw new core.PharosError('SECRET_IN_THE_CLEAR', `"${bare}" is for the owner's devices only, and everybody who can read this space could read it: write it with appendSealed`);
      const [kind, cell] = OPS[op]; const spec = { cell, kind, addr: K.addr(op, body), body };
      if (kept && !kept.prefixes.some(function (p) { return spec.addr === p || spec.addr.indexOf(p) === 0; })) throw new Error('this link keeps ' + kept.dbs.join(', ') + ': ask for a whole-space link to change the rest');
      if (of && of.length) spec.of = of;
      if (op === 'retract') { spec.of = [body.of]; spec.body = { why: body.why || 'retract' }; }
      // the line this entry belongs to: the one open on this device when it is the person's data, or the one the caller names (a merge's record belongs to what it merges into)
      const line = branch !== undefined ? branch : Br.isBranchable(op) && !(op === 'retract' && !branchableTarget(body.of)) ? openBranch : null;
      if (line && line !== Br.MAIN) spec.basis = { br: line };
      if (W.DECISIONS.has(op)) spec.basis = { once: hex(globalThis.crypto.getRandomValues(new Uint8Array(8))) };   // a decision about who is trusted is a new entry each time it is made: said again, the same words must not fold into the earlier ones
      const e = core.weave(h, spec); mineIds.add(e.id); soon();
      // it was woven after everything held, so its place is the number of app entries held: counted, not folded again (heldCount, below)
      return shape(e, heldCount());
    },
    /** whether entries of this operation have fields only the owner's devices may read, so that they are written with appendSealed */
    holdsOwnerFields: (op) => OF.has(op),
    /** `append`, with the fields only the owner's devices may read sealed to them first (owner-fields.mjs). What comes back reads as it was given. */
    async appendSealed(op, body, of, opts) {
      const sealed = await OF.seal(op, clean(body), (text) => space.sealForOwners(text));
      const e = space.append(op, sealed, of, opts);
      const open = await OF.open(op, sealed, (wraps) => space.openForMe(wraps));
      if (!open) return e;
      readable.set(e.id, open); notForMe.delete(e.id); keptAll.touched([e.id]);
      return { ...e, body: open };
    },
    /** the inboxes this device may send to, and those only a linked device chose (inbox/client.mjs) */
    inboxAccounts() { return inboxAccounts(space.viewAll(), (e) => mineIds.has(e.id)); },
    /** weave an arbitrary entry (any kind/cell, with `of` links) — the stigmergic write path, not tied to the page's OPS */
    weaveRaw(entry) { mustWrite(); const e = core.weave(h, entry); soon(); return e; },
    /** the page's LOG: app entries in causal order, in the page's shape */
    /** the page's LOG as the open line of the history shows it: with no branches this is every entry, as it always was */
    view() { return theirRows.asRead(space.viewOfLine()); },
    /** the same before it is asked whose each row is (whose.mjs): who wrote what, as written */
    viewOfLine() {
      const all = space.viewAll();
      if (!keptAll.counted()) return all;   // no branch has been made: the log is the one line
      const stamp = `${logStamp()}/${all.length}`;   // and the length of what is shown, which changes when who is refused does
      if (viewKept.n === stamp && viewKept.open === openBranch) return viewKept.out;
      if (openBranch !== Br.MAIN && !Br.branchesOf(all).has(openBranch)) { openBranch = Br.MAIN; keepOpen(); }   // the branch was taken back elsewhere: back to main
      viewKept = { n: stamp, open: openBranch, out: Br.viewOf(all, openBranch, graphOf()) };
      return viewKept.out;
    },
    /** every entry of every line, whichever is open: what keeping files and deleting for good must read, so no branch's bytes are ever let go */
    viewAll() { return keptAll.list(); },
    /** every entry in causal order (any kind) — the raw log for SEGging a saliency region */
    raw() { return core.trail(h); },
    /** the grants in force now, as the last check of the log left them (read only; hyphae/splice.mjs reads who is in a pocket from these) */
    standing() { return capsNow.map((c) => ({ ...c, rights: [...c.rights] })); },
    /** make this space shareable: returns a link that opens it on another device. `routes` are the ways to reach this space (today: relay:<url>). */
    kept() { return kept ? { dbs: kept.dbs.slice(), prefixes: kept.prefixes.slice() } : null; },
    keptWhere() {
      if (!kept) return 'the whole space';
      var names = {};
      try { for (var e of space.viewAll()) { var db = databaseOf(e); if (db) names[db.id] = db.name; } } catch (err) {}
      return kept.dbs.map(function (id) { return names[id] || id; }).join(', ');
    },
    normScope(scope) {
      if (scope === undefined || scope === null) return null;
      var raw = Array.isArray(scope.dbs) ? scope.dbs : [];
      var dbs = [];
      for (var i = 0; i < raw.length; i++) { var id = String(raw[i]); if (dbs.indexOf(id) < 0) dbs.push(id); }
      if (!dbs.length) throw new core.PharosError('BAD_SCOPE', 'pick at least one database, or the whole space');
      for (var j = 0; j < dbs.length; j++) { var n = dbs[j]; if (!n || n.length > 200 || n.indexOf(',') >= 0) throw new core.PharosError('BAD_SCOPE', 'a database name cannot hold that'); }
      var known = {};
      for (var e of space.viewAll()) { var db = databaseOf(e); if (db) known[db.id] = true; }
      var missing = dbs.filter(function (x) { return !known[x]; });
      if (missing.length) throw new core.PharosError('BAD_SCOPE', 'no such database here: ' + missing.join(', '));
      return { dbs: dbs, prefixes: this.expandScope(dbs) };
    },
    expandScope(dbs) {
      var out = [];
      var seen = {};
      var put = function (p) { if (!seen[p]) { seen[p] = true; out.push(p); } };
      for (var e of space.viewAll()) {
        if (!e.body) continue;
        var within = scopeHook(e.op, 'within');
        if (within) for (var p of within(e.body, dbs)) put(p);   // what a kind covers is the kind's to say (kinds.mjs `scope`), not the engine's
      }
      return out.sort();
    },
    scopedInvite(kind, sc, rights, until = weekFromNow()) {
      var key = kind + ':' + sc.prefixes.join(',') + ':' + (until || '');
      share.scoped = share.scoped || {};
      if (share.scoped[key] && share.scoped[key].entryId) return share.scoped[key];
      var inv = A.createInvite(h, root, { scope: sc.prefixes, rights: rights, writer: 'guest.*', until: until });
      share.scoped[key] = { link: inv.link, entryId: inv.entryId, dbs: sc.dbs };
      return store.putSecret('share', te.encode(JSON.stringify(share))).then(function () { signNow(); return share.scoped[key]; });
    },
    /** every link carries the key that opens the whole space: a narrowed invitation limits what its holder may WRITE and what an honest app keeps, not what the holder can READ.
     *  So a narrowed link is not made unless the caller says it knows that (`readsAll`); to show someone only some things, give them a space of their own. */
    refuseNarrow(sc, readsAll) { if (sc && readsAll !== true) throw new core.PharosError('SCOPE_READS_ALL', 'a link to some databases only cannot be made: it would carry the key to the whole space, so whoever holds it could read everything. Put what they need in a space of its own.'); },
    /** a link already made was copied or sent: it holds the automatic change of key for a while, as a new one does (auto-rotate.mjs) */
    linkHandedOut() { if (share && !guest) { share.linkAt = Date.now(); saveShare().catch(() => {}); } },
    async share({ routes: rs = [], scope, until, readsAll, quiet = false, edit = false, soon = false } = {}) {   // `soon`: ready when one place has it   // edit: the maker chose a link that lets people change things, whatever the rules give a plain link; it ends and is closed like any other // quiet: made for the screen, not given to anyone yet   // until: undefined joins for a week (scoped links expire by default); null asks for no end; a date is that date
      pinHold();
      var sc = this.normScope(scope);
      this.refuseNarrow(sc, readsAll);
      await setUp(rs, soon);
      const was = share.linkAt; if (quiet) queueMicrotask(() => { share.linkAt = was; saveShare().catch(() => {}); });
      if (!sc) {
        if (until === null) return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: await openInvite(), keys: share.oldKeys || [], eras: era.forLink() });
        const d = await handOut(await doorFor(edit ? 'edit' : 'share', until, quiet));
        return d && joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: d.invite, ends: d.until, keys: share.oldKeys || [], eras: era.forLink() });
      }
      var inv = await this.scopedInvite('share', sc, Rules.linkRights(rulesNow()), until);
      return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: inv.link, keys: share.oldKeys || [], eras: era.forLink() });
    },
    /** a link for the person's OWN other devices (the account's own log keeps it under their passphrase): it reads and writes whatever the rules give a link for other people, and lets nobody else in. Founder only, as share is. */
    /** `refreshable`: the caller remembers where it saves this link (rememberKept) and writes it again after a change of key. Any other use holds the automatic change (auto-rotate.mjs). */
    async ownLink({ routes: rs = [], refreshable = false, soon = false } = {}) {
      pinHold();
      if (guest) {   // a device that came in by the person's own way in passes on that same way in: no new grant, no new key (two devices that could each make one would part the Foldbase in two)
        if (!ownWay()) throw new core.PharosError('NOT_FOUNDER', 'only the device that made this Foldbase can make another way in');
        if (!refreshable) { share.copyMade = true; delete share.copyOld; await saveShare(); }   // a copy it cannot write again: a change of key makes it old (followRekey)
        return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: share.invite, pin: share.pin, keys: share.oldKeys || [], eras: era.forLink() });
      }
      await setUp(rs, soon);
      if (!share.own) { const inv = A.createInvite(h, root, { scope: '*', rights: [...Rules.LET_IN], writer: 'guest.*' }); share.own = { invite: inv.link, entry: inv.entryId, loose: !refreshable }; ownDoor(A.parseInvite(inv.link).pub); await saveShare(); signNow(); await sooner(soon, syncOnce()); }
      else if (!refreshable && share.own.loose === false) { share.own.loose = true; await saveShare(); }
      if (!refreshable) await copySaved();   // the new copy is this one
      return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: share.own.invite, pin: share.own.entry, keys: share.oldKeys || [], eras: era.forLink() });
    },
    /** a link for ONE device, named before it is shown: never cached, good for ten minutes, and its name travels with it so the
     *  device that scans it is already called that (not self-named). This is the "add a device" QR, kept separate from `ownLink`'s
     *  standing recovery link and from `share`/`mirrorLink`'s links for other people. */
    async deviceLink({ routes: rs = [], name, mirror = false, soon = false } = {}) {
      pinHold();
      const nm = String(name == null ? '' : name).trim().slice(0, 60);
      if (!nm) throw new core.PharosError('NEEDS_NAME', 'name this device before sharing its link');
      await setUp(rs, soon);
      const inv = A.createInvite(h, root, { scope: '*', rights: mirror ? ['read'] : [...Rules.LET_IN], writer: 'guest.*', until: soonFromNow() });
      // what this link was called when it was made, so that the device that comes in by it is called that here (kept with this device's secrets)
      await rememberCode(inv, nm, !mirror);
      return joinLink({ space: logName, routes: codeRoutes(), key: share.key, root: share.root, invite: inv.link, name: nm, pin: inv.entryId, keys: share.oldKeys || [], eras: era.forLink() });
    },
    /** is there no way to this space but a file passed by hand? Then a link alone opens nothing: it goes with a file. */
    get byHandOnly() { return handOnly(); },
    /** the whole space as one sealed file (space-file.mjs): the log and the files kept here, for a USB stick, AirDrop or email.
     *  Without a password only devices already linked can open it. With one (8 or more characters), a device not yet linked can too. */
    async exportFile({ password, carry, own = false, routes: ways = [], noFiles = false } = {}) {
      if (share && share.removed) throw new core.PharosError('REMOVED', 'this device was removed from the space');
      if (password && String(password).length < 8) throw new core.PharosError('WEAK_PASSWORD', 'use at least 8 characters');
      if (!share && !password && !carry) throw new core.PharosError('NEEDS_PASSWORD', 'give the file a password: this space is only on this device, so nothing else could open it');
      if (password && guest && !(own && ownWay())) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can let a new device in');
      if (password && !guest) await makeShare(share && share.routes.length ? [] : [BY_HAND]);
      // `own`: the file is the person's own way back in (a .phr), so it carries the link for their own devices, which may write, and not the link for other people
      const mine = password && own ? await this.ownLink({ routes: ways }) : null;
      const lockedInvite = password && !mine ? await openInvite() : null;
      return alone(async () => {
        ensureBox(); signNow(); await store.flush(); await blobApi.settled();
        const objects = new Map(); inHand = F.memoryObjects(objects);
        try {
          const raw = rawAdapters.file(BY_HAND), key = await getKey(), seen = new Set();
          const all = core.awake(h).filter((e) => !seen.has(e.id) && seen.add(e.id));
          await send(N.segmentCarrier(raw, key, keyId(share.key)), all, 0, null);
          // for a device that stayed but has not heard of a key change: the change itself, sealed under the key it still holds
          const aside = [];
          for (const old of share.oldKeys || []) {
            const change = all.filter((e) => e.kind === 'rekey' && e.body && e.body.from === keyId(old)), ids = new Set(change.map((e) => e.id));
            const signed = all.filter((e) => e.kind === 'signature' && e.body && Array.isArray(e.body.ids) && e.body.ids.some((id) => ids.has(id)));
            const before = new Set(objects.keys());
            await send(N.segmentCarrier(raw, await N.importKey(old), keyId(old)), [...change, ...signed], used, null);
            aside.push(...[...objects.keys()].filter((n) => !before.has(n)));
          }
          const placed = placements(), named = new Map(space.viewAll().filter((e) => e.op === 'file+').map((e) => [e.body.hash, e.body.name]));
          for (const e of space.viewAll()) if (e.op === 'voice+' && !named.has(e.body.hash)) named.set(e.body.hash, 'a voice note');
          const describe = (hash) => ({ hash, name: named.get(hash) || `file ${hash.slice(0, 8)}` });
          if (!noFiles) await sendBlobs({ uri: BY_HAND, raw }, await spaceKeyHexOf(), new Set(), placed);
          await syncKeys({ uri: BY_HAND, raw }, await spaceKeyHexOf(), new Set());
          const held = blobApi.all().map(([hash]) => hash), leftOut = held.filter((hash) => noFiles || !sendsTo(placed(hash), BY_HAND)).map(describe);
          const missing = [...referencedHashes()].filter((hash) => (!blobApi.has(hash) && !erasedHashes.has(hash)) || stuck.has(`${BY_HAND} ${hash}`)).filter((hash) => named.has(hash)).map(describe);
          for (const [k, x] of stuck) if (x.uri === BY_HAND) stuck.delete(k);
          await F.sealList(objects, key, aside);
          // the way in a file came with, passed on as it was: still locked under its key, and only if it is for this space's present key. No new device is let in by it.
          if (carry) { if (parseJoin(await F.linkOf(carry.bytes, String(carry.password))).key !== share.key) throw new core.PharosError('KEY_CHANGED', 'this space’s key has changed since that file was made: save from the device that made the space'); objects.set('@link', carry.bytes); }
          if (password) objects.set('@link', await F.lockLink(mine || joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: lockedInvite, keys: share.oldKeys || [], eras: era.forLink() }), String(password)));
          const blob = F.writeSpaceFile(objects);
          for (const e of all) inAFile.add(e.id); await keepIds('in-a-file', inAFile);
          status();
          return { blob, size: blob.size, files: held.length - leftOut.length, leftOut, missing, forNew: !!password || !!carry };
        } finally { inHand = null; }
      });
    },
    /** take in a file saved by another device of this space (a Blob, a File or bytes). Everything in it passes the same checks as what comes
     *  from a relay. -> { changes, files, refused, damaged, removed } */
    /* ONLY WHAT IS MISSING (delta.mjs), for carriers where every byte counts. `deltaSummary` says what this device holds; `deltaFor` answers one with sealed
       bundles of what it lacks, the most important first; `takeDelta` takes a bundle in through importFile, so every entry is checked as ever. Log entries
       only: no file contents. Everything is sealed under the space key; a summary sealed under an earlier key (a device that has not heard of the change)
       is answered with the change itself and nothing else, which is what a saved file gives such a device. */
    async deltaSummary({ detail = [], without = null } = {}) {      // without: ids to leave out, for what another device is known to hold (mesh-data.mjs)
      if (!share || share.removed) throw new core.PharosError('REMOVED', 'there is nothing this device may say here');
      await alone(async () => { signNow(); await store.flush(); });
      return N.sealBytes(await getKey(), 'eodb-have/1', 'have', Delta.padded(await Delta.squeeze(Delta.json(Delta.haveOf(without ? core.awake(h).filter((e) => !without.has(e.id)) : core.awake(h), { detail })))));
    },
    async deltaFor(summary, { most = 48 * 1024, guess = 0, first = [] } = {}) {      // first: entries the person wants sent before others. guess: the first so many bundles also as what the other side could not have guessed (mesh-guess.mjs), null where that does not serve
      if (!share || share.removed) throw new core.PharosError('REMOVED', 'this device was removed from the space');
      return alone(async () => {
        ensureBox(); signNow(); await store.flush();
        let key = await getKey(), old = null, plain = await N.openBytes(key, 'eodb-have/1', 'have', summary);
        for (const k of plain ? [] : [...(share.oldKeys || [])].reverse()) { const was = await N.importKey(k); plain = await N.openBytes(was, 'eodb-have/1', 'have', summary); if (plain) { key = was; old = k; break; } }
        const have = plain && Delta.unjson(await Delta.unsqueeze(Delta.unpadded(plain)));
        if (!Array.isArray(have)) throw new core.PharosError('OTHER_SPACE', 'that is not from a device of this space');
        const seen = new Set(), all = core.awake(h).filter((e) => !seen.has(e.id) && seen.add(e.id));
        let { send: missing, unsure } = Delta.lacking(all, have);
        if (old) { const change = new Set(all.filter((e) => e.kind === 'rekey' && e.body && e.body.from === keyId(old)).map((e) => e.id)); missing = all.filter((e) => change.has(e.id) || (e.kind === 'signature' && (e.body?.ids || []).some((id) => change.has(id)))); unsure = []; }
        const bundles = [], short = [], sent = [], lack = new Set(missing.map((e) => e.id)), guessing = guess && !old && await import('./mesh-guess.mjs'), G = guessing && missing.length <= guessing.MOST ? { ...guessing, ...await import('./mesh-seal.mjs'), by: new Map(all.map((e) => [e.id, e])), key: await spaceKeyHexOf() } : null;
        const want = new Set(first), [urgent, rest] = Delta.byImportance(missing), by = guessing ? guessing.units(missing) : null, hasOne = (ids) => (u) => u.some((e) => ids.has(e.id));
        if (by) { const u = new Set(urgent.map((e) => e.id)), [x, more] = [by.filter(hasOne(u)), by.filter((g) => !hasOne(u)(g))]; by.splice(0, by.length, x, more.filter(hasOne(want)), more.filter((g) => !hasOne(want)(g))); }
        for (const group of by || [urgent, rest].map((g) => g.map((e) => [e]))) {
          let batch = [], size = 0;
          const close = async () => { if (batch.length) sent.push(batch.map((e) => e.id)); if (batch.length) bundles.push(await N.sealBytes(key, 'eodb-delta/1', 'delta', Delta.padded(await Delta.squeeze(core.recordBytes(batch)))));
            if (G && batch.length) { await new Promise((ok) => setTimeout(ok, 0)); const g = bundles.length > guess ? null : G.guessed(batch, { get: (id) => G.by.get(id), has: (id) => !lack.has(id), last: all.findLast((e) => !lack.has(e.id))?.id }); short.push(g && await G.sealShort(G.key, 'foldbase mesh entries 1', g)); for (const e of batch) lack.delete(e.id); }
            batch = []; size = 0; };
          for (const unit of group) { const n = core.recordBytes(unit).length; if (size + n > most) await close(); batch.push(...unit); size += n; }
          await close();
        }
        return { bundles, entries: missing.length, unsure, ids: missing.map((e) => e.id), sent, short };
      });
    },
    /** a bundle as `short` gave it. Throws CANNOT_GUESS when what it was made on is not here: then the whole bundle is needed */
    async takeShort(bundle) {
      if (!share || share.removed) throw new core.PharosError('OTHER_SPACE', 'this belongs to another space');
      const S = await import('./mesh-seal.mjs'), G = await import('./mesh-guess.mjs'), plain = await S.openShort(await spaceKeyHexOf(), 'foldbase mesh entries 1', bundle);
      if (!plain) throw new core.PharosError('OTHER_SPACE', 'that did not open: it is not from this space, or it was altered or cut short');
      const by = new Map(core.awake(h).map((e) => [e.id, e])); let ents; try { ents = G.unguessed(plain, { get: (id) => by.get(id), ids: [...by.keys()] }); } catch { throw new core.PharosError('CANNOT_GUESS', G.CANNOT); }
      return this.takeRecords(core.recordBytes(ents));
    },
    async takeDelta(bundle) {
      if (!share) throw new core.PharosError('OTHER_SPACE', 'this belongs to another space');
      const key = await getKey(), plain = await N.openBytes(key, 'eodb-delta/1', 'delta', bundle), packed = Delta.unpadded(plain);
      if (!packed) throw new core.PharosError('OTHER_SPACE', 'that did not open: it is not from this space, or it was altered or cut short');
      return this.takeRecords(await Delta.unsqueeze(packed));
    },
    async takeRecords(records) {
      const key = await getKey(), name = `delta/000001-1-${C.hash8(records)}.seg`;   // not this device’s own lane, which a fetch passes over
      const { ents, damaged } = C.segmentEntries(name, records);
      if (damaged || !ents.length) throw new core.PharosError('OTHER_SPACE', 'the records in it are damaged');
      const objects = new Map();
      await N.segmentCarrier(F.memoryObjects(objects), key, keyId(share.key)).putNew(name, records);
      await F.sealList(objects, key, []);
      return this.importFile(F.writeSpaceFile(objects));
    },
    async importFile(from) {
      if (!share) throw new core.PharosError('OTHER_SPACE', 'this file belongs to another space: this one has never been shared');
      const source = await F.readSpaceFile(from);   // a file that is cut off is refused before anything is taken from it
      const out = await alone(async () => {
        const had = space.viewAll().length, { opened, inside, fresh } = await takeIn(source);
        const now = entryIds(), refused = [...inside].filter((id) => !now.has(id)).length;
        let files = 0, damaged = 0;
        inHand = source.carrier;
        try {
          const raw = rawAdapters.file(BY_HAND), names = await raw.list();
          if (!share.removed) {
            for (const [k, x] of stuck) if (x.uri === BY_HAND) stuck.delete(k);
            files = await getBlobs({ uri: BY_HAND, raw }, await spaceKeyHexOf(), objectNames(names), placements());
            try { await syncKeys({ uri: BY_HAND, raw }, await spaceKeyHexOf(), new Set(names)); } catch (e) { damaged++; }
            for (const [k, x] of stuck) if (x.uri === BY_HAND) { damaged++; stuck.delete(k); }
            const list = await F.openList(raw, await getKey()), there = new Set(names);
            if (!list) damaged++;
            else { const aside = new Set(list.aside); damaged += list.names.filter((n) => !there.has(n)).length + names.filter((n) => C.parseName(n) && !opened.has(n) && !aside.has(n)).length; }
          }
        } finally { inHand = null; }
        ensureBox(); signNow(); await store.flush(); await blobApi.settled();
        if (fresh.size) { recompute(); changed(); }
        status();
        return { changes: space.viewAll().length - had, files, refused, damaged, removed: !!share.removed };
      });
      if (autosync && !handOnly()) setTimeout(() => { syncOnce(); }, 0);   // and on to the other routes
      return out;
    },
    /** suggest a route to the other members: it becomes a locator entry in the log. Others dial it only if the route policy accepts it and the author is a verified non-guest writer. */
    announceRoute(uri) { Loc.announce(h, { scope: 'space', uri: String(uri) }); signNow(); return true; },
    /** a link that makes the other device a MIRROR: it receives what it keeps, live, and nothing it writes is accepted by anyone */
    async mirrorLink({ routes: rs = [], scope, readsAll } = {}) {
      pinHold();
      if (dmState) throw new core.PharosError('DM_NO_MIRROR', 'a conversation between people has no view-only link');
      var msc = this.normScope(scope);
      this.refuseNarrow(msc, readsAll);
      await setUp(rs);
      if (msc) return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: (await this.scopedInvite('mirror', msc, ['read'])).link, keys: share.oldKeys || [], eras: era.forLink() });
      const d = await handOut(await doorFor('mirror'));
      return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: d.invite, ends: d.until, keys: share.oldKeys || [], eras: era.forLink() });
    },
    /** pack the loose messages in each mailbox route into one pack now (`force`: even when it would not save messages). One entry per route: { uri, packed, trashed } or { uri, error } */
    tidy: (o) => tidy({ force: !!(o && o.force) }),
    /** every way this space is reached, with how its last use went */
    /** `fn` (async, returns true to go ahead) is asked before every sync pass; null removes it */
    setGate(fn) { syncGate = typeof fn === 'function' ? fn : null; },
    routeList() {
      if (!share) return [];
      const list = [...new Set([...share.routes, ...learned(), ...localRoutes])].filter((u) => !isHand(u) && !isDirect(u) && !(share.dropped || []).includes(u)).map((uri) => { const x = routeHealth.get(uri), l = memory.state(uri); return { uri, ok: x ? !!x.ok : null, error: x && x.error || null, ...(x && x.signedOut ? { signedOut: true } : {}), ...(localRoutes.includes(uri) ? { local: true } : {}), ...(needsKey.has(uri) ? { needsKey: true } : {}), ...(l && (l.misses || l.ms !== null) ? { learned: l } : {}), ...(suspects ? suspects.row(uri) : {}), ...(care ? care.row(uri) : {}) }; });
      if (directOn() && (canIntroduce() || space.directPeers().length)) { const n = space.directPeers().length; list.push({ uri: DIRECT, ok: n ? true : null, error: null, peers: n }); }
      return list;
    },
    /** the network came back (the page's `online`), or the person asked: forget which routes did not answer, and sync now, so nothing waits out a backoff an outage caused */
    networkBack() { memory.forget(); trails.forget(); clearWaits(); if (lane && laneOpen()) lane.all().catch(() => {}); if (pacer) pacer.force(); return syncOnce(); },
    /** bytes sent here by connected devices and still held in memory */
    directBytes() { return hub ? hub.held() : 0; },
    /** the devices connected browser to browser right now (their ids) */
    directPeers() { return hub ? [...new Set(hub.links().map((l) => l.peer))] : []; },
    /** live notes between devices connected directly: `send(note)` puts a small object on every link and returns how many (0 when direct connections are off or nobody is connected: nothing is kept for later);
     *  `on(cb)` hears `{ peer, tab, note }` from the others and returns how to stop */
    live: { send: (note) => { sayByRelay(note).catch(() => {}); return hub ? hub.live(note) : 0; }, /** how many relays would pass a note on now */ relays: () => [...watchers.values()].filter((w) => w.live()).length, on: (cb) => { liveListeners.add(cb); return () => liveListeners.delete(cb); } },
    /** what every way of reaching the space is doing now, from the attempts made (route-activity.mjs): for the Devices page's map (devmap.mjs). Read only; nothing here dials. */
    linkMap() {
      const dropped = new Set((share && share.dropped) || []), listed = space.routeList().filter((r) => r.uri !== DIRECT && !r.uri.startsWith('nearby:'));
      let said = []; try { said = Loc.locators(h, 'space').filter((l) => l.caps && l.caps.added === 'default').map((l) => l.uri); } catch (e) { /* none */ }
      const byDefault = new Set([...said, ...Object.keys((share && share.added) || {})]);
      // what of this device's own changes each place has been seen to hold: the ground for saying where the space goes next if a place goes quiet
      // the map asks twice a second: the walk over the log, and the files' count, are done again only when the log has grown or 5 seconds have passed
      const n = core.trail(h).length;
      if (!mapMemo || mapMemo.n !== n || Date.now() - mapMemo.at > 5000) mapMemo = { n, at: Date.now(), ours: mine(false, false).filter((e) => !INFRA.has(e.kind)).map((e) => e.id), atRisk: (space.redundancy && space.redundancy.summary().atRisk) || 0 };
      const { ours, atRisk } = mapMemo, holds = (uri) => (ours.length && heldBy.has(uri) ? ours.every((id) => heldBy.get(uri).has(id)) : null);
      const routes = listed.map((r) => ({ ...(byDefault.has(r.uri) ? { added: true } : {}), holds: holds(r.uri), ms: (r.learned && r.learned.ms) ?? null, uri: r.uri, local: !!r.local, ok: r.ok, error: r.error, retryIn: (r.learned && r.learned.retryIn) || 0, act: activity.of(r.uri) }));
      for (const uri of dropped) routes.push({ uri, off: 'you stopped using it on this device' });
      if (share && share.byHand && !routes.length) routes.push({ uri: 'file:', off: 'changes move only when you carry a file' });
      const links = hub && directOn() ? hub.links() : [];
      // which server a straight connection would ask for this device's outside address: the host only, from the same list the connection is given
      let stun = null; try { const u = canDirect && rtc.ice ? rtc.ice(iceSet()).flatMap((s) => [].concat(s.urls)).find((x) => String(x).startsWith('stun:')) : null; if (u) stun = { host: String(u).slice(5).split(/[:?]/)[0] }; } catch (e) { /* not said */ }
      // the devices a line can be drawn to: those this device may name (the maker: every device linked; another device: the maker's and its own), each with what has arrived from it
      const people = new Map(space.people().map((x) => [x.id, x])), maker = capsNow.map((c) => /^([0-9a-f]{8})\.\*$/.exec(c.writer)).filter(Boolean).map((m) => m[1]);   // regex-ok: writer format
      const known = guest ? members().filter((m) => maker.includes(m.id) || space.members().some((x) => x.id === m.id && x.verified && !x.changed)) : space.devices();
      const names = space.deviceNames(), linked = !share ? [] : [...new Map(known.map((d) => [d.id, { id: d.id, name: d.name || (people.get(d.id) || {}).name || String(d.device || (people.get(d.id) || {}).device || names[d.id] || '').replace(/_[0-9a-f]{6}$/i, ''), arrived: arrivals[d.id] || {} }])).values()];   // regex-ok: the colour part of a device's own name
      return { linked, ...(stun ? { stun } : {}), shared: !!share, removed: !!(share && share.removed), torOnly, canDirect, filesAtRisk: atRisk, directOn: directOn(), directAuto: directOn() && directAuto, nearbyHere: !!live, routes,
        near: liveSeen.map((uri) => ({ uri, act: activity.of(uri) })), peers: links.map((l) => ({ id: l.peer, path: l.path(), act: activity.of(l.uri) })),
        dialing: hub && directOn() ? hub.state() : { trying: [], waiting: [] }, log: hub ? hub.log() : [] };
    },
    /** what recent attempts to connect straight to another device did, and why they failed: [{ at, text }] (in memory only) */
    directLog() { return hub ? hub.log() : []; },
    /**
     * PAIR BY HAND, no relay: make a direct link to a device of this space (its id, from the devices that hold a grant) by carrying two codes. Returns `code` to give that device, `sas` (the
     * 16-letter fingerprint of that code to read aloud or compare on screen), `reply(text, { expect })` for the code it gives back, and `done`, which settles when the link is open or says
     * why not. `expect` is the other side's `sas`: when given, a code whose fingerprint does not match is refused before it is opened — a code swapped for another session's fails here even
     * when it would open. Both devices must have direct connections on (connected devices see each other's address), and must already hold each other's grants.
     */
    /** the other devices of this space that hold a grant here and are not connected straight now, with the name each gave: who a pairing by code can be made with */
    pairableDevices() { const known = new Map(space.people().map((x) => [x.id, x])), have = new Set(hub ? hub.links().map((l) => l.peer) : []); return members().filter((m) => !have.has(m.id)).map((m) => ({ id: m.id, name: (known.get(m.id) || {}).name || '' })); },
    async pairByHandStart(deviceId) {
      const peers = direct(); if (!peers) throw new core.PharosError('DIRECT_OFF', 'turn direct connections on first: connected devices see each other\'s network address');
      const pair = peers.pairByHand(deviceId), code = await handSeal('offer', await pair.offer);
      const check = async (text, expect, kind) => {
        if (expect === undefined) return;
        if (!Beside.sameSas(await Beside.sasOf(text), expect)) throw new Error(`that ${kind} does not match the code shown on the other device: it was changed on the way, or is from another pairing`);
      };
      return { code, sas: await Beside.sasOf(code), done: pair.done, cancel: pair.cancel, reply: async (text, { expect } = {}) => { await check(text, expect, 'reply'); const b = await handOpen('answer', text); if (!b) throw new Error('that is not the reply to this code, or it is from another space'); pair.reply(b); } };
    },
    /** the other end: take the code that was brought (`expect` checks it against the sender's spoken fingerprint first); `code` and `sas` are what to carry back, and `done` settles when the link is open */
    async pairByHandAnswer(text, { expect } = {}) {
      const peers = direct(); if (!peers) throw new core.PharosError('DIRECT_OFF', 'turn direct connections on first: connected devices see each other\'s network address');
      if (expect !== undefined && !Beside.sameSas(await Beside.sasOf(text), expect)) throw new Error('that code does not match the code shown on the other device: it was changed on the way, or is from another pairing');
      const bytes = await handOpen('offer', text); if (!bytes) throw new Error('that is not a code made for this space');
      const a = await peers.answerByHand(bytes);
      const code = await handSeal('answer', await a.answer);
      return { code, sas: await Beside.sasOf(code), done: a.done, from: a.from };
    },
    /** a network another device can be added to, before its code is made (besideStart does it too): this computer's own address can then be told first */
    async besideReady({ routes = [] } = {}) {
      // `routes`: where the two can still meet when they cannot connect straight (a VPN, two networks). Taken only by a network that has no such place yet: one that has keeps the ones it chose.
      const placed = !!share && share.routes.some((r) => !isHand(r) && !isDirect(r));
      await makeShare([...(share && share.routes.some((r) => !isHand(r)) ? [] : [DIRECT]), ...(placed ? [] : routes.filter((r) => !isHand(r) && !isDirect(r)))]);
    },
    /**
     * ADD A DEVICE BESIDE THIS ONE, no relay, nothing synced before (peers.mjs, inviteBeside; beside.mjs). Returns `code`, the text to show (a QR code), `sas` (its 16-letter fingerprint
     * to read aloud), `reply(text, { expect })` for the code the new device shows back, `done` (settles when the two are connected, or says why not) and `cancel`. `expect` checks the
     * reply against the new device's spoken fingerprint before it is opened. Pressing this is the choice to let devices connect straight (they see each other's network address), so it
     * turns that on for this device. A network with no other way in gets the direct route in its link, so that the new device can open it at all.
     */
    async besideStart({ routes = [], name = '' } = {}) {   // `name`: what the person showing the code calls the new device
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made a network can add a device to it');
      await this.besideReady({ routes }); startSync(syncMs);   // as share() does, without its first pass: a network with nothing but this device has nothing to reach
      // A device held up beside this one is being added to work on, as by the sign-in link (deviceLink): its own ten-minute invitation that reads and writes. Not `share.invite`, which is the link for
      // other people and carries only what the rules give them: a new space's rules say read only, so the added device arrived as a mirror.
      const own = A.createInvite(h, root, { scope: '*', rights: [...Rules.LET_IN], writer: 'guest.*', until: soonFromNow() }), nm = String(name || '').trim().slice(0, 60); signNow();
      await rememberCode(own, nm);
      // One QR code holds only so much: the first few ways in travel in it, and the new device learns the rest from the log (makeShare announces them).
      const link = joinLink({ space: logName, routes: codeRoutes(3), key: share.key, root: share.root, invite: own.link, ...(nm ? { name: nm } : {}), pin: own.entryId, keys: share.oldKeys || [], eras: era.forLink() });
      if (!directOn()) await space.setDirect(true, { sync: false });   // a look round every place first is what kept a person waiting two minutes for the code: one that does not answer is waited for in full
      const meets = share.routes.some((r) => !isHand(r) && !isDirect(r));
      const peers = direct(); if (!peers) throw new core.PharosError('DIRECT_OFF', 'this browser cannot make direct connections');
      const secret = hex(globalThis.crypto.getRandomValues(new Uint8Array(16))), inv = peers.inviteBeside(secret, meets ? { gatherMs: 1500 } : {}), offer = await inv.offer;   // typed gap: how long an address server is waited for before the code is drawn. With a place where both can meet, the straight way is only the quicker one
      const code = Beside.inviteText({ link, secret, offer });
      // `done` is "the new device is in". Connected straight is one way; where the network has a place both can reach, the grant the new device signs for itself arriving from there is the other, and a straight
      // connection that fails is then not the end of it.
      let done = inv.done, stop = () => {};
      if (meets) {
        const had = new Set(members().map((m) => m.pub));
        done = new Promise((ok, no) => {
          let over = false, why = null;
          stop = () => { if (!over) { over = true; no(new Error('cancelled')); } };
          inv.done.then((who) => { if (!over) { over = true; ok(who); } }, (x) => { why = x; });
          (async () => {
            for (const t0 = Date.now(); !over && !shut && Date.now() - t0 < 600_000;) {
              await new Promise((r) => setTimeout(r, 1500));   // typed gap: how often the device showing a code looks whether the other one has come in another way
              if (over || shut) break;
              try { await syncOnce(); } catch (x) { /* not reachable this time */ }
              const came = members().find((m) => !had.has(m.pub));
              if (came && !over) { over = true; return ok(came.id); }
            }
            if (!over) { over = true; no(why || new Error('the other device did not come')); }
          })();
        });
        done.catch(() => {});
      }
      return {
        code, sas: await Beside.sasOf(code), done, cancel: () => { stop(); inv.cancel(); },
        reply: async (text, { expect } = {}) => {
          if (expect !== undefined && !Beside.sameSas(await Beside.sasOf(text), expect)) throw new Error('that reply does not match the code shown on the new device: it was changed on the way, or is from another pairing');
          const b = await handOpen('beside-answer', text); if (!b) throw new Error('that is not the reply to this code, or it is from another network'); await inv.reply(b);
        },
      };
    },
    /** has the person turned direct connections on here? (false until they do, and where the browser has none) */
    get directOn() { return directOn(); },
    /** turn direct connections on, or off, on this device. This is the only thing that sets it. */
    async setDirect(on, { sync = true } = {}) {
      if (!share) return;
      if (on && torOnly) throw new core.PharosError('TOR_ONLY', 'Tor only: browser to browser connections are refused, because they show each side the other\'s network address');
      chosenAt++; chosen = !!on; saidOff = false; directAuto = false; if (!on) hubDown();   // off takes effect at once, before it is saved
      const saved = choiceSaved.then(() => store.putSecret('direct', te.encode(on ? 'on' : 'off')));
      choiceSaved = saved.catch(() => { saidOff = !on; });   // an "off" that could not be saved still holds in this window
      await saved; if (on && sync) await syncOnce(); else if (on) syncOnce().catch(() => {});
    },
    /**
     * FORAGE: keep more than one way to reach this space, without being asked. `routes` are the app's OWN trusted defaults (the page's list, or config.js): nothing read from the log, a link, a relay
     * or another device is ever a candidate, so nobody else can add a route through this. The device that made the space adds those it lacks and announces them, and the others learn them from the log.
     * A route the person took off (`dropped`) is never put back. `direct` says whether straight connections may be turned on here: only in a network of the person's own devices, and never over an
     * explicit off. A route that does not answer stays in the list and is asked again, with route-memory's waits; when fewer than two providers answer, pacing is set aside for a pass.
     */
    async forage({ routes: candidates = [], direct: mayDirect = false } = {}) {
      const added = [];
      if (!share || share.removed || shut || dead || withdrawn || dmState) return { added };
      let turned = false;
      if (canDirect) {
        await choiceSaved;
        const v = await store.getSecret('direct'), said = v ? td.decode(v) : '', want = !!mayDirect && space.audience() === 'me';
        if (!said && want) { chosenAt++; chosen = true; directAuto = true; await store.putSecret('direct', te.encode('auto')); turned = true; }
        else if (said === 'auto' && !want) { chosenAt++; chosen = false; directAuto = false; hubDown(); await store.putSecret('direct', te.encode('')); }
      }
      if (!guest && !mirror && !share.stopped && !handOnly()) {
        for (const uri of new Set(await forThisSpace([...candidates].filter((u) => !(share.dropped || []).includes(u))))) {
          if (typeof uri !== 'string' || !uri || isHand(uri) || isDirect(uri) || share.routes.includes(uri) || (share.dropped || []).includes(uri) || refusedHere(uri)) continue;
          share.routes.push(uri); share.added = { ...share.added, [uri]: Date.now() };
          if (!learned().includes(uri)) Loc.announce(h, { scope: 'space', uri, caps: { added: 'default' } });
          added.push(uri);
        }
        if (added.length) { await saveShare(); signNow(); for (const uri of added) if (care) care.added(uri); }
      }
      const answering = new Set(share.routes.filter((u) => !isHand(u) && routeHealth.get(u) && routeHealth.get(u).ok).map(operatorOf));
      if (pacer && answering.size < 2) pacer.force();
      if (added.length || turned || answering.size < 2) { await syncOnce(); startSync(syncMs); }
      return { added };
    },
    /** add a way of reaching this space; linked devices learn it from the log, so they have it before another way fails */
    /** this device's sign-in for the folder of a `webdav:` route (null forgets it). Set it before adding the route. */
    async setDavSignIn(uri, signIn) {
      const at = String(uri).slice('webdav:'.length);
      if (signIn) davSignIns[at] = { user: String(signIn.user), password: String(signIn.password) }; else delete davSignIns[at];
      await store.putSecret('webdav-signins', te.encode(JSON.stringify(davSignIns)));
    },
    async addRoute(uri, first = []) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can add a route');
      if (!share) await setUp(first);
      [uri] = await forThisSpace([uri]);
      const fresh = !share.routes.includes(uri) || (share.dropped || []).includes(uri);
      if (!share.routes.includes(uri)) share.routes.push(uri);
      if (fresh) share.refreshDue = true;   // a saved way in names the places there were when it was saved
      share.dropped = (share.dropped || []).filter((u) => u !== uri);
      if (!learned().includes(uri)) Loc.announce(h, { scope: 'space', uri });
      await saveShare(); if (care && fresh) care.added(uri);
      if (organ && fresh) organ.restore(uri).catch(() => {});   // a place taken off and added back is no longer counted as gone
      signNow(); await syncOnce(); startSync(syncMs);
    },
    /** the boxes (box.mjs) this space has, or had under its last keys, at a relay of this address: what a relay that takes no stranger's box is told (reach.mjs). Hashes: they open nothing. */
    async boxesAt(uri) {
      const base = share && boxedBase(uri); if (!base) return [];
      return Promise.all([share.key, ...(share.oldKeys || []).slice(-3)].filter(Boolean).map(async (k) => BX.boxOf(await BX.passFor(k, base))));
    },
    /** a secret every device of this space can work out and nobody else, for meeting at `what` (the IPFS bridge's name). Half of it is told in the sealed log and is never in a link, so an old link does not lead there.
     *  It opens nothing, and a change of key makes a new one. null until the space's maker has made it. */
    async meetingSecret(what) {
      if (!share || !share.key) return null; const first = () => Loc.locators(h, 'meet').sort((a, b) => (a.id < b.id ? -1 : 1))[0];
      if (!first()) { if (guest) return null; Loc.announce(h, { scope: 'meet', uri: `meet:${hex(globalThis.crypto.getRandomValues(new Uint8Array(32)))}` }); signNow(); await syncOnce(); }
      return sha(te.encode(`eodb-meet/2|${what}|${share.key}|${first().uri}`));
    },
    /** a secret out of the space's key alone, for what must be found again by a device that has the key and nothing else yet (others-place.mjs). A change of key makes a new one. Whoever has the way in can work it out. */
    keySecret: (what) => (share && share.key ? keySecretOf(what, share.key) : null),
    /** public relays that keep the space's sealed small changes (nostr-shelf.mjs), each with a secret of its own told in the log only. `ever`: they were set, or taken off, at some time, by any device: a default is given once. */
    shelves() {
      const on = toldByMaker().filter((l) => l.caps && l.caps.added === 'shelf').map((l) => l.uri);
      return { on, ever: on.length > 0 || core.entries(h).some((e) => e.kind === 'locator' && !String(e.by).startsWith('guest.') && e.body && e.body.caps && e.body.caps.added === 'shelf') };
    },
    /** `list`: the relays' addresses, or [] for none. What is taken off is asked to be emptied first. -> the ones that could not be asked, which may go on holding locked pieces until those end (90 days). */
    async setShelves(list) {
      if (guest || !share || share.removed) return [];
      const at = (u) => u.slice('nostrbox:'.length).split('#')[0], old = toldByMaker().filter((l) => l.caps && l.caps.added === 'shelf').sort((a, b) => (a.id < b.id ? -1 : 1)), kept = new Set(), gone = [], failed = [];
      for (const l of old) if (list.includes(at(l.uri)) && !kept.has(at(l.uri))) kept.add(at(l.uri)); else gone.push(l);   // two devices may each have set one: the first stays
      for (const u of list) if (!kept.has(u)) { const uri = `nostrbox:${u}#${hex(globalThis.crypto.getRandomValues(new Uint8Array(32)))}`; if (!vetRoute(uri).ok) throw new core.PharosError('BAD_ROUTE', 'that is not a public relay'); Loc.announce(h, { scope: 'space', uri, caps: { added: 'shelf' } }); kept.add(u); }
      for (const l of gone) retract(l.id, 'no longer kept here'); signNow();
      if (gone.length) await syncOnce().catch(() => {});   // the others are told before it is emptied, so that they do not fill it again
      for (const l of gone) {
        const keys = []; for (const k of [share.key, ...(share.oldKeys || [])]) { try { await shelfUnder(l.uri, k).wipe(); } catch (e) { keys.push(k); } }
        if (keys.length) { failed.push(at(l.uri)); share.emptying = [...(share.emptying || []), ...keys.map((key) => ({ uri: l.uri, key }))]; }   // asked again until it is done (emptyShelves)
        made.delete(l.uri); routeHealth.delete(l.uri); memory.drop(l.uri);
      }
      await saveShare(); await syncOnce(); startSync(syncMs); return failed;
    },
    /** this computer's own public address (reach.mjs), which is a new one each time: `uri` is announced and every earlier one is taken back, or all of them when `uri` is ''. In the log, and in a code shown on a screen (codeRoutes): never in a link that lasts.
     *  `near`: the way to it on this computer. `slow`: it goes over a slow tunnel, and is a last resort for the others. */
    async setReach(uri, { near = null, slow = false } = {}) {
      if (guest || !share) return false; nearHere.uri = uri; nearHere.at = near; nearHere.slow = slow;
      const old = toldByMaker().filter((l) => l.caps && l.caps.added === 'reach' && l.uri !== uri);
      const fresh = !!uri && !learned().includes(uri);
      if (fresh) { Loc.announce(h, { scope: 'space', uri, caps: { added: 'reach', ...(slow ? { slow: true } : {}) } }); share.dropped = (share.dropped || []).filter((u) => u !== uri); signNow(); if (old.some((l) => routeHealth.get(l.uri)?.ok)) await syncOnce(); }   // told at the old address too, while it still answers
      for (const l of old) { retract(l.id, 'this address has ended'); made.delete(l.uri); routeHealth.delete(l.uri); memory.drop(l.uri); share.routes = share.routes.filter((u) => u !== l.uri); }
      if (!old.length && !fresh) return false;
      await saveShare(); signNow(); await syncOnce(); startSync(syncMs); return true;
    },
    /** a route for THIS device only: an address only this computer can reach (a bridge on 127.0.0.1, with its own token). It is kept with this device's secrets and is never announced in the log, put in a link or a file. A guest may have one too: it announces nothing. */
    async addLocalRoute(uri, first = []) {
      if (!isLoopbackRoute(uri) && !(isGmail(uri) && googleIn && uri === `gmail:${googleIn.id}`)) throw new core.PharosError('BAD_ROUTE', 'a route for this device only must be an address on this computer (127.0.0.1)');
      if (!share) await setUp(first);
      const fresh = !localRoutes.includes(uri);
      if (fresh) localRoutes.push(uri);
      await store.putSecret('local-routes', te.encode(JSON.stringify(localRoutes))); if (care && fresh) care.added(uri);
      await syncOnce(); startSync(syncMs);
    },
    /** stop using a device-only route (what it already holds stays there, sealed). Resolves false when there was no such route. */
    async removeLocalRoute(uri) {
      if (!localRoutes.includes(uri)) return false;
      localRoutes = localRoutes.filter((u) => u !== uri); made.delete(uri);
      await store.putSecret('local-routes', te.encode(JSON.stringify(localRoutes))); return true;
    },
    /** this device's Google sign-in for this space: { id, address, pass }, or null */
    google() { return googleIn ? { ...googleIn } : null; },
    /** keep this space in a folder of the person's own Gmail: from this device only. The same `id` again with a new app password replaces the old one. */
    async setGoogle({ id, address, pass, oauth = false, hold = null }, first = []) {
      if (!gmailRoute(id)) throw new core.PharosError('BAD_ROUTE', 'a Google place is named by its number');
      if (googleIn && googleIn.id !== id) await this.dropGoogle();
      googleIn = googleOf({ id, address, pass, oauth, hold });
      await store.putSecret('google-signin', te.encode(JSON.stringify(googleIn)));
      const uri = `gmail:${id}`; memory.drop(uri); routeHealth.delete(uri);
      await this.addLocalRoute(uri, first);
    },
    /** forget it here. What is in the mailbox stays there, and only Google can end the app password. */
    async dropGoogle() {
      if (!googleIn) return; const uri = `gmail:${googleIn.id}`, had = made.get(uri);
      googleIn = null; await store.putSecret('google-signin', new Uint8Array(0));
      await this.removeLocalRoute(uri); routeHealth.delete(uri); had?.close?.();
    },
    /** a Google Drive sign-in that lasts, for the place `client` names, or null to forget it: { client, clientId, clientSecret, refresh }. This device's only, like the one above */
    driveHold() { return driveIn ? { ...driveIn } : null; },
    async setDriveHold(h) { driveIn = h && h.refresh ? { client: String(h.client), clientId: String(h.clientId), clientSecret: String(h.clientSecret), refresh: String(h.refresh) } : null; await store.putSecret('drive-signin', driveIn ? te.encode(JSON.stringify(driveIn)) : new Uint8Array(0)); },
    /** the routes only this device has */
    localRoutes() { return [...localRoutes]; },
    // ---- what this network is for: its ID and this device's, what each place and device is for, and who it is for (network-id.mjs, network-plan.mjs) ----
    /** the network's ID and this device's, as short readable codes: { network, node, networkShort, nodeShort } */
    ids() { return networkIds({ rootPub: space.rootPub, devicePub: dev.pub }); },
    /** what this device is: 'node', or 'server' (it stays on and keeps a full copy) */
    nodeRole() { return nodeRole; },
    /** has the person ever chosen it here? A 'node' they chose is a 'no' to keeping everything */
    get roleSaid() { return roleSaid; },
    /** say what this device is. A server keeps every file from now on; the others hear of it from the log (a device that cannot write, or an older network that does not allow it, keeps it to itself: `announced` says which). */
    async setNodeRole(role) {
      if (role !== 'node' && role !== 'server') throw new core.PharosError('BAD_ROLE', 'a device is a node or a server');
      nodeRole = role; roleSaid = true; holdAll = holdEverything || role === 'server';
      await store.putSecret('node-role', te.encode(role));
      let announced = false;
      if (share && !mirror) { try { Loc.announce(h, { scope: 'node', uri: `node:${devId}`, caps: { role } }); signNow(); announced = true; } catch (e) { /* kept on this device */ } }
      if (share) { await syncOnce(); startSync(syncMs); }
      return { role, announced };
    },
    /** every device's role as it said it (a device speaks only for itself, and what another says counts once it is verified): { id, nodeId, self, role, name }. A device that has not said is a node. */
    nodeRoles() {
      const said = new Map();
      for (const e of core.entries(h)) {
        if (e.kind !== 'locator' || !e.body || e.body.scope !== 'node' || !/^node:[0-9a-f]{8}$/.test(String(e.body.uri))) continue;   // regex-ok: id format
        const id = e.body.uri.slice(5), p = String(e.by).split('.'), author = p[0] === 'guest' ? p[1] : p[0], role = e.body.caps && e.body.caps.role;
        if (author !== id || (e.by !== writer && !okSet.has(e.id)) || (role !== 'node' && role !== 'server')) continue;
        const had = said.get(id); if (!had || e.at > had.at || (e.at === had.at && e.id > had.id)) said.set(id, { role, at: e.at, id: e.id });
      }
      const names = space.deviceNames(), out = [{ id: devId, nodeId: nodeIdOf(space.rootPub, dev.pub), self: true, role: nodeRole, name: deviceName }], seen = new Set([devId]);
      for (const c of A.verifyAccess(h, { roots }).caps) {
        const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(c.writer); if (!m || seen.has(m[1]) || !String(c.subject).startsWith(m[1])) continue;   // regex-ok: writer format
        seen.add(m[1]); out.push({ id: m[1], nodeId: nodeIdOf(space.rootPub, c.subject), self: false, role: (said.get(m[1]) || {}).role || 'node', name: names[m[1]] || '' });
      }
      return out;
    },
    /** what each place is for: { uri: 'dead-drop' | 'personal' }, as the founder said it (in the log, so every device sees it), and for a route only this device has, as this device chose. A place not named here starts as its kind says (network-plan.mjs). */
    placeRoles() {
      const said = new Map();
      for (const e of core.entries(h)) {
        if (e.kind !== 'locator' || !e.body || e.body.scope !== 'space' || String(e.by).startsWith('guest.')) continue;
        const role = e.body.caps && e.body.caps.role; if ((role !== 'dead-drop' && role !== 'personal') || (e.by !== writer && !okSet.has(e.id))) continue;
        const had = said.get(e.body.uri); if (!had || e.at > had.at || (e.at === had.at && e.id > had.id)) said.set(e.body.uri, { role, at: e.at, id: e.id });
      }
      return { ...Object.fromEntries([...said].map(([u, x]) => [u, x.role])), ...localRoles };
    },
    /** say what a place is for. For a route only this device has, this device decides; for a shared one only the device that made the network may, and every device then sees it. */
    async setPlaceRole(uri, role) {
      if (role !== 'dead-drop' && role !== 'personal') throw new core.PharosError('BAD_ROLE', 'a place is a dead drop or personal storage');
      if (localRoutes.includes(uri)) { localRoles[uri] = role; await store.putSecret('place-roles', te.encode(JSON.stringify(localRoles))); return { role, shared: false }; }
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the network can say what a place is for');
      if (!share || ![...share.routes, ...learned()].includes(uri)) throw new core.PharosError('NO_SUCH_PLACE', 'this network does not use that place');
      Loc.announce(h, { scope: 'space', uri, caps: { role } }); signNow(); await syncOnce(); return { role, shared: true };
    },
    /** who the network is for, as the founder said: 'me' (their own devices) or 'others' (other people too). Devices are counted, people are not, so this is said, not worked out. */
    audience() {
      let best = null; const all = core.entries(h), made = byMaker(), takenBack = new Set(all.filter((e) => e.kind === 'retract' && made(e)).flatMap((e) => e.of || []));   // the founder's to say, and only the founder's to take back
      for (const e of all) {
        if (e.kind !== 'locator' || !e.body || e.body.scope !== 'network' || e.body.uri !== 'network:audience' || takenBack.has(e.id) || !made(e)) continue;
        const p = e.body.caps && e.body.caps.people; if (p !== 'me' && p !== 'others') continue;
        if (!best || e.at > best.at || (e.at === best.at && e.id > best.id)) best = { p, at: e.at, id: e.id };
      }
      return best ? best.p : 'me';
    },
    async setAudience(who) {
      if (who !== 'me' && who !== 'others') throw new core.PharosError('BAD_AUDIENCE', 'a network is for me or for others too');
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the network can say who it is for');
      // Whoever joins reads the whole history, and one key opens all of it. A space that holds someone's mail is never opened to others: to include people, make a space for that.
      if (who === 'others' && core.entries(h).some((e) => PERSONAL_KINDS.has(e.kind))) throw Object.assign(new core.PharosError('HOLDS_MAIL', 'this space holds your mail, calendar, contacts or the list of your own devices, and anyone who joins reads all of it. To include other people, start a new space for them: mail stays where only your own devices are.'), { gap: 'holds-mail' });
      Loc.announce(h, { scope: 'network', uri: 'network:audience', caps: { people: who, at: new Date().toISOString() } }); signNow(); if (share) await syncOnce(); return who;   // `at`: said again, it is a new entry
    },
    /** what the badge, the details window and the wizard show: the IDs, this device's role, the places and devices with what each is for, and the verdict on whether everyone can stay in sync */
    networkSummary() {
      const roles = space.placeRoles(), nodes = space.nodeRoles(), audience = space.audience();
      const places = space.routeList().filter((r) => !isDirect(r.uri) && !isHand(r.uri) && !String(r.error || '').startsWith('refused:')).map((r) => ({ uri: r.uri, ok: r.ok, local: !!r.local, error: r.error || null, role: roles[r.uri], label: placeName(r.uri), ...(r.standing ? { standing: r.standing } : {}), ...(r.check ? { check: r.check } : {}) }));
      const marked = space.devices().filter((d) => d.alwaysOn && !nodes.some((n) => n.id === d.id)).map((d) => ({ id: d.id, nodeId: nodeIdOf(space.rootPub, d.pub), self: false, role: 'server', name: d.device || d.name || '' }));
      const everyone = [...nodes, ...marked];
      return { ids: space.ids(), spaceName: name, deviceName, role: nodeRole, founder: !guest, mirror, audience, places, nodes: everyone, missing: core.status(h).dangling, members: space.members().map((m) => ({ pub: m.pub, id: m.id, name: m.name, self: m.self, admin: m.admin, verified: m.verified, changed: m.changed, mine: m.mine })), plan: networkPlan({ places, nodes: everyone, people: audience === 'others' ? 2 : 1, linked: !!share, byHand: handOnly() }), ...(organ ? { redundancy: organ.summary() } : {}) };
    },
    /** stop using a route here (what it already holds stays there, sealed) */
    /**
     * Stop using a route. With `erase`, ask it first to forget this space (eraseFrom), so the person, not the provider, decides how long it lingers there. Returns what that answered, or undefined.
     * A refusal to erase does not stop the route being dropped: leaving is the person's call, and what is said is `why`.
     */
    async removeRoute(uri, { erase = false } = {}) {
      if (!share) return; if (isDirect(uri)) return space.setDirect(false);
      [uri] = await forThisSpace([uri]);
      if (share.routes.filter((u) => u !== uri && !isHand(u) && !u.startsWith('nostr:')).length === 0) throw new core.PharosError('LAST_ROUTE', 'this is the only route');
      if (organ) await organ.reclaim({ uri, reason: 'taken off this space' }).catch(() => {});   // while it still answers: what only it holds goes elsewhere first, and what it would leave with one copy goes to a place held in reserve
      const erased = erase ? await space.eraseFrom(uri) : undefined;
      share.routes = share.routes.filter((u) => u !== uri); share.dropped = [...new Set([...(share.dropped || []), uri])]; share.refreshDue = true; made.delete(uri); routeHealth.delete(uri); memory.drop(uri); await saveShare();
      const saved = await savedBoxes(); if (saved.some((k) => k.place === uri)) await store.putSecret('kept-accounts', te.encode(JSON.stringify(saved.filter((k) => k.place !== uri))));   // a copy kept there is not written there again
      return erased;
    },
    /**
     * Ask a place to forget this space: a relay erases the box this device's pass opens, and the file links made from it. Only a request: a place cannot prove it forgot, and what it held was sealed. A device
     * still using the place puts its copy back on its next sync, so to leave, use removeRoute with `erase`. Places that cannot be asked (a cloud folder, a mailbox) say so.
     */
    async eraseFrom(uri) {
      if (!share) return { erased: false, why: 'there is no space here' };
      await endFileLinks((x) => x.uri === uri);
      const r = (await routes()).find((x) => x.uri === uri);
      if (!r || !r.raw || typeof r.raw.erase !== 'function') return { erased: false, why: 'this kind of place cannot be asked to forget' };
      try { await r.raw.erase(); return { erased: true }; } catch (e) { return { erased: false, why: e && e.status === 405 ? 'this relay is on older code and keeps it until it is updated' : e && e.status === 403 ? BX.KEEPER_ONLY : String(e && e.message || e) }; }
    },
    /** the key a relay asks of its owner before it starts a new box (box.mjs): kept with this device's secrets. An empty key forgets it. */
    async setRelayKey(uri, key) {
      const base = boxedBase(uri); if (base === null) return false;
      let origin; try { origin = BX.relayOrigin(base); } catch (e) { return false; }   // a route another device announced need not be an address at all
      if (key) relayKeys[origin] = String(key); else delete relayKeys[origin];
      await store.putSecret('relay-keys', te.encode(JSON.stringify(relayKeys))); if (share) await syncOnce();
      return true;
    },
    /** what to send with a pairing drop on the relay at `url`: only a relay with an owner key looks at it */
    /** count what is kept at relays in this person's pool: { pub, priv } (pool.mjs), or null */
    setPool(k) { poolKey = k; },
    /** fetch, saying the pool on a put: for the boxes made beside the space (a document's link, an app, a portal) */
    pooledFetch: BX.pooled((...a) => fetch(...a), () => poolKey),
    /** what the person has used at each relay of this space: [{ uri, used, most }]. One that knows nothing of pools, or gives no limit, is left out */
    async poolUse() {
      const keyHex = poolKey && await spaceKeyHexOf(); if (!keyHex) return [];
      const one = async (r) => { try { const box = String(r.uri).startsWith('mailbox:') ? N.parseMailboxRoute(r.uri) : null; if (box && (box.token || placeKeys[r.uri])) return null;   // the person's own: no limit
        const base = box ? box.base : boxedBase(r.uri), res = await fetch(box ? `${base}/v1/pool` : `${base}/o?for=pool`, { headers: { [BX.PASS_HEADER]: await BX.passFor(keyHex, base), [BX.POOL_HEADER]: await poolOf(base, keyHex) }, cache: 'no-store', signal: AbortSignal.timeout(8000) }), v = res.ok && await res.json(); return v && v.most > 0 && Number.isFinite(v.used) ? { uri: r.uri, used: v.used, most: v.most, files: Number.isFinite(v.files) ? v.files : v.most } : null; } catch { return null; } };
      return (await Promise.all(space.routeList().filter((r) => /^(relay|mailbox):/.test(String(r.uri))).map(one))).filter(Boolean);   // regex-ok: kinds of route
    },
    async relayHeaders(url) { const key = relayKeys[BX.relayOrigin(url)]; return { [BX.PASS_HEADER]: await BX.passFor(await spaceKeyHexOf(), url), ...(key ? { [BX.KEY_HEADER]: key } : {}) }; },
    /** is there a link that currently admits devices? (false after sharing was stopped: nothing re-creates it by itself) */
    get sharing() { return !!(share && !guest && share.inviteEntry); },
    /**
     * every link that is out: the ones that let somebody in, and the ones that open one file (shareFile). [{ id, kind, name, until, write }], kind: share | edit | mirror | member | device | assistant | file.
     * The device that made the space knows; anybody else gets none. A link made before the key changed lets nobody in and is not listed.
     */
    openLinks() {
      if (guest || !share) return [];
      const now = new Date().toISOString(), on = keyId(share.key), cap = (pub) => capsNow.find((c) => c.subject === pub), writes = (pub) => { const c = cap(pub); return !!c && c.rights.includes('write'); };
      const open = (x) => x.until > now && (!x.key || x.key === on) && (!!cap(x.pub) || x.write !== undefined), row = (x, kind, name = '') => ({ id: x.pub, kind, name, until: x.until || null, write: x.write ?? writes(x.pub) });   // a code says itself what it lets a device do
      return [
        ...(share.doors || []).filter(open).map((d) => row(d, d.kind)),
        ...Object.entries((share.sponsors || {}).links || {}).filter(([, x]) => x.until && open(x)).map(([pub, x]) => row(x, 'member', pub.slice(0, 8))),
        ...(share.codes || []).filter(open).map((x) => row(x, 'device', x.name)),
        ...Object.values(share.assistant || {}).filter((x) => cap(x.pub)).map((x) => row(x, 'assistant')),
        ...(share.fileLinks || []).map((x) => ({ id: x.id, kind: 'file', name: x.name, until: null, write: false, ...(x.ended ? { ending: true } : {}) })),
      ];
    },
    /**
     * end one of openLinks(). A link that lets people in is closed as one whose week is over is (closeDoors): whoever came in stays, and the key changes, so every other link that lets people in stops too. A file's
     * link is ended by emptying the box its copy is in. -> { ended, waiting }: `waiting` when the server did not answer; it is asked again at each pass.
     */
    async endLink(id) {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can end its links');
      if ((share.fileLinks || []).some((x) => x.id === id)) return endFileLinks((x) => x.id === id);
      mustWrite();
      await syncOnce(); recompute();   // whoever came in lately is known before the key moves
      const now = new Date().toISOString(), code = (share.codes || []).find((x) => x.pub === id);
      if (code) share.doors = [...(share.doors || []), { ...code, kind: 'device', asked: null }];
      if (!doorList().some((d) => d.pub === id)) return { ended: false, waiting: false };
      // one at a time with a pass that ends links by itself (endOver): two changes of key at once would trip over each other
      const work = async () => { const door = doorList().find((d) => d.pub === id); if (door) { door.until = now; await closeDoors(now); } }, locks = globalThis.navigator && globalThis.navigator.locks;
      if (locks) await locks.request(`foldbase-ended:${share.root}`, work); else await work();
      startSync(syncMs); await syncOnce(); changed();
      return { ended: true, waiting: false };
    },
    /** when the link `share()` last gave stops letting people in (an ISO date), or null */
    get shareEnds() { const now = new Date().toISOString(); const d = !guest && share && (share.doors || []).filter((x) => (x.kind === 'share' || x.kind === 'edit') && x.asked === null && x.until > now).sort((a, b) => (a.until < b.until ? 1 : -1))[0]; return d ? d.until : null; },   // the Sharing card's link may be either kind (shareSpace makes an 'edit' one)
    /** what this device has handed out, by capability id only — the account reads it to record who and when, so the
     *  pocket never holds a name. A capability that is gone from here has been revoked: the journal says so. */
    grants() {
      if (!share || guest) return [];
      const out = [];
      if (share.inviteEntry && !share.dated) out.push({ capId: share.inviteEntry, label: 'Share link', scope: ['*'], purpose: 'share link', via: 'link' });
      if (share.own && share.own.entry) out.push({ capId: share.own.entry, label: 'Own devices', scope: ['*'], purpose: 'own devices', via: 'link' });
      if (share.mirrorEntry) out.push({ capId: share.mirrorEntry, label: 'View-only link', scope: ['*'], purpose: 'view-only', via: 'link' });
      for (const d of share.doors || []) out.push({ capId: d.entry, label: d.kind === 'mirror' ? 'View-only link' : d.kind === 'edit' ? 'Editing link' : 'Share link', scope: ['*'], purpose: d.kind === 'mirror' ? 'view-only' : 'share link', via: 'link' });
      for (const x of Object.values(share.scoped || {})) if (x && x.entryId) out.push({ capId: x.entryId, label: (x.dbs && x.dbs.length ? x.dbs.join(', ') : 'Chosen databases'), scope: (x.dbs || []).map((id) => 'ws:' + id), purpose: (x.dbs || []).join(', '), via: 'link' });
      return out;
    },
    /** the grants in force in this space, as the last check of the log found them: each { subject, writer, scope, rights, from, until, grantedBy, sig }. A capability that nothing authorized, or that was taken back, is not here. Read only: no secret in it. (keys/con-figure/grants-of.mjs reads it.) */
    capabilities() { return capsNow.map((c) => ({ subject: c.subject, writer: c.writer, scope: [...(c.scope || [])], rights: [...(c.rights || [])], from: c.from ?? null, until: c.until ?? null, grantedBy: c.grantedBy, sig: c.sig })); },
    /** this device's box key: what another device seals a short secret to (a service password, on its way to a helper), so it never sits in the log in the clear */
    /** 32 bytes kept inside this space's encrypted store, for sealing what the page keeps beside it (accounts.js): readable only once unlocked */
    async vaultKey() { let k = await store.getSecret('vault-key'); if (!k) { k = globalThis.crypto.getRandomValues(new Uint8Array(32)); await store.putSecret('vault-key', k); } return new Uint8Array(k); },
    /** what this device keeps about its AI helpers: 'ai-audit' (how far the audit goes, hyphae/ai-journal.mjs) and 'ai-leases' (connect/keeper.mjs). Sealed with the store, never in the log */
    async aiRecord(name) { const v = await store.getSecret(aiName(name)); return v && v.length ? td.decode(v) : ''; },
    async keepAiRecord(name, text) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); await store.putSecret(aiName(name), te.encode(String(text))); },
    /** what this device keeps to publish this space's website (site-publish.mjs): the site's signing key and the tokens for the person's own hosts. One of this device's secrets, as `relay-keys` is: never in the log, a link or a file. */
    /** this device's own connections to Airtable, by base id: { token, user, email, level, checkedAt, ... }. Sealed with the store as this device's secrets are: never in the log, a link or a file, never sent to another device */
    async airtableAccounts() { const v = await store.getSecret('airtable-accounts'); try { return v && v.length ? JSON.parse(td.decode(v)) : {}; } catch (e) { return {}; } },
    async keepAirtableAccount(base, account) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); const all = await space.airtableAccounts(); if (account) all[base] = account; else delete all[base]; await store.putSecret('airtable-accounts', te.encode(JSON.stringify(all))); },
    async hostingSecret() { const v = await store.getSecret('site-hosting'); return v && v.length ? td.decode(v) : ''; },
    async keepHostingSecret(text) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); await store.putSecret('site-hosting', te.encode(String(text))); },
    /**
     * Put a password on this space where it has none, on this device: both of its stores (the log first, so that a stop between the two still opens
     * with the password, and calling this again with the same one finishes it; a different one is refused). Nothing leaves the device and the space
     * is the same space: its entries, its device key and its files are sealed again, not changed (browser-store.mjs addPassphrase).
     * Resolves { finished }: false means the password holds but removing the old copies stopped, and the next open removes them.
     */
    async addPassword(password) {
      if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys');
      if (typeof password !== 'string' || !password) throw new core.PharosError('NEEDS_PASSPHRASE', 'a password is needed');
      if (store.report().keymode === 'passphrase' && password !== passphrase) throw new core.PharosError('WRONG_PASSPHRASE', 'that is not the password this space already has');
      let finished = true;
      for (const s of [store, blobStore]) if (s.report().keymode === 'device') finished = (await s.addPassphrase(password)).finished && finished;
      passphrase = password; status();
      return { finished };
    },
    /** called once if another tab gives this space a password: this tab holds the old key, writes nothing more, and should open the space again */
    onLocked(cb) { let told = false; const once = () => { if (!told) { told = true; cb(); } }; const offs = [store.onRekeyed(once), blobStore.onRekeyed(once)]; return () => offs.forEach((off) => off()); },
    get boxPublic() { return boxPub; },
    /** this device's word that model requests to it may be sealed to `box` (infer.mjs): what a serving node publishes */
    inferCard(box) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); const c = { pub: dev.pub, box }; return { ...c, sig: I.signBytes(dev.priv, inferMsg(h.name, c)) }; },
    /** what this device seals the jobs it holds with, on its own disk (work-keep.mjs): made from its own key, so it stays the same when the space's is changed */
    jobKey() { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); return hex(core.sha256(te.encode(`eodb-work-disk/1|${dev.priv}`))); },
    /**
     * what the person's devices pass work to each other with (work-net.mjs): a box of its own on each relay this space uses, under a key made from the space's key, so its messages never meet the log and are removed once read;
     * and this device's signature on one. null with no relay. Asked for again now and then, since the key may have been changed.
     */
    async workLane() {
      if (dead || !share || torOnly) return null;
      const key = hex(core.sha256(te.encode(`eodb-work-box/1|${await spaceKeyHexOf()}`))), seat = I.keyFromSeed(hex(core.sha256(te.encode(`eodb-work-keeper/1|${key}`)))), said = (text) => te.encode(`eodb-work/1|${h.name}|${text}`);
      const bases = [...new Set(space.routeList().map((r) => (r.uri.startsWith('relay:') ? boxedBase(r.uri) : null)).filter(Boolean))];
      return { key, bases, watch: (base, onNotice) => (watchable(`relay:${base}`) ? watchRelay(base, { spaceKey: key, onNotice }) : null), carriers: bases.map((b) => N.httpCarrier(b, { spaceKey: key, ownerKey: () => relayKeys[BX.relayOrigin(b)], keeper: async () => BX.claimFor(seat.priv, seat.pub, await BX.boxOf(await BX.passFor(key, b))) })),
        sign: (text) => I.signBytes(dev.priv, said(text)), verify: (pub, text, sig) => HEX(64)(pub) && HEX(128)(sig) && I.verifyBytes(pub, said(text), sig) };
    },
    /** whether a card was signed by the device key it names, that key is `device`'s (a writer name without its tab), and it still holds a grant here */
    inferCardFrom(c, device) {
      if (!(c && HEX(64)(c.pub) && typeof c.box === 'string' && HEX(128)(c.sig) && c.pub.startsWith(String(device).replace(/^guest\./, '')) && capsNow.some((g) => g.subject === c.pub))) return false;   // regex-ok: writer name format
      const k = `${c.sig}${c.pub}${c.box}`;
      if (!inferSigs.has(k)) inferSigs.set(k, I.verifyBytes(c.pub, inferMsg(h.name, c), c.sig));
      return inferSigs.get(k);
    },
    /** a device this person has reason to send their words to: this one, the maker's own (the account granted it as itself), one the maker said is theirs, or one whose code was compared here */
    trustsDevice(pub) {
      const account = root ? root.pub : share.root;
      return pub === dev.pub || capsNow.some((g) => g.subject === pub && g.grantedBy === account && !String(g.writer).startsWith('guest.')) || nodeMarks().mine.has(pub) || !!verifiedMembers[pub];
    },
    /**
     * whose word decides what leaves this space for the public or for outside people: the website (publish-site.mjs), a document's link (doc-link.mjs), a portal (portal.mjs).
     * Every member can write every kind of entry, and a writer's name proves nothing, so it is the key that signed: the key of the device that made the space, or of a device
     * that one has marked as the owner's (markMine). `owns(e)`: an entry of view() that one of those wrote and signed. `wrote(e)`: the same, or one this very device wrote.
     * `here`: this device is one of them. The answer is of the log as it is now: ask again for each fold.
     */
    owner() {
      const { keys, signed } = ownerState(), here = keys.has(dev.pub);
      const owns = (e) => {
        const by = String(e.writer), ks = signed.get(e.id);
        if (ks) return ks.some((k) => by.startsWith(keys.get(k)));
        return here && mineIds.has(e.id) && !sigOf.has(e.id) && by.startsWith(keys.get(dev.pub));   // written here a moment ago, not signed yet
      };
      return { here, owns, wrote: (e) => owns(e) || (mineIds.has(e.id) && String(e.writer).startsWith(MINE)) };
    },
    /** may this device delete for good, and delete what others added: it made the Foldbase, or the one that did named it as the owner's */
    ownerHere() { return !mirror && (!guest || !!askSecret()); },
    /** may this device delete (into the bin, for everyone) the entry `id` */
    canDelete(id) { if (mirror) return false; if (space.ownerHere()) return true; const e = graphOf().get(id); return !!e && OD.deviceName(e.by) === OD.deviceName(writer); },
    /** a row belongs to whoever wrote it: whose one is, what others suggest for it, and the answers (whose.mjs says what each does) */
    rowOwner: (tb, rid) => theirRows.rowOwner(tb, rid),
    rowsOfAnother: (eid) => theirRows.rowsOfAnother(graphOf().get(eid)),
    writerDevice: (by) => (String(by).startsWith('guest.') ? String(by).split('.')[1] : ''),
    suggestions: () => theirRows.suggestions(),
    hiddenByOwner: () => theirRows.hiddenByOwner(),
    answerSuggestion: (id, use) => theirRows.answer(id, use),
    /** out of one's own view, on every device of one's own. Others still see it */
    hide(id, on = true) { return mirror ? space.removeHere(id, on) : OD.sayHidden(space, id, on); },
    /** out of sight on this device only: nothing is written to the log */
    async removeHere(id, on = true) { if (on) removedHere.add(id); else removedHere.delete(id); goneRev++; changed(); await store.putSecret('removed-here', te.encode(JSON.stringify([...removedHere]))); },
    /** what is left out of this screen: { hidden, here, all } (sets of entry ids) */
    outOfView() {
      const v = space.view(), at = `${logStamp()}:${v.length}:${goneRev}`; if (goneKept.at === at && goneKept.v) return goneKept.v;
      let me = null;
      const mine = (e) => {
        if (mineIds.has(e.id) && inMyName(e.writer)) return true;
        if (!space.ownerHere()) return false;
        me ||= new Set([...makerKeys(), ...nodeMarks().mine]);
        return space.authors(e).some((k) => me.has(k));
      };
      const hidden = OD.hiddenBy(v, mine), all = OD.outOfSight(v, new Set([...hidden, ...removedHere, ...asking.pending()]));
      goneKept = { at, v: { hidden, here: new Set(removedHere), all } }; return goneKept.v;
    },
    /** the entries of a view this screen shows */
    shown(v = space.view()) { const { all } = space.outOfView(); return all.size ? v.filter((e) => !all.has(e.id)) : v; },
    /** the keys that wrote an entry (of view() or raw()) and signed it themselves, under their own name (writers.mjs): usually one, none for an entry nobody has vouched for. Whatever decides who is trusted asks this. A withdrawal does not change the answer. */
    authors(e) {
      const raw = graphOf().get(e && e.id); if (!raw) return [];
      const keys = signedBy().get(raw.id);
      if (!keys) return mineIds.has(raw.id) && !sigOf.has(raw.id) && W.nameOf(dev.pub, raw.by) ? [dev.pub] : [];   // written here a moment ago, not signed yet
      return W.authorsOf(raw, keys, capsNow, okSet.has(raw.id));
    },
    async sealFor(boxHex, text) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); if (!PQ.isWrapKey(boxHex)) throw new core.PharosError('BAD_BOX', 'that is not a device key'); return wrapKey(boxHex, hex(new TextEncoder().encode(String(text))), sealAad(boxHex)); },
    async openSealed(w) { if (dead) throw new core.PharosError('DEAD', 'this device destroyed its keys'); if (!boxSecret) throw new core.PharosError('NO_BOX', 'this device cannot open sealed messages'); return new TextDecoder().decode(unhex(await openWrap(w, sealAad(boxPub)))); },
    /** `text` sealed to this device and to each of the owner's devices that has published a box key, as { [device key]: wrap }: for what goes in the log and is not for every member to read (a document link's keys, doc-link.mjs) */
    async sealForOwners(text) { return OwnList.sealSaid({ k: 'text', at: 0, v: String(text) }, ownerBoxes(), space.rootPub); },
    /** what sealForOwners sealed to this device, or null: nothing was, or it does not open here */
    async openForMe(wraps) {
      try {
        if (OwnList.isSaid(wraps)) { const said = await OwnList.openSaid(wraps, boxSecret, space.rootPub); if (!said || said.k !== 'text') return null; sealedTo.set(wraps.box, new Set(said.for)); return said.v; }
        const w = wraps && wraps[dev.pub]; return w ? await space.openSealed(w) : null;   // from before: one wrap for each device, by its key
      } catch (e) { return null; }
    },
    /** the devices that can open what sealForOwners sealed: for one of them to ask. [] where this device cannot open it */
    async sealReaders(wraps) { if (!OwnList.isSaid(wraps)) return Object.keys(wraps || {}); await space.openForMe(wraps); return [...(sealedTo.get(wraps.box) || [])]; },
    /** the devices that what is sealed for the owner now would be made for */
    ownerReaders() { return Object.entries(ownerBoxes()).filter(([, box]) => PQ.isWrapKey(box)).map(([pub]) => pub); },
    /** the person's own devices, this one included, as the sealed list has them; [] on a device that is not on it */
    ownNodes() { const m = nodeMarks(), makers = [...makerKeys()], on = !guest || m.own.has(dev.pub) || m.mine.has(dev.pub); return on ? [...new Set([...makers, dev.pub, ...m.own, ...m.mine])] : []; },
    /** this device's keys in this space, for the person's own other devices to be the same one here (openSpace `adopt`). It is everything this device is here: it goes in the sealed list and nowhere else */
    async exportIdentity() { const secrets = {}; await saveShare(); for (const k of IDENTITY) { const v = await store.getSecret(k); if (v && v.length) secrets[k] = bytesB64u(k === 'share' ? te.encode(JSON.stringify({ ...share, logName })) : v); } return { v: 1, secrets }; },
    /** a small thing this device keeps for itself, sealed in its own store like its keys: never in the log, never sent (connect.mjs's list of links) */
    async heldNote(name) { try { const v = await store.getSecret(`note:${name}`); return v && v.length ? JSON.parse(td.decode(v)) : null; } catch (e) { return null; } },
    async holdNote(name, value) { await store.putSecret(`note:${name}`, te.encode(JSON.stringify(value))); },
    /** what the person's devices put by for each other (own-list.mjs): Map name -> value */
    ownRead() { return new Map([...ownVals].filter(([k, x]) => k !== 'nodes' && x.v !== null).map(([k, x]) => [k, x.v])); },
    /** put a thing by for the person's other devices, or take it away (null). A device that joined may only while nobody else is in: that it writes one says it is the person's */
    async ownSay(k, v) {
      mustWrite(); if (typeof k !== 'string' || !k || k === 'nodes') throw new core.PharosError('BAD_NAME', 'that is not a name for a thing put by');
      if (guest && !space.ownNodes().length) throw new core.PharosError('NOT_OWN', 'only one of your own devices can do that');
      if (guest && space.ownDevices().others.length) throw new core.PharosError('OTHERS', 'other people are in this Foldbase: do that on the device that made it');
      await saySealed(k, v === undefined ? null : v); signNow(); changed();
    },
    /** the lock ids this device can open, from the `lock=` cards in the log: Map<lockId hex, CryptoKey>, for reading a locked object off a route. Rebuilt when asked (lock cards are rare). */
    async lockRing() {
      const cards = core.entries(h).filter((e) => e.kind === 'lock' && plain(e.body)).map((e) => e.body);
      return Reseal.lockRing(cards, { unwrap: Reseal.deviceWrap(space).unwrap });
    },
    /** open a locked object off a route by its card's name: fetch the bytes at `cardName` from the routes that hold them (a plain name falls back when it is not sealed), and open the lock this device holds. null if it is not there or will not open. */
    async readLocked(cardName, { aad = 'eodb-file/1' } = {}) {
      const ring = await space.lockRing();
      if (!ring.size) return null;
      const keys = [...ring].map(([lock, key]) => Reseal.lockHandle(key, lock));
      const rs = await routes();
      for (const r of rs) {
        if (!r.raw || typeof r.raw.get !== 'function') continue;
        let bytes; try { bytes = await r.raw.get(cardName); } catch (e) { continue; }
        if (!bytes || bytes.length < E.OVERHEAD) continue;
        const plain = await E.open(bytes, { ring: keys, aad, name: cardName });
        if (plain) return plain;
      }
      return null;
    },
    /** withdraw this device: stop syncing and serving, keep the secrets. An ant that feels sick leaves the nest area but stays alive: reversible by resume, or by a restart (withdrawal is in memory only; a sickness that persists re-withdraws). */
    withdrawSelf(reason) {
      if (dead) return { ok: false, why: 'dead' };
      withdrawn = { reason: String(reason || 'withdrawn'), at: Date.now() };
      return { ok: true, ...withdrawn };
    },
    /** come back: clear a withdrawal, if the keys to do it with are still here. A death cannot be undone. */
    resumeSelf() {
      if (dead) return { ok: false, why: 'dead' };
      const was = !!withdrawn; withdrawn = null;
      return { ok: true, resumed: was };
    },
    /** kill this device: withdraw, then destroy its keys so it can never speak as itself again. Irreversible. A new device joins fresh; the log it holds is untouched. */
    async killSelf(reason, { withRoot = false } = {}) {
      withdrawn = { reason: String(reason || 'killed'), at: Date.now() };
      // every secret this device holds is overwritten, and only one it holds: the X-Wing box secret too (a kill that left it let a restart open what was sealed to the dead device).
      // A seed becomes 32 random bytes (a restart reads a stranger); a box slot becomes empty, which a restart reads as no key, so it makes one of its own instead of failing on a decoy.
      // Typed gap: overwriting is not erasing on every backend. IndexedDB keeps the old record in its log until it compacts it, and a disk may keep old blocks.
      const shred = async (label, { seed = false } = {}) => { try { if (await store.getSecret(label)) await store.putSecret(label, seed ? globalThis.crypto.getRandomValues(new Uint8Array(32)) : new Uint8Array(0)); } catch (e) { /* best effort: the in-memory death below still holds */ } };
      await shred('device-seed', { seed: true }); await shred('box-private'); await shred('box-public'); await shred('box-xw1'); await shred('site-hosting');
      if (withRoot && !guest) await shred('root-seed', { seed: true });
      dead = { reason: String(reason || 'killed'), at: Date.now(), withRoot: !!(withRoot && !guest) };
      // and in memory: the keys this process still holds stop working, so no act signs as this device again, whatever path it takes (a dead founder used to rotate the
      // key, report success and fork itself onto a key nobody followed). The public halves stay: the device is still named by them.
      const gone = () => { throw new core.PharosError('DEAD', 'this device destroyed its keys: it can look but not change anything, and never again as itself'); };
      for (const k of [dev, root]) if (k) Object.defineProperty(k, 'priv', { get: gone, configurable: false });
      boxSecret = null;
      return { ok: true, ...dead };
    },
    /** say that a linked mirror is an always-on server, or stop saying it. It is the founder's word: a mirror can write nothing, this included. */
    markAlwaysOn(pub, on) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can mark a mirror');
      if (!space.devices().some((d) => d.pub === pub && d.mirror)) throw new core.PharosError('NOT_A_MIRROR', 'that device is not a linked mirror');
      return putMark('alwaysOn', pub, on);
    },
    /** the relays this space syncs through: address, how the last try went and when */
    relays() {
      return space.routeList().filter((r) => relayBase(r.uri) && !String(r.error || '').startsWith('refused:')).flatMap((r) => {
        let u; try { u = new URL(relayBase(r.uri)); } catch (e) { return []; }
        const last = routeHealth.get(r.uri);
        return [{ uri: r.uri, host: u.host, ok: r.ok, at: (last && last.at) || null }];
      });
    },
    /** the devices that hold a grant here, other than this one: { id, pub, mirror, ready (can receive a new key), name, device, alwaysOn } */
    /** every device that has published a key to be written to with, and is part of this network (any member may ask): { pub, id, box, name, admin, self }. Whoever made the network is in it too. */
    members() {
      const names = new Map(space.people().map((p) => [p.id, p])), { admin } = deviceMarks(), { mine } = nodeMarks(), out = new Map(), madeHere = new Set();
      // WHOSE A KEY IS comes from the account's grants, never from the name its entry was written under. A box-key entry is let in on the signature inside its body
      // alone (admission), and that does not cover the name: anyone who reaches the space chooses it. The account grants a name that is no guest's only to the
      // device that made the network, so that grant is what makes a device the maker's without being named.
      const account = root ? root.pub : share.root;
      const makers = (pub) => capsNow.some((c) => c.subject === pub && c.grantedBy === account && !String(c.writer).startsWith('guest.'));
      for (const e of core.entries(h)) {
        if (e.kind !== 'box-key' || !boxKeyValid(h.name, e.body)) continue; const pub = e.body.device;
        if (!(pub === dev.pub || capsNow.some((c) => c.subject === pub))) continue;   // a key counts only for a device that belongs
        if (makers(pub)) madeHere.add(pub);
        const id = pub.slice(0, 8), m = { pub, id, box: e.body.box, name: (names.get(id) || {}).name || (names.get(id) || {}).device || '', admin: admin.get(pub) === true, self: pub === dev.pub };
        const changed = !!verifiedMembers[pub] && !stillVerified(verifiedMembers[pub], m);
        // MINE: the maker, or a device the maker named after its code was compared (markMine). A device whose key changed since is not named again until it is compared again.
        out.set(pub, { ...m, verified: pub === dev.pub || stillVerified(verifiedMembers[pub], m), changed, mine: madeHere.has(pub) || (mine.has(pub) && !changed) });
      }
      return [...out.values()];
    },
    /** put an invitation to ANOTHER space (a conversation, an administrator's read access) in this one's log, sealed to one device's key: everyone here can see that it exists and for which device, only that device can read it */
    /** make this space a conversation: a new space, before it is shared, that closes itself once `expect` devices are in. The page makes a space for the conversation and then says so here. */
    async beDm(expect = 1) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made a space can make it a conversation');
      if (share || dmState) throw new core.PharosError('DM_TOO_LATE', 'a space becomes a conversation before it is shared, and only once');
      dmState = { expect: Math.max(1, Number(expect) || 1), closed: false }; await store.putSecret('dm', te.encode(JSON.stringify(dmState))); await store.flush(); return { ...dmState };   // flushed: the page may swap this engine for another on the same store straight after
    },
    /** the places a link to this space carries (none until it is shared): what a conversation made from here is shared through */
    shareRoutes() { return share ? share.routes.filter((r) => !isHand(r)) : []; },
    /**
     * this device's key in this space signs one of a few fixed statements about itself, and nothing else (hyphae/account.mjs, hyphae/pair.mjs): that it is bound to a device of an
     * account; that it is paired with another node of the same account; that it asks for a node it is paired over to be removed; that it agrees to join an account; and an
     * account record it writes as a device of that account; and a fresh key for a line to its person's own computer (home-line.mjs). Each statement's tag, line count and shape are checked, and this key must stand where the statement says the signer
     * does, so no caller can have the key vouch for anything the space or the log would read.
     */
    signStatement(text) {
      const lines = String(text).split('\n'), id = (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x), sig = (x) => typeof x === 'string' && /^[0-9a-f]{128}$/.test(x);   // regex-ok: a key's, an id's and a signature's hex format
      const ids = (from) => lines.slice(from).every(id), n = lines.length;
      const prevs = (x) => x === '' || x.split(',').every(id);
      const OK = {
        'hyphae-account-bind/1': () => n === 4 && ids(1) && lines[3] === dev.pub,
        'hyphae-pair/1': () => n === 3 && ids(1) && (lines[1] === dev.pub || lines[2] === dev.pub),
        'hyphae-ask/1': () => n === 3 && ids(1) && lines[1] === dev.pub,
        'hyphae-account-join/1': () => n === 4 && ids(1) && lines[2] === dev.pub,
        'foldbase-home/1': () => n === 6 && /^[0-9a-f]{32}$/.test(lines[1]) && ['phone', 'home'].includes(lines[2]) && id(lines[3]) && id(lines[4]) && lines[3] !== lines[4] && lines[5] === dev.pub,   // regex-ok: a tag is 32 hex. home-line.mjs: both fresh keys of a line between two of the person's own devices
        'hyphae-lock/1': () => n === 4 && /^[0-9a-f]{32}$/.test(lines[1]) && /^\d+$/.test(lines[2]) && Number.isSafeInteger(Number(lines[2])) && Number(lines[2]) >= 1 && lines[3] === dev.pub,   // regex-ok: a lock id is 32 hex (2*EPOCH_LEN), a generation counts up from 1
        'foldbase-ipfs/1': () => n === 3 && ids(1) && lines[2] === dev.pub,   // where this device's IPFS program is (ipfs-circle.mjs): the hash of what is said, this key
        'hyphae-wire/1': () => n === 4 && ids(1) && lines[3] === dev.pub,   // what this device says of itself in its person's own network: the account, what is said, this key (hyphae/wire.mjs)
        'hyphae-splice/1': () => n === 7 && id(lines[1]) && id(lines[3]) && id(lines[4]) && id(lines[6]) && lines[1] !== lines[4] && !guest && ((lines[3] === dev.pub && roots[lines[1]] && lines[2] === logName) || (lines[6] === dev.pub && roots[lines[4]] && lines[5] === logName)),   // the founder's key, for its own pocket's side only (hyphae/splice.mjs)
        'hyphae-splice-keys/1': () => n === 9 && !guest && id(lines[1]) && !!roots[lines[1]] && lines[2] === logName && lines[3] === dev.pub && [4, 5, 6, 7].every((i) => id(lines[i])) && /^[0-9a-f]{32}$/.test(lines[8]) && lines[4] !== lines[1],   // the founder's key, giving one device of another pocket a way to read its own (splice-keys.mjs). regex-ok: a key id's hex format
        // op, account, citations, node, signer, label, proof, keptThrough
        'hyphae-account/1': () => n === 9 && ['found', 'add', 'revoke', 'bind'].includes(lines[1]) && (lines[2] === '' || id(lines[2])) && prevs(lines[3]) && id(lines[4]) && lines[5] === dev.pub
          && lines[6].length <= 400 && (lines[7] === '' || sig(lines[7])) && /^[0-9]{0,15}$/.test(lines[8]),   // regex-ok: a number's format
      };
      if (!OK[lines[0]] || !OK[lines[0]]()) throw new core.PharosError('NOT_A_STATEMENT', 'this key signs only a statement about itself and an account: a binding, a pair, an ask, an agreement to join, its own account record, a lock it made, or its place in its person\u2019s own network');
      return I.signBytes(dev.priv, te.encode(text));
    },
    /** the short code of a device in this network, to read aloud to the person it belongs to (or to compare with the one they read) */
    async memberCode(pub) { const m = space.members().find((x) => x.pub === pub); if (!m) throw new core.PharosError('NO_SUCH_MEMBER', 'that device has not published a key'); return deviceCode(m); },
    /** this device's own code: the one to read to someone who is checking it */
    async myCode() { const m = space.members().find((x) => x.self); if (!m) throw new core.PharosError('NO_KEY_YET', 'this device has not published its key yet: sync once'); return deviceCode(m); },
    /** say that the code a person read out is this device's: kept, so that a conversation may be sealed to it. false if it is not the code of the key now published, and nothing is kept. */
    async verifyMember(pub, typed) {
      const m = space.members().find((x) => x.pub === pub); if (!m || m.self) return false;
      if (!sameCode(typed, await deviceCode(m))) return false;
      verifiedMembers = { ...verifiedMembers, [pub]: m.box }; await store.putSecret('verified-members', te.encode(JSON.stringify(verifiedMembers))); return true;
    },
    async sealInvite(toPub, link, purpose = 'dm', { allowUnverified = false } = {}) {
      mustWrite(); const m = space.members().find((x) => x.pub === toPub);
      if (!m) throw new core.PharosError('NO_SUCH_MEMBER', 'that device has not published a key it can be invited with');
      if (purpose === 'dm' && !m.verified && !allowUnverified) throw Object.assign(new core.PharosError('UNVERIFIED', m.changed ? 'that device now has a different key from the one that was checked: compare its code again' : 'compare that device\u2019s code with the person before a conversation is sealed to it'), { pubs: [toPub] });
      if (!/^[a-z-]{1,24}$/.test(String(purpose))) throw new core.PharosError('BAD_PURPOSE', 'what the invitation is for is a short lowercase word');   // regex-ok: a label
      const id = globalThis.crypto.randomUUID(), sealed = await space.sealFor(m.box, inviteText({ by: writer, id, to: toPub, purpose, link }));
      await space.append('sinv+', { id, to: toPub, purpose, sealed }); return { id, to: toPub };
    },
    /** the invitations addressed to this device that it can open: [{ id, purpose, link, by, at }] */
    async invitesForMe() {
      const out = [];
      for (const e of core.entries(h)) {
        if (e.kind !== 'sealed-invite' || !e.body || e.body.to !== dev.pub || !e.body.sealed || refused.has(e.id)) continue;
        let text; try { text = await space.openSealed(e.body.sealed); } catch (err) { continue; /* sealed to an older key of this device: cannot be opened */ }
        const link = inviteLink(text, e); if (link !== null) out.push({ id: e.body.id, purpose: e.body.purpose, link, by: e.by, at: e.at });   // a copy, or a bare link: not listed
      }
      return out;
    },
    /** the maker says a device is theirs (the same person's), or no longer. Only a device whose code was compared can be named, and a device whose key has changed since is named again only
     *  after it is compared again. What it buys is narrow: such a device may approve the helpers that hold the person's mail accounts, and is given the mail key to read it (pim-trust.mjs, pim-seal.mjs). A mirror of yours may be named to read your mail; it cannot approve anything. */
    markMine(pub, on = true) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the network can say that a device is yours');
      const m = space.members().find((x) => x.pub === pub);
      if (!m || m.self) throw new core.PharosError('NO_SUCH_MEMBER', 'that device has not published a key, or it is this one');
      if (on && (!m.verified || m.changed)) throw Object.assign(new core.PharosError('UNVERIFIED', m.changed ? 'that device now has a different key from the one that was checked: compare its code again' : 'compare that device\u2019s code with the one it shows before you say it is yours'), { gap: 'unverified' });
      return putMark('mine', pub, on);
    },
    /**
     * which devices here are the person's own, for sharing by itself (own-share.mjs), never from a name, a link's word or what a device says of itself: on the device that made the space, those that came in by
     * an invitation it made for the person's own (the standing way in, a one-device code) and those on the sealed list; on another device, the maker's and those on the list. The last two say something only
     * where this side already knows the Foldbase is the person's, which is the caller's to establish on a device that joined (`maker` false). `others`: every other device that holds a grant here.
     */
    ownDevices() {
      const out = { maker: !guest, own: [], others: [] };
      if (!share) return out;
      const now = new Date().toISOString(), doors = guest ? new Set() : ownDoors(), marks = nodeMarks(), makers = makerKeys(), kept = new Set([...(guest ? [] : share.ownDevs || []), ...marks.own, ...marks.mine]), seen = new Set([dev.pub]);
      for (const c of capsNow) {
        const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(String(c.writer)); if (!m || seen.has(c.subject) || !String(c.subject).startsWith(m[1]) || (c.until && c.until < now)) continue;   // regex-ok: writer format
        seen.add(c.subject);
        ((guest && makers.has(c.subject)) || kept.has(c.subject) || capsNow.some((x) => x.subject === c.subject && doors.has(x.grantedBy)) ? out.own : out.others).push(c.subject);
      }
      return out;
    },
    /** does the sealed list, which only the person's devices open, name this device? The one that made the Foldbase keeps it */
    onOwnList() { if (!guest) return true; const m = nodeMarks(); return m.listed && (m.own.has(dev.pub) || m.mine.has(dev.pub)); },
    /** was this entry signed by one of these devices, under that device's own name? A writer's name alone proves nothing */
    signedByOne(entryId, pubs) {
      const all = core.entries(h), e = all.find((x) => x.id === entryId); if (!e) return false;
      const who = String(e.by).split('.'), id = who[0] === 'guest' ? who[1] : who[0];
      return all.some((s) => s.kind === 'signature' && s.body && Array.isArray(s.body.ids) && s.body.ids.includes(entryId) && pubs.includes(s.body.key) && String(s.body.key).startsWith(id)
        && I.verifyBytes(s.body.key, enc8.encode(`pharos-sig/1\n${h.name}\n${[...s.body.ids].sort().join('\n')}`), s.body.sig));
    },
    /** the founder grants a member a scoped, time-bounded lease: read (and optionally write and grant) on an area, until a date. The Steward primitive: a device that may lock an area and hand on narrower rights inside it, and nothing else. Only a device whose code was compared: the lease names a key that was checked. A lease never widens: the member's other grants are untouched, and what the lease stops covering stays open under them. Nothing here re-locks; the sweep does that when the lease ends. */
    async leaseTo(pub, { scope, rights = ['read'], until = null } = {}) {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can lease part of it');
      const m = space.members().find((x) => x.pub === pub);
      if (!m || m.self) throw new core.PharosError('NO_SUCH_MEMBER', 'that device has not published a key, or it is this one');
      if (!m.verified || m.changed) throw Object.assign(new core.PharosError('UNVERIFIED', m.changed ? 'that device now has a different key from the one that was checked: compare its code again' : 'compare that device\u2019s code with the one it shows before you lease to it'), { gap: 'unverified' });
      A.grantCap(h, root, { subject: pub, writer: `guest.${m.id}.*`, scope, rights: [...rights], until });
      signNow(); recompute(); await syncOnce(); changed();
      return { pub, scope, rights: [...rights], until };
    },
    /** the founder says a device is an administrator, or no longer: it is what oversight.mjs reads, and it shows in the list of devices */
    markAdmin(pub, on = true) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the network can name an administrator');
      return space.append('dev=', { device: pub, admin: !!on });
    },
    devices() {
      if (guest || !share) return [];
      const boxes = new Map(); for (const e of core.entries(h)) if (e.kind === 'box-key' && boxKeyValid(h.name, e.body)) boxes.set(e.body.device, e.body.box);
      const known = new Map(space.people().map((p) => [p.id, p])), out = new Map();
      const forAssistants = new Set(Object.values(share.assistant || {}).map((x) => x.pub));
      for (const c of A.verifyAccess(h, { roots }).caps) {
        const m = /^guest\.([0-9a-f]{8})\.\*$/.exec(c.writer); if (!m || !String(c.subject).startsWith(m[1])) continue;   // regex-ok: writer format
        const x = out.get(c.subject) || { id: m[1], pub: c.subject, mirror: true, box: boxes.get(c.subject) || null, ready: boxes.has(c.subject), name: (known.get(m[1]) || {}).name || (share.named || {})[c.grantedBy] || '', device: (known.get(m[1]) || {}).device || '' };
        if (!x.name) x.name = (share.named || {})[c.grantedBy] || '';   // a device that came in by a link holds two grants, the link's and the maker's lasting one, in either order: the name hangs on the link's
        if (forAssistants.has(c.grantedBy) || (share.assistants || []).includes(c.subject)) { x.assistant = true; x.device ||= 'AI assistant'; }
        if (c.rights.includes('write')) x.mirror = false; out.set(c.subject, x);
      }
      // the newest always-on mark the founder has not retracted; a device that can edit may write the entry, and it is not counted
      const { admin } = deviceMarks(), { alwaysOn: marked } = nodeMarks();
      return [...out.values()].map((x) => ({ ...x, alwaysOn: x.mirror && marked.has(x.pub), admin: admin.get(x.pub) === true }));
    },
    /** figure out what re-locking the excluded devices out takes, without writing anything: for each head whose readers would change, open it, re-lock it for the rest, and hold the new card and object for applyRelock. Reads the log as it is when called (before revokes for a removal, so the excluded still count as readers); writes nothing. */
    async planRelock({ except = [], cover = null } = {}) {
      const at = new Date().toISOString();
      const boxed = new Map();
      for (const e of core.entries(h)) if (e.kind === 'box-key' && boxKeyValid(h.name, e.body)) boxed.set(e.body.device, e.body.box);
      if (except.length && !except.some((p) => boxed.has(p))) return { plans: [], skipped: [] };
      const cards = core.entries(h).filter((e) => e.kind === 'lock' && plain(e.body)).map((e) => e.body);
      const may = Reseal.mayFrom(h, roots, core.entries);
      const bySpace = new Map();
      for (const c of cards) { if (!bySpace.has(c.space)) bySpace.set(c.space, []); bySpace.get(c.space).push(c); }
      let heads = [];
      for (const [sp, cs] of bySpace) heads.push(...Reseal.heads(cs, { space: sp, may }));
      const uw = Reseal.deviceWrap(space).unwrap;
      const live = (await routes()).filter((r) => !r.direct && r.raw && typeof r.raw.get === 'function');
      const plans = [], skipped = [];
      for (const head of heads) {
        const cands = [...boxed.keys()].map((pub) => ({ pub }));
        const full = Reseal.readersOf(h, cands, head.addr, { roots }).map((c) => c.pub);
        const out = full.filter((pub) => !except.includes(pub) || (cover && cover(pub, head.addr)));
        if (out.length === full.length) continue;
        if (!out.length) { skipped.push({ name: head.name, why: 'no-readers' }); continue; }
        let object = null;
        for (const r of live) { try { const b = await r.raw.get(head.name); if (b && b.length >= E.OVERHEAD) { object = b; break; } } catch (e) { /* next route */ } }
        if (!object) { skipped.push({ name: head.name, why: 'gone-from-routes' }); continue; }
        let plain = null;
        try { plain = await Reseal.openLocked(object, head, { unwrap: uw, aad: 'eodb-file/1', name: head.name }); } catch (e) { /* unopenable here */ }
        if (!plain) { skipped.push({ name: head.name, why: 'cannot-open' }); continue; }
        const name = `${head.name}#g${head.gen + 1}`;
        let made = null;
        try {
          made = await Reseal.lockObject(plain, {
            space: head.space, addr: head.addr, name, from: head.name, aad: 'eodb-file/1',
            readers: out.map((pub) => Reseal.deviceWrap(space).to(boxed.get(pub))),
            prev: head, sign: { pub: dev.pub, statement: async (t) => space.signStatement(t) }, at,
          });
        } catch (e) { skipped.push({ name: head.name, why: 'lock-failed' }); continue; }
        plans.push({ head, plain, readers: out, name, card: made.card, object: made.object });
      }
      return { plans, skipped };
    },
    /** write the plans: put each new object on the routes, then append its card. Putting first means a card never names an object nobody holds. MUST run with the routes of the key the readers will read under (after a rekey, not before: a relay opens a new box for a new key, and objects put beforehand land in the old one where the new readers never look). */
    /** take a turn at a job that must run on one device only (once.mjs). Claimed on the relay every device of the space shares. */
    async once({ id, slot, leaseMs }) {
      if (!share || !share.key) return { ok: false, why: 'not a shared space' };
      const place = (await routes()).filter((r) => r.uri.startsWith('relay:') && r.raw && typeof r.raw.putNew === 'function').sort((x, y) => (x.uri < y.uri ? -1 : 1))[0];
      if (!place) return { ok: false, why: 'no relay to claim on' };
      return claimOnce({ store: place.raw, key: share.key, id, slot, holder: space.writer, leaseMs });
    },
    async applyRelock(plans) {
      const relocked = [], skipped = [];
      const live = (await routes()).filter((r) => !r.direct && r.raw && typeof r.raw.putNew === 'function');
      for (const p of plans || []) {
        let kept = 0;
        for (const r of live) { try { await r.raw.putNew(p.name, p.object); kept++; } catch (e) { /* a route that is down */ } }
        if (!kept) { skipped.push({ name: p.head.name, why: 'no-route-kept' }); continue; }
        Reseal.appendCard(space, p.card);
        relocked.push(p.name);
      }
      return { relocked, skipped };
    },
    /** lock again every locked object the named devices could open, for everyone who may still read it — planned and applied together. For a removal, plan before the revokes and apply after the rekey (see removeDevices); on its own (a narrowed scope, no key change) the two halves run back to back. */
    async relockWhere(o = {}) { const p = await space.planRelock(o); const a = await space.applyRelock(p.plans); return { relocked: a.relocked, skipped: [...p.skipped, ...a.skipped] }; },
    /** take devices away: everything written from now on is sealed under a new key that only the devices that stay receive, and every link and
     *  invitation made before stops working. Whoever stays keeps what they had: the same scope, rights and end date, and the people they let in. Whoever is here only through a device
     *  that goes, goes with it (goingWith). A device not yet able to receive a key is cut off too. What a removed device already holds, it keeps. */
    async removeDevices(pubs, { now = new Date().toISOString() } = {}) {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can remove devices');
      mustWrite();   // refused before anything is synced, wrapped or granted
      await syncOnce(); recompute();
      const done = await takeOut(pubs, now);
      startSync(syncMs); await syncOnce(); changed();
      return done;
    },
    /** the devices that taking `pub` out would take out with it: the ones that are here only through it. For the sentence a person reads before they say yes. */
    letInBy(pub) {
      if (guest || !share) return [];
      const list = space.devices(), dead = goingWith([pub], A.verifyAccess(h, { roots }).caps, list);
      return list.filter((d) => d.pub !== pub && dead.has(d.pub));
    },
    /** the other devices that came in by the link this one came in by, ended or not: one person may be several of them. Taking one out leaves these in. */
    sameLink(pub) {
      if (guest || !share) return [];
      const caps = core.entries(h).filter((e) => e.kind === 'capability' && plain(e.body) && Array.isArray(e.body.scope) && Array.isArray(e.body.rights) && capTrue(h.name, e.body)).map((e) => e.body);
      const links = new Set(caps.filter((c) => c.writer === 'guest.*').map((c) => c.subject)), by = new Set(caps.filter((c) => c.subject === pub && links.has(c.grantedBy)).map((c) => c.grantedBy));
      const others = new Set(caps.filter((c) => by.has(c.grantedBy) && c.writer !== 'guest.*').map((c) => c.subject));
      return space.devices().filter((d) => d.pub !== pub && others.has(d.pub));
    },
    /** the sweep: a lease that ended is not a suggestion. The maker's device also does the first half of this by itself at its next sync pass (endOver). Members whose every read grant has expired are taken out the way removals are (rekey, re-lock, revoke), a link whose end has passed is a new key even if nobody came in on it; members who stay but lost a scope keep what live grants still cover and lose the rest, head by head. Unlocked originals stay readable to members: the sweep closes what locks cover and says so, it does not pretend otherwise. Founder only; anyone else is answered with emptiness, never an error. */
    async sweepLeases(now = new Date().toISOString()) {
      if (guest || !share) return { swept: [], relocked: [], scopeRelocked: [] };
      await syncOnce(); recompute();
      const members = space.devices(), all = A.verifyAccess(h, { roots }).caps, ended = endedIn(all, now);
      const caps = all.filter((c) => c.subject && Array.isArray(c.rights) && c.rights.includes('read'));
      const live = (c) => !c.until || c.until >= now;
      const swept = ended.due ? members.filter((d) => ended.people.includes(d.pub)).map((d) => d.pub) : [];
      let removed = { removed: 0, kept: members.length, relocked: [], relockSkipped: 0 };
      if (ended.due) removed = await space.removeDevices(ended.people, { now });
      else if (doorsEnded(now).length) { await closeDoors(now); startSync(syncMs); await syncOnce(); changed(); }
      const gone = new Set(swept), scopeRelocked = [];
      const coversLive = (pub, addr) => caps.some((c) => c.subject === pub && live(c) && c.scope.some((q) => q === '*' || addr === q || (typeof addr === 'string' && typeof q === 'string' && addr.startsWith(`${q}/`))));
      for (const d of members) {
        if (d.pub === dev.pub || gone.has(d.pub)) continue;
        if (!caps.some((c) => c.subject === d.pub && !live(c))) continue;
        const r = await space.relockWhere({ except: [d.pub], cover: (pub, addr) => coversLive(pub, addr) });
        scopeRelocked.push(...r.relocked);
      }
      return { swept, removed: removed.removed, kept: removed.kept, relocked: removed.relocked || [], scopeRelocked };
    },
    /** rotate the epoch without removing anyone: everything from now on is sealed under a new key that every device receives. No grants change, nothing is revoked: this is hygiene,
     *  not surgery. A link made before carries the old key and no longer lets anyone new in. A device that may read and cannot be given the new key HOLDS the change (code HELD, `who`):
     *  `allowStranding` cuts it off instead, which is for a person who has been told. It does not protect copies already taken. */
    async rotateKeys({ allowStranding = false } = {}) {
      if (!share) throw new core.PharosError('NOT_SHARED', 'nothing to rotate: this space is not shared yet');
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can rotate the key');
      mustWrite();   // refused before anything is synced or wrapped
      await syncOnce(); recompute();
      const who = waitingDevices();
      if (who.length && !allowStranding) throw Object.assign(new core.PharosError('HELD', `the key was not changed: ${who.map((d) => d.name || d.pub.slice(0, 8)).join(', ')} cannot be given the new one yet. Open Foldbase there and let it sync, or remove it.`), { who });
      const list = space.devices(), keep = list.filter((d) => d.ready), unwrapped = list.filter((d) => !d.ready).map((d) => d.pub);
      await turnKey();
      startSync(syncMs); await syncOnce(); changed();
      return { rotated: true, kept: keep.length, unwrapped };
    },
    /** the change by itself (keys/sig-pattern/auto-rotate.mjs): made when due and nothing holds it. -> { rotated, due, held, who, nextAt } */
    async maybeRotate() {
      if (guest || dead || mirror || !share || share.removed) return { rotated: false, due: false, held: null, who: [] };
      if (!share.keyAt) { share.keyAt = Date.now(); await saveShare(); }   // a space from before this: its clock starts now
      let v = judged();
      if (!v.due || v.held) return { rotated: false, ...v };
      const work = async () => {
        const saved = await store.getSecret('share');
        if (saved && JSON.parse(td.decode(saved)).key !== share.key) return false;   // another window of this device has already changed it
        await syncOnce(); recompute();   // whoever came in lately is known before the key moves
        v = judged();
        if (!v.due || v.held) return false;
        await turnKey(); await syncOnce(); changed(); return true;
      };
      const locks = globalThis.navigator && globalThis.navigator.locks;
      const rotated = locks ? await locks.request(`foldbase-turn:${share.root}`, { ifAvailable: true }, (lock) => (lock ? work() : false)) : await work();
      return { rotated, ...v };
    },
    /** for the screen: what maybeRotate would say, and the saved ways back in that still have to be written again (rememberKept) */
    async rotationState() {
      if (!share) return null;
      const all = await savedBoxes(), refresh = share.refreshDue ? all.map(({ old, ...k }) => k) : all.filter((k) => k.due || k.old);
      if (guest) return all.length || share.copyOld ? { refresh: ownWay() ? refresh : [], waysBack: null, copyOld: !!share.copyOld || !ownWay() } : null;   // what it saved itself, it keeps up; the rest is the maker's
      return { keyAt: share.keyAt || null, ...judged(), refresh, waysBack: all.filter((k) => !k.due).length + (share.own && share.own.loose ? 1 : 0), copyOld: !!share.copyOld || all.some((k) => k.old === true) };
    },
    /** did this device come in by the person's own way in (a recovery key, a passkey, a saved copy), and does that way still let a device in? */
    get ownWay() { return ownWay(); },
    /** a way back in this device can write again after a change of key: the account box it was saved in (keylogin.mjs accountOf), kept in this device's sealed store */
    /* `google`: the name of the way in kept in the person's Google account (google-login.mjs); there is one. `place`: a route of this Foldbase that keeps a copy under a password (`lock` is recovery.mjs lockOf, not the password); one for each.
       `old`: writing it again did not work yet, so it is tried again and the person is told ('told': they have saved another copy since, so it is only tried again). `due`: a key's box that is not written yet, so rotationState names it until it is */
    async rememberKept({ seed, lock, label = '', role = '', google = '', place = '', at = '', old = false, due = false, again = false }) {
      if (again) await copySaved();   // the person saved it themself
      const all = (await savedBoxes()).filter((k) => (google ? !k.google : place ? k.place !== place : k.google || k.place || k.lock !== lock));
      await store.putSecret('kept-accounts', te.encode(JSON.stringify([...all, { seed, lock, label, role, ...(at ? { at } : {}), ...(google ? { google } : place ? { place } : { looked: Date.now() }), ...(old ? { old } : {}), ...(due ? { due } : {}) }])));
    },
    /** words typed and not yet saved (typed.js typedScratch): one sealed slot on this device, overwritten at each key, emptied after the save. Never the log */
    async typingKeep(v) { await store.putSecret('typing', te.encode(v == null ? '' : JSON.stringify(v))); },
    async typingLeft() { try { const v = await store.getSecret('typing'); return v && v.length ? JSON.parse(td.decode(v)) : null; } catch (e) { return null; } },
    /** the way in this device saved with Google: { google: its name, lock, label }, or null */
    async keptGoogle() { return (await savedBoxes()).find((k) => k.google) || null; },
    async keptRefreshed(left = []) {   // `left`: the ones that could not be written, which stay due by themselves
      const all = await savedBoxes(), not = (k) => left.some((x) => (x.google || '') === (k.google || '') && (x.place || '') === (k.place || '') && x.lock === k.lock);
      if (left.length || all.some((k) => k.due)) await store.putSecret('kept-accounts', te.encode(JSON.stringify(all.map(({ due, ...k }) => (not(k) ? { ...k, due: true } : k)))));
      if (share && share.refreshDue) { share.refreshDue = false; await saveShare(); }
    },
    /** A relay may let go of a box nobody touches, and nobody touches a way back in until the day it is needed. So each is read about weekly, which keeps it, and one that is gone is due to be written again.
     *  `there(box)`: is this Foldbase in it? It throws if it cannot tell, and then nothing is concluded. */
    async lookAtKept(there, everyMs = 7 * 86400e3) {   // typed gap: a week, hand-set, well inside the 90 days a relay of ours waits
      const now = Date.now(), seen = new Map();
      for (const k of await savedBoxes()) if (!k.google && !k.place && !k.due && now - (k.looked || 0) >= everyMs) { try { seen.set(k.lock, await there(k)); } catch (e) { /* asked again next time */ } }
      if (seen.size) await store.putSecret('kept-accounts', te.encode(JSON.stringify((await savedBoxes()).map((k) => (k.google || k.place || !seen.has(k.lock) ? k : { ...k, looked: now, ...(seen.get(k.lock) ? {} : { due: true }) })))));
    },
    /** how many epochs this device still carries. Metadata, not keys: the count, and the current key id. */
    keyRing() { return { depth: share ? 1 + (share.oldKeys || []).length : 1, current: share ? keyId(share.key) : null, rotated: !!(share && share.rotated) }; },
    /** forget every old epoch key. After this, old names are noise to this device: pieces sealed under them cannot
     *  be opened here again. Only call once the new epoch is verified everywhere it matters (verifyEpoch): this
     *  cannot be undone, and a file whose new pieces never arrived becomes unreadable here. */
    /** forget every old epoch key — and first tell every relay to forget the boxes those keys opened. A relay that
     *  answers has its old box erased now (verified below); one on older code (405) or unreachable keeps bytes it can
     *  no longer prove anything with, because the keys are forgotten here regardless: crypto-erasure is the guarantee,
     *  relay deletion the bonus. New boxes are untouched: only old passes are presented. */
    async pruneEpochs() {
      if (!share) return { dropped: 0, swept: [], kept: [], solo: true };
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can prune old epochs');
      const dropped = (share.oldKeys || []).length;
      const swept = [], kept = [];
      for (const oldKey of share.oldKeys || []) {
        for (const r of await routes()) {
          const scheme = r.uri.split(':')[0];
          const base = boxedBase(r.uri);
          if (!base || r.direct || (scheme !== 'relay' && scheme !== 'http')) continue;
          try {
            await N.httpCarrier(base, { spaceKey: oldKey, keeper: () => keeperOf(base, oldKey), waitMs: typeof waitFor === 'function' ? waitFor(r.uri) : undefined }).erase();
            if (!swept.includes(r.uri)) swept.push(r.uri);
          } catch (e) { kept.push({ uri: r.uri, why: String((e && e.status) || (e && e.message) || e) }); }
        }
      }
      share = { ...share, oldKeys: [], eras: (share.eras || []).filter((e) => e[0] === keyId(share.key)) };
      await saveShare();
      return { dropped, swept, kept };
    },
    /** drop this device's memory copy of a file. The sealed disk copy (if any) stays, and the file re-fetches on
     *  demand, so this frees memory without losing anything — but it is session-scoped, not storage reclaimed.
     *  Evict only what the census shows held elsewhere; a file held nowhere else goes quiet until this device restarts. */
    evictLocal(hash) {
      if (typeof hash !== 'string' || !hash) return { evicted: false, why: 'no hash' };
      if (!blobApi.has(hash)) return { evicted: false, why: 'not held' };
      blobApi.forget(hash);
      return { evicted: true, hash };
    },
    /** stop sharing: every other device is removed, and no link is made again until one is asked for */
    async stopSharing() { await endFileLinks(() => true); return space.removeDevices(space.devices().map((d) => d.pub)); },
    /** stop admitting new devices through the link (devices already admitted stay until their grant is revoked) */
    async unshare() { if (!share || guest || !share.inviteEntry) return false; for (const x of Object.values(share.assistant || {})) retract(x.entry, 'assistant link revoked'); share.assistant = null; for (const x of Object.values((share.sponsors || {}).links || {})) retract(x.entry, 'member link revoked'); if (share.sponsors) share.sponsors.links = {}; retract(share.inviteEntry, 'share link revoked'); for (const x of share.doors || []) if (x.entry !== share.inviteEntry) retract(x.entry, 'share link revoked'); share.inviteEntry = null; share.doors = []; share.dated = false; if (share.own) { retract(share.own.entry, 'own-device link revoked'); share.own = null; } if (share.mirrorEntry) { retract(share.mirrorEntry, 'mirror link revoked'); share.mirrorEntry = share.mirrorInvite = null; } for (const x of Object.values(share.scoped || {})) { if (x.entryId) retract(x.entryId, 'scoped link revoked'); } share.scoped = null; await store.putSecret('share', te.encode(JSON.stringify(share))); signNow(); await syncOnce(); return true; },
    /** a link made for an AI assistant or another program (app/connect): view only unless `write`. It is an invitation of its own, so the devices that came
     *  in by it are known (devices().assistant) and can be cut off with removeDevices, which also ends every link made before. */
    async assistantLink({ routes: rs = [], write = false } = {}) {
      await setUp(rs);
      const slot = write ? 'write' : 'read'; share.assistant ||= {};
      if (!share.assistant[slot]) { const inv = A.createInvite(h, root, { scope: '*', rights: write ? ['read', 'write'] : ['read'], writer: 'guest.*' }); share.assistant[slot] = { invite: inv.link, entry: inv.entryId, pub: inv.pub }; await saveShare(); signNow(); recompute(); await syncOnce(); }
      return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: share.assistant[slot].invite, eras: era.forLink() });
    },
    /** a view-only link for ONE device of a network this one is joined to (splice-keys.mjs seals it to that device). It is an invitation of its own, so whoever comes in by it can be found and taken out again.
     *  Only where this network is for other people too, never a conversation, and never one that holds someone's mail. */
    async readerLink() {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made a network can let another network read it');
      mustWrite();
      if (dmState) throw new core.PharosError('DM_NO_READERS', 'a conversation between people cannot be read by another network');
      if (space.audience() !== 'others') throw new core.PharosError('NOT_FOR_OTHERS', 'this network is for its own devices only');
      if (core.entries(h).some((e) => PERSONAL_KINDS.has(e.kind))) throw Object.assign(new core.PharosError('HOLDS_MAIL', 'this space holds your mail, calendar, contacts or the list of your own devices, and anyone who reads it reads all of that'), { gap: 'holds-mail' });
      const inv = A.createInvite(h, root, { scope: '*', rights: ['read'], writer: 'guest.*' });
      if (pf) pf.release();
      signNow(); recompute(); await syncOnce();
      return { invite: inv.pub, link: joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: inv.link, keys: share.oldKeys || [] }) };
    },
    /** has a link for assistants been handed out that still opens the space? */
    get assistantOffered() { return !!(share && !guest && Object.keys(share.assistant || {}).length); },
    /** THE PRUNER (SEG·Pattern), one design, not confirmed by the owner: ONE LINK PER SPONSOR, MADE BY THE FOUNDER. A link made FOR a member: whoever enters by it is that member's, however many hands
     *  it passed through, because what is kept is the link's key and not who clicked. One link for each member (asking again gives the same one); a removal ends them all and the next is a new key.
     *  `for` absent: the founder's own link (share). The member must already be here: a person not yet in has no key to name. The record is on this device only (share.sponsors, in the secret `share`). */
    async sponsorLink({ routes: rs = [], for: sponsor = null } = {}) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can make a link for a member');
      if (!sponsor) return space.share({ routes: rs });
      if (!Rules.memberLinks(rulesNow())) throw new core.PharosError('MEMBER_LINKS_OFF', 'the rules of this space say only the person who made it adds people, so a member does not get a link of its own');
      await setUp(rs);
      if (!space.devices().some((d) => d.pub === sponsor)) throw new core.PharosError('NO_SUCH_MEMBER', 'that device is not in this space, so a link cannot be made for it');
      share.sponsors ||= { links: {}, entered: {} }; share.sponsors.links ||= {};
      const had = share.sponsors.links[sponsor];
      if (!had) { const inv = A.createInvite(h, root, { scope: '*', rights: Rules.linkRights(rulesNow()), writer: 'guest.*' }); share.sponsors.links[sponsor] = { invite: inv.link, entry: inv.entryId, pub: inv.pub, until: weekFromNow() }; await saveShare(); signNow(); recompute(); await syncOnce(); }
      else if (!had.until) { had.until = weekFromNow(); await saveShare(); }   // made before links ended: it ends from now on like any other
      const l = await handOut(share.sponsors.links[sponsor]);
      return joinLink({ space: logName, routes: linkRoutes(), key: share.key, root: share.root, invite: l.invite, ends: l.until, keys: share.oldKeys || [], eras: era.forLink() });
    },
    /** the founder says a device that came in on a link that carries read only may change things too: a grant from the account itself, which a link's key cannot sign, and which carries no right to hand it on (hyphae/rules.mjs) */
    async letIn(pub, rights = Rules.LET_IN) {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can let a device in');
      const d = space.devices().find((x) => x.pub === pub); if (!d) throw new core.PharosError('NO_SUCH_MEMBER', 'that device is not in this space');
      if (!rights.includes('read') || !rights.every((r) => Rules.LET_IN.includes(r))) throw new core.PharosError('BAD_RIGHTS', 'a device is let in to look, or to look and change, and never to let others in');
      if (!d.mirror && rights.includes('write')) return { pub, rights: [...rights], already: true };
      A.grantCap(h, root, { subject: pub, writer: `guest.${d.id}.*`, scope: '*', rights: [...rights] }); signNow(); recompute(); await syncOnce(); changed();
      return { pub, rights: [...rights] };
    },
    /** the rules changed what a link gives: end the standing link and the links made for members, keep everyone who came in on them (each is granted again by the account itself, as a closing conversation does, and who let whom in is written down), so that the next link is made as the rules now say */
    async renewLinks() {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can end its links');
      if (!share) return false;   // nothing has been shared: there is no link to end
      const links = [...Object.values((share.sponsors || {}).links || {}), ...(share.doors || [])], ends = [...new Set([share.inviteEntry, ...links.map((x) => x.entry)].filter(Boolean))]; if (!ends.length) return false;
      await syncOnce(); recompute();
      const keys = new Set([...links.map((x) => x.pub), ...(share.inviteEntry ? [A.parseInvite(share.invite).pub] : [])]), list = space.devices(), entered = { ...((share.sponsors || {}).entered || {}) };
      for (const l of lineageOf(list)) if (l.known) entered[l.pub] = l.sponsors;
      const before = A.verifyAccess(h, { roots }).caps; regrant(before, linkKeysOf(before, keys), new Set(list.map((d) => d.pub)));
      for (const id of ends) retract(id, 'the rules changed what a link gives');
      share.inviteEntry = null; share.sponsors = { links: {}, entered }; share.doors = []; share.dated = false; share.doorsMade = false;
      await makeShare([]); recompute(); await syncOnce(); changed(); return true;   // the standing link again, now as the rules say (so `unshare` and the rest find one, as they always did)
    },
    /** who let each device in, by the founder's record: [{ pub, sponsors: [pub | null], known }]. `null` is the founder (a link made for no one). A device the record cannot place has `known: false`
     *  and no sponsors, and is never guessed at: that is what a pocket pruned before the record existed, or a conversation that closed, leaves. Founder only; a guest sees none. */
    lineage() { return guest || !share ? [] : lineageOf(space.devices()); },
    /** take `pubs` out together with everything they let in, and (when `kin` is given, hyphae samePerson) the other devices of the same person, repeated until nothing is new, as ONE batch to removeDevices
     *  (so one new key, the links all end, and what the removed wrote stays). Pruning what is already gone, or a device nobody let in, removes at most that device and makes no new key when nothing is left to remove.
     *  @returns { removed, kept, pruned: [pub], unattributed: [pub] } `unattributed`: devices that stay and that nothing says who let in, so they may have come in through a person pruned. */
    async prune(pubs, { kin } = {}) {
      if (guest || !share) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can prune it');
      await syncOnce(); recompute();
      const list = space.devices(), lin = lineageOf(list), who = new Map(lin.map((l) => [l.pub, l.sponsors]));
      const pruned = pruneSet((pubs || []).filter((p) => p !== dev.pub), { nodes: list.map((d) => d.pub), sponsorsOf: (p) => who.get(p) || [], kin });
      const unattributed = lin.filter((l) => !l.known && !pruned.includes(l.pub)).map((l) => l.pub).sort();
      if (!pruned.length) return { removed: 0, kept: list.length, pruned, unattributed };
      return { ...(await space.removeDevices(pruned)), pruned, unattributed };
    },
    /** this device as a node that can hold a file */
    nodeId: selfNode,
    /** the keys of the videos kept on this device (media.mjs). They never leave it */
    mediaKeys: { get: (id) => blobStore.getSecret(`media:${id}`), put: (id, key) => blobStore.putSecret(`media:${id}`, key), drop: (id) => blobStore.putSecret(`media:${id}`, SEAL.destroyedKey) },
    /** everywhere else a file can be stored: the routes ({ id, kind: 'place', type, name, operator, uri, ok }; two of one operator fail together) and the other devices ({ id, kind: 'device', dev, mirror, name, device }) */
    nodes() {
      if (!share) return [];
      const places = space.routeList().filter((r) => !isDirect(r.uri) && !String(r.error || '').startsWith('refused:')).map((r) => ({ id: routeNode(r.uri), kind: 'place', type: r.uri.split(':')[0], name: placeName(r.uri), operator: operatorOf(r.uri), uri: r.uri, ok: r.ok }));
      const known = new Map(space.people().map((p) => [p.id, p])), handles = space.deviceNames(), devices = new Map();
      for (const c of A.verifyAccess(h, { roots }).caps) {
        const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(c.writer); if (!m || m[1] === devId || !String(c.subject).startsWith(m[1])) continue;   // regex-ok: writer format
        const p = known.get(m[1]) || {}, d = devices.get(m[1]) || { id: `d:${m[1]}`, kind: 'device', dev: m[1], mirror: true, name: p.name || '', device: p.device || handles[m[1]] || '' };
        if (c.rights.includes('write')) d.mirror = false; devices.set(m[1], d);
      }
      return [...places, ...devices.values()];
    },
    /** every place one file, note or document lives, and its bytes exactly as they are there (file-homes.mjs). Reads only */
    homes: (what) => homes(what),
    /** the nodes a file is stored on, or null for all of them */
    keptAt: (hash) => placements()(hash),
    /** how many places have this file now, by asking each what it has: what was sent is only sent when some place says so (one that takes no files says nothing of it) */
    /** what another end has put at the places, asked of all of them side by side, until `done()`: the first that has it answers for them all */
    takeNow: (done) => takeNow(done),
    /** what has been written here, and this file if one is named, put at the places side by side: resolves true as soon as ONE has all of it, so that the other end can find it there, while the
     *  rest go on by themselves (independent copies). False when none took it. */
    sendNow: (hash = null) => sendNow(hash),
    /** say which nodes a file is stored on (null: all of them). Say it BEFORE putting the bytes, so that no sync sends them anywhere else first.
     *  Taking a node off does not delete the copy it already has. */
    keepAt(hash, nodes) {
      try { return space.append('keep=', { hash, nodes: nodes ? [...new Set(nodes)] : null }); }
      catch (e) { if (e && e.code === 'UNDECLARED_KIND') throw new core.PharosError('OLD_SPACE', 'the device that made this space needs the updated app before you can choose where a file is stored'); throw e; }
    },
    /** ask for several at once: one pass for all of them, and nothing written */
    async wantFiles(hashes) { for (const h of hashes) wanted.add(h); const units = new Set(hashes.flatMap((h) => blobApi.units(h))); for (const [k, x] of stuck) if (units.has(x.hash)) stuck.delete(k); if (hashes.length) await syncOnce(); return hashes.filter((h) => blobApi.has(h)); },
    /** fetch a file that is not stored on this device. True once it is here. */
    async fetchFile(hash) { wanted.add(hash); const units = new Set(blobApi.units(hash)); for (const [k, x] of stuck) if (units.has(x.hash)) stuck.delete(k); await syncOnce(); return blobApi.has(hash); },
    fileProblems, fileTrail, fileStates,
    /** the object name a file is stored under on routes (a keyed hash: opaque to the server, unique per space) */
    blobName: (hash) => blobName(hash),
    /** share ONE file as a short, read-only link. What it opens is a copy of the file in a box of its own on the relay, under a key of its own, never the space's: so the recipient can read this file and nothing else,
     *  and the link can be ended (openLinks, endLink). It ends by itself when the file is deleted. `bytes`: send these in place of the file as it is kept (a photo without its place). */
    async shareFile(hash, { name, routes: rs = [], bytes = null } = {}) {
      if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can share files');
      if (!share) throw new core.PharosError('NOT_SHARED', 'share the space first, then share files');
      const b = blobApi.get(hash); if (!b) throw new core.PharosError('NO_FILE', 'no such file: add it to a workspace first');
      for (const r of await forThisSpace(rs)) if (!share.routes.includes(r) && !(share.dropped || []).includes(r)) { share.routes.push(r); Loc.announce(h, { scope: 'space', uri: r }); }
      const kept = share.routes.filter((r) => !isHand(r) && sendsTo(placements()(hash), r));
      if (!kept.length) throw new core.PharosError('NOT_STORED', 'this file is not stored on any relay: change where it is stored, then share it');
      const units = new Set(blobApi.units(hash)); for (const x of stuck.values()) if (units.has(x.hash)) x.until = 0; trails.forget();   // the person is asking now: do not wait to try it again
      await syncOnce();   // publish segments and blobs (each blob sealed under its own file key, named by a per-space keyed hash)
      const problems = fileProblems().filter((p) => p.hash === hash), via = kept.filter((r) => !problems.some((p) => p.uri === r));
      if (!via.length) throw new core.PharosError('NOT_STORED', `the file could not be stored on ${problems[0].where}: ${problems[0].why}`);
      const nm = name || (space.viewAll().find((e) => e.op === 'file+' && e.body && e.body.hash === hash) || {}).body?.name || hash.slice(0, 8);
      const uri = via.find((r) => boxedBase(r) !== null); if (!uri) throw new core.PharosError('NOT_STORED', 'a link to one file needs a relay, and this file is stored on none');
      const sent = bytes || b.bytes, what = bytes ? hex(core.sha256(bytes)) : hash;
      let x = (share.fileLinks || []).find((l) => l.hash === what && l.uri === uri && !l.ended); const fresh = !x;
      // written down before anything is sent: a copy must never be out there with no record of how to take it down
      if (fresh) { x = { id: globalThis.crypto.randomUUID(), of: hash, hash: what, uri, box: N.newSpaceKey(), name: nm, kept: namesOf(hash).length > 0, at: Date.now() }; share.fileLinks = [...(share.fileLinks || []), x]; await saveShare(); }
      const blob = await blobNameUnder(x.box, what), key = await N.deriveFileKeyHex(x.box, what), sealer = N.nameSealer(x.box), raw = N.sealedBlobNames(underKey(uri, x.box), sealer);
      try {
        const held = new Set(await raw.list());
        if (!held.has(blob)) {
          const t = te.encode(b.type || ''), out = new Uint8Array(1 + t.length + sent.length); out[0] = t.length; out.set(t, 1); out.set(sent, 1 + t.length);
          await N.putFile(raw, await N.importKey(key), blob, out, { pieceName: (size, i) => blobNameUnder(x.box, `piece|${what}|${size}|${i}`), held, pad: !!veil });
        }
      } catch (e) { if (fresh) await endFileLinks((l) => l.id === x.id); throw new core.PharosError('NOT_STORED', `the link was not made: ${e && e.message || e}`); }
      return N.fileShareLink({ routes: [uri.replace(/^relay:/, '')], blob: blob.slice(5), hash: what, key, names: sealer.placeKey(N.routeSalt(boxedBase(uri))), type: b.type || '', name: nm });
    },
    /** the current causal frontier (heads) of the log — what any new entry will `see`, i.e. the lightcone of whoever acts now. */
    frontier() { return core.fold(h).frontier; },
    /** entries that competed on the same address from causally-concurrent writers (e.g. two devices claimed the same trigger). */
    conflicts() { return core.fold(h).conflicts; },
    /** the places where what this device shows may not be the newest, because part of the history is not here: [{ addr, cell, shown, rivals, behind }] (core.mjs unsettled). Empty when nothing is missing. */
    unsettled() { return core.unsettled(h); },
    /** a one-time drop between devices of this space, for introducing two of them (live video): sealed under the space key, collected once,
     *  gone within minutes, never part of the log. Uses the relay's /pair contract. */
    signal(label) {
      const relay = share && share.routes.find((r) => r.startsWith('relay:'));
      if (!relay) throw new core.PharosError('NOT_SHARED', 'link another device first');
      return drop(relay.slice('relay:'.length), label);
    },
    /**
     * who is who when two devices are introduced for live video (media.mjs). The drop above is open to whoever holds the space key, so an introduction is believed for its signature and nothing else:
     * this device's key (which signs a video introduction here and nothing else), whether a message carries a key's signature, the keys that signed an entry, and the devices that count NOW,
     * by full key: a grant taken back or past its date counts for nothing, and a link's own key is not a device.
     */
    videoAuth() {
      const devices = () => {
        if (withdrawn || dead || !share || share.removed) return [];
        const now = new Date().toISOString(), out = new Set();
        for (const c of capsNow) { const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(c.writer); if (m && String(c.subject).startsWith(m[1]) && c.rights.includes('read') && (!c.from || now >= c.from) && (!c.until || now <= c.until)) out.add(c.subject); }   // regex-ok: writer format
        return [...out];
      };
      return {
        pub: dev.pub, space: space.rootPub, devices, once: answeredOnce,
        counts: (pub) => devices().includes(pub),
        wrote: (id) => { const e = graphOf().get(id); return !!e && mineIds.has(id) && inMyName(e.by); },   // this device's own entry, in its own name
        sign(text) {
          if (typeof text !== 'string' || !text.startsWith('eodb-media/2|')) throw new core.PharosError('NOT_A_STATEMENT', 'here this key signs a video introduction, and nothing else');
          return I.signBytes(dev.priv, te.encode(text));
        },
        verify(pub, text, sig) { try { return HEX(64)(pub) && HEX(128)(sig) && I.verifyBytes(pub, te.encode(text), sig); } catch (e) { return false; } },
        signersOf(id) {
          const out = [];
          for (const e of core.entries(h)) {
            const b = e.body; if (e.kind !== 'signature' || !b || !Array.isArray(b.ids) || !b.ids.includes(id) || !HEX(64)(b.key) || !HEX(128)(b.sig)) continue;
            try { if (I.verifyBytes(b.key, te.encode(`pharos-sig/1\n${h.name}\n${[...b.ids].sort().join('\n')}`), b.sig)) out.push(b.key); } catch (err) { /* not a signature */ }
          }
          return out;
        },
      };
    },
    /** how often this device is looking now (pacing.mjs), or null when it looks at a fixed rate */
    idlePace() { return syncState.idler ? syncState.idler.state() : null; },
    /** what this device has read of each writer's log, and what it found at the places: the pieces it read that none of them holds any more (`lost`), and the places that were behind and were topped up (`healed`) */
    witness() { return witness.state(); },
    syncOnce, get role() { return guest ? 'guest' : share ? 'founder' : 'solo'; },   // live: a solo space becomes a founder's the moment it is shared
    /** the TURN server this space has set for itself, as `iceServers` for a peer connection: the owner's newest word, or nothing (turn.mjs). What the direct route uses, unless the page says otherwise on this device (`rtc.ice`). */
    iceServers() { return iceOf(space.viewAll(), space.owner().owns); },
    /** devices seen in the log (the writer id before the tab part) */
    peers() { const d = new Set(); for (const e of core.entries(h)) if (!INFRA.has(e.kind) && KIND_OP[e.kind]) d.add(e.by.split('.').slice(0, e.by.startsWith('guest.') ? 2 : 1).join('.')); return [...d]; },
    /** this device's human-readable name (word_HEXCODE), spun up once at creation */
    deviceName,
    /** every device's name in the log: { devicePubKey -> name } */
    deviceNames() { const m = {}; for (const e of core.fold(h).entries) if (e.kind === 'device-name' && e.body && e.body.device && e.body.name) m[e.body.device.slice(0, 8)] = e.body.name; return m; },
    /** this device's own shared profile: { username, photo, bio } — empty strings until set. Other devices' profiles are theirs (see people()). */
    profile() { const me = root ? root.pub : dev.pub; const e = core.fold(h).entries.filter((x) => x.kind === 'profile' && x.body && x.body.account === me).at(-1); return e && e.body ? { username: e.body.username || '', photo: e.body.photo || '', bio: e.body.bio || '', ...(aboutIn(e.body) ? { about: aboutIn(e.body) } : {}) } : { username: '', photo: '', bio: '' }; },
    /** the other devices that have written here: { id, name (what they call themselves, or ''), photo, device (the computer's own name where it shares that, else its generated handle, or ''), about, first, last, wrote (its entries, and when, by its own clock) } */
    people() {
      const who = (by) => { const p = String(by).split('.'); return p[0] === 'guest' ? p[1] : p[0]; };
      const m = new Map(), get = (id) => m.get(id) || m.set(id, { id, name: '', photo: '', device: '', about: null, first: 0, last: 0, wrote: 0 }).get(id);
      for (const e of core.entries(h)) if (!['frame', 'kind', 'signature'].includes(e.kind) && e.by && !refused.has(e.id)) { const x = get(who(e.by)), t = +new Date(e.at) || 0; x.wrote++; if (t) { x.last = Math.max(x.last, t); x.first = x.first ? Math.min(x.first, t) : t; } }
      const names = space.deviceNames();
      for (const e of core.fold(h).entries) if (e.kind === 'profile' && e.body && e.by && !refused.has(e.id)) { const x = get(who(e.by)); x.name = e.body.username || ''; x.photo = e.body.photo || ''; x.about = aboutIn(e.body); x.device = (x.about && x.about.computer) || e.body.device || x.device; }
      for (const x of m.values()) x.device = x.device || names[x.id] || '';
      m.delete(devId);
      return [...m.values()].filter((x) => /^[0-9a-f]{8}$/.test(x.id));   // regex-ok: id format
    },
    /** set username / photo / bio: a new entry that supersedes this device's last one (weave, never erase), signed and synced */
    setProfile({ username = '', photo = '', bio = '', about = space.profile().about } = {}) {
      mustWrite();
      const me = root ? root.pub : dev.pub;
      const told = aboutIn({ about }), body = clean({ account: me, device: deviceName, username, photo, bio, ...(told ? { about: told } : {}) });
      const prior = core.fold(h).entries.filter((x) => x.kind === 'profile' && x.body && x.body.account === me).map((x) => x.id);
      const e = core.weave(h, { cell: 'DEF·Figure', kind: 'profile', addr: `profile:${(root ? root.pub : dev.pub).slice(0, 16)}`, body, of: prior });
      soon();
      return e;
    },
    /** what this device says of itself to the devices it is linked to: { computer (its own name), kind, system }, or null to stop saying it (what was said stays in the history). Written only when it changed. Whether it may be said is the caller's to settle (device-about.mjs mayTell) */
    setAbout(about) {
      const now = space.profile(), next = aboutIn({ about }); if (JSON.stringify(now.about || null) === JSON.stringify(next)) return null;
      return space.setProfile({ ...now, about: next });
    },
    /** wait until everything so far is signed and saved; rejects with the real error if saving failed */
    async settle() { clearTimeout(timer); timer = null; await ownBusy; signNow(); try { await store.flush(); await blobApi.settled(); await blobStore.flush(); } finally { status(); } },
    verify() { recompute(); return { counted: okSet.size, uncounted: A.verifyAccess(h, { roots }).uncounted }; },
    report() { const r = store.report(), b = blobStore.report(); const pin = pinNow(); const dmReport = dmState ? { expect: dmState.expect, closed: dmState.closed } : null; const rt = [...routeHealth.values()]; const unsigned = core.entries(h).filter((e) => e.by === writer && !INFRA.has(e.kind) && !okSet.has(e.id) && !waitingNow.has(e.id)).length; return { newer: strange.size + SEAL.newerSeen(), dm: dmReport, repaired: repaired.size, backend: r.backend, encrypted: r.encrypted, keymode: r.keymode, blobKeymode: b.keymode, unpersisted: r.unpersisted + b.unpersisted + failedWrites.size, unsigned, damaged: r.damaged.length + b.damaged.length, gaps: r.gaps.length + b.gaps.length, lastError: r.lastError || b.lastError || ([...failedWrites.values()][0] || null), entries: core.entries(h).length, share: share ? { role: share.role, routes: rt.length, routesUp: rt.filter((x) => x.ok).length, last: syncState.last, error: syncState.error, quarantined: syncState.quarantined, pending: share.removed ? 0 : undelivered(), unsynced: new Set(fileProblems().map((p) => p.hash)).size, removed: !!share.removed, ...(pin ? { pin } : {}), ...(handOnly() ? { byHand: true } : {}), ...(syncState.alone && !share.removed ? { alone: true } : {}) } : null }; },
    /**
     * branching histories (branches.mjs). Which line is open is this device's own choice, kept on this device; what it writes goes onto that line until it opens another.
     * Everything here reads the whole log, whichever line is open.
     */
    branch: {
      /** the line open here: a branch id, or 'main' (also when the one chosen was taken back elsewhere) */
      get open() { return openBranch !== Br.MAIN && Br.branchesOf(space.viewAll()).has(openBranch) ? openBranch : Br.MAIN; },
      /** main and every branch: { id, name, parent, own (changes written on it), open } */
      list() {
        const all = space.viewAll(), bs = Br.branchesOf(all), shown = space.branch.open, own = new Map();
        for (const e of all) if (Br.isBranchable(e.op)) own.set(e.br || Br.MAIN, (own.get(e.br || Br.MAIN) || 0) + 1);
        return [{ id: Br.MAIN, name: 'main', parent: null, own: own.get(Br.MAIN) || 0, open: shown === Br.MAIN }, ...[...bs.values()].map((b) => ({ id: b.id, name: b.name, parent: b.parent, by: b.by, ts: b.ts, own: own.get(b.id) || 0, open: shown === b.id }))];
      },
      /** begin a branch from where the space is now, on the line open now (or `from`), and open it unless told not to */
      async create({ name, from, open = true } = {}) {
        mustWrite();
        const nm = String(name == null ? '' : name).trim();
        if (!nm) throw new core.PharosError('BAD_BRANCH', 'a branch needs a name');
        if (nm.length > 80) throw new core.PharosError('BAD_BRANCH', 'a branch name is at most 80 characters');
        const parent = from === undefined ? space.branch.open : from;
        if (parent !== Br.MAIN && !Br.branchesOf(space.viewAll()).has(parent)) throw new core.PharosError('NO_BRANCH', `there is no branch "${parent}" to begin from`);
        const id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        space.append('branch+', { id, name: nm, from: parent }, undefined, { branch: null });
        await space.settle();   // a branch counts once it is signed: open it only then
        if (open) space.branch.checkout(id);
        return { id, name: nm, parent };
      },
      /** open a line on this device: its view is what the page shows, and what is written goes onto it */
      checkout(id = Br.MAIN) {
        if (id !== Br.MAIN && !Br.branchesOf(space.viewAll()).has(id)) throw new core.PharosError('NO_BRANCH', `there is no branch "${id}"`);
        openBranch = id; keepOpen(); changed(); return id;
      },
      /** what each line has that the other lacks, and the places both changed: { adds, theirs, conflicts } */
      compare(from, into = space.branch.open) { return Br.compare(space.viewAll(), from, into, graphOf()); },
      /**
       * bring what `from` had (as of now) into `into` (default: the line open). Where both changed the same thing it stops and says where, unless `resolve`
       * names a side for each: { [address]: 'from' | 'into' }. A chosen side is written again on the target, after both, so it wins on every device.
       */
      async merge({ from, into, resolve = {} } = {}) {
        mustWrite();
        into = into === undefined ? space.branch.open : into;
        const all = space.viewAll(), bs = Br.branchesOf(all);
        for (const id of [from, into]) if (id !== Br.MAIN && !bs.has(id)) throw new core.PharosError('NO_BRANCH', `there is no branch "${id}"`);
        if (from === into) throw new core.PharosError('BAD_MERGE', 'a line cannot be merged into itself');
        const plan = Br.compare(all, from, into, graphOf()), byId = new Map(all.map((e) => [e.id, e]));
        const open = plan.conflicts.filter((c) => resolve[c.addr] !== 'from' && resolve[c.addr] !== 'into');
        if (open.length) throw Object.assign(new core.PharosError('CONFLICTS', `${open.length} ${open.length === 1 ? 'place was' : 'places were'} changed on both sides: say which side wins for each`), { conflicts: open });
        const id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        space.append('branch-merge+', { id, from, into, take: 'all' }, Br.headsOf(all, from), { branch: into });
        for (const c of plan.conflicts) {   // the chosen side, written again after both and after the merge, so every device settles it the same way
          const win = byId.get(resolve[c.addr] === 'from' ? c.from : c.into);
          space.append(win.op, win.body, [c.from, c.into], { branch: into });
        }
        await space.settle();   // a merge counts once it is signed: what it brought in shows from here on
        return { id, from, into, adopted: plan.adds.length, resolved: plan.conflicts.length };
      },
      /** take a branch back (it can be restored from the bin; its entries stay in the log). Merged work stays merged. */
      async remove(id) {
        mustWrite();
        const b = Br.branchesOf(space.viewAll()).get(id);
        if (!b) throw new core.PharosError('NO_BRANCH', `there is no branch "${id}"`);
        if (openBranch === id) space.branch.checkout(Br.MAIN);
        space.append('retract', { of: b.entry, why: 'removed' }, undefined, { branch: null });
        await space.settle();
        return id;
      },
    },
    /** how far in step this device is with each other one, from the log alone (syncmap.mjs) */
    syncMap() { return buildSyncMap(false); },
    /** the same map with every device of the space in it, for tests of the levels with real devices. A screen must never call this: another person's device is not the person's to see. */
    _syncMapEveryone() { return buildSyncMap(true); },
    /**
     * what this device keeps of the space's files, and what it reads from the devices that keep them when asked. The log is the same on every device; the
     * bytes need not be: a phone that holds no video library and streams it is not behind. `policy`: 'everything' for a device opened to keep every file (a
     * server), otherwise 'asked' (it takes a file only when it is opened or chosen). `here` is exact: this device knows what it holds. What another device
     * holds is not in the log, so it is not claimed.
     */
    holdings() {
      const all = space.viewAll(), dead = deadSet(all), byHash = new Map();
      for (const e of all) if (e.op === 'file+' && e.body && typeof e.body.hash === 'string' && !e.body.derived && !dead.has(e.id) && !byHash.has(e.body.hash)) byHash.set(e.body.hash, e);
      const kindOf = (t) => { const m = String(t || '').split('/')[0]; return m === 'video' || m === 'audio' || m === 'image' ? m : 'other'; };
      const out = { policy: holdEverything ? 'everything' : 'asked', files: 0, bytes: 0, unsized: 0, here: { files: 0, bytes: 0 }, kinds: {}, placed: 0, media: all.filter((e) => e.op === 'media+' && !dead.has(e.id)).length, cache: null };
      const placed = placements();   // computed once: it reads the whole log
      for (const [hash, e] of byHash) {
        const size = Number.isFinite(e.body.size) && e.body.size > 0 ? e.body.size : 0, k = (out.kinds[kindOf(e.body.type)] ||= { files: 0, bytes: 0, here: 0, hereBytes: 0 }), held = blobApi.has(hash);
        out.files++; out.bytes += size; if (!size) out.unsized++; k.files++; k.bytes += size;
        if (held) { out.here.files++; out.here.bytes += size; k.here++; k.hereBytes += size; }
        if (Array.isArray(placed(hash))) out.placed++;
      }
      try { out.cache = cache && cache.report ? cache.report() : null; } catch (e) { /* a cache that cannot say */ }
      return out;
    },
    /** the history as lanes for drawing: main and each branch, where each began, where merges joined, where each device's newest change stands */
    historyMap() { return Br.historyMap(space.viewAll(), { self: space.network().self, deviceOf: (w) => String(w).split('.').slice(0, String(w).startsWith('guest.') ? 2 : 1).join('.') }); },
    /** the raw connection snapshot for the dev graph: who, and which transports are up */
    /** this device's own standings of its own routes (commons-standing.mjs), or null when the trace is off. Local to this device: it holds nothing about any other. */
    commons() { return shadow ? shadow.report() : null; },
    /** when this device will next look at each of its own routes (commons-pace.mjs), or null when pacing is off */
    pulse() { return pulse; },   // hiding (pulse.mjs): null unless `hiding` is on
    pace() { return pacer ? pacer.state().map((x) => ({ route: labelOf(x.uri), wait: x.wait, dueIn: x.dueIn })) : null; },
    /** where repair is being held back on this device's own routes (commons-repair.mjs): names waiting, the most sends of one name, and whether the route is noted as suspect; or null when the ladder is off */
    repair() { return ladder ? ladder.state().map((x) => ({ route: labelOf(x.uri), waiting: x.waiting, worst: x.worst, suspect: x.suspect })) : null; },
    network() { const devSelf = writer.split('.').slice(0, writer.startsWith('guest.') ? 2 : 1).join('.'); return { name, self: devSelf, selfName: deviceName, withdrawn: !!withdrawn, dead: !!dead, peers: space.peers(), names: space.deviceNames(), routes: [...routeHealth.entries()].map(([uri, h]) => ({ uri, scheme: uri.split(':')[0], ok: !!h.ok, error: h.error || null, at: h.at || null })) }; },
    /** the dev connection graph (graph.mjs): nodes + edges + serializers */
    networkGraph() { return G.networkGraph(this.network()); },
    networkDot() { return G.toDOT(this.networkGraph()); },
    networkMermaid() { return G.toMermaid(this.networkGraph()); },
    /** a small secret kept on this device only, sealed like the rest of the store: never in the log, never sent */
    async keepSecret(name, value) { await store.putSecret(`app:${name}`, te.encode(JSON.stringify(value ?? null))); await store.flush(); },
    async keptSecret(name) { try { const v = await store.getSecret(`app:${name}`); return v && v.length ? JSON.parse(td.decode(v)) : null; } catch (e) { return null; } },
    /** another tab changed the data */
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    /** signing or saving progressed (flags and counts changed, the data did not) */
    onStatus(f) { statusListeners.add(f); return () => statusListeners.delete(f); },
    close() { shut = true; lane?.close(); clearTimeout(laneTimer); clearTimeout(readTimer); big.close(); space.bigFolders.close(); if (pulse) pulse.stop(); clearTimeout(timer); clearInterval(syncState.timer); syncState.timer = null; hangUp(); for (const r of nostrPool.values()) r.close(); nostrPool.clear(); for (const s of nostrShelves.values()) s.close(); nostrShelves.clear(); stopListen(); store.close(); blobStore.close(); },
    _handle: h, _store: store, _kept: keptAll, _peerReluctance: peerReluctance,
  };
  /** who let each of `list` (space.devices()) in. A device's grant leads back, key by key, to a link the founder made (a link's holder may make links from it, so there can be several steps); that link
   *  is a member's (share.sponsors.links) or nobody's (null). A grant from the root itself names no link, so what a removal wrote down (share.sponsors.entered) is read too. */
  function lineageOf(list) {
    const caps = A.verifyAccess(h, { roots }).caps, linkOf = new Map(Object.entries((share.sponsors || {}).links || {}).map(([sponsor, l]) => [l.pub, sponsor])), entered = (share.sponsors || {}).entered || {};
    return list.map((d) => {
      const out = new Set(entered[d.pub] || []);
      for (const c0 of caps.filter((c) => c.subject === d.pub)) {
        let c = c0; const seen = new Set();   // a key met twice would be a loop of grants (a grant must come from a root): stop rather than go round
        while (c && c.grantedBy !== root.pub && !seen.has(c.grantedBy)) {
          seen.add(c.grantedBy);
          const up = caps.find((x) => x.subject === c.grantedBy);   // the grant the granting key itself holds
          if (up && up.grantedBy === root.pub) { out.add(linkOf.has(up.subject) ? linkOf.get(up.subject) : null); break; }
          c = up;
        }
      }
      return { pub: d.pub, sponsors: [...out], known: out.size > 0 };
    });
  }
  /* WHAT THE PEOPLE WHO STAY ARE LEFT WITH. A device that came in by a link holds grants the link's key signed, so ending the link would take them with it. Before a link ends, the account signs each of them again as it is
     held: one grant for one grant, with that grant's own scope, rights, start and end, so that none loses its date and no two are read as one wider grant. A grant the account signed itself, and one signed by a device that stays,
     are not touched. A name is the one field that may come out narrower: what is signed again is for the device's own lane, whatever wider name a link's key had let it take. */
  /** the keys of the links the account made, among `caps` */
  function linksFrom(caps) { return caps.filter((c) => c.grantedBy === root.pub && c.writer === 'guest.*').map((c) => c.subject); }
  /** `ended`, and the keys of the links made from them */
  function linkKeysOf(caps, ended) {
    const out = new Set(ended);
    for (let grew = true; grew;) { grew = false; for (const c of caps) if (c.writer === 'guest.*' && out.has(c.grantedBy) && !out.has(c.subject)) { out.add(c.subject); grew = true; } }
    return out;
  }
  /** sign again, as the account, every grant in `caps` that a key in `links` gave to a device in `stay`. The right to let others in is one of the rights kept, unless the rules say members do not add people. */
  function regrant(caps, links, stay) {
    const said = new Set(), mayInvite = rulesNow().add === 'members';
    for (const c of caps) {
      if (!stay.has(c.subject) || !links.has(c.grantedBy)) continue;
      if (c.until && caps.some((d) => d.subject === c.subject && d.grantedBy === root.pub && !d.from && !d.until)) continue;   // it holds one with no end
      const lane = `guest.${String(c.subject).slice(0, 8)}.*`, writer = I.covers(lane, c.writer) ? c.writer : I.covers(c.writer, lane) ? lane : null;
      if (writer === null) continue;   // a grant to speak in somebody else's name is not the device's to keep
      const g = { subject: c.subject, writer, scope: [...c.scope], rights: c.rights.filter((r) => mayInvite || r !== 'grant'), from: c.from || null, until: c.until || null }, k = JSON.stringify(g);
      if (said.has(k)) continue;
      said.add(k); A.grantCap(h, root, g);
    }
  }
  /** who goes when `named` are taken out: they, and whoever is here only through them. A grant a device signed ends with that device, however many hands further on. A device that came in on a link made for somebody
   *  (`sponsorLink`) goes with that person, unless it also came in another way. `list` is space.devices(); a key a member let in under the member's own name is not in it, and is found by its grants. */
  function goingWith(named, caps, list) {
    const gone = new Set(named), links = linkKeysOf(caps, linksFrom(caps)), listed = new Set(list.map((d) => d.pub)), lin = lineageOf(list);
    const here = new Set(caps.map((c) => c.subject).filter((k) => k !== dev.pub && !roots[k] && !links.has(k)));
    for (;;) {
      const stay = new Set();
      for (let grew = true; grew;) {
        grew = false;
        for (const c of caps) if (here.has(c.subject) && !gone.has(c.subject) && !stay.has(c.subject) && (roots[c.grantedBy] || c.grantedBy === dev.pub || stay.has(c.grantedBy) || (links.has(c.grantedBy) && listed.has(c.subject)))) { stay.add(c.subject); grew = true; }
      }
      const more = [...here].filter((k) => !gone.has(k) && !stay.has(k)).concat(lin.filter((l) => !gone.has(l.pub) && l.sponsors.length && l.sponsors.every((s) => s !== null && gone.has(s))).map((l) => l.pub));
      if (!more.length) return gone;
      for (const k of more) gone.add(k);
    }
  }
  /** whom a new space key is for: every key with a grant to read here that has not ended, other than the account's, this device's and a link's, that has published a key to be written to with. A person a member let in is one of them. */
  function readersFor(caps, now) {
    const boxes = new Map(); for (const e of core.entries(h)) if (e.kind === 'box-key' && boxKeyValid(h.name, e.body)) boxes.set(e.body.device, e.body.box);
    const out = new Map();
    for (const c of caps) if (c.writer !== 'guest.*' && c.rights.includes('read') && !(c.until && c.until < now) && boxes.has(c.subject) && c.subject !== dev.pub && !roots[c.subject]) out.set(c.subject, boxes.get(c.subject));
    return out;
  }
  /** who holds a change of key back: may read, and has published no key to be given the new one to */
  function waitingDevices() { return eraReaders().filter((d) => !d.ready).map((d) => { const x = space.devices().find((y) => y.pub === d.pub) || {}; return { pub: d.pub, name: x.device || x.name || '' }; }); }
  function judged() { return Turn.judge({ keyAt: share.keyAt || Date.now(), linkAt: share.linkAt, own: share.own, waiting: waitingDevices(), stranded: !placesNow().length && eraReaders().length > 0, now: Date.now(), ...rotation }); }
  /** the person's own way in is the one link that pins its invitation and gives it no end; it stops letting anyone in once the maker takes that invitation back */
  function ownWay() { if (!guest || mirror || share.removed || !share.pin) return false; const inv = A.parseInvite(share.invite); return !inv.until && capsNow.some((c) => c.subject === inv.pub && c.grantedBy === share.root && !c.until); }
  async function savedBoxes() { try { const v = await store.getSecret('kept-accounts'); return v ? JSON.parse(td.decode(v)) : []; } catch (e) { return []; } }
  /** the person saved a copy again: they need not be told of an older one. It is still written again when its place answers */
  async function copySaved() {
    if (share && share.copyOld) { delete share.copyOld; await saveShare(); }
    const all = await savedBoxes(); if (all.some((k) => k.old)) await store.putSecret('kept-accounts', te.encode(JSON.stringify(all.map((k) => (k.old ? { ...k, old: 'told' } : k)))));
  }
  /** what any change of key leaves to do: the saved ways in still hold the old one. Those this device can write again, it does (rotationState, turnCheck). A copy handed out with no record of where it went cannot be: `copyOld` is so the person can be told. */
  function waysOld() { return { refreshDue: true, ...(share.copyOld || (share.own && share.own.loose) ? { copyOld: true } : {}) }; }
  /** the new key sealed to each of them. One whose key takes no wrap is left out, as a device that is not ready: it never stops the change for the others. */
  async function wrapsFor(readers, next, oldKey, had = {}) {
    const out = {};
    for (const [pub, box] of readers) { try { out[pub] = had[pub] || await wrapKey(box, next, rekeyAad(h.name, keyId(oldKey))); } catch (e) { /* not ready */ } }
    return out;
  }
  /** the move itself, for a change that takes nobody out. The key to come is kept BEFORE anyone is told of it, so a stop anywhere is finished (finishTurn) with the same key and never a second one:
   *  two changes from one key would leave the devices that follow the first on a key this one never holds. */
  async function turnKey() {
    await finishTurn();
    share.pendingKey = N.newSpaceKey(); await saveShare();
    const oldKey = share.key, wraps = await wrapsFor(readersFor(A.verifyAccess(h, { roots }).caps, new Date().toISOString()), share.pendingKey, oldKey);
    const body = { from: keyId(oldKey), wraps }; body.sig = I.signBytes(root.priv, rekeyMsg(h.name, body));
    core.weave(h, { cell: 'DEF·Figure', kind: 'rekey', addr: `rekey:${body.from}`, body });
    signNow(); await store.flush();
    await finishTurn();
  }
  /** moves to the key kept for a change that was told of (the log holds it); forgets one that was never told */
  async function finishTurn() {
    if (guest || !share || !share.pendingKey) return;
    const oldKey = share.key, next = share.pendingKey;
    const told = core.entries(h).find((e) => e.kind === 'rekey' && e.body && e.body.from === keyId(oldKey));
    if (!told) { delete share.pendingKey; delete share.pendingRemoval; await saveShare(); return; }
    const handed = core.entries(h).filter((e) => String(e.by).startsWith(MINE)).map((e) => e.id);
    const old = new Set(share.skip || []);
    for (const r of await routes()) { if (r.direct) continue; try { for (const n of await r.carrier.list()) if (n.endsWith('.seg')) old.add(n); } catch (e) { /* a route that is down */ } }
    const { pendingKey, pendingRemoval, ...full } = share;
    // a removal cut off here also ends every link made before, as takeOut does: their invitations are already taken back in the log
    const was = pendingRemoval ? { role: 'founder', routes: full.routes, dropped: full.dropped, root: full.root, space: full.space, box: 1, skip: full.skip, handover: full.handover, oldKeys: full.oldKeys, added: full.added, scrub: [...(full.oldKeys || []), oldKey].slice(-KEY_RING).map((key) => ({ key, done: [] })), eras: full.eras || [], assistants: full.assistants, fileLinks: full.fileLinks, sponsors: { links: {}, entered: (full.sponsors || {}).entered || {} } } : full;
    share = { ...was, key: next, keyAt: Date.now(), rotated: true, ...(was.own ? { own: { ...was.own, loose: false } } : {}), ...waysOld(), skip: [...old], handover: [...(was.handover || []), { key: oldKey, ids: handed }], oldKeys: [...(was.oldKeys || []), oldKey].slice(-KEY_RING) };
    await saveShare(); resetKeys(); segmentIds.clear(); heldBy.clear(); syncState.known = new Set(old); syncState.policy = null;
    signNow(); recompute();
  }
  /** a removal that stopped after it took the grants and links back and before a new key was told of still owes that key: the next pass changes it (closeDoors), and the links it ended are not handed out again */
  async function finishRemoval() {
    if (guest || !share || !share.inviteEntry || !core.entries(h).some((e) => e.kind === 'retract' && String(e.by).startsWith(MINE) && plain(e.body) && e.body.why === 'device removed' && e.of.includes(share.inviteEntry))) return;
    const { invite, inviteEntry, doors, doorsMade, dated, own, scoped, mirrorInvite, mirrorEntry, ...rest } = share;
    share = { ...rest, closing: true, sponsors: { links: {}, entered: (share.sponsors || {}).entered || {} } }; await saveShare();
  }
  /** whom a new era's key is for: the same people a new space key would be for now (`readersFor`), so someone whose time is over is not left one while the space key is still to change. A device that stays and has no key to be written to yet holds the change back. */
  function eraReaders() {
    const now = new Date().toISOString(), caps = A.verifyAccess(h, { roots }).caps, ready = readersFor(caps, now);
    const open = (pub) => caps.some((c) => c.subject === pub && c.rights.includes('read') && !(c.until && c.until < now));
    return [...[...ready].map(([pub, box]) => ({ pub, box, ready: true })), ...space.devices().filter((d) => !d.ready && open(d.pub)).map((d) => ({ pub: d.pub, box: null, ready: false }))];
  }
  /* WHAT HAS ENDED. A link carries the space's key. A grant running out stops what is written under it from counting and does nothing about reading, so the end of a link has to be a new key. This says, from the grants and by
     this device's clock: `people`, every one of whose grants to read has ended, and `due`, whether that is a reason for a new key now. It is one when a link of the account's has passed its end, or when somebody the account
     itself gave a grant or the present key has. A grant that a link's key or a member signed, already over, is no reason: anyone who can sign one could otherwise end the maker's links as often as they liked. Acting on it is
     a removal, which takes those grants away, so nothing is found twice. */
  function endedIn(caps, now) {
    const over = (c) => !!c.until && c.until < now, reads = new Map(), given = new Set();
    for (const c of caps) if (c.writer !== 'guest.*' && c.rights.includes('read') && c.subject !== dev.pub && !roots[c.subject]) { reads.set(c.subject, reads.get(c.subject) || !over(c)); if (roots[c.grantedBy]) given.add(c.subject); }
    const people = [...reads].filter(([, open]) => !open).map(([k]) => k);
    if (caps.some((c) => c.grantedBy === root.pub && c.writer === 'guest.*' && over(c)) || people.some((k) => given.has(k))) return { people, due: true };
    const before = (share.oldKeys || []).at(-1), from = people.length && before ? keyId(before) : null;
    const told = from && core.entries(h).find((e) => e.kind === 'rekey' && e.body && e.body.from === from && HEX(128)(e.body.sig) && I.verifyBytes(root.pub, rekeyMsg(h.name, e.body), e.body.sig));
    return { people, due: !!told && people.some((k) => Object.hasOwn(told.body.wraps, k)) };
  }
  /** the maker's device acts on it by itself, at the start of a pass and so before anything more is sent under the key the link carries. It takes in what is at the places first: whoever came in on a link that is still good
   *  has to be known to be given the new key. One window at a time, where the browser can say so. */
  /** a link's time is over and its key has not been changed yet: this device's to do */
  function linksOver() { if (!spaceMade || guest || dead || mirror || !share || share.removed) return false; const now = new Date().toISOString(); return endedIn(capsNow, now).due || !!share.closing || doorsEnded(now).length > 0; }
  async function endOver() {
    if (!spaceMade || guest || dead || mirror || !share || share.removed) return;
    const due = linksOver;
    if (!due()) return;
    const work = async () => {
      const saved = await store.getSecret('share');
      if (saved && JSON.parse(td.decode(saved)).key !== share.key) return;   // another window of this device has already changed it
      try {
        const rs = (await routes()).filter((r) => !r.direct);
        if (!syncState.policy) syncState.policy = admission(gate(h, { roots }), h, function () { return kept; }, roots, addressed, isItem);
        if (rs.length) await C.fetch(h, T.union(rs.map((r) => r.carrier), { minOk: 1 }), { policy: syncState.policy, known: syncState.known });
      } catch (e) { /* no place answers: the key is changed on what is here, and told of when one does */ }
      recompute();
      if (!due()) return;
      const now = new Date().toISOString();
      if (endedIn(capsNow, now).due) await takeOut([], now); else await closeDoors(now);
      changed();
    };
    const locks = globalThis.navigator && globalThis.navigator.locks;
    if (locks) await locks.request(`foldbase-ended:${share.root}`, { ifAvailable: true }, (lock) => (lock ? work() : null)); else await work();
  }
  /* WHAT THE ACCOUNT SIGNS FOR WHEN SOMEONE GOES. Their grants end, so from then on an entry of theirs counts only by the account's signature, and a device that joins later is given only what counts. That is everything they wrote
     while they belonged: rows, what their app wrote beside them (the head of what it sent, what it said it is), and what had been deleted by then, because a deletion can be undone. Never the founder's kinds, grants or keys. And of
     their own deletions, only those of such things: the account's signature under a deletion of a grant would be the account taking that grant back. */
  const VOUCH_BATCH = 4000;   // under the most entries one signature may name (admission, `shaped`)
  const NEVER_VOUCHED = new Set([...FOUNDER_ONLY, 'signature', 'capability', 'device-key', 'box-key']);
  function vouchable(all, theirs) {
    const byId = new Map(all.map((e) => [e.id, e])), caps = new Set(all.filter((e) => e.kind === 'capability').map((e) => e.id));
    const whole = core.overlay(h.name, all.filter((e) => e.kind !== 'retract' || (e.of || []).some((id) => caps.has(id))));   // the same log with nothing deleted: grants still end where they were ended
    const counted = A.verifyAccess(whole, { roots }).counted;
    const ofWriting = (e) => !!e.of && e.of.length > 0 && e.of.every((id) => { const t = byId.get(id); return !!t && (t.kind === 'retract' ? ofWriting(t) : !INFRA.has(t.kind)); });
    return all.filter((e) => theirs(e) && !NEVER_VOUCHED.has(e.kind) && (e.kind === 'retract' ? okSet.has(e.id) && ofWriting(e) : okSet.has(e.id) || counted.has(e.id))).map((e) => e.id);
  }
  /** the removal itself, on what this device holds: who goes, what those who stay are left with, a new key for whoever may still read at `now`, and no grant left for anyone who went. Nothing here waits for a sync pass, so a pass can call it. */
  async function takeOut(pubs, now) {
    await followWindow();
    const had = new Set(core.entries(h).map((e) => e.id)), list = space.devices(), before = A.verifyAccess(h, { roots }).caps;
    const dead = goingWith([...pubs, ...list.filter((d) => !d.ready).map((d) => d.pub), ...endedIn(before, now).people], before, list);
    const gone = list.filter((d) => dead.has(d.pub)), keep = list.filter((d) => !dead.has(d.pub));
    await finishTurn();
    const oldKey = share.key, next = N.newSpaceKey();
    share.pendingKey = next; share.pendingRemoval = true; await saveShare();
    const entered = {}; for (const l of lineageOf(list)) if (l.known && keep.some((d) => d.pub === l.pub)) entered[l.pub] = l.sponsors;   // written down now: the grants below are the root's own and say no more
    regrant(before, linkKeysOf(before, linksFrom(before)), new Set(keep.map((d) => d.pub)));
    core.wake(h); graphKept = { n: -1, map: null }; signedKept = { n: -1, map: null };   // vouched for whole: an entry let go here and not vouched for would be a hole in the history of whoever joins later
    // what a removed device wrote while it belonged stays: the account vouches for it before the grant it was written under goes. That is what is in its own lane, and, for a device a member let in under the member's name, what it signed under its grant.
    const goneKeys = new Set([...gone.map((d) => d.pub), ...pubs]), signedByThem = new Set();   // whoever was taken out by name, and their devices; not a link that goes with them, whose key others may have held
    for (const e of core.entries(h)) if (e.kind === 'signature' && e.body && goneKeys.has(e.body.key) && Array.isArray(e.body.ids) && I.verifyBytes(e.body.key, enc8.encode(`pharos-sig/1\n${h.name}\n${[...e.body.ids].sort().join('\n')}`), e.body.sig)) for (const id of e.body.ids) signedByThem.add(id);
    const theirs = (e) => [...goneKeys].some((pub) => W.nameOf(pub, e.by) && (signedBy().get(e.id) || []).some((k) => W.standsFor(k, e, before, (x) => x === pub))) || (signedByThem.has(e.id) && before.some((c) => goneKeys.has(c.subject) && c.rights.includes('write') && I.covers(c.writer, e.by)));
    const kept = vouchable(core.entries(h), theirs);
    for (let i = 0; i < kept.length; i += VOUCH_BATCH) I.signIds(h, root, kept.slice(i, i + VOUCH_BATCH));
    // locks the removed devices could open are figured out here, BEFORE the revokes below (revoking first would already hide the removed readers from the very check that must find them); they are written AFTER the key moves, so the new objects land in the new box where the new readers look. A card never names an object nobody holds.
    let planned = { plans: [], skipped: [] };
    try { planned = await space.planRelock({ except: [...dead] }); } catch (e) { planned = { plans: [], skipped: [{ name: '*', why: String((e && e.message) || e).slice(0, 80) }] }; }
    const ready = await wrapsFor(readersFor(A.verifyAccess(h, { roots }).caps, now), next, oldKey);   // sealed before any grant goes: whatever could fail fails while everyone is still in their place
    for (const e of core.entries(h).filter((x) => x.kind === 'capability' && x.body && ((x.body.grantedBy === root.pub && x.body.writer === 'guest.*') || dead.has(x.body.subject)))) retract(e.id, 'device removed');   // every grant to a removed device goes, whoever signed it: one from a device that stays would otherwise leave it in
    signNow(); recompute();
    // the new key is for whoever may still read once all of that is done
    const wraps = await wrapsFor(readersFor(A.verifyAccess(h, { roots }).caps, now), next, oldKey, ready);
    const body = { from: keyId(oldKey), wraps }; body.sig = I.signBytes(root.priv, rekeyMsg(h.name, body));
    core.weave(h, { cell: 'DEF·Figure', kind: 'rekey', addr: `rekey:${body.from}`, body });
    signNow(); await store.flush();
    // what is told under the old key, which whoever went still holds: the change itself and the grants and signatures it needs. What a person wrote and this device had not sent yet is not part of that, and goes under the new key only.
    const capIds = new Set(core.entries(h).filter((e) => e.kind === 'capability').map((e) => e.id));
    const handed = core.entries(h).filter((e) => String(e.by).startsWith(MINE) && (!had.has(e.id) || INFRA.has(e.kind) || (e.of || []).some((id) => capIds.has(id)))).map((e) => e.id);
    const old = new Set(share.skip || []);
    for (const r of await routes()) { if (r.direct) continue; try { for (const n of await r.carrier.list()) if (n.endsWith('.seg')) old.add(n); } catch (e) { /* a route that is down */ } }
    share = { role: 'founder', routes: share.routes, dropped: share.dropped, added: share.added, root: share.root, space: share.space, key: next, keyAt: Date.now(), box: 1, rotated: true, ...waysOld(), stopped: !keep.length, skip: [...old], handover: [...(share.handover || []), { key: oldKey, ids: handed }], oldKeys: [...(share.oldKeys || []), oldKey].slice(-KEY_RING), scrub: [...(share.oldKeys || []), oldKey].slice(-KEY_RING).map((key) => ({ key, done: [] })), eras: share.eras || [], assistants: keep.filter((d) => d.assistant).map((d) => d.pub), fileLinks: share.fileLinks, sponsors: { links: {}, entered } };
    await saveShare(); resetKeys(); segmentIds.clear(); heldBy.clear(); syncState.known = new Set(old); syncState.policy = null;
    let relock = { relocked: [], skipped: planned.skipped };
    try { const a = await space.applyRelock(planned.plans); relock = { relocked: a.relocked, skipped: [...planned.skipped, ...a.skipped] }; } catch (e) { relock.skipped.push({ name: '*', why: String((e && e.message) || e).slice(0, 80) }); }
    signNow(); recompute();
    return { removed: gone.length, kept: keep.length, relocked: relock.relocked, relockSkipped: relock.skipped.length };
  }
  /* LINKS THAT END. A link given to people (share, a view-only link, a member's link) has its own invitation and a date. Past it, on this device's clock: whoever came in by it stays, granted again by the
     account itself; the invitation is taken back; the key changes, which is what closes it, since the link holds the old one; and the old boxes are emptied. Only this device can do that, so a link ends
     at its first pass after the date, not on the date. A device that came in by it after the date (its own grant says when, and it chooses what that says) is not kept. */
  const doorList = () => [...((share && share.doors) || []), ...Object.values(((share && share.sponsors) || {}).links || {}).filter((x) => x.until)];
  const doorsEnded = (now) => doorList().filter((d) => d.until <= now);
  /** the invitation of the link to hand out now: the one still open, else a new one. `quiet` (only made for the screen) never makes one. */
  async function doorFor(kind, until, quiet = false) {
    if (doorsEnded(new Date().toISOString()).length) { await closeDoors(new Date().toISOString()); await syncOnce(); changed(); }
    const now = new Date().toISOString(), asked = until || null;
    const open = () => (share.doors || []).find((d) => d.kind === kind && d.asked === asked && d.until > now && capsNow.some((c) => c.subject === d.pub));
    if (quiet) return open() || null;
    let d = open();
    if (!d) {
      // The first link handed out uses the invitation made with the space, which no one holds yet; on a space from before links ended, the one that may be out in the world, which so ends like any other.
      const first = !share.doorsMade;
      if (first && share.mirrorInvite && share.mirrorEntry) share.doors = [...(share.doors || []), { kind: 'mirror', asked: null, invite: share.mirrorInvite, entry: share.mirrorEntry, pub: A.parseInvite(share.mirrorInvite).pub, until: weekFromNow() }];
      if (first) share.mirrorInvite = share.mirrorEntry = null;
      if (first && share.inviteEntry && (kind === 'share')) { d = { kind, asked, invite: share.invite, entry: share.inviteEntry, pub: A.parseInvite(share.invite).pub, until: asked || weekFromNow() }; share.doorsMade = true; share.dated = true; }
      else {
        const inv = A.createInvite(h, root, { scope: '*', rights: kind === 'mirror' ? ['read'] : kind === 'edit' ? [...Rules.LET_IN] : Rules.linkRights(rulesNow()), writer: 'guest.*' });
        d = (share.doors || []).find((x) => x.kind === kind && x.asked === asked && x.until > now) || { kind, asked, invite: inv.link, entry: inv.entryId, pub: inv.pub, until: asked || weekFromNow() };
      }
      share.doors = [...(share.doors || []).filter((x) => x.pub !== d.pub), d]; await saveShare(); signNow(); recompute(); await syncOnce();
    }
    return d;
  }
  /** a link is going out now, under the key of now: what openLinks goes by */
  async function handOut(d) { const key = keyId(share.key); if (d && d.key !== key) { d.key = key; await saveShare(); } return d; }
  function ownDoor(pub) { share.ownDoors = [...new Set([...(share.ownDoors || []), pub])]; }
  /** the invitations the maker made for the person's own devices: the standing way in and the one-device codes. Never the link for other people */
  function ownDoors() { return new Set([...(share.ownDoors || []), ...Object.keys(share.named || {}), ...(share.codes || []).map((x) => x.pub), ...(share.own ? [A.parseInvite(share.own.invite).pub] : [])]); }   // functions: the first look at the grants comes while the space is still opening
  /** a code for one device, good for ten minutes: what the device that comes in by it is called here, and that the code is out */
  async function rememberCode(inv, name, write = true) {
    const until = soonFromNow(), now = new Date().toISOString(); if (name) share.named = { ...share.named, [inv.pub]: name };
    share.codes = [...(share.codes || []).filter((x) => x.until > now), { pub: inv.pub, entry: inv.entryId, name, until, write, key: keyId(share.key) }]; ownDoor(inv.pub); await saveShare();
  }
  /* LINKS TO ONE FILE (shareFile). share.fileLinks: [{ id, of, hash, uri, box, name, kept, at, ended }]; `box` is the secret that opens the copy's own box, kept on this device and never in the link. */
  const namesOf = (hash) => space.viewAll().filter((e) => !e.br && e.body && BK.named(e) === hash);
  async function endFileLinks(which) {
    if (guest || !share) return { ended: false, waiting: false };
    const list = (share.fileLinks || []).filter(which); if (!list.length) return { ended: false, waiting: false };
    for (const x of list) x.ended ||= Date.now(); await saveShare(); await eraseFileLinks();
    return { ended: true, waiting: (share.fileLinks || []).some(which) };
  }
  async function eraseFileLinks() {
    for (const x of (share.fileLinks || []).filter((l) => l.ended)) try { await underKey(x.uri, x.box).erase(); share.fileLinks = share.fileLinks.filter((l) => l.id !== x.id); await saveShare(); } catch (e) { /* asked again at the next pass */ }
  }
  /** behind a sync pass: the link of a file that was deleted ends for good, and one that could not be ended is tried again */
  async function tendFileLinks() {
    if (guest || dead || mirror || hiding || !share || !(share.fileLinks || []).length) return;
    const L = space.viewAll().filter((e) => !e.br), gone = deadSet(L), next = new Map(L.filter((e) => e.body && e.body.prev).map((e) => [e.body.prev, e]));
    // an edit puts a new version in the old one's place: the link goes on opening the one it was made for, until the file itself is deleted
    const there = (e, seen = new Set()) => !!e && !seen.has(e.id) && (!gone.has(e.id) || there(next.get(e.id), seen.add(e.id))), over = (x) => x.kept && !namesOf(x.of).some((e) => there(e));
    if (share.fileLinks.some((x) => x.ended || over(x))) await endFileLinks((x) => x.ended || over(x));
  }
  /** an invitation with no date, for what is sealed to the people it is for (a conversation, an administrator) or locked in a file under a password: never one that was handed out as a link */
  async function openInvite() {
    if (share.dated || !share.doorsMade) {
      if (share.dated) { const inv = A.createInvite(h, root, { scope: '*', rights: Rules.linkRights(rulesNow()), writer: 'guest.*' }); share.invite = inv.link; share.inviteEntry = inv.entryId; share.dated = false; await saveShare(); signNow(); recompute(); await syncOnce(); }
      share.doorsMade = true; await saveShare();
    }
    return share.invite;
  }
  /** what a key change leaves under the old key for a device still on it: the change and the grants and signatures to judge it by. No row, and nothing anyone wrote. */
  const NOTICE_KINDS = new Set(['frame', 'kind', 'signature', 'capability', 'device-key', 'box-key', 'rekey']);
  function noticeOf(oldKey) {
    const all = core.entries(h), caps = new Set(all.filter((e) => e.kind === 'capability').map((e) => e.id)), seen = new Set();
    return all.filter((e) => (e.kind === 'rekey' ? e.body && e.body.from === keyId(oldKey) : NOTICE_KINDS.has(e.kind) || (e.kind === 'retract' && (e.of || []).some((id) => caps.has(id)))) && !seen.has(e.id) && seen.add(e.id));
  }
  async function closeDoors(now) {
    const ended = doorsEnded(now), pubs = new Set(ended.map((d) => d.pub));
    if (ended.length) {
      const list = space.devices(), before = A.verifyAccess(h, { roots }).caps;
      const late = new Set(core.entries(h).filter((e) => e.kind === 'capability' && e.body && ended.some((d) => e.body.grantedBy === d.pub && Date.parse(e.at) > Date.parse(d.until))).map((e) => e.body.subject));
      const entered = { ...((share.sponsors || {}).entered || {}) }; for (const l of lineageOf(list)) if (l.known && !late.has(l.pub)) entered[l.pub] = l.sponsors;
      share.closing = true; await saveShare();
      regrant(before, linkKeysOf(before, pubs), new Set(list.map((d) => d.pub).filter((p) => !late.has(p))));
      for (const d of ended) retract(d.entry, 'the link ended');
      share.doors = (share.doors || []).filter((d) => !pubs.has(d.pub));
      share.sponsors = { links: Object.fromEntries(Object.entries((share.sponsors || {}).links || {}).filter(([, x]) => !pubs.has(x.pub))), entered };
      await saveShare(); signNow(); recompute();
    }
    const oldKey = share.key;
    await turnKey();
    // nothing anyone wrote goes back under the key the link holds
    const ids = noticeOf(oldKey).map((e) => e.id);
    share.handover = (share.handover || []).map((x) => (x.key === oldKey ? { key: oldKey, ids } : x));
    share.scrub = (share.oldKeys || []).map((key) => ({ key, done: [] }));
    delete share.closing; await saveShare();
  }
  /** after a link ended or a device was removed: ask each relay to empty the boxes the old keys open, keeping only shared files by their names, and leave the notice of the change there. A request: a relay on
   *  older code, or one that keeps copies, still holds what it held, and nothing already received can be taken back. */
  /** public relays that were turned off and would not empty everything at once (they limit how fast): one of them is asked again, at most every EMPTY_MS, until it is done */
  const EMPTY_MS = 60_000; let emptiedAt = 0;   // typed gap: hand-set
  async function emptyShelves() {
    if (guest || !share || !(share.emptying || []).length || Date.now() - emptiedAt < (shelf.emptyMs ?? EMPTY_MS)) return; emptiedAt = Date.now();
    const x = share.emptying[0]; share.emptying = share.emptying.slice(1); try { await shelfUnder(x.uri, x.key).wipe(); } catch (e) { share.emptying.push(x); } await saveShare();
  }
  async function scrubOld() {
    if (guest || dead || mirror || hiding || !share || !(share.scrub || []).length) return;
    for (const step of [...share.scrub]) {
      let left = 0;
      for (const r of await routes()) {
        const scheme = r.uri.split(':')[0], base = boxedBase(r.uri);
        if (scheme === 'nostrbox' && !step.done.includes(r.uri)) {   // what a public relay holds under the old key is emptied, and the notice of the change left in its place
          try { const old = shelfUnder(r.uri, step.key); await old.wipe(); await send(veiled(N.segmentCarrier(underKey(r.uri, step.key), await N.importKey(step.key), keyId(step.key), N.nameSealer(step.key), era.past), r.uri), noticeOf(step.key), used); step.done.push(r.uri); } catch (e) { left++; }
          continue;
        }
        if (!base || r.direct || r.live || (scheme !== 'relay' && scheme !== 'http') || step.done.includes(r.uri)) continue;
        try {
          // a relay on older code lists without a pass: one open store, with nothing of a key's own to empty. One that does not answer throws, and is asked again.
          if (await N.httpCarrier(base, { waitMs: typeof waitFor === 'function' ? waitFor(r.uri) : undefined }).list().then(() => true, (e) => { if (e.status === 401) return false; throw e; })) { step.done.push(r.uri); continue; }
          try { await N.httpCarrier(base, { spaceKey: step.key, keeper: () => keeperOf(base, step.key), waitMs: typeof waitFor === 'function' ? waitFor(r.uri) : undefined }).erase({ keepFiles: true }); }
          catch (e) { if (e && (e.status === 405 || e.status === 403)) { step.done.push(r.uri); continue; } throw e; }   // it cannot be asked, or says the box is another's
          const key = await N.importKey(step.key), old = keyed(r.uri) && !adapters[scheme] ? underKey(r.uri, step.key) : r.raw;
          await send(veiled(N.segmentCarrier(old, key, keyId(step.key), N.nameSealer(step.key), era.past), r.uri), noticeOf(step.key), used);
          step.done.push(r.uri);
        } catch (e) { left++; }   // tried again next pass
      }
      if (!left) share.scrub = share.scrub.filter((x) => x !== step);
      await saveShare();
    }
  }
  // the two quick steps, as functions: a join uses them before the space object is there (what they do is said at `space.takeNow` and `space.sendNow`)
  async function takeNow(done) {
    if (!share || share.removed || shut) return false;
    const keyHex = await spaceKeyHexOf(), known = syncState.known;
    if (!syncState.policy) syncState.policy = admission(gate(h, { roots }), h, function () { return kept; }, roots, addressed, isItem);
    const rs = trails.order(memory.order(await routes())).filter((r) => !r.direct && !r.live && !isHand(r.uri) && !r.uri.startsWith('lora:'));
    const from = async (r) => {
      const names = await r.carrier.list();
      const got = await C.fetch(h, readAhead(names.filter((n) => { const p = C.parseName(n); return p && p.writer !== h.writer && !known.has(n); }), { list: () => names, get: r.carrier.get }), { policy: syncState.policy, known });
      if (got.segments) laneTook++;
      if (got.entries) { recompute(); await openOwn(); await openOwnerFields(); changed(); }
      if (!done()) await inTurn(`files ${r.uri}`, async () => { const listed = await r.raw.list(); await getBlobs(r, keyHex, objectNames(listed), placements(), new Set(listed)); });
      if (!done()) throw new Error('not there');
    };
    try { await Promise.any(rs.map(from)); return true; } catch (e) { return false; }
  }
  async function sendNow(hash = null) {
    if (!share || share.removed || shut) return false;
    await followWindow();
    const keyHex = await spaceKeyHexOf(); ensureBox(); await ownBusy; signNow(); await store.flush();
    const rs = trails.order(memory.order(await routes())).filter((r) => !r.direct && !r.live && !isHand(r.uri) && !r.uri.startsWith('lora:'));
    const units = hash ? blobApi.units(hash) : [], placed = hash ? placements() : null;
    // whole: one place has every piece. Spread: every piece is at some place, and the places go on until each is at `copies`
    const landed = () => units.every((u) => [...holdersOf(u).values()].some((c) => c.done));
    const to = async (r) => {
      await deliver(witness.tap(r, keyId(share.key)));
      if (units.length) await inTurn(`files ${r.uri}`, async () => {
        for (let round = 0; round < (copies ? 2 : 1); round++) {   // again: what a refusing or late place let go of
          const listed = await r.raw.list();
          if (!await sendBlobs(r, keyHex, objectNames(listed), placed, new Set(listed), Infinity, new Set(units)) && round) break;
        }
        if (copies) return;
        const there = new Set(await r.raw.list());
        for (const u of units) if (!there.has(await blobName(u))) throw new Error('not taken there');
      });
    };
    if (!copies || !units.length) { try { await Promise.any(rs.map(to)); return true; } catch (e) { return false; } }
    let over = false; const all = Promise.allSettled(rs.map(to)).then(() => { over = true; });
    while (!over && !landed()) await Promise.race([all, new Promise((ok) => setTimeout(ok, 100))]);
    return landed();
  }
  /** a pass, or with `soon` no more of it than until ONE place has all that was written here: the pass goes on behind */
  function sooner(soon, pass) { return soon ? Promise.race([pass, sendNow().then((ok) => ok || pass)]) : pass; }
  /** the space, set up and in step, without a link being made for anyone */
  async function setUp(rs, soon = false) { await makeShare(rs); const pass = syncOnce(); await sooner(soon, pass); startSync(syncMs); if (!share.inviteEntry) await makeShare([]); }   // made again if the pass just ended every link
  /** the founder's rules as this device holds them now (hyphae/rules.mjs): a rule counts only if the founder wrote it and the log vouches for it or this device wrote it itself */
  function rulesNow() { return Rules.effectiveRules(Rules.readRules(core.trail(h), { counted: (e) => okSet.has(e.id) || mineIds.has(e.id) })); }
  /** the space's invite and key, made the first time (or after the old link was revoked), with any new routes. Nothing is sent. */
  async function makeShare(rs) {
    if (guest) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can create share links');
    if (dmState && dmState.closed) throw new core.PharosError('DM_CLOSED', 'this conversation is closed to anyone else: every device it was made for is in');
    rs = await forThisSpace(rs);
    if (!share || !share.inviteEntry) {      // first time, or after the old link was revoked: a fresh invite (same space key and routes)
      const inv = A.createInvite(h, root, { scope: '*', rights: Rules.linkRights(rulesNow()), writer: 'guest.*' });   // what the founder's rules say a link gives
      share = { ...(share || {}), stopped: false, role: 'founder', routes: [...(share ? share.routes : []), ...rs.filter((r) => !share || (!share.routes.includes(r) && !(share.dropped || []).includes(r)))], key: await spaceKeyHexOf(), root: root.pub, invite: inv.link, inviteEntry: inv.entryId, space: logName, box: 1, doorsMade: false, dated: false };
    } else { for (const r of rs) if (!share.routes.includes(r) && !(share.dropped || []).includes(r)) share.routes.push(r); }
    if (pf) pf.release();   // a link is being made or handed out: whoever opens it may arrive while every member is away, so what has waited goes to the places now
    for (const r of share.routes) if (!isHand(r) && !learned().includes(r)) Loc.announce(h, { scope: 'space', uri: r });   // the routes become data in the log: any device that has one learns the rest
    await store.putSecret('share', te.encode(JSON.stringify(share))); signNow();
  }
  /** what a code on a screen names: this computer's own address first (setReach), then the places that stay. Only for a link that ends in minutes, since that address is a new one each time. A slow one goes last. */
  function codeRoutes(most = 0) {   // `most`: how many fit; introducers carry nothing, so they give way first
    const own = nearHere.uri && learned().includes(nearHere.uri) ? [nearHere.uri] : [], ways = linkRoutes().filter((u) => u !== nearHere.uri && !(own.length && isHand(u))), places = ways.filter((u) => !u.startsWith('nostr:'));
    const rest = most && (places.length || own.length) ? places.slice(0, most - own.length) : ways;
    return nearHere.slow ? [...rest, ...own] : [...own, ...rest];
  }
  /** such an address ends: once its maker's word in the log says so, a device that came in by it forgets it. Only a verified owner's word: a guest's could take any place away */
  function forgetEnded() {
    if (!guest) return; const now = new Set(learned()), told = new Set(core.entries(h).filter((e) => e.kind === 'locator' && e.body && e.body.caps && e.body.caps.added === 'reach' && share.routes.includes(e.body.uri) && space.authors(e).some((k) => ownerState().keys.has(k))).map((e) => e.body.uri));   // `authors`, since a withdrawn entry is no longer among the counted
    const gone = share.routes.filter((u) => told.has(u) && !now.has(u)), left = share.routes.filter((u) => !gone.includes(u)); if (!gone.length || (!left.length && !learnedVetted().length)) return;
    share.routes = left; for (const u of gone) { made.delete(u); routeHealth.delete(u); memory.drop(u); } saveShare().catch(() => {});
  }
  // what a link names: the ways to dial, or else that it goes with a file
  function linkRoutes() { share.linkAt = Date.now(); saveShare().catch(() => {}); const real = share.routes.filter((r) => !isHand(r)); return real.length ? real : [BY_HAND]; }
  /* WHOSE EACH ROW IS (whose.mjs). Who wrote an entry is known by whoever signed it: a name nobody has vouched for proves nothing. Everybody the maker's account speaks for is one person; the devices the maker marked as the owner's are that person too, but only
     the owner's devices know it, so to anybody else they are people of their own until the row's device has said their edits over. */
  const markedNames = () => (space.ownerHere() ? new Set([...nodeMarks().mine].map((p) => `guest.${p.slice(0, 8)}`)) : new Set());
  /** is there anybody here but the owner: a device that holds a grant of its own and that the owner has not marked. An invitation nobody has used is nobody */
  function someoneElse() { const makers = makerKeys(), { mine, own } = nodeMarks(); return capsNow.some((c) => c.subject !== dev.pub && !makers.has(c.subject) && !mine.has(c.subject) && !own.has(c.subject) && String(c.writer).startsWith(`guest.${c.subject.slice(0, 8)}`)); }
  const theirRows = rowsByWriter({ writer, view: () => space.viewOfLine(), stamp: () => `${logStamp()}:${ownRev}:${openBranch}:${refused.size}`, vouched: () => okSet, known: (e) => e.ok || mineIds.has(e.id) || space.authors(e).length > 0, marked: markedNames,
    others: () => space.ownerHere() && someoneElse(), append: (op, body) => space.append(op, body), clashes: () => space.conflicts(), opOf: (kind) => KIND_OP[kind] });
  sayAgain = () => space.ownerHere() && theirRows.sayOver();
  function shape(e, seq) {
    const op = KIND_OP[e.kind];
    return { id: e.id, writer: e.by, seq, ts: Date.parse(e.at), op, body: op === 'retract' ? { of: e.of[0], ...e.body } : OF.has(op) ? readable.get(e.id) || e.body : e.body, of: e.of || [], seen: e.seen || [], sig: sigOf.get(e.id) || '', ok: okSet.has(e.id), addr: e.addr, br: e.basis && typeof e.basis.br === 'string' ? e.basis.br : null };
  }
  spaceMade = true; forgetNow(); keptAll.stale();
  // a tombstone anywhere in the log (made here, or arriving by sync) means: destroy this copy. A file that several items hold is kept until every one of them is tombstoned.
  space.sweepTombstones = async () => {
    const v = space.viewAll(), gone = BK.tombTargets(v);
    if (!gone.size) return 0;
    const held = new Map();
    const from = new Map(), goes = (ids) => ids.every((id) => gone.has(id));
    for (const e of v) {
      for (const hash of [bytesNamedBy(e), ...sealedBlobs(e)]) if (hash) (held.get(hash) || held.set(hash, []).get(hash)).push(e.id);
      const d = e.body && K.descriptor(e.op), p = d && d.bulk && d.bulk.placedWith && d.bulk.placedWith(e.body);
      if (p) (from.get(p.hash) || from.set(p.hash, new Set()).get(p.hash)).add(p.from);
    }
    // the words read out of a file go with it, unless something else names them or they were read out of a file that stays (place-delete.mjs deadHashes has the same rule for places)
    for (const [hash, files] of from) if (!held.has(hash) && [...files].every((f) => held.has(f) && goes(held.get(f)))) held.set(hash, [...files].flatMap((f) => held.get(f)));
    // whoever holds a file holds its pieces, so a piece goes only when every file and kept version that has it is tombstoned (pieced.mjs)
    for (const [whole, pieces] of piecesOf(v)) { const ids = held.get(whole); if (ids) for (const p of pieces) (held.get(p) || held.set(p, []).get(p)).push(...ids); }
    for (const p of blobApi.pending()) held.delete(p);   // part of a file being added now, which no entry names yet
    let n = 0; const cut = [];
    for (const [hash, ids] of held) if (goes(ids) && (blobs.has(hash) || !erasedHashes.has(hash))) {
      await blobStore.putSecret(`content:${hash}`, SEAL.destroyedKey); contentKeys.delete(hash);   // if it had a key of its own, that goes first
      await blobApi.erase(hash); if (cache) await cache.purge(hash); n++; cut.push(hash);
    }
    for (const hash of cut) await records.forget(hash);   // this device's memory of its key. The record at each place goes with the file's objects (place-delete.mjs), which decides which tombstones count for that
    return n;
  };
  const homes = fileHomes({
    handle: h, store, blobStore, blobs: blobApi, placeOf: (x) => rawBlobs.streamOf(x), routes, keyHex: spaceKeyHexOf, blobName, records, sealer: () => N.nameSealer(share.key), big: () => big, nodes: () => space.nodes(), keptAt: (x) => space.keptAt(x), selfNode, view: () => space.view(),
    names: { log: `eodb-log-${name}`, blobs: `eodb-blobs-${name}` },
  });
  // LARGE FILES (bulk-lane.mjs): their pieces go only to storage the person owns, never by routes(). This hands the lane what it needs of the space; `bulk` replaces any of it (tests, a node with a folder of its own)
  space.big = big = makeBulkLane({
    view: () => space.viewAll(), append: (op, body) => space.append(op, body), changed,
    keys: { make: async (k) => { const raw = SEAL.newKey(); await blobStore.putSecret(`content:${k}`, raw); contentKeys.set(k, raw); return raw; }, get: contentKeyFrom },
    secrets: { get: (n) => store.getSecret(n), put: (n, b) => store.putSecret(n, b) },
    own: () => (!share ? [] : [...new Set([...share.routes, ...localRoutes])].flatMap((uri) => { const p = ownStorage(uri); return p ? [{ id: routeNode(uri), label: placeName(uri), ...p }] : []; })),
    device: { id: selfNode, label: deviceName || 'a device', folder: privateFolder(name) },
    quiet: () => !syncState.busy && !wakeTimer && !timer, line: lineShare,
    ...bulk,
  });
  // BIG FOLDERS (big-folder.mjs): one entry here, the list of what is in it beside the data. It goes by the lane above, to the same places
  space.bigFolders = makeBigFolders({
    view: () => space.viewAll(), append: (op, body) => space.append(op, body), changed, gear: big.gear, limits: bulk.limits, ...(bulk.sleep ? { sleep: bulk.sleep } : {}), ...(bulk.now ? { now: bulk.now } : {}),
    keys: { make: async (k) => { const raw = SEAL.newKey(); await blobStore.putSecret(`content:${k}`, raw); contentKeys.set(k, raw); return raw; }, get: contentKeyFrom },
    destroy: async (k) => { await blobStore.putSecret(`content:${k}`, SEAL.destroyedKey); contentKeys.delete(k); },
    secrets: { get: (n) => store.getSecret(n), put: (n, b) => store.putSecret(n, b) },
  });
  sweeper = () => space.sweepTombstones();
  space.redundancy = organ = redundancy ? makeRedundancy(space, { keep: { get: () => store.getSecret('redundancy'), put: (b) => store.putSecret('redundancy', b) }, ...(redundancy === true ? {} : redundancy) }) : null;   // see redundancy.mjs
  listeners.add(() => { space.sweepTombstones().catch(() => {}); });   // another device's tombstone arrived
  reaper = makeReaper({ view: () => space.viewAll(), bulk: BK, kinds: K, own: (id) => mineIds.has(id), label: placeName, off: () => mirror || !!dead || !!withdrawn || shut,
    keys: async () => { const k = await spaceKeyHexOf(); return k ? [k, ...[...((share && share.oldKeys) || [])].reverse()] : []; }, baseOf: (uri) => (boxedBase(uri) === null ? made.get(uri) || null : null), records });
  /** after the entries `ids` were deleted for good: take their bytes away from every place that allows it, now. Resolves { files, places: [{ uri, name, state }], lines }, `lines` being what to tell the person (none when nothing was at any place) */
  space.deleteAtPlaces = async (ids) => {
    signNow(); const result = share ? await reaper.report(await routes(), ids) : { files: 0, places: [] };
    const gone = await big.erase(ids);   // a large file's pieces, at the storage it lives in
    return { ...result, lines: [...deleteLines(result), ...new Set(gone.filter((x) => x.state !== 'removed').map((x) => `What is in ${x.name} could not be removed from here. It is locked, and it can be deleted there by hand.`))] };
  };
  space.sweepTombstones().catch(() => {});
  /** true deletion, as far as this device can take it. Withdraw every live name, tombstone this device's own (another writer's copy is only withdrawn),
   *  destroy its local keys and forget its bytes (so nothing here opens it again), purge it from the blob cache,
   *  and return the audit of what remains: the log keeps naming it — names, sizes, writers, times. A tombstone
   *  is a witness, not an eraser: content destroyed, record permanent. Relay copies stay readable to whoever kept
   *  the epoch keys; rotate + pruneEpochs finishes that half. Re-running is harmless. */
  space.shred = async (hash) => {
    mustWrite();
    if (typeof hash !== 'string' || !hash) throw new core.PharosError('BAD_HASH', 'shred needs the content hash');
    await blobStore.putSecret(`content:${hash}`, SEAL.destroyedKey); contentKeys.delete(hash);
    const units = blobApi.units(hash);
    const done = await shredFile(space, hash, { mine: (e) => mineIds.has(e.id) && inMyName(e.writer) });
    if (cache) await cache.purge(hash).catch(() => {});
    return { ...done, records: await dropRecords(units.filter((u) => u === hash || !blobs.has(u))) };   // a piece another file still has keeps its record
  };
  /** what shredding leaves behind: every log entry that still names the hash (they stay - the log forgets nothing),
   *  every retract that names it (who, when, why), local key/copy state, and how many epochs could still open
   *  retained relay copies. Read this before promising anyone their file is gone. */
  space.shredAudit = (hash) => auditShred(space, hash);
  // THE SECURITY SUITE every instance carries (commons-security.mjs): local instruments over what this device already
  // holds, plus the vaccine organs. It weaves nothing and rewrites nothing, so every fold is byte-identical with it on or
  // off; its only writes are to local secret storage. Oversight is a diagnostic, not a rule: it names OBJECTS, never a
  // writer, a device or a person, and its strongest sentence is "hold this object and look at it".
  {
    const postureNow = () => {
      const r = space.report(), ladder = space.repair() || [];
      return { entries: r.entries, unsigned: r.unsigned, damaged: r.damaged, gaps: r.gaps, quarantined: r.share ? r.share.quarantined : 0, suspects: ladder.filter((x) => x.suspect).length, routesUp: r.share ? r.share.routesUp : 0, routes: r.share ? r.share.routes : 0 };
    };
    const observeNow = () => {
      const f = core.fold(h), v = A.verifyAccess(h, { roots });
      return {
        objects: observationsOf({ entries: f.entries, uncounted: v.uncounted, conflicts: f.conflicts, address: deviceName || writer, deps: DEPS,
          sw: [{ name: 'node.js', version: (globalThis.process && globalThis.process.versions && globalThis.process.versions.node) || 'unknown' }, ...(Array.isArray(software) ? software.filter((x) => x && typeof x.name === 'string') : [])],
          routes: share ? share.routes : [] }),
        self: f.entries.map((e) => ({ kind: 'entry', subject: e.id, address: 'self', facts: { authorized: true, present: true } })),
        posture: postureNow(),
      };
    };
    const pinnedMakers = Array.isArray(vaccineMakers) ? vaccineMakers.filter((x) => typeof x === 'string' && x) : [];
    const trustedMakers = () => new Set([...pinnedMakers, ...(root ? [root.pub] : [])]);
    const makerList = () => [...(root ? [{ pub: root.pub, via: 'space-root' }] : []), ...pinnedMakers.map((pub) => ({ pub, via: 'pinned' }))];
    space.security = makeSecurity({
      name, observe: observeNow, trusted: trustedMakers, device: () => dev,
      verify: () => { const v = A.verifyAccess(h, { roots }); return { counted: v.counted.size, uncounted: v.uncounted.map((u) => ({ id: u.id, why: u.why })) }; },
      witness: () => space.witness(),
      repair: () => space.repair(),
      makers: () => makerList(),
      rekey: (pubs) => space.removeDevices(pubs),
      revoke: async (entryId, reason) => { if (guest || !root) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can revoke'); retract(entryId, reason || 'revoked'); signNow(); await store.flush(); return { ok: true, entry: entryId }; },
      load: async (k) => { try { const s = await store.getSecret(k); return s ? JSON.parse(td.decode(s)) : null; } catch (e) { return null; } },
      save: async (k, v) => { try { await store.putSecret(k, te.encode(JSON.stringify(v))); } catch (e) { /* local only: losing it costs a re-vaccination, never a fold */ } },
    });
    await space.security.hydrate();
    /** the diagnostic: everything this instance can say about its own health, in one call */
    space.oversight = () => space.security.oversight();
    /** what this instance can enumerate about its own security, by layer */
    space.securityTools = () => space.security.tools();
    space.vaccinate = (bundle) => space.security.vaccinate(bundle);
    space.vaccines = () => space.security.vaccines();
    /** poll candidate bundles: install what continues a line and passes every gate, hold the rest with reasons */
    space.checkBoosters = (candidates, policy) => space.security.checkBoosters(candidates, policy);
    /** keep boosters current on a timer (off by default). Same gates as a hand install, on every run. */
    space.startAutoBoost = (opts) => space.security.startAutoBoost(opts);
    /** stop the timer. What was installed stays installed; what was held stays held. */
    space.stopAutoBoost = () => space.security.stopAutoBoost();
    /** the booster clock: running or not, and what the last run decided. */
    space.boosters = () => space.security.boosters();
    /** the starter vaccine, signed by this space root over the fixed bench-proven repertoire. Founder only: guests hold no root. */
    space.starterVaccine = () => { if (guest || !root) throw new core.PharosError('NOT_FOUNDER', 'only the device that made the space can vouch the starter'); return starterBundle({ maker: root }); };
    space.quarantineObject = (subject, reason) => space.security.quarantine(subject, reason);
    space.releaseObject = (subject) => space.security.release(subject);
  }
  // THE FIRST-START SWEEP (sweep.mjs): one canary round trip on each place this space reaches (and any a caller offers: `places`, the ones a person signed in to), to learn which can hold sealed bytes. It runs
  // when someone calls it, and with `placeCare` by itself (place-care.mjs says when: the app asks for that); places this engine is waiting out are left alone. It writes only to the places (one sealed object under
  // a key of its own, taken away where the place allows it): nothing goes in the log, nothing is sent, no fold changes, and its readings are a secret of this device's store.
  const sweepKeep = { load: async () => { const v = await store.getSecret('sweep'); return v ? JSON.parse(td.decode(v)) : null; }, save: (o) => store.putSecret('sweep', te.encode(JSON.stringify(o))) };
  if (placeCare) care = makePlaceCare({ routes: () => (share ? routes() : []), passMs: syncMs, keep: sweepKeep, label: placeName, stopped: () => shut || !!withdrawn || !!dead, ...(placeCare === true ? {} : { sweepWith: placeCare }) });
  let sweeping = null;
  space.sweep = (opts = {}) => sweeping ||= (async () => {
    try {
      const { places } = Sw.placesFrom(share ? (await routes()).filter((r) => r.raw && !isHand(r.uri)) : [], opts.places || []);
      return await Sw.sweep({ passMs: syncMs, stop: () => shut, ...(care ? { memory: care.memory } : { keep: sweepKeep }), ...opts, places });
    } finally { sweeping = null; }
  })();
  /** the person signed in to a place of this space (its address), or to an account ({ places }): it is swept again. Does nothing unless the space was opened with `placeCare`. */
  space.placeSignedIn = (what) => { if (care) care.signedIn(what); };
  /** hear what the round trip found at a place the person just added or signed in to: f({ uri, name, class, why, words }), `words` empty when it is fine */
  space.onPlaceChecked = (f) => (care ? care.onChecked(f) : () => {});
  space.placeCare = care;
  /** what Elinor read on this device, sealed in its own store (readings.mjs) */
  space.readings = makeReadings({ get: (n) => store.getSecret(n), put: async (n, b) => { if (dead || shut) return; await store.putSecret(n, b); } });
  iceSet = () => space.iceServers();
  for (const add of extend) add(space);   // what the app adds to a finished space: Foldbase's tables and automations (space-app.mjs) unless the caller gives its own
  if (file) { try { await space.importFile(file); } catch (e) { space.close(); throw e; } }   // the files in it, now that there is somewhere to keep them
  await openOwn(); await openOwnerFields();
  await finishTurn(); await finishRemoval();   // a change of key cut off part way (turnKey, takeOut)
  if (share && autosync) startSync(syncMs);
  return space;
}
