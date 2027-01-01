// home-line.mjs: a person's own always-on computer as the way out for their browsing from their other devices. Off unless they turn it on, on both ends.
// The computer dials out to our relay and waits there (home/<tag>), so no router is changed; the phone comes to via/<tag>; the relay joins the two lines (pipe/server.mjs --homes).
// Inside, the two check each other: only fresh keys go in the clear; then, sealed with what they make, each signs both fresh keys with its device key from the person's account, and
// each takes only an active device of that same account. The computer says who it is first; the phone says who it is only to its own computer.
// Then the site's name, padded to one length, and its TLS travel sealed (X25519, HKDF, AES-GCM) to the computer, which opens the site.
// The relay sees two addresses of one person, a tag that is the same every time for one computer, sizes and times: no site and no device's key.
// Sites see the computer's address, as in ordinary browsing.
// The same line, with a tag, a place and opening words of its own (FOR.control), carries a login to one of the person's own computers (remote-end.mjs).
// Typed gaps: nothing here slows a fast site for a slow phone (the relay's byte limit caps a line); a line's sizes and times can still hint at what is read.
import { verifyBytes } from './vendor/pharos/identity.mjs';

const V = 'foldbase-home/1', enc = (s) => new TextEncoder().encode(s), dec = (b) => new TextDecoder().decode(b);
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(String(s).match(/../g) || [], (h) => parseInt(h, 16));   // regex-ok: hex pairs
const isHex = (n) => (s) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: a key's hex format
const isPub = isHex(64), isSig = isHex(128);
const subtle = () => globalThis.crypto.subtle;

/**
 * what a line is for. Each has its own tag, its own place at the relay and its own opening words, so a computer that is only a way out for browsing can never be opened as a computer
 * to control (remote-end.mjs), nor the other way round: the tag is in what both ends sign.
 */
export const FOR = {
  browsing: { tag: '', waits: 'home', comes: 'via', opens: /^open ([a-z0-9.-]+:443) *$/i, says: (where) => `open ${where}` },   // regex-ok: a host and port, padded
  control: { tag: '\ncontrol', waits: 'desk', comes: 'to', opens: /^control ((?:ssh|screen|term)(?: [A-Za-z0-9_][A-Za-z0-9_.-]{0,63})?) *$/, says: (what) => `control ${what}` },   // regex-ok: a way in and a login name, padded
  apps: { tag: '\napps', waits: 'desk', comes: 'to', opens: /^(apps) *$/, says: () => 'apps' },   // the apps that run on it (box-host.mjs). It waits where control does, at a tag of its own
};
/** where one person's computer waits: from their account and that computer's device key. Not secret: anyone who knows both can stand there too (the phone then refuses them) */
export async function homeTag(acct, homePub, use = 'browsing') { return hex(await subtle().digest('SHA-256', enc(`${V}\n${acct}\n${homePub}${FOR[use].tag}`))).slice(0, 32); }
/** the statements the two sign with their device keys: each names both fresh keys, so an old one cannot be played again, nor one from a line the relay stands in */
export const phoneSays = (tag, eph, homeEph, pub) => `${V}\n${tag}\nphone\n${eph}\n${homeEph}\n${pub}`;
export const homeSays = (tag, eph, phoneEph, pub) => `${V}\n${tag}\nhome\n${eph}\n${phoneEph}\n${pub}`;
/** the site's name goes padded to this, so its length is not seen: room for the longest name */
const OPEN = 272;

async function fresh() { const k = await subtle().generateKey({ name: 'X25519' }, true, ['deriveBits']); return { k, pub: hex(await subtle().exportKey('raw', k.publicKey)) }; }
/** two keys from the two fresh ones: phone to computer, computer to phone */
async function keysOf(mine, theirs, tag, phoneEph, homeEph) {
  const other = await subtle().importKey('raw', unhex(theirs), { name: 'X25519' }, false, []);
  const shared = await subtle().deriveBits({ name: 'X25519', public: other }, mine.k.privateKey, 256);
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const both = new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc(tag), info: enc(`${V} ${phoneEph} ${homeEph}`) }, base, 512));
  const key = (b) => subtle().importKey('raw', b, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { up: await key(both.slice(0, 32)), down: await key(both.slice(32)) };
}
/** sealing one way: a counter for the nonce, so a piece left out, played twice or put out of order does not open */
function oneWay(key) {
  let n = 0n;
  const iv = () => { const b = new Uint8Array(12); new DataView(b.buffer).setBigUint64(4, n++); return b; };
  return { seal: async (u8) => new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv() }, key, u8)), open: async (u8) => new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: iv() }, key, u8)) };
}
const json = (data) => { try { return JSON.parse(dec(data)) || {}; } catch { return {}; } };
const ephOf = (data) => { const o = json(data); return isPub(o.eph) ? o.eph : null; };
const whoOf = (data) => { const o = json(data); return isPub(o.dev) && isSig(o.sig) ? o : null; };
const bytesOf = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(0));

