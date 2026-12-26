// radio-chat.mjs: text messages over radio (LoRa, through Reticulum's LXMF), kept in the log. A node with a radio writes what arrives (`radio+`)
// and sends what this person's own devices ask it to (`radio-out+`), saying what it did (`radio-done+`). So a phone with no radio writes too.
import { parsePiece } from './reticulum/radio-text.mjs';

export const ADDRESS = (s) => typeof s === 'string' && s.length === 32 && [...s].every((c) => '0123456789abcdef'.includes(c));
export const TEXT_MAX = 500;            // typed gap: characters of one message (LoRa airtime is 1% in Europe)
const PER_MINUTE = 20;                  // typed gap: anyone in range may write, so only so much is kept

const id = () => [...globalThis.crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** `send(to, text)` hands one message to the radio. `skip`: addresses whose messages are commands, not talk (lxmf-bot.mjs) */
export function radioChat(space, { send, skip = [], now = Date.now } = {}) {
  let recent = [], busy = false;
  return {
    incoming(from, text) {
      if (!ADDRESS(from) || skip.includes(from) || parsePiece(text)) return false;
      recent = recent.filter((t) => now() - t < 60_000);
      if (recent.length >= PER_MINUTE) return false;
      recent.push(now());
      space.append('radio+', { id: id(), peer: from, x: String(text).slice(0, TEXT_MAX) });
      return true;
    },
    /** send what is waiting. Only what the maker's own devices wrote: nobody else who can write here makes this radio transmit */
    async flush() {
      if (busy) return 0; busy = true;
      try {
        const view = space.view(), done = new Set(view.filter((e) => e.op === 'radio-done+').map((e) => e.body.of)), own = space.owner();
        let n = 0;
        for (const e of view) {
          if (e.op !== 'radio-out+' || done.has(e.body.id) || !e.ok || !own.wrote(e)) continue;
          let why = '';
          try { if (!ADDRESS(e.body.peer)) throw new Error('not a radio address'); await send(e.body.peer, String(e.body.x).slice(0, TEXT_MAX)); n++; }
          catch (x) { why = String(x.message || x).slice(0, 200); }
          space.append('radio-done+', { of: e.body.id, ok: !why, ...(why ? { why } : {}) });
          done.add(e.body.id);
        }
        return n;
      } finally { busy = false; }
    },
  };
}
