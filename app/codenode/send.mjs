// send.mjs: how the next step of one piece of work is sent, chosen from what the other end reports.
//   fresh   folded again from the code as it is now: the fewest tokens, all at full price
//   grow    the last prompt with the new results added after it: more tokens, most of them read back from cache
// A new ask always starts fresh, so no story builds up. Whether the connection caches at all is learned from its usage:
// two grown calls in a row that read nothing, and this session stops growing. EODB_CODE_SEND=fresh never grows.
export const RATE = { read: 0.05, write: 1.25 };   // of the plain input price: Anthropic's for Opus 5.6, five-minute cache
export const TTL = 5 * 60_000;
const MISSES = 2;   // typed gap: grown calls reading nothing before growing is given up

export function makeSender({ off = process.env.EODB_CODE_SEND === 'fresh', now = () => Date.now() } = {}) {
  let misses = 0, at = 0;
  return {
    /** sizes in characters: last = the prompt sent before, add = what would be appended, fresh = folded anew */
    choose({ last, add, fresh }) {
      if (off || misses >= MISSES || !last || now() - at >= TTL) return 'fresh';
      return last * RATE.read + add * RATE.write < fresh * RATE.write ? 'grow' : 'fresh';
    },
    saw(mode, usage) { at = now(); if (mode === 'grow') misses = usage?.read > 0 ? 0 : misses + 1; },
    get caches() { return !off && misses < MISSES; },
  };
}

/** what happened in one step, to be added after the prompt it answered */
export const since = (steps) => `SINCE THEN (the code above is as it was before these)\n${steps.map((s) => `${s.name} ${JSON.stringify(s.args)}${s.ok ? '' : ' FAILED'}:\n${s.result.length > 20_000 ? `${s.result.slice(0, 20_000)}\n[cut: read a range]` : s.result}`).join('\n\n')}`;
