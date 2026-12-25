// home-exit.mjs: the dial a node uses when it is its person's way out (home-line.mjs homeEnd; headless.mjs --way-out): a public web site on port 443, its name looked up here, never an address inside a network.
import net from 'node:net';
import { publicSite } from './pipe/server.mjs';

/** where ('host:443'), { data, end } -> Promise<{ send, close } | null> */
export const siteDial = ({ look, connect = (ip, port) => net.connect({ host: ip, port }) } = {}) => async (where, { data, end }) => {
  const ip = await publicSite(String(where).toLowerCase(), look); if (!ip) return null;
  return new Promise((resolve) => {
    const s = connect(ip, 443); let up = false;
    s.on('connect', () => { up = true; resolve({ send: (u8) => s.write(u8), close: () => s.destroy() }); });
    s.on('data', (d) => data(new Uint8Array(d))); s.on('error', () => { if (!up) resolve(null); }); s.on('close', () => { if (up) end(); else resolve(null); });
  });
};
