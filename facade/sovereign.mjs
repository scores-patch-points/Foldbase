// sovereign.mjs: owner authority over a shared record (a system where the owner outranks every holder of their data). Built on db.mjs (say, get,
// forgetPermanent), vault.mjs (sealed bodies, per-object keys) and grant.mjs (leases, delegation, groups). One log directory, many writers:
// the owner is the SOVEREIGN of the space (the first writer of `sov.space`), holders are writers holding revocable leases.
//
//   authority   a read is allowed only on a chain of live, unexpired grants whose ROOT was issued by the owner of the data, whose every
//               link was held by whoever delegated it, and whose purpose matches the purpose the reader states (purpose limitation)
//   lease       consent(): purpose, scope, fields, expiry (required), strength (cooperative key copy | custodian: each read asks the owner),
//               audit, and what the holder may RETAIN (nothing, by default)
//   audit       every read and every denied read by a non-owner is an entry the owner can report on
//   break-glass the owner pre-declares who may open a time-boxed emergency read and for what; the invoker must give a reason; the owner
//               reviews it afterwards and can contest it, which ends it
//   gift/adopt  a gift is a copy the recipient owns (survives the owner's delete); the owner can adopt a holder's note into the record
//               (a copy the owner authors) or dispute it (both stay visible)
//   retention   a holder may keep a SNAPSHOT only if the lease allows it; the snapshot lives in the holder's own namespace under the holder's
//               key with a keep-until (owner's term or the holder's own minimum, whichever is longer, marked statutory when it is the
//               latter), a legal hold, and a maximum. The owner's erase destroys the live record at once, tells the holders, and shows the
//               owner exactly what is still held, by whom, until when and why. A sweep by each holder honours it when the minimum elapses.
//
// HONEST LIMITS (also in owner-authority.md): enforcement is by compliant software. A lessee that copied plaintext keeps it; a client that
// skips its own audit write leaves no entry (a custodian lease is audited by the owner's side, so it cannot be skipped); an UNSEALED body
// sits in the log and is readable by anyone who holds the log, so sensitive records must be put with putRecord (always sealed). Key delivery
// is modelled here as copying a key file between two key directories; the real out-of-band channel is not built.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { say, get, forgetPermanent } from './db.mjs';
import { lend, revoke, grantsFor, liveKind, putKind } from './grant.mjs';
import * as V from './vault.mjs';

const typeOf = (addr) => (addr.includes(':') ? addr.slice(0, addr.indexOf(':')) : 'thing');
const nonce = () => crypto.randomBytes(6).toString('hex');
const iso = (ms) => new Date(ms).toISOString();
const UNIT = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, y: 365 * 864e5 };
export function span(x) {
  if (typeof x === 'number') return x;
  const m = /^(\d+)([smhdwy])$/.exec(String(x));   // regex-ok: a duration literal such as "7y", not language
  if (!m) throw new Error(`a span needs a number and a unit (s, m, h, d, w, y), got "${x}"`);
  return UNIT[m[2]] * Number(m[1]);
}
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 12);

// cells used (all among pharos' 27)
const C = { space: 'INS·Ground', policy: 'DEF·Pattern', fig: 'DEF·Figure', read: 'SIG·Figure', glass: 'SIG·Figure', review: 'EVA·Figure',
  erasure: 'SEG·Figure', gift: 'INS·Figure', dispute: 'EVA·Figure', delivery: 'CON·Figure' };

// ---- the space and its sovereign -------------------------------------------------------------------------------------------------
export async function createSpace(h, { name = 'sov' } = {}) {
  const existing = await sovereign(h.dir);
  if (existing && existing !== h.by) throw new Error(`this space already has an owner (${existing}); a space has one sovereign`);
  return putKind(h, C.space, 'sov.space', `sov.space:${h.by}`, { name, owner: h.by });
}
export async function sovereign(dir) {
  const rows = (await liveKind(dir, 'sov.space')).sort((a, b) => a.pos - b.pos);
  return rows.length ? rows[0].by : null;   // the first writer of the space is its sovereign; later claimants are ignored
}
async function requireSovereign(h) {
  const sov = await sovereign(h.dir);
  if (!sov) throw new Error('no space yet: the owner runs createSpace first');
  if (sov !== h.by) throw new Error(`only the owner (${sov}) may do this; ${h.by} is not the sovereign`);
  return sov;
}

