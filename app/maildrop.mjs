// maildrop.mjs: people send a network's locked pieces to each other BY MAIL, each into the other's own mailbox. No shared account, no shared place. PROTOTYPE: tested against a stand-in for Gmail's
// calls with several accounts (test/mail-world.mjs, test/maildrop.test.mjs); never against Google. See MAIL-DROP.md for what is claimed, what was attacked and what is open.
//
// THE MODEL
//   Each member has a DROP ADDRESS: their own address with a random tag after a plus, `name+k3x9q2m7p4v8c2dw@gmail.com`. Mail to it lands in that member's inbox, whatever follows the plus.
//   To WRITE to a member: send them each piece, as mail, to their drop address (mailtoCarrier). Needs only Google's send permission, which cannot read, list, change or delete anything.
//   To READ: the member's own device files the mail that arrived for the tag into its own label (gmail.mjs `arrive`), and then reads it as any mailbox of its own (mailstore.mjs).
//   A member's mailbox is therefore only ever written to by its owner and by senders who can add mail and nothing else: nobody can delete what another member holds.
//   mailDropCarrier puts the two together as ONE route, which is all the engine needs to see: list / get from the member's own mailbox, putNew to every other member.
//
// WHAT THIS IS NOT
//   Not a hidden place. The tag does not stop anyone mailing the address (Gmail delivers whatever follows the plus): it only tells this device which mail is the network's. Whoever knows the tag can send
//   junk that is filed and then refused by the sealed layer above (harmless, and it costs space). Google sees who writes to whom, when, and how much. The sender's own Sent folder keeps a copy of each piece.
//   WHO THE PEERS ARE is not decided here: `peers()` is given. The engine side must take them from the founder only (an address a guest could add is a place to send everyone's locked data).
import { SHARD, shardMessage, NOTE_SENT, sha, buildPack } from './mailstore.mjs';

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export const TAG = /^[a-z2-7]{16}$/;   // regex-ok: the shape of an address part, not language
const ADDRESS = /^([^\s@+]+)(\+[^\s@]*)?@([^\s@]+\.[^\s@]+)$/;   // regex-ok: the shape of an email address, not language

/** a fresh tag: 16 characters of 5 bits, so 80 bits. Nobody guesses it; it is a filter key and a capability to send junk, not a secret (every member, and Google, sees it) */
export function newTag() { const b = crypto.getRandomValues(new Uint8Array(16)); return [...b].map((x) => B32[x & 31]).join(''); }
const parts = (address) => { const m = ADDRESS.exec(String(address).trim()); return m ? { local: m[1], domain: m[3].toLowerCase() } : null; };
/** `name@gmail.com` + a tag -> `name+tag@gmail.com`; an address that already has a plus part loses it */
export function dropAddress(address, tag) {
  const p = parts(address); if (!p) throw new Error('not an email address'); if (!TAG.test(tag)) throw new Error('a tag is 16 letters and digits');
  return `${p.local}+${tag}@${p.domain}`;
}
/** `name+tag@gmail.com` -> { address: 'name@gmail.com', tag }, or null when it is not a drop address */
export function parseDrop(drop) {
  const m = ADDRESS.exec(String(drop).trim()); if (!m || !m[2]) return null; const tag = m[2].slice(1);
  return TAG.test(tag) ? { address: `${m[1]}@${m[3].toLowerCase()}`, tag } : null;
}

/** WHO TO SEND TO, from a view of the log: the drop addresses the FOUNDER named (a `place+` entry of kind "maildrop"), one per member, valid, and not this device's own. An address that a guest wrote, or
 *  that is not a drop address, is ignored: an address anyone could add would be a place to send everyone's locked data. At most `max` (a typed gap: a hand-set cap, so one entry cannot make a mailbox send a thousand copies).
 *  The engine's own check is stricter (the entry's signature, and the kind listed as founder-only); this is the part that can be tested without it. A retraction counts only if the founder wrote it. */
