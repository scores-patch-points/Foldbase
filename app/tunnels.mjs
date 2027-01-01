// tunnels.mjs: what this computer's traffic goes through before it reaches the network: WireGuard (Foldbase's own, or another), Tailscale, another VPN, a proxy. For Heimdall's Network list. Node only.
// A network card counts as a tunnel in use only when it holds a real address: macOS keeps several `utun` cards of its own, which hold a link-local one and carry nobody's VPN.
// Which one ordinary traffic leaves by is asked of the system's own routing, by pointing a UDP socket at an address and reading which of ours it took. Nothing is sent.
// Typed gaps: on Windows a tunnel is known only when its card is called like one. A VPN that filters without a card of its own is not seen.
import os from 'node:os';
import fs from 'node:fs';
import dgram from 'node:dgram';
import { execFile } from 'node:child_process';
import { told } from './hyphae/wire-up.mjs';

const CARD = /^(utun|tun|tap|ppp|ipsec|wg|hyphae|tailscale|nordlynx|proton|zt)|wireguard|vpn/i, SOMEWHERE = { udp4: '192.0.2.1', udp6: '2001:db8::1' };   // regex-ok: names of network cards. Addresses set aside for documentation: nobody has them
const linkLocal = (a) => /^(fe[89ab][0-9a-f]:|169\.254\.)/i.test(a);   // regex-ok: link-local addresses
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
/** cards of WireGuard, where the system says so: Linux of each card, macOS by the file its tools leave */
export function wireguardCards(names, { platform = process.platform, readFile = read, list = (d) => { try { return fs.readdirSync(d); } catch { return []; } } } = {}) {
  if (platform === 'linux') return new Set(names.filter((n) => readFile(`/sys/class/net/${n}/uevent`).split('\n').includes('DEVTYPE=wireguard')));
  return new Set(list('/var/run/wireguard').filter((f) => f.endsWith('.name')).map((f) => readFile(`/var/run/wireguard/${f}`)));
}
/** pure: -> [{ card, kind, all, addresses }]. leaves: this computer's own addresses that ordinary traffic takes */
export function tunnelsFrom(nets, { own = null, wireguard = new Set(), leaves = [] } = {}) {
  return Object.entries(nets).map(([card, list]) => ({ card, addresses: (list || []).filter((a) => !a.internal && !linkLocal(a.address)).map((a) => a.address) }))
    .filter((t) => t.addresses.length && (CARD.test(t.card) || wireguard.has(t.card) || own === t.card))
    .map((t) => ({ ...t, kind: own === t.card ? 'Foldbase\u2019s WireGuard' : t.addresses.some((a) => a.startsWith('fd7a:115c:a1e0:')) ? 'Tailscale' : wireguard.has(t.card) ? 'WireGuard' : 'VPN', all: t.addresses.some((a) => leaves.includes(a)) }));   // Tailscale's own range
}
const leaving = (type) => new Promise((r) => { const s = dgram.createSocket(type), end = (v) => { try { s.close(); } catch { /* closed */ } r(v); }; s.once('error', () => end('')); try { s.connect(9, SOMEWHERE[type], (e) => { let a = ''; try { if (!e) a = s.address().address; } catch { /* none */ } end(a); }); } catch { end(''); } });
/** `scutil --proxy` or the environment -> ['name:port'] */
export function proxiesFrom(text, env = {}) {
  const v = Object.fromEntries(text.split('\n').map((l) => l.split(' : ').map((x) => x.trim())).filter((p) => p.length === 2)), out = [];
  for (const k of ['HTTP', 'HTTPS', 'SOCKS']) if (v[`${k}Enable`] === '1') out.push(`${v[`${k}Proxy`]}:${v[`${k}Port`]}`);
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) if (env[k]) try { out.push(new URL(env[k]).host); } catch { /* not an address */ }   // host only: it can hold a password
  return [...new Set(out)];
}
export async function lookAtTunnels() {
  const nets = os.networkInterfaces(), wire = told(), leaves = await Promise.all(['udp4', 'udp6'].map(leaving));
  const proxy = process.platform === 'darwin' ? await new Promise((r) => execFile('scutil', ['--proxy'], { timeout: 3000 }, (_e, out) => r(String(out || '')))) : '';
  const tunnels = tunnelsFrom(nets, { own: wire && wire.up ? wire.card : null, wireguard: wireguardCards(Object.keys(nets)), leaves: leaves.filter(Boolean) });
  return { tunnels: tunnels.map((t) => (wire && wire.up && t.card === wire.card ? { ...t, met: (wire.devices || []).filter((d) => d.met).length, devices: (wire.devices || []).length } : t)), proxies: proxiesFrom(proxy, process.env) };
}