// ---- records (always sealed) -----------------------------------------------------------------------------------------------------
export async function putRecord(h, addr, body, { keysDir, update = false } = {}) {
  return say(h, update ? 'set' : 'add', addr, body, { seal: true, keysDir });
}

// ---- holder declarations -------------------------------------------------------------------------------------------------------
// withheld kinds: holder-authored kinds the owner's right of access does not reach (internal working notes, security flags). They are
// never hidden silently: the owner's denominator says "M withheld by holder".
export async function declareHolder(h, { withheld = [], why = '' } = {}) {
  return putKind(h, C.policy, 'sov.holder', `sov.holder:${h.by}`, { by: h.by, withheld, why });
}
async function withheldKinds(dir, by) {
  const r = (await liveKind(dir, 'sov.holder')).find((x) => x.by === by);
  return new Set(r ? r.body.withheld || [] : []);
}
// retention rules: [{ kind, minKeep, maxKeep?, basis }]; minKeep is the holder's own minimum (a statute, a contract), maxKeep a ceiling.
export async function declareRetention(h, { rules = [], defaultMin = null, defaultMax = null } = {}) {
  for (const r of rules) { if (r.minKeep) span(r.minKeep); if (r.maxKeep) span(r.maxKeep); }
  return putKind(h, C.policy, 'sov.retention', `sov.retention:${h.by}`, { by: h.by, rules, defaultMin, defaultMax });
}
async function ruleFor(dir, by, kind) {
  const r = (await liveKind(dir, 'sov.retention')).find((x) => x.by === by);
  if (!r) return { minKeep: null, maxKeep: null, basis: null };
  const rule = (r.body.rules || []).find((x) => x.kind === kind);
  return { minKeep: rule?.minKeep ?? r.body.defaultMin, maxKeep: rule?.maxKeep ?? r.body.defaultMax, basis: rule?.basis ?? null };
}

// ---- consent (the owner's lease) -----------------------------------------------------------------------------------------------
// retention: null (default: the holder may keep nothing) or { snapshot: true, keep: '7y' }
export async function consent(h, { to, scope = {}, can = ['read'], for: dur, until, purpose, strength = 'cooperative', audit = true, retention = null, now = Date.now() }) {
  await requireSovereign(h);
  if (!purpose || (Array.isArray(purpose) && !purpose.length)) throw new Error('consent needs a purpose: access is granted for a reason, and only for that reason');
  if (!dur && !until) throw new Error('every lease needs an expiry (for: "30d" or until: ISO)');
  if (!['cooperative', 'custodian'].includes(strength)) throw new Error('strength is cooperative or custodian');
  if (retention && retention.keep) span(retention.keep);
  return lend(h, { to, scope, can, until: until || iso(now + span(dur)), meta: { sov: 1, purpose, strength, audit, retention } });
}
// delegate: a holder with `delegate` passes on a narrower lease (a team lead to a team member). It can never widen scope, actions, time,
// retention, or switch off audit; it inherits the parent's purpose and strength.
export async function delegate(h, { parent, to, scope, can = ['read'], for: dur, until, now = Date.now() }) {
  const g = (await grantsFor(h.dir, h.by, { now })).find((x) => x.id === parent || x.addr === parent);
  if (!g) throw new Error('you hold no such grant');
  if (!g.valid.ok || !g.live) throw new Error(`that grant is not live: ${g.valid.ok ? 'expired' : g.valid.why}`);
  let u = until || (dur ? iso(now + span(dur)) : g.until);
  if (g.until && (!u || Date.parse(u) > Date.parse(g.until))) u = g.until;
  return lend(h, { to, scope: scope || g.scope, can, until: u, basis: [g.id], meta: { ...(g.meta || {}), audit: true, retention: null } });
}
// withdraw: end a lease (the grantor's retraction) and, if the lessee's key directory is given, destroy the leased key copies there.
export async function withdraw(h, grantId, { lesseeKeysDir } = {}) {
  const r = await revoke(h, grantId);
  let keysDestroyed = 0;
  if (lesseeKeysDir) for (const d of await liveKind(h.dir, 'sov.keydelivery')) if (d.body.grant === grantId && V.destroyKey(h.dir, d.body.bodyc, { keysDir: lesseeKeysDir })) keysDestroyed++;
  return { revoked: r.id, keysDestroyed };
}