export const HOME_OFF = 'Your computer did not answer.';
/** why the phone got no line from its computer: off (nobody waiting, or no answer in time), other (something else answered), account (not a device of this account) */
export const HOME_WORDS = { off: HOME_OFF, other: 'Something else answered for your computer.', account: 'That computer is not in your account.' };
/**
 * the phone's end, as a WebSocket the sealed-line library takes for its transport: each new line to host:port is a line to the person's computer.
 * cfg: { relay (wss://…/ of our relay), acct, home (the computer's device key), me (this device's key), sign(text) -> hex or a promise of it, own() -> active device keys of the account, verify?, WS?, ms?, missed?(why, said), use? (FOR) }
 */
export function homeThrough(cfg) {
  const { relay, acct, home, me, sign, own, verify = verifyBytes, WS = globalThis.WebSocket, ms = 15000, missed = () => {}, use = 'browsing' } = cfg;
  const tag = homeTag(acct, home, use);
  return class HomeHop {
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3; readyState = 0;
    constructor(url) {
      const where = url.slice(url.lastIndexOf('/') + 1); let step = Promise.resolve(), ways = null, mine = null, theirs = null, sure = false;
      const over = (name, why = 'off') => { if (this.readyState === 3) return; const early = this.readyState === 0; this.readyState = 3; clearTimeout(this.timer); try { this.ws?.close(); } catch { /* gone */ } if (early && why !== 'told' && (!sure || why !== 'off')) missed(why); this[name]?.({}); };   // no line to the computer: say why
      this.timer = setTimeout(() => over('onerror'), ms);
      tag.then((t) => {
        if (this.readyState === 3) return;
        if (!own().includes(home) || home === me) return over('onerror', 'account');   // only a device of this person's own account
        const ws = this.ws = new WS(`${relay}${FOR[use].comes}/${t}`); ws.binaryType = 'arraybuffer';
        ws.onopen = async () => { mine = await fresh(); ws.send(enc(JSON.stringify({ eph: mine.pub }))); };
        ws.onmessage = (e) => { step = step.then(async () => {
          if (this.readyState === 3) return;
          const data = bytesOf(e.data);
          if (!ways) {
            theirs = ephOf(data); if (!theirs) return over('onerror', 'other');
            const k = await keysOf(mine, theirs, t, mine.pub, theirs); ways = { out: oneWay(k.up), in: oneWay(k.down) }; return;
          }
          if (!sure) {
            let o = null; try { o = whoOf(await ways.in.open(data)); } catch { /* not sealed with these keys */ }
            if (!o || o.dev !== home || !own().includes(o.dev) || !verify(o.dev, enc(homeSays(t, theirs, mine.pub, o.dev)), o.sig)) return over('onerror', 'other');   // a stranger, or the relay itself: it hears nothing of who this is
            sure = true;
            this.ws.send(await ways.out.seal(enc(JSON.stringify({ dev: me, sig: await sign(phoneSays(t, mine.pub, theirs, me)) }))));
            return this.ws.send(await ways.out.seal(enc(FOR[use].says(where).padEnd(OPEN, ' '))));
          }
          const plain = await ways.in.open(data);
          if (this.readyState === 0) { if (dec(plain) !== 'ok') { if (use === 'control' && dec(plain).startsWith('no ')) { missed('said', dec(plain).slice(3, 300)); } return over('onerror', 'told'); } clearTimeout(this.timer); this.readyState = 1; return this.onopen?.({}); }
          this.onmessage?.({ data: plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) });
        }).catch(() => over('onerror')); };
        ws.onclose = () => { step = step.then(() => over(this.readyState === 0 ? 'onerror' : 'onclose')); };   // after what came before it has been opened: the last words are not lost ws.onerror = () => over('onerror');
      });
      this.sendLater = (u8) => { step = step.then(async () => { if (this.readyState === 1) this.ws.send(await ways.out.seal(u8)); }).catch(() => over('onerror')); };
    }
    send(d) { this.sendLater(new Uint8Array(bytesOf(d))); }
    close() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); try { this.ws?.close(); } catch { /* gone */ } }
  };
}

