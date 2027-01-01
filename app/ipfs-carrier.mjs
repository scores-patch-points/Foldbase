// ipfs-carrier.mjs: IPFS as a place for sealed pieces, through an IPFS program (Kubo, or IPFS Desktop) running on this computer: list / get / put / del, for carrier-http.mjs. No company, no account.
//
// HOW DEVICES MEET. IPFS finds a thing by what is in it, so something has to say what is newest: a name in IPNS. The key of that name is made from a secret of the space, so every device of it holds the same one and
// nobody has to be told an address. Each device keeps the pieces in a folder of its own IPFS program (which keeps and serves them), and says what is in it under the name. Before it says so it takes in what the
// name last held, so two devices add to each other's and do not replace them; when two speak at the same moment one is lost from the name, and is put back at that device's next look, since its own folder still has it.
//
// WHAT IT CANNOT PROMISE. A piece is there only while some device that has it is on (every device that looks keeps a copy). Finding a name takes seconds, sometimes a minute. What was put can not be taken back from
// others who hold it. Anyone who learns the name can copy the folder and see how many pieces there are, their sizes, and which addresses offer them. The pieces are sealed before they get here.
import crypto from 'node:crypto';
import http from 'node:http';
import { fileFor, pack, unpack } from './folder-carrier.mjs';

// typed gaps: hand-set
const CALL_MS = 60_000, SAY_MS = 180_000, FIND_MS = 25_000, LOOK_MS = 60_000, SAY_AGAIN_MS = 6 * 3600_000, SOON_MS = 1500;
const LIFETIME = '72h';   // how long a name stands with nobody saying it again
const MOST = 65 * 1024 * 1024, ANSWER = MOST + 1024 * 1024;   // as folder-carrier.mjs
const PASS_FILES = 500, PASS_BYTES = 128 * 1024 * 1024, PASSES = 20, HELLO_MOST = 1024;   // how much is taken from the network in one go, and how many goes before this device speaks. typed gaps: hand-set
const OURS = /^[0-9a-f]{64}\.fbp$/, LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/;   // regex-ok: file and host names

/* YOUR OWN COMPUTERS CONNECT TO EACH OTHER. Each leaves its IPFS identity in the folder, sealed under the space's secret so that the name alone does not tell it, and the others ask their IPFS program to hold a
   connection to it (peering), by whatever way it can be reached: TCP, QUIC, WebTransport, WebRTC, or through a stranger's relay that only introduces them. Pieces then pass straight between them.
   So it is with a program the person runs themselves (local-bridge.mjs), on the public network. The desktop app's own (kubo.mjs) is connected to chosen devices only, and is told of them another way: `circle`. */
const HELLO = /^[0-9a-f]{64}\.fbn$/, MOST_PEERS = 16;   // regex-ok: file names. typed gap: the number, hand-set
const helloKey = (secret) => crypto.createHash('sha256').update(`foldbase-ipfs-peer/1|${secret}`).digest();
export const helloName = (secret, peer) => `${crypto.createHash('sha256').update(`foldbase-ipfs-peer-name/1|${secret}|${peer}`).digest('hex')}.fbn`;
export function sealHello(secret, peer) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', helloKey(secret), iv), body = Buffer.concat([c.update(peer), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); }
/** the identity in a sealed hello, or null for anything this secret did not seal */
export function openHello(secret, b) {
  try { const d = crypto.createDecipheriv('aes-256-gcm', helloKey(secret), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); const peer = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString(); return /^[1-9A-HJ-NP-Za-km-z]{40,80}$/.test(peer) ? peer : null; }   // regex-ok: a peer identity
  catch { return null; }
}

/** an Ed25519 key from a secret, as PKCS#8 PEM (what `ipfs key import` takes) */
export function keyFrom(secret) {
  const seed = crypto.createHash('sha256').update(`foldbase-ipns/1|${secret}`).digest();
  return crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' }).export({ format: 'pem', type: 'pkcs8' });
}

/** the program's own calls, at its file (unix:<path>, kubo.mjs) or this computer's address, and with its word -> call(cmd, args, { body, ms }). An answer larger than any piece is not taken: what is in it came from the network */
export const speak = (at, word = '') => async (cmd, args = [], { body, ms = CALL_MS } = {}) => {
  const q = new URLSearchParams(args), form = body && new FormData(); if (form) form.append('file', new Blob([body]));
  const made = form && new Response(form), sent = made ? Buffer.from(await made.arrayBuffer()) : Buffer.alloc(0), to = String(at), file = to.startsWith('unix:') ? to.slice(5) : '', path = `/api/v0/${cmd}?${q}`;
  const headers = { 'content-length': sent.length, ...(made ? { 'content-type': made.headers.get('content-type') } : {}), ...(word ? { authorization: `Bearer ${word}` } : {}) }, how = { method: 'POST', headers, signal: AbortSignal.timeout(ms) };
  const { code, bytes } = await new Promise((yes, no) => {
    const took = (res) => { const parts = []; let n = 0; res.on('data', (d) => { n += d.length; if (n > ANSWER) { no(new Error(`ipfs ${cmd}: the answer is too large`)); res.destroy(); } else parts.push(d); }); res.on('end', () => yes({ code: res.statusCode, bytes: Buffer.concat(parts) })); res.on('error', no); res.on('aborted', () => no(new Error(`ipfs ${cmd}: cut off`))); };
    const r = file ? http.request({ socketPath: file, path, ...how }, took) : http.request(new URL(path, to), how, took); r.on('error', no); r.end(sent);
  });
  if (code < 200 || code > 299) { let e = {}; try { e = JSON.parse(bytes) || {}; } catch { /* not its own words */ } throw Object.assign(new Error(`ipfs ${cmd}: ${e.Message || code}`), { ipfs: e.Message || '' }); }
  return bytes;
};