// ---- authority --------------------------------------------------------------------------------------------------------------------
function covers(scope, addr) {
  if (scope.addr) return scope.addr === addr;
  if (scope.kind) return typeOf(addr) === scope.kind;
  if (scope.view) return false;   // views are not honoured here: a lease names an address, a kind, or the whole record
  return true;
}
const unexpired = (g, now) => !g.until || Date.parse(g.until) >= now;

// authority: may `reader` do `need` to what is live at addr, for `purpose`? Answers with the admitting grants and the strictest terms.
export async function authority(h, addr, { reader = h.by, now = Date.now(), need = 'read', purpose } = {}) {
  const live = h.liveAt(addr).filter((e) => e.kind !== 'retract');
  if (!live.length) return { allowed: false, reason: 'nothing-live' };
  const owners = [...new Set(live.map((e) => e.by))];
  const sov = await sovereign(h.dir);
  if (owners.includes(reader)) return { allowed: true, via: 'author', fields: null, owners };
  if (reader === sov) {   // the owner's right of access: everything about them, minus what the holder declared withheld (counted, not hidden)
    const kind = typeOf(addr);
    for (const o of owners) if ((await withheldKinds(h.dir, o)).has(kind)) return { allowed: false, reason: 'withheld-by-holder', via: 'sovereign', owners };
    return { allowed: true, via: 'sovereign', fields: null, owners };
  }
  const all = await grantsFor(h.dir, reader, { now });
  const admit = all.filter((g) => g.valid.ok && g.live && !g.gift
    && !(g.meta && g.meta.glassPolicy)                                   // an emergency policy is not itself a read grant
    && g.chain.every((l) => unexpired(l, now))
    && owners.includes(g.chain[0].from)                                  // the root must come from the owner of the data
    && g.can.includes(need)
    && g.chain.every((l) => covers(l.scope, addr))
    && (!g.meta || !g.meta.purpose || [].concat(g.meta.purpose).includes(purpose)));
  if (!admit.length) {
    const purposeBlocked = all.some((g) => g.valid.ok && g.live && owners.includes(g.chain[0].from) && g.can.includes(need) && g.chain.every((l) => covers(l.scope, addr)) && g.meta && g.meta.purpose);
    return { allowed: false, reason: purposeBlocked ? 'purpose-not-allowed' : 'no-lease', owners };
  }
  const fields = admit.some((g) => !g.scope.fields) ? null : [...new Set(admit.flatMap((g) => g.scope.fields))];
  const coop = admit.some((g) => !g.meta || g.meta.strength !== 'custodian');
  return { allowed: true, via: 'lease', fields, owners, strength: coop ? 'cooperative' : 'custodian', grants: admit.map((g) => g.id),
    glass: admit.some((g) => g.meta && g.meta.glass), audit: admit.some((g) => !g.meta || g.meta.audit !== false), retention: admit.map((g) => g.meta && g.meta.retention).find((r) => r && r.snapshot) || null };
}

