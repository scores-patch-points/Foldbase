// commons-reciprocity.mjs: does a member give back? A store (mailbox.mjs) leaves a piece on the store a member names and reads it back. What reads back is what
// that member holds for others, and it is taken off what the member's box counts as holding (commons-member.mjs): give that much, take that much more.
// It stops counting the first time it does not read back. Nothing is punished: a member with no store of its own pays the usual price.
//
// The named store has to say it vouches for that box (GET /v1/vouch/<box>), which only its owner can have set, so nobody is credited with another's store.
//
// THE ADDRESS COMES FROM A STRANGER, so only https on port 443 is called, never an address inside a network (checked on the address actually connected to, so a
// name cannot change its answer between the check and the call), no redirect is followed, answers are cut off, and each host is tried once a round.
// TYPED GAPS: the piece is as large as the usual box, at most PIECE_MOST. Holding one piece shows a store that keeps what it is given, not how much it would take.
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readAsk, solve, WORK_HEADER } from './relay-work.mjs';
import { PASS_HEADER, passFor, boxOf } from './keys/def-ground/box.mjs';

export const PIECE_MOST = 1024 * 1024, PIECE_LEAST = 1024, ROUND_MS = 10 * 60_000, WAIT_MS = 15_000;
// typed gaps: the most work done for a stranger's price, and the most claims kept and checked in a round: a stranger names all of these
export const WORK_MOST = 18, CLAIMS_MOST = 1000, PER_ROUND = 32;
const inside4 = new net.BlockList(), inside6 = new net.BlockList();   // two lists: one list reads an IPv4 address as the IPv6 one that stands for it
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) inside4.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['fec0::', 10], ['2001::', 23], ['64:ff9b:1::', 48], ['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside6.addSubnet(a, n, 'ipv6');
export const isOutside = (ip) => { const v = net.isIP(ip); return !!v && !(v === 4 ? inside4.check(ip, 'ipv4') : inside6.check(ip, 'ipv6')); };

/** the address as it may be called, or null */
export function storeUrl(text) {
  let u; try { u = new URL(String(text)); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash || u.pathname !== '/' || u.href.length > 200) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');   // regex-ok: the brackets of an IPv6 address
  if (net.isIP(host) && !isOutside(host)) return null;   // a number needs no lookup, so it is checked here
  return u.href.replace(/\/+$/, '');   // regex-ok: trailing slashes
}

const lookup = (host, opts, done) => dns.lookup(host, { ...opts, all: true }, (e, list) => {
  if (e) return done(e);
  if (!list.length || !list.every((a) => isOutside(a.address))) return done(new Error('that name points inside a network'));
  return opts.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

/** one request to a stranger's store: { status, body, text() } */
export const call = (url, { method = 'GET', headers = {}, body, most = PIECE_MOST + 4096 } = {}) => new Promise((resolve, reject) => {
  const req = https.request(url, { method, headers: { ...headers, ...(body ? { 'content-length': body.length } : {}) }, lookup, timeout: WAIT_MS, agent: false }, (res) => {
    const chunks = []; let n = 0;
    res.on('data', (c) => { n += c.length; if (n > most) req.destroy(new Error('too large an answer')); else chunks.push(c); });
    res.on('end', () => { const b = Buffer.concat(chunks); resolve({ status: res.statusCode, body: b, text: async () => b.toString('utf8') }); });
    res.on('error', reject);
  });
  // `timeout` is only silence; a slow drip is ended by this
  const over = setTimeout(() => req.destroy(new Error('took too long')), 2 * WAIT_MS);
  req.on('timeout', () => req.destroy(new Error('no answer'))); req.on('error', reject); req.on('close', () => clearTimeout(over)); req.end(body);
});

/** the claims a store has heard, and the rounds that check them */
export function reciprocity({ datadir, usual, send = call, everyMs = ROUND_MS }) {
  const file = path.join(datadir, 'claims.json'), keyFile = path.join(datadir, 'reciprocity.key');
  let claims = {};   // box -> { url, name, hash, size, ok, tried }
  try { claims = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const key = fs.readFileSync(keyFile, 'utf8').trim(), save = () => fs.writeFileSync(file, JSON.stringify(claims), { mode: 0o600 });
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

  async function check(box) {
    const c = claims[box]; if (!c) return;
    c.tried = Date.now();
    try {
      if ((await send(`${c.url}/v1/vouch/${box}`)).status !== 200) throw new Error('that store does not vouch for this box');
      const headers = { [PASS_HEADER]: await passFor(key, c.url) };
      const size = Math.max(PIECE_LEAST, Math.min(PIECE_MOST, Math.ceil(usual() || 0)));
      if (!c.name || c.size < size) {   // the first piece, or the usual has grown past it
        const bytes = crypto.randomBytes(size), name = `back/${crypto.randomBytes(16).toString('hex')}`;
        const put = (more) => send(`${c.url}/v1/objects/${name}`, { method: 'PUT', headers: { ...headers, ...more }, body: bytes });
        let r = await put({});
        if (r.status === 428) {   // once, and only up to WORK_MOST: the price is a stranger's
          const a = readAsk(await r.text()), paid = a && await solve({ box: await boxOf(headers[PASS_HEADER]), name, size, ...a, most: WORK_MOST });
          if (paid) r = await put({ [WORK_HEADER]: paid });
        }
        if (r.status !== 201) throw new Error(`it would not take a piece (${r.status})`);
        Object.assign(c, { name, size, hash: sha(bytes), ok: false });   // counts from the next round, when it has been kept for a while
      } else {
        const r = await send(`${c.url}/v1/objects/${c.name}`, { headers });
        c.ok = r.status === 200 && sha(r.body) === c.hash;
        if (!c.ok) delete c.name;
      }
    } catch { c.ok = false; }
    // a claim that keeps failing is tried ever less often
    c.fails = c.ok || c.name ? 0 : Math.min(10, (c.fails || 0) + 1); c.skip = c.fails ? 2 ** (c.fails - 1) - 1 : 0;
    save();
  }
  const round = async () => {
    const hosts = new Set();
    for (const [box, c] of Object.entries(claims).sort((a, b) => (a[1].tried || 0) - (b[1].tried || 0))) {
      if (hosts.size >= PER_ROUND) break;
      if (c.skip > 0) { c.skip--; continue; }
      const host = new URL(c.url).hostname; if (hosts.has(host)) continue; hosts.add(host);
      await check(box);
    }
  };
  let busy = false;
  const timer = setInterval(() => { if (busy) return; busy = true; round().finally(() => { busy = false; }); }, everyMs); timer.unref?.();
  return {
    claim(box, text) {
      const url = storeUrl(text); if (!url || claims[box]?.url === url) return;
      if (!claims[box] && Object.keys(claims).length >= CLAIMS_MOST) { const drop = Object.keys(claims).find((b) => !claims[b].ok); if (!drop) return; delete claims[drop]; }
      claims[box] = { url }; save();
    },
    /** bytes this box has been seen to hold for others */
    given: (box) => (claims[box]?.ok ? claims[box].size : 0),
    round, stop: () => clearInterval(timer),
  };
}