/**
 * the computer's end: it keeps `waiting` lines open at our relay, and for each of the person's devices that comes, opens the site it asks for with dial(where, { data, end })
 * -> Promise<{ send(u8), close() } | null | { no: why }>, with the asking device's key as `dev` (only port 443, only a public site: home-exit.mjs on a node, or this computer's own pipe in the desktop app). -> { stop() }
 * cfg: { relay, acct, me, sign, own, dial, verify?, WS?, waiting?, againMs?, use? (FOR) }
 */
export function homeEnd(cfg) {
  const { relay, acct, me, sign, own, dial, verify = verifyBytes, WS = globalThis.WebSocket, waiting = 2, againMs = 5000, use = 'browsing', helloMs = 20_000 } = cfg;   // helloMs: how long one who has greeted may take to say who they are and what they want. typed gap: hand-set
  const tag = homeTag(acct, me, use), lines = new Set(); let stopped = false;
  const one = async () => {
    if (stopped) return; const t = await tag; if (stopped) return;
    const ws = new WS(`${relay}${FOR[use].waits}/${t}`); ws.binaryType = 'arraybuffer'; lines.add(ws);
    let late = null, step = Promise.resolve(), ways = null, site = null, used = false, opened = false, theirs = null, sure = false, dev = null;
    const end = () => { try { ws.close(); } catch { /* gone */ } site?.close(); site = null; };
    ws.onopen = () => { opened = true; };
    ws.onmessage = (e) => { step = step.then(async () => {
      const data = bytesOf(e.data);
      if (!used) { used = true; late = setTimeout(end, helloMs); one(); }   // a line in use: another waits in its place
      if (!ways) {
        theirs = ephOf(data); if (!theirs) return end();
        const mine = await fresh(), k = await keysOf(mine, theirs, t, theirs, mine.pub); ways = { in: oneWay(k.up), out: oneWay(k.down) };
        ws.send(enc(JSON.stringify({ eph: mine.pub })));
        ways.mine = mine.pub;
        return ws.send(await ways.out.seal(enc(JSON.stringify({ dev: me, sig: await sign(homeSays(t, mine.pub, theirs, me)) }))));
      }
      const plain = await ways.in.open(data);
      if (!sure) {
        const o = whoOf(plain);
        if (!o || o.dev === me || !own().includes(o.dev) || !verify(o.dev, enc(phoneSays(t, theirs, ways.mine, o.dev)), o.sig)) return end();   // only another of this person's own devices
        sure = true; dev = o.dev; return;
      }
      if (site) return site.send(plain);
      const m = FOR[use].opens.exec(dec(plain)); clearTimeout(late); if (!m || !own().includes(dev)) return end();
      let out = Promise.resolve();
      site = await dial(m[1], { data: (u8) => { out = out.then(async () => ws.send(await ways.out.seal(u8))).catch(end); }, end: () => { out = out.then(end); }, dev });   // the far end is done: what it said last is sent first
      if (site?.no) { const why = site.no; site = null; ws.send(await ways.out.seal(enc(`no ${why}`))); return end(); }
      if (!site) return end();
      ws.send(await ways.out.seal(enc('ok')));
    }).catch(end); };
    ws.onclose = () => { clearTimeout(late); lines.delete(ws); site?.close(); if (!used && !stopped) setTimeout(one, opened ? 0 : againMs); };
    ws.onerror = () => {};
  };
  for (let i = 0; i < waiting; i++) one();
  return { stop() { stopped = true; for (const ws of lines) try { ws.close(); } catch { /* gone */ } } };
}

/** a dial for the computer's end that goes out through a pipe on this computer (serve.mjs, which opens only public sites on 443): for the desktop app's page */
export function pipeDial(pipe, WS = globalThis.WebSocket) {
  return (where, { data, end }) => new Promise((resolve) => {
    const ws = new WS(`${pipe}${where}`); ws.binaryType = 'arraybuffer'; let up = false;
    ws.onopen = () => { up = true; resolve({ send: (u8) => ws.send(u8), close: () => { try { ws.close(); } catch { /* gone */ } } }); };
    ws.onmessage = (e) => data(bytesOf(e.data)); ws.onclose = () => { if (up) end(); else resolve(null); }; ws.onerror = () => {};
  });
}

/** for tests that stand where a stranger or the relay would */
export const inside = { fresh, keysOf, oneWay };
