// private-move.mjs: messages that are in the Foldbase go into the private area beside it. Copied first, then read back and compared, and only then may they be taken out of the Foldbase, when the person says so.
// What was written in the Foldbase cannot be unwritten: its record only grows. Taking them out marks each as deleted for good, so that no screen, search or program is given them; the words stay in the locked
// record of every device that has it. The screen says so (private-ui.js).
import { deadSet } from './history.mjs';
/** what goes: the talks, the radio's messages, and the keys for both */
export const MOVES = ['dm-pair+', 'dm-pair=', 'dm-invite+', 'dm-invite=', 'dm-find=', 'dm-in+', 'dm-out+', 'dm-done+', 'radio+', 'radio-out+', 'radio-done+', 'mesh+', 'mesh-out+', 'mesh-done+', 'mesh-key+', 'mesh-shake+'];
const SEALED = new Set(['dm-pair+', 'dm-pair=', 'dm-invite+', 'dm-find=', 'mesh-key+']);   // kinds.mjs `owners`: these hold a secret, sealed again to the area's own devices
const flat = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, flat(v[k])])) : Array.isArray(v) ? v.map(flat) : v), same = (op, b) => op + JSON.stringify(flat(b));
/** the ones to move, in the order they were written, each with the time it was written (`was`), which a copy would otherwise lose */
export function toMove(main) { const L = main.view(), dead = deadSet(L), own = main.owner(); return L.filter((e) => MOVES.includes(e.op) && e.ok !== false && !dead.has(e.id) && own.wrote(e)).map((e) => ({ id: e.id, op: e.op, body: { ...e.body, ...(e.body.was ? {} : { was: e.ts }) } })); }
/** how many there are, for the screen: messages, not receipts and keys */
export const counted = (main) => toMove(main).filter((e) => ['dm-in+', 'dm-out+', 'radio+', 'radio-out+', 'mesh+', 'mesh-out+'].includes(e.op)).length;
/** copy. Begun again after a stop, it goes on: what is there is not put there twice. Gives { all, here, ids }: ids of those read back the same */
export async function copy(main, area) {
  const src = toMove(main), held = () => new Set(area.view().filter((e) => MOVES.includes(e.op)).map((e) => same(e.op, e.body))), had = held();
  for (const e of src) if (!had.has(same(e.op, e.body))) { had.add(same(e.op, e.body)); await (SEALED.has(e.op) ? area.appendSealed(e.op, e.body) : area.append(e.op, e.body)); }
  await area.settle(); const now = held(), ids = src.filter((e) => now.has(same(e.op, e.body))).map((e) => e.id); return { all: src.length, here: ids.length, ids };
}
/** take out of the Foldbase the ones that were read back, and no others */
export async function takeOut(main, ids) { const ok = new Set(ids); for (const e of toMove(main)) if (ok.has(e.id)) { await main.append('retract', { of: e.id, why: 'moved' }); await main.append('tomb+', { of: e.id, kind: 'message' }); } await main.settle(); return toMove(main).length; }
/** one email into the area: its words and attachments under keys of their own there. True once it was read back the same; false while a part of it is not on this device. `words()`, `bytes(attachment)`: from the Foldbase */
export async function takeMail(area, m, { words, bytes }) {
  const te = new TextEncoder(), { eid, part, text, here, ...rest } = m, same_ = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), got = te.encode(await words()), files = [];
  for (const a of m.att || []) { if (!a.hash) { files.push([a, null]); continue; } const b = await bytes(a); if (!b) return false; files.push([a, b]); }
  const was = area.view().findLast((e) => e.op === 'mail+' && e.body.id === m.id);
  if (!was) { const att = []; for (const [a, b] of files) { const { hash, k, ...o } = a; att.push(b ? { ...o, part: await area.putFile(b) } : o); } await area.append('mail+', { ...rest, att, blobs: att.filter((a) => a.part).map((a) => a.part.h), part: await area.putSealed(got) }); await area.settle(); }
  const e = was || area.view().findLast((x) => x.op === 'mail+' && x.body.id === m.id); if (!e || !same_(await area.readSealed(e.body.part), got)) return false;
  for (const [i, [, b]] of files.entries()) if (b && !(e.body.att[i].part && same_(await area.readFile(e.body.att[i].part), b))) return false; return true;
}
