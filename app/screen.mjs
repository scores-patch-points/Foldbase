// screen.mjs: the "may contain personal info" warning, as a recipe another device can run again (computed.mjs has the idea).
// Counts only; the values never go in the log. The recipe's version is the hash of its own code, so a release that leaves it alone keeps old
// readings checkable. STAGED FOR LAUNCH: readings are stamped only once release signers are named (release.mjs, RELEASING.md).
import { sha256 } from './vendor/pharos/core.mjs';
import { enforced } from './release.mjs';

export function piiScan(t) {
  const c = {}; const add = (k, re) => { const m = t.match(re); if (m && m.length) c[k] = m.length; };
  add('email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g); add('phone', /(?<!\d)(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)/g); add('ssn_shape', /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g); add('card_shape', /(?<!\d)(?:\d[ -]?){15}\d(?!\d)/g);   // regex-ok: shapes of personal data, counted, never read out
  return c;
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const te = new TextEncoder();
export const CODE = hex(sha256(te.encode(piiScan.toString())));
/** what a reading carries so it can be run again: nothing until the launch switch is on */
export const stamp = (on = enforced()) => (on ? { made: { recipe: 'personal-info', code: CODE } } : {});

/** a `read` entry's body against the text it names: 'checked', 'wrong', 'claimed' (another version of the recipe) or 'unknown' (not stamped, or the text is not here) */
export function checkRead(body, textBytes) {
  const m = body && body.made;
  if (!m || m.recipe !== 'personal-info' || !body.textHash || !textBytes) return 'unknown';
  if (m.code !== CODE) return 'claimed';
  if (hex(sha256(textBytes)) !== body.textHash) return 'unknown';   // some other bytes: nothing can be concluded from them
  const got = piiScan(new TextDecoder().decode(textBytes)), said = (body.facts && body.facts.possiblePersonalInfo) || {};
  const same = Object.keys({ ...got, ...said }).every((k) => got[k] === said[k]);
  return same && Object.keys(got).length > 0 === (body.flags || []).includes('pii') ? 'checked' : 'wrong';
}
