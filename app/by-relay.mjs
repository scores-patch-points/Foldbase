// by-relay.mjs: reach archive.org through a relay when this network does not let it be reached (a VPN, a school). Node only (the desktop app). The relay (pipe/server.mjs) moves a TLS connection that is made here and ends at archive.org:
// it sees this address, the name archive.org, when, and how many bytes. Not the page, not the keys. archive.org's certificate is checked here as always.
// The same connection could go over IPFS to a node of the person's own (tried 2026-12-30 between two nodes on one computer: `ipfs p2p`, certificate good); no screen sets that up yet.
import https from 'node:https';
import tls from 'node:tls';
import { Duplex } from 'node:stream';
import { RELAYS } from './relays.mjs';

const HOSTS = new Set(['archive.org', 'web.archive.org', 's3.us.archive.org']), TO = /^[a-z0-9-]+\.(?:us|ca|eu)\.archive\.org$/;   // regex-ok: archive.org's own machines, where a download is sent on to
export const goesToArchive = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && !u.port && (HOSTS.has(u.hostname) || TO.test(u.hostname)); } catch { return false; } };

/** one line through the relay to `host`:443, as a stream */
export function line(relay, host, { origin = 'https://foldbase.org', Socket = globalThis.WebSocket } = {}) {
  const ws = new Socket(`${relay.replace(/\/+$/, '')}/${host}:443`, { headers: { Origin: origin } }); ws.binaryType = 'arraybuffer'; let first = null;   // regex-ok: slashes at the end
  const s = new Duplex({ read() {}, write(b, _e, cb) { const go = () => { for (let i = 0; i < b.length; i += 65536) ws.send(b.subarray(i, i + 65536)); const drained = () => (ws.bufferedAmount > 1 << 20 ? setTimeout(drained, 20) : cb()); drained(); }; if (ws.readyState === 1) go(); else first = go; }, final(cb) { ws.close(); cb(); }, destroy(e, cb) { try { ws.close(); } catch { /* shut */ } cb(e); } });
  ws.onopen = () => { if (first) first(); first = null; }; ws.onmessage = (m) => s.push(Buffer.from(m.data)); ws.onclose = () => { if (!s.destroyed) s.push(null); }; ws.onerror = () => s.destroy(new Error('the relay did not take it')); return s;
}
/** fetch, for archive.org only, through the relay. Follows its redirects, to its own machines only, and never takes the keys to another host */
export async function relayFetch(relay, url, { method = 'GET', headers = {}, body = null, signal = null, ...o } = {}, left = 4) {
  if (!goesToArchive(url)) throw new Error('only archive.org'); const u = new URL(url), h = Object.fromEntries(new Headers(headers)), data = body == null ? null : Buffer.from(body);
  const r = await new Promise((ok, no) => {
    const q = https.request(url, { method, headers: { ...h, ...(data ? { 'content-length': data.length } : {}) }, signal, agent: false, createConnection: () => tls.connect({ socket: line(relay, u.hostname, o), servername: u.hostname }) }, (a) => { const p = []; a.on('data', (b) => p.push(b)); a.on('end', () => ok({ status: a.statusCode, headers: a.headers, body: Buffer.concat(p) })); a.on('error', no); });
    q.on('error', no); q.end(data || undefined);
  });
  if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location && left) { const to = new URL(r.headers.location, url), same = to.hostname === u.hostname, keep = r.status > 303; if (!same) delete h.authorization; if (!keep) delete h['content-type']; return relayFetch(relay, to.href, { method: keep ? method : 'GET', headers: h, body: keep ? body : null, signal, ...o }, left - 1); }
  return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, headers: Object.entries(r.headers).filter(([k]) => !['transfer-encoding', 'connection', 'content-length'].includes(k)).map(([k, v]) => [k, String(v)]) });
}
/** what archive-org.mjs `eitherWay` is given */
export const byRelay = (relay = RELAYS[0].at, o = {}) => (url, q = {}) => relayFetch(relay, url, { ...q, signal: AbortSignal.timeout(300_000), ...o });