export function ipfsCarrier({ secret, api = 'http://127.0.0.1:5001', word = '', lookMs = LOOK_MS, findMs = FIND_MS, offline = false, circle = false, log = () => {} } = {}) {
  if (!/^[0-9a-f]{64}$/.test(secret || '')) throw new Error('the secret is 64 hex characters: the app gives it');   // regex-ok: hex format
  const at = String(api); if (!at.startsWith('unix:/') && !LOCAL.test(new URL(at).hostname)) throw new Error('the IPFS program must be on this computer: its controls have no lock');
  const id = crypto.createHash('sha256').update(`foldbase-ipfs-folder/1|${secret}`).digest('hex').slice(0, 24), dir = `/foldbase/${id}`, keyName = `foldbase-${id}`;
  const call = speak(at, word);
  const json = async (...a) => JSON.parse((await call(...a)).toString() || 'null');
  const absent = (e) => /does not exist|no such file/i.test(e.ipfs || '');   // regex-ok: a program's error text
  let peer = null, last = '', lookedAt = -Infinity, saidAt = -Infinity, timer = null, busy = Promise.resolve(); const names = new Map();   // file -> { name, size }
  /** one thing at a time, in this computer's own folder: list, get and put. Nothing here waits for the network, or a sync that asks gives up on it (30 Dec 2026: "no answer 6 times in a row", while the name was being looked for) */
  const turn = (f) => { const p = busy.then(f, f); busy = p.catch(() => {}); return p; };
  /** one thing at a time, out in the network: finding what the name holds, and saying what it holds now. Seconds, sometimes a minute; what it finds is in the folder for the next list */
  let out = Promise.resolve(), looking = false;
  const abroad = (f) => { const p = out.then(f, f); out = p.catch(() => {}); return p; };
  const lookSoon = () => { if (looking || Date.now() - lookedAt < lookMs) return; looking = true; abroad(takeIn).catch((e) => log(e.message)).finally(() => { looking = false; lookedAt = Date.now(); if (Date.now() - saidAt >= SAY_AGAIN_MS) sayable(); }); };
  let making = null; const ready = async () => peer || (making ||= make().finally(() => { making = null; }));   // both of those ask, and it is made once
  const make = async () => {
    await call('files/mkdir', [['arg', dir], ['parents', 'true']]);
    const had = ((await json('key/list')).Keys || []).find((k) => k.Name === keyName);
    peer = had ? had.Id : (await json('key/import', [['arg', keyName], ['format', 'pem-pkcs8-cleartext'], ['allow-any-key-type', 'false']], { body: keyFrom(secret) })).Id;
    return peer;
  };
  const listed = async (p) => (await json('files/ls', [['arg', p], ['long', 'true'], ['U', 'true']])).Entries || [];
  const entries = async (p) => (await listed(p)).filter((x) => OURS.test(x.Name) && !(x.Size > MOST));
  const met = new Set();
  /** leave this computer's identity, and hold a connection to each of the others'. A failure here only means the pieces come the slower way */
  async function meet() {
    if (circle) return;   // the app says who is connected to whom (ipfs-circle.mjs), and no identity is left in the folder
    try {
      const own = (await json('id')).ID; if (!own) return;
      const files = await listed(dir), name = helloName(secret, own);
      if (!files.some((x) => x.Name === name)) await store(name, sealHello(secret, own));
      for (const x of files.filter((f) => HELLO.test(f.Name) && f.Name !== name).slice(0, MOST_PEERS)) {
        const peer = openHello(secret, await call('files/read', [['arg', `${dir}/${x.Name}`]]));
        if (peer && peer !== own && !met.has(peer)) { await call('swarm/peering/add', [['arg', `/p2p/${peer}`]]); met.add(peer); call('swarm/connect', [['arg', `/p2p/${peer}`]]).catch((e) => log(e.message)); }
      }
    } catch (e) { log(`meeting: ${e.message}`); }
  }
  const root = async () => (await json('files/stat', [['arg', dir], ['hash', 'true']])).Hash;
  const store = (file, body) => call('files/write', [['arg', `${dir}/${file}`], ['create', 'true'], ['truncate', 'true'], ['cid-version', '1'], ['raw-leaves', 'true']], { body });
  const here = async (file) => { try { await call('files/stat', [['arg', `${dir}/${file}`]]); return true; } catch (e) { if (absent(e)) return false; throw e; } };
  /** is this what its name says: a whole piece of that name, or an identity this secret sealed */
  const sound = (file, b) => { if (OURS.test(file)) { const p = b.length <= MOST ? unpack(b) : null; return !!p && fileFor(p.name) === file; } const who = b.length <= HELLO_MOST ? openHello(secret, b) : null; return !!who && helloName(secret, who) === file; };
  const tried = new Set();   // what gave nothing in this round over what the name holds, so that it does not stand in the way of the rest
  /** what the name holds now, taken into this device's own folder. Only bytes that were read here and are sound are kept, never a hash taken on trust: what lies under one can be any size. -> is there more to take */
  async function takeIn() {
    let found; try { found = (await json('name/resolve', [['arg', `/ipns/${await ready()}`], ['nocache', 'true'], ['dht-timeout', `${Math.ceil(findMs / 1000)}s`], ...(offline ? [['offline', 'true']] : [])], { ms: findMs + 5000 })).Path; } catch (e) { return false; }   // nobody has said anything yet, or nobody is on
    lookedAt = Date.now(); if (!found || found === last) return false;
    const mine = new Set((await listed(dir)).map((x) => x.Name)), list = ((await json('ls', [['arg', found], ['resolve-type', 'false'], ['size', 'false']], { ms: findMs + 5000 })).Objects[0] || {}).Links || [];
    let files = 0, bytes = 0;
    for (const l of list) {
      const key = `${l.Hash}|${l.Name}`; if (!(OURS.test(l.Name) || HELLO.test(l.Name)) || mine.has(l.Name) || tried.has(key)) continue;
      if (files >= PASS_FILES || bytes >= PASS_BYTES) { await meet(); return true; }   // `last` stays: the next look goes on from here
      files++; tried.add(key);
      try {
        const b = await call('cat', [['arg', `/ipfs/${l.Hash}`], ['length', String((OURS.test(l.Name) ? MOST : HELLO_MOST) + 1)]]); bytes += b.length;
        if (!sound(l.Name, b)) { log('something in the folder is not a whole piece: left out'); continue; }
        await turn(async () => { if (!await here(l.Name)) await store(l.Name, b); });   // one may have been put here meanwhile, and that one stays
        mine.add(l.Name); tried.delete(key);
      } catch (e) { log(e.message); }
    }
    tried.clear();
    last = found; await meet(); return false;
  }
  async function say() {
    for (let i = 0; i < PASSES && await takeIn(); i++);   // all of it first, or what this device says would leave the rest out
    await meet(); const now = `/ipfs/${await root()}`; if (now === last && Date.now() - saidAt < SAY_AGAIN_MS) return;
    await call('name/publish', [['arg', now], ['key', keyName], ['lifetime', LIFETIME], ['ttl', '1m'], ['allow-offline', 'true'], ['resolve', 'false']], { ms: SAY_MS }); last = now; saidAt = Date.now();
  }
  const sayable = () => { clearTimeout(timer); timer = setTimeout(() => abroad(say).catch((e) => log(e.message)), SOON_MS); timer.unref?.(); };   // several changes together are said once
  const read = async (file) => { try { return unpack(await call('files/read', [['arg', `${dir}/${file}`]])); } catch (e) { if (absent(e)) return null; throw e; } };
  return {
    list: () => turn(async () => {
      await ready(); lookSoon();
      const out = [], now = new Set();
      for (const x of await entries(dir)) { now.add(x.Name); let k = names.get(x.Name); if (!k) { const p = await read(x.Name).catch(() => null); if (!p || fileFor(p.name) !== x.Name) continue; k = { name: p.name, size: p.bytes.length }; names.set(x.Name, k); } out.push(k); }
      for (const f of [...names.keys()]) if (!now.has(f)) names.delete(f);
      return out;
    }),
    get: (name) => turn(async () => { await ready(); const p = await read(fileFor(name)); return p && p.name === name ? p.bytes : null; }),
    put: (name, body) => turn(async () => {
      await ready(); const file = fileFor(name), bytes = Buffer.from(body), had = await read(file); if (had) { if (had.name === name && had.bytes.equals(bytes)) return 'created'; return 'exists'; }
      await store(file, pack(name, bytes)); names.set(file, { name, size: bytes.length }); sayable(); return 'created';
    }),
    // no `del`: another device that has it would bring it back, and nothing may claim that it is gone
    /** say what is held now, and wait until it is said: for a program that is about to stop, and for tests */
    say: () => abroad(say), look: () => { lookedAt = -Infinity; }, stop: () => clearTimeout(timer),
  };
}
