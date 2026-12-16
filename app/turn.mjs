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