// ---- reading, with audit ---------------------------------------------------------------------------------------------------------
async function writeAudit(h, body) {
  return putKind(h, C.read, 'sov.read', `audit:${h.by}:${nonce()}`, body, []);
}
// readRecord: the one way a non-owner reads. Returns { ok, current?, redacted?, unreadSealed?, reason? } and always leaves an audit entry
// for a non-owner. keysDir: the reader's own key store (cooperative leases need the leased key copy there).
// custodian: { keysDir, approve(req) -> bool|Promise<bool>, h? }: the owner's side; a custodian lease opens only if approve says yes.
export async function readRecord(h, addr, { keysDir, custodian, purpose, now = Date.now() } = {}) {
  const a = await authority(h, addr, { reader: h.by, now, purpose });
  const base = { reader: h.by, addr, at: iso(now), purpose: purpose || null };
  const ownerRead = a.allowed && (a.via === 'author' || a.via === 'sovereign');
  if (!a.allowed) {
    if (a.reason !== 'nothing-live') await writeAudit(h, { ...base, outcome: 'denied', reason: a.reason });
    return { ok: false, reason: a.reason };
  }
  let keys = keysDir;
  if (a.via === 'lease' && a.strength === 'custodian') {
    if (!custodian) { await writeAudit(h, { ...base, outcome: 'denied', reason: 'custodian-required', grants: a.grants }); return { ok: false, reason: 'custodian-required' }; }
    const yes = await custodian.approve({ reader: h.by, addr, purpose });
    if (custodian.h) await putKind(custodian.h, C.read, 'sov.custody', `audit:custody:${h.by}:${nonce()}`, { ...base, outcome: yes ? 'approved' : 'refused' }, []);
    if (!yes) { await writeAudit(h, { ...base, outcome: 'denied', reason: 'custodian-refused', grants: a.grants }); return { ok: false, reason: 'custodian-refused' }; }
    keys = custodian.keysDir;
  }
  const rec = await get(h.dir, addr, { keysDir: keys, who: h.by });
  let current = rec.current, redacted = [];
  if (a.fields && current && typeof current === 'object') {
    redacted = Object.keys(current).filter((k) => !a.fields.includes(k));
    current = Object.fromEntries(Object.entries(current).filter(([k]) => a.fields.includes(k)));
  }
  if (!ownerRead && a.audit) await writeAudit(h, { ...base, outcome: 'allowed', via: a.via, grants: a.grants, fields: a.fields || '*', strength: a.strength, glass: !!a.glass, unreadSealed: rec.unreadSealed });
  return { ok: true, current, redacted, unreadSealed: rec.unreadSealed, permanentlyDeleted: rec.permanentlyDeleted, via: a.via, strength: a.strength, glass: !!a.glass };
}

// ---- cooperative key delivery and enforcement ------------------------------------------------------------------------------------
// deliverKeys: the owner copies the per-object keys at addr into the lessee's key store, and records the delivery (no key in the log).
export async function deliverKeys(h, { to, addr, ownerKeysDir, toKeysDir, purpose, now = Date.now() }) {
  const a = await authority(h, addr, { reader: to, now, purpose });
  if (!a.allowed) throw new Error(`${to} holds no live lease for ${addr}${purpose ? ` for "${purpose}"` : ''} (${a.reason}); no key is delivered`);
  if (a.via === 'lease' && a.strength === 'custodian') throw new Error('a custodian lease never delivers a key: each read asks the owner');
  if (!a.owners.includes(h.by)) throw new Error('only an owner of the entry delivers its key');
  let n = 0;
  fs.mkdirSync(path.join(toKeysDir, 'obj'), { recursive: true, mode: 0o700 });
  for (const e of h.liveAt(addr)) {
    if (!e.body || e.body.sealed !== 2) continue;
    const src = path.join(V.paths(h.dir, ownerKeysDir).keys, 'obj', e.body.bodyc + '.key');
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, path.join(toKeysDir, 'obj', e.body.bodyc + '.key')); fs.chmodSync(path.join(toKeysDir, 'obj', e.body.bodyc + '.key'), 0o600);
    await putKind(h, C.delivery, 'sov.keydelivery', `keydelivery:${to}:${e.body.bodyc.slice(0, 16)}`, { to, addr, bodyc: e.body.bodyc, grant: (a.grants || [])[0] || null, at: iso(now) }, []);
    n++;
  }
  return { delivered: n };
}
// enforceLeases: run by a compliant lessee client: destroy every leased key whose lease no longer admits the reader (revoked, expired, orphaned, erased).
export async function enforceLeases(h, { keysDir, now = Date.now() }) {
  let destroyed = 0;
  for (const d of await liveKind(h.dir, 'sov.keydelivery')) {
    if (d.body.to !== h.by) continue;
    const a = await authority(h, d.body.addr, { reader: h.by, now, purpose: undefined });
    const purposeless = a.allowed || a.reason === 'purpose-not-allowed';   // a purpose mismatch is per-read; only a dead lease destroys the key
    if (!purposeless && V.destroyKey(h.dir, d.body.bodyc, { keysDir })) destroyed++;
  }
  return { destroyed };
}

