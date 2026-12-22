// root-split.mjs: the device root split k of n across an account's own devices (PQ-FOLD-2026-12-22.md, F4). Shamir over GF(2^8) (hyphae/vault.mjs): any k shares open it, and with fewer than k every value of the
// secret stays equally possible, so this part is secure against any computer, a quantum one included, not only against one that has not been built. What this file adds to the vault is what a ROOT needs:
//   - a CHECK VALUE, public, SHA-256 of a namespace and the root. Shamir by itself returns *a* secret from exactly k shares even when one was changed; the check turns a wrong root into a named refusal.
//     A root is 32 random bytes or more (refused if shorter), so its hash tells nobody anything they could use, and a hash is not opened by a quantum computer.
//   - NO k = 1: that puts the whole root on every device, which is not a split. Refused by name.
//   - NO CALLER-CHOSEN RANDOMNESS: the vault lets a caller pass the blinding source; here a fourth argument is ignored, since a zero source makes every share the secret itself.
//   - a byte form for a share, so a device can keep it and wrap it to another device's key.
// What this does not do: store a share (each belongs in its device's own protected store, never in a log: public shares would hand k to anyone who collects them), carry one to a device (wrap it under that
// device's X-Wing key), choose k and n (the owner's), or say what happens when fewer than k devices survive (the root is then gone, by design). Not wired to any device.
import { split, combine, VaultError } from '../../hyphae/vault.mjs';
const te = new TextEncoder();
const NS = 'foldbase-root-split/1';
export class RootSplitError extends Error { constructor(code, message) { super(message); this.name = 'RootSplitError'; this.code = code; } }
const bad = (code, message) => new RootSplitError(code, message);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const checkOf = async (root) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...te.encode(`${NS}/check|`), ...root]))));

/** a share as bytes: [version 1, k, x, ...y] */
export const encodeShare = ({ k, x, y }) => Uint8Array.from([1, k, x, ...y]);
export function decodeShare(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) throw bad('BAD_SHARE', 'A share is bytes: a version, k, x, and at least one byte of data.');
  if (bytes[0] !== 1) throw bad('BAD_SHARE', 'This share is of a version this build does not read.');
  return { v: 1, k: bytes[1], x: bytes[2], y: bytes.slice(3) };
}
/** split `root` (32 bytes or more) into n encoded shares, any k (2 or more) of which open it: -> { shares, check }. A fourth argument is ignored: the blinding is always the platform's own random source. */
export async function splitRoot(root, n, k) {
  if (!(root instanceof Uint8Array) || root.length < 32) throw bad('SHORT_ROOT', 'A root is at least 32 bytes of the device\'s own randomness.');
  if (!Number.isInteger(k) || k < 2) throw bad('NOT_A_SPLIT', 'k of 1 would put the whole root on every device, which is not a split. Choose k of 2 or more.');
  if (!Number.isInteger(n) || n < k || n > 255) throw bad('BAD_SPLIT', 'Need k <= n <= 255.');
  let shares; try { shares = split(root, n, k); } catch (e) { if (e instanceof VaultError) throw bad(e.code, e.message); throw e; }
  return { shares: shares.map(encodeShare), check: await checkOf(root) };
}
/** open with encoded shares and the public check value: -> the root, or a named refusal (NEED_MORE, BAD_SHARE, TAMPERED, WRONG_CHECK). Error text never contains share bytes. */
export async function openRoot(encoded, check) {
  const shares = encoded.map(decodeShare); let root;
  try { root = combine(shares); } catch (e) { if (e instanceof VaultError) throw bad(e.code, e.message); throw e; }
  const got = await checkOf(root);
  if (typeof check !== 'string' || got.length !== check.length || [...got].reduce((d, c, i) => d | (c.charCodeAt(0) ^ check.charCodeAt(i)), 0) !== 0) { root.fill(0); throw bad('WRONG_CHECK', 'These shares do not open the root this check belongs to: one was changed, or they are from different splittings.'); }
  return root;
}
/** the default split for `n` devices that will hold a share (the owner delegated the choice, 2026-12-22; PQ-FOLD-2026-12-22.md): the largest k that still survives losing the rest, capped at three so that
 *  losing a phone does not cost the root. 2 of 3, 3 of 4, 3 of 5, 3 of any more. Fewer than three is refused: with two devices either k of 2 loses the root when one is lost, or k of 1 is not a split. */
export function recommendedSplit(n) {
  if (!Number.isInteger(n) || n < 3 || n > 255) throw bad('NEEDS_THREE', 'A root is split across at least three devices (an offline copy counts as one): with fewer, losing one loses the root or the split protects nothing.');
  return { n, k: Math.min(3, n - 1) };
}
