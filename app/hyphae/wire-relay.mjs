// wire-relay.mjs: a hub's meeting point. Two of the person's devices, each behind a router, send to one port of this computer, and it passes what comes from one to the other. Node only.
//
// It cannot read what it passes: the tunnel is between the two ends, and it holds the key of neither. It knows two addresses, sizes and times.
// It carries nobody else: a port is for one pair, and an end is known only by a handshake made out to the OTHER end's key (WireGuard's mac1), which a stranger who does not know that key cannot make.
// It sends one packet for one packet, only to an address that has shown such a handshake, so it is no help to a flood.
//
// Typed gaps: whoever stands on the way and saw a handshake can play it again from elsewhere and draw one end's packets to itself until that end speaks again (at most two minutes); it can read nothing.
// HANDSHAKES a second for one port, and QUIET, are hand-set.
import dgram from 'node:dgram';
import { labelOf, madeOutTo } from './wire.mjs';

export const HANDSHAKES = 20, QUIET = 5 * 60_000;
const same = (a, b) => !!a && a.port === b.port && a.address === b.address;

/** `log(text)`. set(ports): what is to be open, as [{ port, keys: [one end's WireGuard key, the other's] }]; the rest is closed. -> { set, state, close } */
export function wireRelay({ host = '0.0.0.0', log = () => {}, clock = Date.now } = {}) {
  const open = new Map();   // port -> { keys, sock, ends }
  function start(port, keys) {
    const sock = dgram.createSocket('udp4'), ends = keys.map((k) => ({ label: labelOf(k), at: null, seen: 0 })), it = { keys: keys.join(), sock, ends, passed: 0, ready: null };
    let second = 0, count = 0;
    sock.on('message', (m, from) => {
      const now = clock(); let to = null;
      if (m[0] === 1 || m[0] === 2) {
        const s = Math.floor(now / 1000); if (s !== second) { second = s; count = 0; } if (++count > HANDSHAKES) return;
        const i = ends.findIndex((e) => madeOutTo(m, e.label)); if (i < 0) return;
        ends[1 - i].at = { address: from.address, port: from.port }; ends[1 - i].seen = now; to = ends[i];
      } else if ((m[0] === 3 && m.length === 64) || (m[0] === 4 && m.length >= 32)) {
        const i = ends.findIndex((e) => same(e.at, from)); if (i < 0) return; ends[i].seen = now; to = ends[1 - i];
      } else return;
      if (!to.at || now - to.seen > QUIET) return;
      it.passed++; sock.send(m, to.at.port, to.at.address, () => {});
    });
    it.ready = new Promise((done) => {
      sock.on('error', (e) => { log(`port ${port}: ${e.message}`); try { sock.close(); } catch { /* closed */ } if (open.get(port) === it) open.delete(port); done(); });
      sock.bind(port, host, done);
    });
    open.set(port, it); return it.ready;
  }
  const stop = (port) => { const it = open.get(port); if (!it) return Promise.resolve(); open.delete(port); return new Promise((done) => { try { it.sock.close(done); } catch { done(); } }); };
  return {
    async set(ports) {
      const want = new Map(ports.map((p) => [p.port, p.keys]));
      await Promise.all([...open].filter(([port, it]) => want.get(port)?.join() !== it.keys).map(([port]) => stop(port)));
      await Promise.all([...want].filter(([port]) => !open.has(port)).map(([port, keys]) => start(port, keys)));
    },
    state: () => [...open].map(([port, it]) => ({ port, ends: it.ends.filter((e) => e.at && clock() - e.seen <= QUIET).length, passed: it.passed })),
    close: () => Promise.all([...open.keys()].map(stop)),
  };
}
