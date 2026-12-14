// key-age.mjs: how long the key in use has been in use, read from the log. SIG·Pattern: it keeps a record of a pattern (how long the group's key has been held) so that someone can decide, and decides nothing itself.
//
// WHAT IT MEASURES. The log's entries carry `at`, the writing device's own clock (vendor/pharos/core.mjs weave). The key in use began when the founder last changed it (the newest `rekey` entry: engine.mjs removeDevices and
// rotateKeys weave one, and only the founder can: FOUNDER_ONLY), or, if it has never changed, when the log began (the earliest entry of any kind). So: `since`, `ageMs`, `changes` (how many rekey entries), and `basis`.
//
// WHAT IT DOES NOT DO (typed gaps; the first is the point):
//   - NO LIMIT IS SET HERE. When a key is "old enough to change" is a line, and a line that decides what the system concludes is the owner's to set or to derive from the material (nexus rule 13). `overdue` therefore refuses to
//     answer without a limit the caller passes, and there is no default. Nothing measured says what a good limit is: a limit is a policy about how much a stolen key is worth, and no null was run for it.
//   - THE CLOCK IS THE WRITER'S. `at` is not witnessed: a device with a wrong clock writes a wrong time, and a founder can write any time. A negative age (the newest change is later than `now`) is reported as `skew`, with no age, never as zero.
//   - THE NEWEST BY TIME, NOT BY CHAIN. A rekey names the key it replaces (`from`) but not the key it makes, so the chain cannot be followed without the keys; the newest `at` is used. Two rekeys from one key (the concurrent
//     case, SYN·Figure in keys/README.md) are not told apart here, and `changes` counts both.
//   - NOT YET ASKED BY THE PAGE OR THE ENGINE. This reads the entries it is handed (core.entries(handle)); the engine does not call it, and no screen shows it.
export class KeyAgeError extends Error { constructor(code, message) { super(message); this.name = 'KeyAgeError'; this.code = code; } }

const ms = (t) => { const n = typeof t === 'number' ? t : Date.parse(t); return Number.isFinite(n) ? n : null; };

/**
 * `entries`: the log's entries (each with `kind` and `at`; a rekey has `body.from`). `now`: a time the CALLER passes (ms or ISO; there is no clock read here, so a test and a replay give the same answer).
 * -> { since: ISO|null, ageMs: number|null, changes, basis: 'rekey'|'first-entry'|'none', skew: boolean }
 */
export function keyAge(entries, { now } = {}) {
  const t = ms(now);
  if (t === null) throw new KeyAgeError('NO_NOW', 'pass the time to measure against: a measurement that reads its own clock cannot be replayed');
  let changes = 0, newest = null, first = null;
  for (const e of Array.isArray(entries) ? entries : []) {
    const at = e && ms(e.at); if (at === null || at === undefined) continue;
    if (first === null || at < first) first = at;
    if (e.kind === 'rekey' && e.body && typeof e.body.from === 'string') { changes++; if (newest === null || at > newest) newest = at; }
  }
  const basis = newest !== null ? 'rekey' : first !== null ? 'first-entry' : 'none';
  const since = newest !== null ? newest : first;
  if (since === null) return { since: null, ageMs: null, changes: 0, basis, skew: false };
  const age = t - since;
  return { since: new Date(since).toISOString(), ageMs: age >= 0 ? age : null, changes, basis, skew: age < 0 };
}

/** is the key older than a limit the OWNER chose? No default: a limit that is not a positive finite number is refused, so no caller can get an answer from a number nobody picked. */
export function overdue(age, { limitMs } = {}) {
  if (typeof limitMs !== 'number' || !Number.isFinite(limitMs) || limitMs <= 0) throw new KeyAgeError('NO_LIMIT', 'the limit is the owner\'s to choose: pass limitMs, there is no default');
  if (!age || age.ageMs === null) return { overdue: null, why: age && age.skew ? 'the clock disagrees with the log (skew): no answer' : 'no age to judge' };
  return { overdue: age.ageMs > limitMs, over: age.ageMs - limitMs };
}