export function peersFromLog(view, { self = '', max = 50 } = {}) {
  const out = new Set(), taken = new Set(view.filter((e) => e.op === 'retract' && e.body && !String(e.writer).startsWith('guest.')).map((e) => e.body.of));   // an address the founder has since retracted is no longer sent to
  for (const e of view) {
    if (e.op !== 'place+' || !e.body || e.body.kind !== 'maildrop' || String(e.writer).startsWith('guest.') || taken.has(e.id)) continue;
    const d = typeof e.body.address === 'string' ? e.body.address.trim() : ''; if (!parseDrop(d) || d === self) continue;
    out.add(d); if (out.size >= max) break;
  }
  return [...out];
}

/** how long to hold what is to be sent so that a day's sending stays under a limit: each flush is at least one message to each of `peers`, so the gap is a day's length times the peers, over `perDay`.
 *  Typed gap: Google's limit for an ordinary Gmail account was not found (Workspace: 2,000 a day), so the caller says what it is. */
export const windowFor = ({ peers, perDay }) => Math.ceil(86_400_000 * Math.max(1, peers) / Math.max(1, perDay));

/** Write-only: a route that SENDS to one member's drop address. list names what was sent or is waiting to be (so the engine does not send it again), get finds nothing, del cannot. `memory` is this
 *  device's own record (a Map; in a real build it is kept with its secrets, or a reload loses what is waiting) of what went where and what is queued.
 *  BATCHING. With windowMs > 0 what the engine puts is queued, and goes as ONE pack (the same pack a mailbox makes when it tidies) when the oldest has waited windowMs, or the queue is as big as a message,
 *  or flush() is called: a day of edits is a few messages, not thousands. The first thing ever sent to a member goes at once, so that someone just invited is not kept waiting. windowMs 0 (the default)
 *  sends each object as it comes. A reader needs nothing different: a pack is read as any mailbox's is. The price is delay: a change can wait windowMs before anyone else has it. */
export function mailtoCarrier({ to, sender, shard = SHARD, memory = new Map(), windowMs = 0, maxBytes = shard, clock = () => Date.now() }) {
  if (!parseDrop(to)) throw new Error('a drop address is needed: name+<16 letters or digits>@host');
  const slot = (k) => { const key = `${k} ${to}`; if (!memory.has(key)) memory.set(key, new Map()); return memory.get(key); };
  const sent = () => slot('sent'), some = () => slot('part'), queue = () => slot('queue');   // name -> whole hash;  name -> the pieces that already went;  name -> bytes waiting
  const state = () => { if (!memory.has(`state ${to}`)) memory.set(`state ${to}`, { since: 0, inflight: null }); return memory.get(`state ${to}`); };
  const ok = (name) => { if (!/^[^\s]{1,512}$/.test(name)) throw new Error(`${name} is not a name a mailbox can keep`); };   // regex-ok: an object name has no spaces

  /** one object (a pack is one) as pieces of mail, the last first and piece 0 last; resumes where a failure left off */
  async function post(name, bytes) {
    const whole = await sha(bytes), count = Math.max(1, Math.ceil(bytes.length / shard)), gone = some().get(name) || new Set();
    for (const i of [...Array(count).keys()].reverse()) {
      if (gone.has(i)) continue;
      const p = bytes.subarray(i * shard, (i + 1) * shard);
      await sender.send(shardMessage({ name, index: i, count, total: bytes.length, whole, part: await sha(p), bytes: p, to, note: NOTE_SENT })); gone.add(i); some().set(name, gone);
    }
    some().delete(name);
  }
  const waiting = () => [...queue().values()].reduce((n, b) => n + b.length, 0);
  /** send what is waiting. A pack is built once and kept until it has gone, so a retry sends the same pack, not a new one. */
  async function flush() {
    const st = state(); const q = queue();
    if (!st.inflight) {
      if (!q.size) return 0;
      const objs = [...q].map(([n, bytes]) => ({ n, bytes }));
      if (objs.length === 1) st.inflight = { name: objs[0].n, body: objs[0].bytes, names: [objs[0].n] };
      else { const pk = await buildPack(objs); st.inflight = { name: pk.name, body: pk.body, names: objs.map((x) => x.n) }; }
    }
    const { name, body, names } = st.inflight; await post(name, body);
    for (const n of names) { sent().set(n, await sha(q.get(n))); q.delete(n); }
    st.inflight = null; st.since = 0; st.sentOnce = true; return names.length;
  }
  const due = () => { const st = state(), n = queue().size; return n > 0 && (!st.sentOnce || windowMs === 0 || waiting() >= maxBytes || (st.since && clock() - st.since >= windowMs)); };
  return {
    to, verify: false,   // what it sent is in someone else's mailbox: it cannot be read back, and the engine must not take that for damage
    flush, waiting: () => ({ objects: queue().size, bytes: waiting(), since: state().since || 0 }),
    async list() { if (due() || state().inflight) await flush(); return [...new Set([...sent().keys(), ...queue().keys()])]; },
    async get() { return null; },
    async putNew(name, bytes) {
      ok(name); const whole = await sha(bytes), had = sent().get(name) ?? (queue().has(name) ? await sha(queue().get(name)) : undefined);
      if (had) { if (had === whole) return; throw Object.assign(new Error(`${name} was sent with different bytes; carriers never overwrite`), { status: 409 }); }
      queue().set(name, bytes); if (!state().since) state().since = clock();
      if (due()) await flush();
    },
    async del() { throw Object.assign(new Error('a drop cannot take back what it sent'), { status: 501 }); },
  };
}

