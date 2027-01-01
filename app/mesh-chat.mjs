// mesh-chat.mjs: messages over a MeshCore radio (meshcore.mjs), kept in the log as radio-chat.mjs keeps LXMF's: what a radio heard (`mesh+`), what this person's
// devices ask to send (`mesh-out+`), and what the radio did with it (`mesh-done+`). So a phone with no radio writes too, and the device beside the radio sends.
// Kinds of their own, not radio-chat's: an older Foldbase holding an LXMF radio would mark a mesh message "not a radio address" and it would never be sent.
import { roomFor, bytesOf, carried } from './meshcore.mjs';
import { MARK, MARK2, GONE, levelOf, saysOf, fromText } from './few-bytes.mjs';
import { isData } from './mesh-data.mjs';
import { START, link, sumOf } from './mesh-referents.mjs';
import { SEAL, seal, most, open, newKey, isKey, sealAfter, openAfter, sealShake, openShake, HEADS } from './mesh-seal.mjs';
import * as H from './mesh-shake.mjs';

export const PEER = (s) => typeof s === 'string' && s.length <= 80 && (s.startsWith('c:') ? s.length > 2 : s.startsWith('n:') && s.length === 66 && [...s.slice(2)].every((c) => '0123456789abcdef'.includes(c)));
export const PER_MINUTE = 20;               // typed gap: anyone in range may write, so only so much is kept in a minute. The rest waits in the radio
export const STALE = 24 * 3_600_000;        // typed gap: a message that waited longer than this for a radio is not sent as if it were new
const CUT = 'its end is cut off', ASKED = 'This message could not be read here. It was asked for again.';
const id = () => [...globalThis.crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** who can read packed messages, and how small (`fb`: 1, or 2 with the model): as the last thing they sent says */
export const packers = (entries) => new Map(entries.filter((e) => e.op === 'mesh+' && e.body.peer[0] === 'n').map((e) => [e.body.peer, e.body.fb || 0]));
/* ---- the horizon: what both sides are sure to hold ----
   Theirs that came is held by both: they wrote it. Mine is, once they named it or pointed at it. A radio's receipt is not enough: it says the radio took it, not that a
   Foldbase kept it. So a message that was lost is never pointed at, and whatever is lost, the next one still opens. */
export const KEPT = 1000;                    // typed gap: how many of the newest messages of each side can be pointed at
export const WORTH = 40;                     // typed gap: letters in a message of theirs from which on it is named to them, which costs a byte. They may then point at it
const all = (e) => !e.body.wire && !e.body.cut && !e.body.bare && !e.body.noise && !e.body.shut;      // opened, not cut short, and not from somebody who may only hold their radio: the same text on both sides
const talk = (entries, peer) => { const off = new Set(entries.filter((e) => e.op === 'retract').map((e) => e.body.of)); return entries.filter((e) => (e.op === 'mesh+' || e.op === 'mesh-out+') && e.body.peer === peer && !off.has(e.id) && all(e)); };
const heard = (l) => l.filter((e) => e.op === 'mesh+').slice(-KEPT), said = (l) => l.filter((e) => e.op === 'mesh-out+').slice(-KEPT), textOf = (e) => String(e.body.x);
/* THE TALK A MESSAGE COMES AFTER. Each message packed after a talk says the sum of it, and `on` keeps here which message was its last. So the talk behind any message is that
   one, the one it came after, and so on back: the same on both sides, whatever was lost or crossed on the way, since each step was one both had. */
export const LOOK = 64;                      // typed gap: among how many of the newest messages the last one of a talk is looked for. A talk itself goes back to its first message
/** of(id): the talk that ends with that message, { sum, whole, texts() }, newest last. whole: nothing in it was removed here, or never opened. If it is not, its sum is still known, so that a message after it is refused and not taken for another */
function talks(entries, peer) {
  const off = new Set(entries.filter((e) => e.op === 'retract').map((e) => e.body.of)), by = new Map(), on = new Map(), at = new Map();
  for (const e of entries) { if ((e.op === 'mesh+' || e.op === 'mesh-out+') && e.body.peer === peer) { by.set(e.body.id, e); if (e.op === 'mesh+' && e.body.on) on.set(e.body.id, e.body.on); } else if (e.op === 'mesh-done+' && e.body.on) on.set(e.body.of, e.body.on); }
  const back = (id, stop) => { const o = [], seen = new Set(); for (let i = id; i && !seen.has(i) && !(stop && at.has(i)); i = on.get(i)) { seen.add(i); o.push(i); } return o; };
  return (id) => {
    for (const i of back(id, true).reverse()) { const e = by.get(i), b = at.get(on.get(i)) || { h: START, whole: true }; at.set(i, { h: e ? link(b.h, textOf(e)) : b.h, whole: b.whole && !!e && !off.has(e.id) && all(e) }); }
    const { h, whole } = at.get(id); return { sum: sumOf(h), whole, texts: () => back(id).reverse().map((i) => textOf(by.get(i))) };
  };
}
/** all this device has of a talk: what a pointer from them, or the sum of a talk (`sum`, as their message says it), is looked up in. `ids`: of `talks` */
export const heldWith = (entries, peer, sum) => {
  const l = talk(entries, peer), of = talks(entries, peer), fit = sum === undefined ? [] : entries.filter((e) => (e.op === 'mesh+' || e.op === 'mesh-out+') && e.body.peer === peer && all(e)).slice(-LOOK).map((e) => [e.body.id, of(e.body.id)]).filter(([, t]) => t.sum === sum);
  return { mine: said(l).map(textOf), theirs: heard(l).map(textOf), talks: fit.map(([, t]) => ({ sum, texts: t.whole ? t.texts() : null })), ids: fit.map(([i]) => i) };
};
/** `more`, for words.pack: what may be pointed at, what is to be named, and whether something they pointed at is missing here. `name`: the id of the one named; `on`: of the last message of the talk */
export function horizon(entries, peer) {
  if (peer[0] !== 'n') return { more: {}, name: null, on: null };
  const from = entries.filter((e) => e.op === 'mesh+' && e.body.peer === peer), has = new Set(from.flatMap((e) => e.body.named || [])), to = new Set(entries.filter((e) => e.op === 'mesh-out+' && e.body.peer === peer).map((e) => e.body.id));
  const cut = entries.findLastIndex((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.lost), after = cut < 0 ? entries : [...entries.slice(cut), ...entries.slice(0, cut).filter((e) => e.op === 'retract')], l = talk(after, peer);
  const came = entries.filter((e) => e.op === 'mesh-done+' && e.body.got === true && to.has(e.body.of)), told = new Set(came.map((e) => e.body.named).filter(Boolean));
  /* what they may build on and is no longer whole here: a message that could not be opened for it, or one that both had and was removed here. They are told, once */
  const had = new Set(entries.filter((e) => (e.op === 'mesh+' && e.body.peer === peer) || (e.op === 'mesh-out+' && has.has(e.body.id))).map((e) => e.id)), gone = entries.findLastIndex((e) => (e.op === 'mesh+' && e.body.peer === peer && e.body.gone) || (e.op === 'retract' && had.has(e.body.of)));
  const both = l.filter((e) => e.op === 'mesh+' || has.has(e.body.id)), of = talks(entries, peer), near = both.slice(-LOOK).map((e) => [e.body.id, of(e.body.id)]), last = near.findLast(([, t]) => t.whole), long = last && last[1].texts(), sure = last && near.every(([, t]) => t.sum !== last[1].sum || (t.whole && t.texts().join('\n\n') === long.join('\n\n')));
  const lost = gone >= 0 && !came.some((e) => e.body.lost && entries.indexOf(e) > gone), next = heard(l).filter((e) => !told.has(e.body.id) && [...textOf(e)].length >= WORTH).at(-1);
  return { name: next ? next.body.id : null, on: sure ? last[0] : null, more: { talk: sure ? long : null, lost, name: next ? textOf(next) : null, shared: both.slice(-KEPT).map(textOf) } };
}
/** how a text goes on the air. To another Foldbase: packed, if that is shorter. To a person who may have one: plain, and the mark that says we do. To a channel: plain, since all sorts read it. */
export async function onAir(peer, text, { words, level = 0, more = {} }) {
  if (peer[0] === 'c') return text;
  if (level && words) { const z = await words.pack(text, level, more).catch(() => null); if (z && bytesOf(z) < bytesOf(text)) return z; }
  return bytesOf(text) < roomFor(peer) ? text + (words && await words.level().catch(() => 1) > 1 ? MARK2 : MARK) : text;
}

/** the locks for a talk: mine, all this device can read (`me`: the one they used last, else the first); theirs, the last public half they gave; give: they have not shown that they have `me` */
export function locks(entries, peer) {
  const keys = entries.filter((e) => e.op === 'mesh-key+').map((e) => e.body), mine = keys.filter((b) => !b.peer && isKey(b.k) && isKey(b.s)), last = entries.findLastIndex((e) => e.op === 'mesh-key+' && e.body.peer === peer && isKey(e.body.k));
  const since = entries.slice(last + 1).filter((e) => e.op === 'mesh+' && e.body.peer === peer && (e.body.seal || e.body.shut)).at(-1), used = since && since.body.seal ? mine.find((b) => b.k === since.body.by) : null;
  const said = keys.filter((b) => b.peer === peer && 'pair' in b).at(-1), known = said && said.pair ? { pair: said.pair, q: said.q, side: said.side } : null;      // whose radio it is, as this person said or their lock showed
  return { known, mine, me: used || mine[0] || null, theirs: last < 0 ? null : entries[last].body.k, give: !used };
}
/** the lock both sides have shown that they hold, for a handshake and what comes after it (mesh-shake.mjs), or null */
export function lockOf(entries, peer) {
  if (peer[0] !== 'n') return null; const l = locks(entries, peer);
  if (!l.known) {      // the last of theirs that opened since their key came. One that did not open may be anybody's, and says nothing about the lock
    const last = l.theirs ? entries.findLastIndex((e) => e.op === 'mesh-key+' && e.body.peer === peer && isKey(e.body.k)) : -1, o = last < 0 ? null : entries.slice(last + 1).findLast((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.seal && e.body.by), mine = o && l.mine.find((b) => b.k === o.body.by); return mine ? { mine, theirs: l.theirs } : null;
  }
  const from = entries.findLastIndex((e) => e.op === 'mesh-key+' && e.body.peer === peer && 'pair' in e.body); return isKey(l.known.q) && entries.slice(from + 1).some((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.known) ? { known: l.known } : null;
}
/** is it locked by what a private talk shares */
const byPair = (wire) => { try { return [6, 7].includes(fromText(wire.slice(1)).take(HEADS)); } catch { return false; } };
const enginesOf = async (words) => (words && words.engines ? words.engines().catch(() => null) : null);
/** a text as it goes on the air, with the lock: all that goes to another Foldbase. `at`: the second it is sent. Without it, { bytes }: the most it can take. Nothing is ever sent unsealed to someone whose key is known */
export async function dressed(entries, peer, text, { words, at = null, plain = false } = {}) {
  const lock = lockOf(entries, peer), now = lock && await enginesOf(words), S = now && H.shaken(entries, peer, now);
  if (S && S.way) {      // after a handshake: what both can read is known, and the message has a number that is not sent
    const h = horizon(entries, peer), z = S.level && !plain ? await words.pack(text, S.level, h.more).catch(() => null) : null, air = z && bytesOf(z) < bytesOf(text) ? z : text, packed = air[0] === MARK;
    if (at === null) return { bytes: most(air, { ...lock, give: false, mark: MARK }) };
    const no = H.nextNo(entries, peer, S.way); return { air: await sealAfter(air, text, { lock, way: S.way, no, at, mark: MARK }), says: packed ? saysOf(air) : {}, h, packed, sealed: true, no, sh: [S.way.mine.name, S.way.theirs.name] };
  }
  const l = peer[0] === 'n' ? locks(entries, peer) : {}, level = plain || (S && !S.level && S.theirs) ? 0 : packers(entries).get(peer) || (l.known ? 1 : 0), h = horizon(entries, peer), air = await onAir(peer, text, { words, level, more: h.more }); if (peer[0] === 'c') return { air, says: {}, h, bytes: bytesOf(air) };
  const says = air[0] === MARK ? saysOf(air) : {}; if (!packers(entries).get(peer) && !l.theirs && !l.known) return { air, says, h, bytes: bytesOf(air) };
  if (at === null) return { bytes: most(air, { known: l.known, theirs: l.theirs, give: l.give, mark: MARK }) };
  if (l.known && !isKey(l.known.q)) throw new Error('Not sent: this device cannot open the lock for this person.');
  if (!l.known && !l.me) throw new Error('Not sent: this device has no key of its own to lock it with.');
  return { air: await seal(air, { known: l.known, mine: l.me, theirs: l.theirs, give: l.give, at, mark: MARK }), says, h, packed: air[0] === MARK, sealed: !!(l.known || l.theirs) };
}

/** this person says whose radio it is: `of` { pair, q, side } from their private talk, or null to take it back */
export const isWhose = (space, peer, of) => space.appendSealed('mesh-key+', { id: id(), peer, pair: of ? of.pair : '', ...(of ? { q: of.q, side: of.side } : {}) });

/** people(): [{ pair, q, side }], what each private talk shares for the radio (pairs.mjs sharedBits). `words`: { pack, read, level }, promises, from few-bytes.mjs. Without it all goes plain. */
export function meshChat(space, radio, { now = Date.now, words = null, people = async () => [], data = null } = {}) {
  let recent = [], busy = false; const sec = () => Math.floor(now() / 1000);
  const people1 = async (l) => (l.known ? [l.known, ...(await people()).filter((p) => p.pair === l.known.pair)] : await people()).filter((p) => isKey(p.q)).map((known) => ({ known }));
  const locksFor = async (entries, peer) => { const l = locks(entries, peer); return l.known ? people1(l) : l.theirs ? l.mine.map((mine) => ({ mine, theirs: l.theirs })) : []; };
  /** a message that went after a handshake: what it says, and how to tell whether it was read right */
  async function numbered(entries, m, x) {
    const S = H.shaken(entries, m.peer, null); if (!S.ways.length) return null; const o = await openAfter(x, { locks: await locksFor(entries, m.peer), ways: S.ways, came: (way) => H.cameNo(entries, m.peer, way), at: Math.floor(m.sentAt / 1000), mark: MARK }); if (!o) return null;
    if (entries.some((e) => e.op === 'mesh+' && e.body.peer === m.peer && e.body.seal === o.tag)) return 'again';
    const had = H.cameNo(entries, m.peer, o.way), text = had.get(o.no); if (typeof text === 'string' && await o.right(text)) return 'again';      // it came, its receipt did not, and it was sent once more
    const l = locks(entries, m.peer); return { ...o, theirs: o.way.theirs, sh: [o.way.mine.name, o.way.theirs.name], lock: { seal: o.tag, ...(l.known ? { known: true } : { by: l.me.k }) } };
  }
  /** one that nothing here opens: is the other side to be told, and can it be told under a lock */
  async function wanted(entries, m, x) { if (!await enginesOf(words)) return {}; const ask = H.askOf(Math.floor(m.sentAt / 1000)), at = sec(); if (lockOf(entries, m.peer)) return { ask, at, x: ASKED }; const l = locks(entries, m.peer); return byPair(x) && !l.known && !l.theirs && (await people()).length ? { ask, at, pairs: true, x: ASKED } : {}; }
  /** a handshake that came. Without a lock it says only "send that one again", and what goes again is sealed: so it need not be believed */
  async function shook(m, b) {
    const entries = space.view(), at = Math.floor(now() / 1000), keep = async (o) => { space.append('mesh-shake+', { id: id(), peer: m.peer, way: 'in', at, ...o }); await space.settle(); return true; };
    if (b.length === 2) { const ask = b[0] << 8 | b[1]; return lockOf(entries, m.peer) && entries.some((e) => e.op === 'mesh-done+' && e.body.peer === m.peer && e.body.at && H.askOf(e.body.at) === ask) ? keep({ bare: true, ask }) : false; }
    const o = await openShake(await locksFor(entries, m.peer), b, Math.floor(m.sentAt / 1000)), s = o && H.read(o.p), eng = s && await enginesOf(words); if (!s || !eng || entries.some((e) => e.op === 'mesh-shake+' && e.body.peer === m.peer && e.body.tag === o.tag)) return false;
    return keep({ p: o.p, tag: o.tag, ...(s.ask ? { ask: s.ask } : {}), ...(H.isNoise(s.why) ? { between: H.between(eng, s) } : {}) });
  }
  const peersIn = (entries) => [...new Set(entries.filter((e) => e.op === 'mesh+' && e.body.peer[0] === 'n').map((e) => e.body.peer))];
  /** what they could not read goes again, plain, before anything else */
  async function repeat(mine) {
    const at = Math.floor(now() / 1000), entries = mine(); if (!entries.some((e) => e.op === 'mesh-shake+' && e.body.way === 'in' && e.body.ask)) return; const off = new Set(entries.filter((e) => e.op === 'retract').map((e) => e.body.of));
    for (const peer of peersIn(entries)) for (const { of, ask } of H.again(entries, peer, at)) {
      const e = entries.find((x) => x.op === 'mesh-out+' && x.body.id === of); if (!e || off.has(e.id) || radio.closed) continue; const out = { peer, at, again: ask };
      try { const { air, no, sh, sealed } = await dressed(space.view(), peer, String(e.body.x), { words, at, plain: true }); if (!sealed) continue; if (bytesOf(air) > roomFor(peer, radio.info.name)) throw new Error('They could not read it, and it is too long to send plain.'); if (sh) { out.no = no; out.sh = sh; } out.sealed = true; out.b = bytesOf(air); const r = await radio.sendNode(peer.slice(2), air, at); if (r.got !== null) out.got = r.got; }
      catch (err) { if (radio.closed) return; out.why = String(err.message || err).slice(0, 200); }
      space.append('mesh-done+', { of, ok: !out.why, ...out }); await space.settle();
    }
  }
  /** the handshakes that are owed. The first goes after a message; an answer, a change and a startle go by themselves */
  async function shake(mine, wrote) {
    const eng = await enginesOf(words); if (!eng) return;
    for (const peer of peersIn(mine())) {
      const entries = mine(), lock = lockOf(entries, peer), at = Math.floor(now() / 1000), o = H.owed(entries, peer, eng, { at, wrote: wrote.has(peer), locked: !!lock }); if (!o || radio.closed) continue;
      const p = o.bare ? null : H.write(eng, o), body = { id: id(), peer, way: 'out', at, ask: o.ask, ...(p ? { p } : { bare: true }) };
      try { const r = await radio.sendNode(peer.slice(2), H.frame(p ? await sealShake(lock, p, at) : Uint8Array.from([o.ask >> 8, o.ask & 255])), at); if (r.got !== null) body.got = r.got; } catch { if (radio.closed) return; body.got = false; }
      space.append('mesh-shake+', body); await space.settle();
    }
  }
  const once = async (f) => { if (busy) return 0; busy = true; try { return await f(); } finally { busy = false; } };
  return {
    /** take what the radio holds. Each is saved here before the next is asked for: once asked, it is no longer in the radio */
    take: () => once(async () => {
      let n = 0;
      for (;;) {
        recent = recent.filter((t) => now() - t < 60_000);
        if (recent.length >= PER_MINUTE) return n;
        const m = await radio.next(); if (!m) return n;
        recent.push(now()); if (m.skip) continue;
        if (m.peer[0] === 'n' && !m.cut && H.shakeIn(m.text)) { if (await shook(m, H.shakeIn(m.text))) n++; continue; }
        if (m.peer[0] === 'n' && isData(m.text)) { if (data && !m.cut && await data.take(m.peer.slice(2), m.text)) n++; continue; }      // not words: a piece of a Foldbase's changes (mesh-data.mjs)
        let x = m.text, more = {}; const entries = space.view(), ids = () => talk(entries, m.peer).filter((e) => e.op === 'mesh-out+').slice(-KEPT).map((e) => e.body.id);
        let lock = {};
        const after = m.peer[0] === 'n' && x[0] === SEAL && !m.cut ? await numbered(entries, m, x) : null;
        if (after === 'again') continue;
        if (after) { lock = after.lock; x = after.air; more = { no: after.no, sh: after.sh, ...(after.missed ? { missed: after.missed } : {}) }; }
        else if (m.peer[0] === 'n' && x[0] === SEAL) {
          const l = locks(entries, m.peer), all = l.known ? [l.known, ...(await people()).filter((p) => p.pair === l.known.pair)] : await people(), o = m.cut ? { cut: true } : await open(x, { known: all.filter((p) => isKey(p.q)), mine: l.mine, theirs: l.theirs, at: Math.floor(m.sentAt / 1000), mark: MARK });
          if (o.tag && entries.some((e) => e.op === 'mesh+' && e.body.peer === m.peer && e.body.seal === o.tag)) continue;      // the same one, played again
          if (o.air === undefined) { space.append('mesh+', { id: id(), peer: m.peer, x: o.cut ? 'This message came with its end cut off, so it cannot be read. Ask for it to be sent again, shorter.' : 'This message is locked with a key this device does not have. Write back, and ask for it to be sent again.', fb: 1, wire: x, ...(o.cut ? { cut: true } : { shut: true, ...await wanted(entries, m, x) }), ...(m.who ? { who: m.who } : {}), hops: m.hops, ...(m.snr === undefined ? {} : { snr: m.snr }) }); await space.settle(); n++; continue; }
          if (o.pair) { if (!l.known || l.known.q !== o.pair.q) { await isWhose(space, m.peer, o.pair); await space.settle(); } lock.seal = o.tag; lock.known = true; }
          else if (l.known) lock.bare = true;      // it may be anyone who holds that radio: nothing in it is believed
          else if (o.k && o.k !== l.theirs) { space.append('mesh-key+', { id: id(), peer: m.peer, k: o.k }); if (l.theirs) lock.rekeyed = true; }
          if (o.pair || l.known) { if (o.tag) lock.seal = o.tag; } else if (o.tag) { lock.seal = o.tag; lock.by = o.by; } else if (l.theirs) lock.bare = true; x = o.air;
        } else if (m.peer[0] === 'n' && (locks(entries, m.peer).theirs || locks(entries, m.peer).known)) lock.bare = true;
        const air = x; if (after && x[0] !== MARK) more.fb = packers(entries).get(m.peer) || 1;
        if (m.peer[0] === 'n' && x[0] === MARK) { more = { ...more, fb: 1 }; try { if (m.cut) throw new Error(CUT); more.fb = levelOf(x); if (!words) throw new Error(); const h = heldWith(entries, m.peer, saysOf(x).talk), r = await words.read(x, h), i = r.named.length ? ids() : []; x = r.text; if (i.length) more.named = r.named.map((k) => i[k]); if (r.lost) more.lost = true; if (r.on !== undefined) { more.on = h.ids[r.on]; if (entries.some((e) => e.op === 'mesh-out+' && e.body.id === more.on)) more.named = [more.on]; } } catch (err) { more.wire = x; if (m.cut) more.cut = true; else if (String(err && err.message) === GONE) more.gone = true; x = more.cut ? 'This message came with its end cut off, so it cannot be read. Ask for it to be sent again, shorter.' : more.gone ? 'This message builds on an earlier one that this device no longer has. Ask for it to be sent again.' : more.fb > 1 ? 'A packed message this device cannot read: it needs the download for smaller messages, in Settings, Mesh radio.' : 'A packed message this Foldbase cannot read. It may need an update.'; } }
        else if (m.cut) more = { cut: true };      // plain, from another app: what came is shown, and that it may not be all
        else if (!after && m.peer[0] === 'n' && levelOf(x)) { more = { fb: levelOf(x) }; x = x.slice(0, -1); }
        /* the startle: it is from them, and these are not their words */
        if (after && !more.gone && !await after.right(x)) { const eng = await enginesOf(words); more = { no: after.no, sh: after.sh, fb: 1, noise: true, raw: air, at: sec(), ask: H.askOf(Math.floor(m.sentAt / 1000)), ...(eng ? { between: H.between(eng, after.theirs) } : {}) }; x = ASKED; }
        space.append('mesh+', { id: id(), peer: m.peer, x, ...more, ...lock, ...(m.who ? { who: m.who } : {}), hops: m.hops, ...(m.snr === undefined ? {} : { snr: m.snr }) });
        await space.settle(); n++;
      }
    }),
    /** send what is waiting. Only what the maker's own devices wrote: nobody else who can write here makes this radio transmit */
    flush: () => once(async () => {
      const view = space.view(), own = space.owner(), mine = () => space.view().filter((e) => e.ok && own.wrote(e)); await repeat(mine);
      const wrote = new Set(), done = new Set(view.filter((e) => e.op === 'mesh-done+').map((e) => e.body.of)), off = new Set(view.filter((e) => e.op === 'retract').map((e) => e.body.of));
      let n = 0;
      for (const e of view) {
        if (e.op !== 'mesh-out+' || done.has(e.body.id) || off.has(e.id) || !e.ok || !own.wrote(e)) continue;
        if (radio.closed) return n;
        const { peer, x } = e.body, text = String(x); let out = {};
        try {
          if (!PEER(peer)) throw new Error('Not a mesh address.');
          if (now() - new Date(e.ts).getTime() > STALE) throw new Error('Not sent: it waited over a day for a radio.');
          if (!text || text !== carried(text)) throw new Error(text.trim() ? 'Not sent: it holds characters a radio does not carry.' : 'Not sent: there is nothing in it.');
          if (peer[0] === 'n' && !locks(space.view(), peer).known && (packers(space.view()).get(peer) || locks(space.view(), peer).theirs) && !locks(space.view(), peer).me) { await space.appendSealed('mesh-key+', { id: id(), ...newKey() }); await space.settle(); }
          const at = Math.floor(now() / 1000), { air, says: s, h, packed, sealed, no, sh } = await dressed(space.view(), peer, text, { words, at });
          if (bytesOf(air) > roomFor(peer, radio.info.name)) throw new Error('Too long for one radio message.');
          if (peer[0] === 'n') { wrote.add(peer); if (sealed) { out.peer = peer; out.at = at; } if (sh) { out.no = no; out.sh = sh; } }
          const r = await (peer[0] === 'c' ? radio.sendChannel(peer.slice(2), air) : radio.sendNode(peer.slice(2), air, at)); n++;
          if (sealed) out.sealed = true; if (locks(space.view(), peer).known) out.known = true;
          if (packed || air[0] === SEAL) { out.b = bytesOf(air); if (s.lost) out.lost = true; if (s.name !== undefined) out.named = h.name; if (s.talk !== undefined) out.on = h.on; }
          if (r.got !== null) out.got = r.got;
        } catch (err) { if (radio.closed) return n; out.why = String(err.message || err).slice(0, 200); }   // the radio went away: it waits for the next one
        space.append('mesh-done+', { of: e.body.id, ok: !out.why, ...out }); done.add(e.body.id); await space.settle();
      }
      await shake(mine, wrote); return n;
    }),
  };
}