// ---- break-glass -----------------------------------------------------------------------------------------------------------------
// The owner pre-declares: who (a writer or group) may open an emergency read, over what scope, for at most how long, valid until when.
export async function declareEmergency(h, { to, scope = {}, maxFor = '24h', for: dur = '1y', fields, now = Date.now() }) {
  await requireSovereign(h);
  span(maxFor);
  return lend(h, { to, scope: fields ? { ...scope, fields } : scope, can: ['read', 'delegate'], until: iso(now + span(dur)), meta: { sov: 1, glassPolicy: true, maxFor, purpose: 'emergency', audit: true, strength: 'cooperative' } });
}
// breakGlass: the invoker states a reason; each policy that names them yields a short self-issued read lease, flagged, that the owner reviews.
export async function breakGlass(h, { reason, for: dur = '1h', now = Date.now() }) {
  if (!reason || String(reason).trim().length < 8) throw new Error('break-glass needs a reason of at least a few words; it is read by the owner afterwards');
  const policies = (await grantsFor(h.dir, h.by, { now })).filter((g) => g.meta && g.meta.glassPolicy && g.valid.ok && g.live && g.chain.every((l) => unexpired(l, now)));
  if (!policies.length) throw new Error('no emergency policy names you: the owner has not allowed break-glass for you');
  const out = [];
  for (const p of policies) {
    const ms = Math.min(span(dur), span(p.meta.maxFor), p.until ? Date.parse(p.until) - now : Infinity);
    if (ms <= 0) continue;
    const until = iso(now + ms);
    const g = await lend(h, { to: h.by, scope: p.scope, can: ['read'], until, basis: [p.id], meta: { sov: 1, glass: true, purpose: 'emergency', reason, strength: 'cooperative', audit: true, retention: null } });
    const ge = await putKind(h, C.glass, 'sov.glass', `glass:${h.by}:${nonce()}`, { by: h.by, reason, at: iso(now), until, grant: g.id, policy: p.id, scope: p.scope }, []);
    out.push({ grant: g.id, glass: ge.addr, until, scope: p.scope });
  }
  if (!out.length) throw new Error('every emergency policy that names you has already run out');
  return out;
}
export async function pendingGlass(dir) {
  const reviews = new Set((await liveKind(dir, 'sov.glass.review')).map((r) => r.body.glass));
  return (await liveKind(dir, 'sov.glass')).filter((g) => !reviews.has(g.addr)).map((g) => ({ glass: g.addr, ...g.body }));
}
// reviewGlass: the owner's after-the-fact answer. 'contest' also ends it by revoking the emergency policy the invoker stood on.
export async function reviewGlass(h, glassAddr, { verdict = 'ok', note = '', now = Date.now() }) {
  await requireSovereign(h);
  const g = (await liveKind(h.dir, 'sov.glass')).find((x) => x.addr === glassAddr);
  if (!g) throw new Error('no such emergency entry');
  if (!['ok', 'contest'].includes(verdict)) throw new Error('verdict is ok or contest');
  const e = await putKind(h, C.review, 'sov.glass.review', `glassreview:${hash(glassAddr)}`, { glass: glassAddr, by: g.body.by, verdict, note, at: iso(now) }, []);
  if (verdict === 'contest') await revoke(h, g.body.policy);
  return e;
}