/** ONE route for the engine. `own` is this member's own mailbox as a carrier (arrival filing on), or null for a device that only drops. `peers()` the other members' drop addresses, never this one's.
 *  `to(address)` a mailtoCarrier. A piece counts as held here only when it is in the own mailbox or has gone to EVERY current peer, so a member who appears later is sent the history. */
export function mailDropCarrier({ own = null, peers, to }) {
  const made = new Map(), at = (a) => { if (!made.has(a)) made.set(a, to(a)); return made.get(a); };
  const every = async () => { const ps = [...new Set(peers())], per = await Promise.all(ps.map(async (a) => new Set(await at(a).list()))); if (!ps.length) return []; return [...per[0]].filter((n) => per.every((s) => s.has(n))); };
  return {
    verify: false,   // the names it lists were mostly sent to other members' mailboxes
    peers: () => [...new Set(peers())],
    async list() { return [...new Set([...(own ? await own.list() : []), ...(await every())])]; },
    async get(name) { return own ? own.get(name) : null; },
    async putNew(name, bytes) {
      const failed = [];
      for (const a of new Set(peers())) { try { await at(a).putNew(name, bytes); } catch (e) { failed.push(`${a.split('+')[0]}: ${e && e.message || e}`); } }   // every peer is tried; the ones that failed are tried again at the next pass
      if (failed.length) throw Object.assign(new Error(`could not send to ${failed.length} ${failed.length === 1 ? 'member' : 'members'}: ${failed.join('; ')}`), { status: 502 });
    },
    async flush() { let n = 0; for (const c of made.values()) n += await c.flush(); return n; },   // send everything waiting, now: when the person leaves or asks
    pending: () => { let objects = 0, bytes = 0; for (const c of made.values()) { const w = c.waiting(); objects += w.objects; bytes += w.bytes; } return { objects, bytes }; },
    async del(name) { if (own && own.del) return own.del(name); },
    ...(own && own.compact ? { compact: (o) => own.compact(o), shouldCompact: (o) => own.shouldCompact(o), compactIfDue: (o) => own.compactIfDue(o) } : {}),
    ...(own && own.getRange ? { getRange: (n, a, b) => own.getRange(n, a, b) } : {}),
  };
}
