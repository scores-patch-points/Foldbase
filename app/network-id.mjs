// network-id.mjs: short readable names for a network and for one device (a "node") in it, so a person can tell at a glance which network they are in and which device is which.
//
// Both are taken from keys the network already has, so nothing new is stored and nothing has to be agreed:
//   the network ID  comes from the network's root (account) key, so every device in the network shows the same one;
//   the node ID     comes from the device's own key AND the network's root key. A device already has a separate key in every network it is in, and the root key is mixed in as well, so the
//                   same computer shows a different node ID in each network: two networks cannot be matched up by it.
// Each is 40 bits of a SHA-256, written in Crockford base32 (digits and capitals, with no I, L, O or U, so it reads aloud and copies without mistakes), as XXXX-XXXX. They name, they do not prove:
// anyone can make an ID, and nothing trusts one. The full key is what is checked.
import { sha256 } from './vendor/pharos/core.mjs';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const te = new TextEncoder();
const CHARS = 8;   // typed gap: 40 bits is plenty to tell the networks and devices one person has apart, and short enough to say aloud; it is a label, not a key

function base32(bytes, chars) {
  let out = '', acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b; bits += 8;
    while (bits >= 5 && out.length < chars) { out += ALPHABET[(acc >>> (bits - 5)) & 31]; bits -= 5; }
    acc &= (1 << bits) - 1;
    if (out.length >= chars) break;
  }
  return out;
}
const code = (text) => base32(sha256(te.encode(text)), CHARS);
export const group = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

/** the network's ID, from its root key: the same on every device in it */
export const networkId = (rootPub) => group(code(`eodb-network-id/1|${rootPub}`));
/** one device's ID in one network */
export const nodeId = (rootPub, devicePub) => group(code(`eodb-node-id/1|${rootPub}|${devicePub}`));
/** both for this device, and their first halves, for a badge */
export function ids({ rootPub, devicePub }) {
  const network = networkId(rootPub), node = nodeId(rootPub, devicePub);
  return { network, node, networkShort: network.slice(0, 4), nodeShort: node.slice(0, 4) };
}
export const isId = (s) => /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(String(s));   // regex-ok: an ID's format