// ---- gifts, adoption, dispute ----------------------------------------------------------------------------------------------------
// gift: a COPY the recipient authors and owns (sealed under the recipient's key). It carries where it came from and survives the owner's delete.
export async function gift(h, { addr, to, keysDir, toKeysDir, note = '' }) {
  const a = await authority(h, addr, { reader: h.by });
  if (!a.allowed) throw new Error(`you may not read ${addr}: ${a.reason}`);
  const src = h.liveAt(addr).filter((e) => e.kind !== 'retract')[0];
  const rec = await get(h.dir, addr, { keysDir, who: h.by });
  if (rec.unreadSealed) throw new Error('part of that record cannot be opened with the key store given; a gift needs the whole content');
  const giftAddr = `gift:${hash(`${h.by}|${addr}|${to.by}`)}:${nonce()}`;
  const copy = await say(to, 'add', giftAddr, { copiedFrom: { addr, by: src.by, id: src.id, at: iso(Date.now()) }, note, content: rec.current }, { seal: true, keysDir: toKeysDir });
  await putKind(h, C.gift, 'sov.gift', `sov.gift:${hash(giftAddr)}`, { addr, to: to.by, giftAddr, note, at: iso(Date.now()) }, []);
  return { giftAddr, entry: copy.id };
}
// adopt: the owner takes a holder's note into their own record as a copy they author (the original stays the holder's).
export async function adopt(h, { addr, keysDir, as }) {
  await requireSovereign(h);
  const src = h.liveAt(addr).filter((e) => e.kind !== 'retract');
  if (!src.length) throw new Error(`nothing live at ${addr}`);
  const rec = await get(h.dir, addr, { keysDir, who: h.by });
  if (rec.unreadSealed) throw new Error('the holder has not delivered the key for that note; ask them to deliver it first');
  const target = as || `adopted:${hash(addr)}`;
  await putRecord(h, target, { adoptedFrom: { addr, by: src[0].by, id: src[0].id }, content: rec.current }, { keysDir });
  return { addr: target };
}
export async function dispute(h, addr, { claim, now = Date.now() }) {
  if (!claim) throw new Error('a dispute states a claim');
  const live = h.liveAt(addr).filter((e) => e.kind !== 'retract');
  return putKind(h, C.dispute, 'sov.dispute', `dispute:${nonce()}`, { addr, by: h.by, against: [...new Set(live.map((e) => e.by))], claim, at: iso(now) }, []);
}
export async function disputesOn(dir, addr) { return (await liveKind(dir, 'sov.dispute')).filter((d) => d.body.addr === addr).map((d) => ({ id: d.id, ...d.body })); }

// ---- retention -------------------------------------------------------------------------------------------------------------------
// retainSnapshot: the holder keeps a copy of what it was allowed to read, ONLY if a live lease allows a snapshot. Its own key, its own namespace.
export async function retainSnapshot(h, { addr, keysDir, now = Date.now() }) {
  // find a lease that allows a snapshot, whatever its stated purpose; the snapshot is read under that purpose
  const leases = (await grantsFor(h.dir, h.by, { now })).filter((g) => g.valid.ok && g.live && g.meta && g.meta.retention && g.meta.retention.snapshot && g.chain.every((l) => unexpired(l, now)) && g.chain.every((l) => covers(l.scope, addr)));
  if (!leases.length) throw new Error(`${h.by} may not keep a copy of ${addr}: no live lease from its owner allows a retained snapshot (the default is that a holder keeps nothing)`);
  const lease = leases[0];
  const purpose = [].concat(lease.meta.purpose)[0];
  const r = await readRecord(h, addr, { keysDir, purpose, now });
  if (!r.ok) throw new Error(`cannot read ${addr}: ${r.reason}`);
  if (r.unreadSealed) throw new Error('the key for part of that record is not in your key store; nothing was kept');
  const src = h.liveAt(addr).filter((e) => e.kind !== 'retract')[0];
  const kind = typeOf(addr);
  const rule = await ruleFor(h.dir, h.by, kind);
  const consentKeep = lease.meta.retention.keep ? span(lease.meta.retention.keep) : 0;
  const holderMin = rule.minKeep ? span(rule.minKeep) : 0;
  const keep = Math.max(consentKeep, holderMin);
  const snapAddr = `snap:${hash(`${h.by}|${addr}`)}:${nonce()}`;
  await say(h, 'add', snapAddr, { source: { addr, by: src.by, id: src.id }, takenAt: iso(now), content: r.current, redacted: r.redacted }, { seal: true, keysDir });
  const meta = await putKind(h, C.fig, 'sov.retained', `ret:${snapAddr}`, {
    holder: h.by, owner: src.by, snap: snapAddr, source: addr, kind, takenAt: iso(now), keepUntil: iso(now + keep),
    maxUntil: rule.maxKeep ? iso(now + span(rule.maxKeep)) : null,
    statutory: holderMin > consentKeep, basis: holderMin > consentKeep ? rule.basis : 'owner consent', lease: lease.id, gone: false }, []);
  return { snap: snapAddr, retained: meta.id, keepUntil: iso(now + keep), statutory: holderMin > consentKeep };
}
export async function placeHold(h, snapAddr, { reason, now = Date.now() }) {
  if (!reason) throw new Error('a legal hold states its reason');
  const own = (await liveKind(h.dir, 'sov.retained')).find((r) => r.body.snap === snapAddr && r.by === h.by);
  if (!own) throw new Error('you hold no such snapshot');
  return putKind(h, C.fig, 'sov.hold', `hold:${snapAddr}`, { snap: snapAddr, holder: h.by, active: true, reason, at: iso(now) }, []);
}
export async function releaseHold(h, snapAddr, { now = Date.now() } = {}) {
  const cur = (await liveKind(h.dir, 'sov.hold')).find((r) => r.body.snap === snapAddr && r.by === h.by);
  if (!cur) throw new Error('no hold to release');
  return putKind(h, C.fig, 'sov.hold', `hold:${snapAddr}`, { ...cur.body, active: false, releasedAt: iso(now) }, []);
}
const activeHold = (holds, snap) => holds.find((x) => x.body.snap === snap && x.body.active);

