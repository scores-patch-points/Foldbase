// turn.mjs: the TURN server a space has set for itself (the video relay setting: an `ice=` entry), for the connections its devices make straight to each other. Video playback reads the same entry.
// Whoever runs that server sees the network address of every device that connects through it, so only the word of the space's owner counts: the key that signed, not the name an entry was written under.
import { relayUrls } from './paths.mjs';

/** what to give a peer connection as `iceServers`: the newest setting `owns` accepts, or nothing. `view` is the log as the page sees it, `owns(e)` is space.owner().owns. */
export function iceOf(view, owns) {
  let last = null;
  for (const e of view) if (e.op === 'ice=' && owns(e)) last = e;
  const b = last && last.body;
  if (!b || !Array.isArray(b.urls) || !b.urls.length) return [];   // never set, or taken away
  const urls = relayUrls(b.urls.join(' '));
  return urls ? [{ urls, username: String(b.username || ''), credential: String(b.credential || '') }] : [];
}

/** do these servers include one that passes traffic along? Then an introduction is worth nothing until the address it gives has arrived. */
export const passesAlong = (servers) => (servers || []).some((s) => [].concat((s && s.urls) || []).some((u) => String(u).startsWith('turn:') || String(u).startsWith('turns:')));

/**
 * the TURN server of the node that serves this app (config.js: `window.EODB_TURN = { urls, username, credential, expires? }`), or null. Its password runs out and is replaced on the node: `expires` is read from
 * `expires` (a date, or seconds or milliseconds), else from the number a time-limited username starts with (coturn's "1767225600:name", in seconds); null when neither says. It is for connections only:
 * never put in the log, a link, a file or what the map is told.
 */
export function nodeTurn(t, now = Date.now()) {
  const urls = t && relayUrls([].concat(t.urls || []).join(' '));
  if (!urls) return null;
  const ms = (n) => (n < 1e11 ? n * 1000 : n), stamp = /^(\d{9,13})(?::|$)/.exec(String(t.username || ''));   // regex-ok: coturn's time-limited username
  const said = typeof t.expires === 'number' ? ms(t.expires) : t.expires ? Date.parse(t.expires) : stamp ? ms(Number(stamp[1])) : NaN;
  const expires = Number.isFinite(said) ? said : null;
  const host = urls[0].split(':')[1].split('?')[0];
  return { server: { urls, username: String(t.username || ''), credential: String(t.credential || '') }, host, expires, expired: expires !== null && expires <= now };
}

/** what a connection is given: nothing with "Use no outside services"; else the space's own TURN when its owner set one; else a public address server, and the node's TURN while its password lasts */
export function iceFor({ outside = true, set = [], node = null, now = Date.now() } = {}) {
  if (!outside) return [];
  if (set && set.length) return set;
  const n = nodeTurn(node, now);
  return [{ urls: 'stun:stun.cloudflare.com:3478' }, ...(n && !n.expired ? [n.server] : [])];
}
