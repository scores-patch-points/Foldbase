// airtable-swap.mjs: two people's phones beside each other, no internet: a straight connection over the Wi-Fi or hotspot they share (WebRTC), begun by two
// codes shown and read face to face, and over it only each side's unsent changes (airtable-sync.mjs: packet / applyPacket). Encrypted by the connection
// itself (DTLS), and the codes carry each end's certificate fingerprint, so what is read off the other screen is who is spoken to. No server of any kind.
import { webrtcChannel } from './direct.mjs';
import { pack, unpack } from './media.mjs';
import { sasOf } from './keys/ins-figure/beside.mjs';
import { holding, packet, applyPacket } from './airtable-sync.mjs';

const PREFIX = 'FBAS1.';
const b64 = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64 = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export async function toCode(o) { return PREFIX + b64(await pack(JSON.stringify(o))); }
export async function fromCode(text) {
  const t = String(text || '').trim().replace(/\s+/g, '');   // regex-ok: whitespace in a pasted code
  if (!t.startsWith(PREFIX)) throw new Error('that is not a swap code');
  const o = JSON.parse(await unpack(unb64(t.slice(PREFIX.length))));
  if (!o || !o.base || !o.who || !o.signal) throw new Error('that is not a swap code');
  return o;
}

/**
 * space, base, who: { user, name }. -> { code, sas, peer, answer(text), confirm(), done, close() }.
 * Without `offer` this end shows the first code and is given the reply with answer(); with it, this end makes the reply. Nothing is sent until confirm():
 * the person has looked at who it is and compared the short code.
 */
export async function swap({ space, base, who, offer = null, channel = webrtcChannel, config = { iceServers: [] } }) {
  const first = offer ? await fromCode(offer) : null;
  if (first && first.base !== base) throw new Error('the other phone is working on a different base');
  if (first && first.who.user === who.user) throw new Error('that code is your own');
  let feed = null, made; const signal = new Promise((r) => { made = r; });
  const signaler = { send: (m) => made(m), onMessage: (cb) => { feed = cb; if (first) cb(first.signal); } };
  const opening = channel({ signaler, initiator: !first, config, openMs: 600_000 });
  opening.catch(() => {});
  const code = await toCode({ base, who, signal: await signal });
  const out = { code, peer: first ? first.who : null, sas: first ? await sasOf(offer + code) : null };
  let yes; const agreed = new Promise((r) => { yes = r; });
  out.confirm = () => yes();
  let ch = null;
  out.done = (async () => {
    ch = await opening;
    const got = [], waiting = []; let lost = false;
    ch.onMessage((t) => { let m; try { m = JSON.parse(t); } catch { return; } const w = waiting.shift(); if (w) w.ok(m); else got.push(m); });
    if (ch.onClose) ch.onClose(() => { lost = true; for (const w of waiting.splice(0)) w.no(new Error('the other phone went away')); });
    const next = (kind) => new Promise((ok, no) => { if (got.length) ok(got.shift()); else if (lost) no(new Error('the other phone went away')); else waiting.push({ ok, no }); }).then((m) => { if (!m || m.t !== kind) throw new Error('the other phone said something unexpected'); return m; });
    await agreed;
    ch.send(JSON.stringify({ t: 'holding', base, who, holding: holding(space, base) }));
    const theirs = await next('holding');
    if (theirs.base !== base || !theirs.who || theirs.who.user !== out.peer.user) throw new Error('the other phone is not who its code said');
    const mine = packet(space, base, theirs.holding, who);
    ch.send(JSON.stringify({ t: 'changes', pack: mine }));
    const their = await next('changes');
    if (!their.pack || !their.pack.from || their.pack.from.user !== out.peer.user) throw new Error('the other phone is not who its code said');
    const taken = applyPacket(space, base, their.pack);
    ch.send(JSON.stringify({ t: 'got', n: taken.taken }));
    const ack = await next('got');
    return { sent: ack.n, held: mine.held, taken: taken.taken, differ: taken.differ, who: taken.who };
  })();
  out.done.catch(() => {});
  out.answer = async (text) => {
    const back = await fromCode(text);
    if (back.base !== base) throw new Error('the other phone is working on a different base');
    if (back.who.user === who.user) throw new Error('that code is your own');
    out.peer = back.who; out.sas = await sasOf(code + String(text).trim().replace(/\s+/g, ''));   // regex-ok: whitespace in a pasted code
    feed(back.signal);
  };
  out.close = () => { if (ch) ch.close(); };
  return out;
}
