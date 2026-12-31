// lan-find.mjs: the file servers on this network, as a computer's own file window shows them: asked by multicast DNS (RFC 6762) for what announces itself (RFC 6763). Node only; nothing is signed in to
// and nothing is connected: it asks, listens for a moment, and gives names, addresses and what each one offers. A server that announces nothing is not found.
import dgram from 'node:dgram';

export const KINDS = { '_smb._tcp.local': 'smb', '_afpovertcp._tcp.local': 'afp', '_nfs._tcp.local': 'nfs', '_webdav._tcp.local': 'webdav', '_webdavs._tcp.local': 'webdavs' };
const WAIT_MS = 2500, PTR = 12, SRV = 33;   // typed gap: how long is listened, hand-set

/** a question for every kind at once, asking for the answer to come straight back (the top bit of the class) */
export function query(names = Object.keys(KINDS)) {
  const head = Buffer.alloc(12); head.writeUInt16BE(names.length, 4);
  return Buffer.concat([head, ...names.flatMap((n) => [...n.split('.').map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0, 0, PTR, 0x80, 1])])]);
}
/** [labels, next offset]; follows the pointers a packet uses to say a name once, and never forward or round */
function nameAt(b, at) {
  const out = []; let end = 0, lowest = at;
  for (;;) {
    const n = b[at]; if (n === undefined) throw new Error('cut short');
    if (n === 0) return [out, end || at + 1];
    if ((n & 0xc0) === 0xc0) { const to = b.readUInt16BE(at) & 0x3fff; if (to >= lowest) throw new Error('a name that loops'); end ||= at + 2; lowest = at = to; continue; }
    out.push(b.toString('utf8', at + 1, at + 1 + n)); at += 1 + n;
  }
}
/** the records of one answer: { kind, instance } for each server named, and { instance, host, port } where it says where */
export function records(b) {
  const out = [];
  try {
    let at = 12; for (let i = b.readUInt16BE(4); i > 0; i--) at = nameAt(b, at)[1] + 4;
    for (let i = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10); i > 0; i--) {
      const [name, a] = nameAt(b, at), type = b.readUInt16BE(a), len = b.readUInt16BE(a + 8), data = a + 10; at = data + len;
      if (type === PTR) { const [full] = nameAt(b, data), kind = KINDS[name.join('.').toLowerCase()]; if (kind) out.push({ kind, instance: full.join('.'), name: full[0] }); }
      if (type === SRV) out.push({ instance: name.join('.'), port: b.readUInt16BE(data + 4), host: nameAt(b, data + 6)[0].join('.') });
    }
  } catch { /* a packet that is not whole says what it said before the break */ }
  return out;
}
/** records -> [{ name, host, offers: [{ kind, port }] }], one line for each machine, by name */
export function servers(list) {
  const where = new Map(list.filter((r) => r.host).map((r) => [r.instance, r])), by = new Map();
  for (const r of list) {
    if (!r.kind) continue; const at = where.get(r.instance), host = at ? at.host : '', key = host || r.name;
    const s = by.get(key) || by.set(key, { name: r.name, host, offers: [] }).get(key);
    if (!s.offers.some((o) => o.kind === r.kind)) s.offers.push({ kind: r.kind, port: at ? at.port : 0 });
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function find({ waitMs = WAIT_MS, to = '224.0.0.251', port = 5353 } = {}) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4'), got = [], ask = () => s.send(query(), port, to, () => {});
    s.on('message', (m) => got.push(...records(m)));
    s.on('error', (e) => { s.close(); reject(e); });
    s.bind(0, () => { ask(); const again = setTimeout(ask, waitMs / 3); setTimeout(() => { clearTimeout(again); s.close(); resolve(servers(got)); }, waitMs); });
  });
}