// owner-side expiry: records of a kind older than `after` are erased by the owner's own sweep.
export async function setExpiry(h, { kind, after }) {
  await requireSovereign(h); span(after);
  return putKind(h, C.policy, 'sov.expiry', `sov.expiry:${kind}`, { kind, after }, []);
}

// erasePlan: what an erase of addr would and would not do, said plainly.
export async function erasePlan(h, addr, { now = Date.now() } = {}) {
  const holds = await liveKind(h.dir, 'sov.hold');
  const retained = (await liveKind(h.dir, 'sov.retained')).filter((r) => r.body.source === addr && !r.body.gone).map((r) => {
    const hold = activeHold(holds, r.body.snap);
    const until = Date.parse(r.body.keepUntil);
    return { holder: r.body.holder, snap: r.body.snap, keepUntil: r.body.keepUntil, statutory: r.body.statutory, basis: r.body.basis, maxUntil: r.body.maxUntil,
      status: hold ? `legal hold: ${hold.body.reason}` : until > now ? `kept until ${r.body.keepUntil}` : 'minimum elapsed: destroyed at its next sweep' };
  });
  const gifts = (await liveKind(h.dir, 'sov.gift')).filter((g) => g.body.addr === addr).map((g) => ({ to: g.body.to, giftAddr: g.body.giftAddr, note: 'a gift is a copy they own; erasing does not reach it' }));
  const sealedOwn = h.liveAt(addr).filter((e) => e.by === h.by);
  return { addr, willDestroyNow: sealedOwn.length, retained, gifts, limit: 'The network stops holding the bytes and cannot read them. A lessee who already decrypted keeps what they saw; a gift survives; a holder\'s retained copy stays until its minimum elapses and any legal hold is lifted.' };
}
// erase: the owner permanently destroys the live record now, leaves an erasure request for every holder to honour, and returns the plan.
export async function erase(h, addr, { keysDir, now = Date.now() } = {}) {
  await requireSovereign(h);
  const plan = await erasePlan(h, addr, { now });
  const r = await forgetPermanent(h, addr, { keysDir });
  await putKind(h, C.erasure, 'sov.erasure', `erasure:${hash(addr)}`, { addr, owner: h.by, at: iso(now), tombstone: r.tombstone }, []);
  // lease key copies for this record are dead on the lessee's next enforceLeases (nothing is live at the address any more)
  return { ...plan, done: r.done };
}

