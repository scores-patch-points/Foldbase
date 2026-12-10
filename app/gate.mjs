// gate.mjs: answer only the addresses you name. For a relay, a mailbox or a cloud that should be reachable ONLY through your own VPN: list that VPN's range (a Tailscale
// network, a WireGuard subnet, your company's), and a request from anywhere else is refused before it is looked at.
//
//   EODB_ALLOW_FROM="100.64.0.0/10, fd7a:115c:a1e0::/48"      (the same list works for the relay, the mailbox and a Cloudflare Worker)
//
// What this is, and is not. It checks the address a request ARRIVES from. The strongest form needs none of it: run the service on the VPN's own address (EODB_HOST=100.x.y.z), and
// there is nothing public to refuse. Behind a proxy that you run, the address is the proxy's, so say `trustProxy` and it reads the one the proxy saw; never turn that on where anyone
// can reach the service directly, because they could then write their own. Do not list the exit addresses of a VPN SERVICE that many strangers share: that lets every one of them in.
// Portable: no Node-only calls, so a Worker can use it.
const fail = (text) => { throw new Error(`"${text}" is not an address or a range like 100.64.0.0/10`); };

function parseV4(t) { const p = t.split('.'); if (p.length !== 4) return null; let n = 0n; for (const x of p) { if (x === '' || x.length > 3 || [...x].some((c) => c < '0' || c > '9') || Number(x) > 255) return null; n = (n << 8n) | BigInt(Number(x)); } return n; }
function parseV6(t) {
  let s = t.toLowerCase(); const z = s.indexOf('%'); if (z >= 0) s = s.slice(0, z);
  if (s.startsWith('::ffff:') && s.includes('.')) { const v4 = parseV4(s.slice(7)); return v4 === null ? null : { v: 4, n: v4 }; }   // an IPv4 address written the IPv6 way
  const halves = s.split('::'); if (halves.length > 2) return null;
  const side = (x) => (x === '' ? [] : x.split(':'));
  const head = side(halves[0]), tail = halves.length === 2 ? side(halves[1]) : [];
  if (halves.length === 1 ? head.length !== 8 : head.length + tail.length > 7) return null;
  const groups = halves.length === 1 ? head : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  let n = 0n; for (const g of groups) { if (g === '' || g.length > 4 || [...g].some((c) => !'0123456789abcdef'.includes(c))) return null; n = (n << 16n) | BigInt(parseInt(g, 16)); }
  return { v: 6, n };
}
/** an address as { v: 4 | 6, n: BigInt }, or null if it is neither */
export function parseAddress(text) {
  const t = String(text || '').trim(); if (!t) return null;
  if (t.includes(':')) return parseV6(t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1) : t);
  const n = parseV4(t); return n === null ? null : { v: 4, n };
}
/** a list written "a, b, c" (commas or spaces) as ranges; throws on anything that is not an address or a range, so a typo cannot quietly leave the gate open or shut */
export function parseAllow(text) {
  const out = [];
  for (const raw of String(text || '').split(',').flatMap((x) => x.split(' ')).map((x) => x.trim()).filter(Boolean)) {
    const [a, bitsText, extra] = raw.split('/'); if (extra !== undefined) fail(raw);
    const addr = parseAddress(a); if (!addr) fail(raw);
    const max = addr.v === 4 ? 32 : 128, bits = bitsText === undefined ? max : Number(bitsText);
    if (bitsText !== undefined && (bitsText === '' || !Number.isInteger(bits) || bits < 0 || bits > max)) fail(raw);
    const shift = BigInt(max - bits); out.push({ v: addr.v, base: (addr.n >> shift) << shift, shift });
  }
  return out;
}
/** is this address inside the list? An empty list names no one, so it means "no gate": everyone. */
export function allows(list, address) {
  if (!list || !list.length) return true;
  const a = parseAddress(address); if (!a) return false;
  return list.some((r) => r.v === a.v && (a.n >> r.shift) << r.shift === r.base);
}
/** the address a request came from. With `trustProxy`, the one the single proxy in front added last. */
export function clientAddress(req, { trustProxy = false, header = null } = {}) {
  const h = (k) => (req.headers && (typeof req.headers.get === 'function' ? req.headers.get(k) : req.headers[k])) || '';
  if (header) return String(h(header)).trim();   // a header the platform itself sets (Cloudflare's cf-connecting-ip)
  if (trustProxy) { const x = String(h('x-forwarded-for')).split(',').map((p) => p.trim()).filter(Boolean); if (x.length) return x.at(-1); }
  return (req.socket && req.socket.remoteAddress) || '';
}