// sweep: run by any writer for what it holds. A holder destroys snapshots whose time has come; the owner's own expiry erases old records.
export async function sweep(h, { keysDir, now = Date.now() } = {}) {
  const destroyed = [], kept = [];
  const holds = await liveKind(h.dir, 'sov.hold');
  const erasures = await liveKind(h.dir, 'sov.erasure');
  for (const r of (await liveKind(h.dir, 'sov.retained')).filter((x) => x.by === h.by && !x.body.gone)) {
    const b = r.body;
    const hold = activeHold(holds, b.snap);
    if (hold) { kept.push({ snap: b.snap, why: `legal hold: ${hold.body.reason}` }); continue; }
    const requested = erasures.some((e) => e.body.addr === b.source && e.body.owner === b.owner);
    const minOver = now >= Date.parse(b.keepUntil), maxOver = b.maxUntil && now >= Date.parse(b.maxUntil);
    let why = null;
    if (maxOver) why = 'maximum retention elapsed';
    else if (requested && minOver) why = 'owner erased the source and the minimum has elapsed';
    if (!why) { kept.push({ snap: b.snap, why: requested ? `erasure requested; minimum runs to ${b.keepUntil}${b.statutory ? ' (' + b.basis + ')' : ''}` : `no erasure request; held to ${b.maxUntil || 'no maximum'}` }); continue; }
    await forgetPermanent(h, b.snap, { keysDir });
    await putKind(h, C.fig, 'sov.retained', r.addr, { ...b, gone: true, goneAt: iso(now), why }, []);
    destroyed.push({ snap: b.snap, why });
  }
  const sov = await sovereign(h.dir);
  if (sov === h.by) {
    for (const p of await liveKind(h.dir, 'sov.expiry')) {
      const ms = span(p.body.after);
      const seen = new Map();
      for (const e of h.all().filter((x) => x.by === h.by && x.kind === p.body.kind && !x.retracted)) seen.set(e.addr, Math.max(seen.get(e.addr) || 0, Date.parse(e.at)));
      for (const [addr, at] of seen) {
        if (now - at < ms || !h.liveAt(addr).some((e) => e.by === h.by)) continue;
        const r = await erase(h, addr, { keysDir, now });
        destroyed.push({ addr, why: `expired after ${p.body.after}`, retainedElsewhere: r.retained.length });
      }
    }
  }
  return { destroyed, kept };
}

// ---- reports ---------------------------------------------------------------------------------------------------------------------
export async function auditReport(dir, { reader, addr, since } = {}) {
  const rows = [...await liveKind(dir, 'sov.read'), ...await liveKind(dir, 'sov.custody')]
    .map((r) => r.body).filter((b) => (!reader || b.reader === reader) && (!addr || b.addr === addr) && (!since || b.at >= since))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  const byReader = {};
  for (const b of rows) { const s = (byReader[b.reader] ||= { allowed: 0, denied: 0, approved: 0, refused: 0, glass: 0 }); if (b.outcome === 'allowed') s.allowed++; else if (b.outcome === 'denied') s.denied++; else if (b.outcome === 'approved') s.approved++; else if (b.outcome === 'refused') s.refused++; if (b.glass) s.glass++; }
  return { entries: rows, byReader };
}
// overview: the owner's one card.
export async function overview(h, { now = Date.now() } = {}) {
  const sov = await requireSovereign(h);
  const leases = (await liveKind(h.dir, 'grant')).filter((g) => g.body.meta && g.body.meta.sov && g.body.from === sov && !g.body.meta.glassPolicy)
    .map((g) => ({ id: g.id, to: g.body.to, scope: g.body.scope, can: g.body.can, until: g.body.until, purpose: g.body.meta.purpose, strength: g.body.meta.strength, retention: g.body.meta.retention,
      state: g.body.until && Date.parse(g.body.until) < now ? 'expired' : (g.body.until && Date.parse(g.body.until) - now < 7 * 864e5 ? 'expires within 7 days' : 'live') }));
  const emergency = (await liveKind(h.dir, 'grant')).filter((g) => g.body.meta && g.body.meta.glassPolicy && g.body.from === sov).map((g) => ({ id: g.id, to: g.body.to, scope: g.body.scope, maxFor: g.body.meta.maxFor, until: g.body.until }));
  const holds = await liveKind(h.dir, 'sov.hold');
  const retained = (await liveKind(h.dir, 'sov.retained')).filter((r) => r.body.owner === sov && !r.body.gone).map((r) => ({ holder: r.body.holder, source: r.body.source, keepUntil: r.body.keepUntil, statutory: r.body.statutory, hold: !!activeHold(holds, r.body.snap) }));
  const withheld = {};
  for (const e of h.all().filter((x) => x.by !== sov && !x.retracted && x.kind !== 'retract' && !x.kind.startsWith('sov.') && x.kind !== 'grant' && x.kind !== 'group' && x.kind !== 'kind')) {
    if ((await withheldKinds(h.dir, e.by)).has(typeOf(e.addr))) withheld[e.by] = (withheld[e.by] || 0) + 1;
  }
  return { owner: sov, leases, emergency, pendingGlass: await pendingGlass(h.dir), reads: (await auditReport(h.dir)).byReader, retained,
    gifts: (await liveKind(h.dir, 'sov.gift')).map((g) => ({ to: g.body.to, addr: g.body.addr })), withheldByHolder: withheld };
}
