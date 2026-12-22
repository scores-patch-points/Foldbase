// login-use.mjs: the trail of a shared login, who used it and when (SIG·Figure; the gap the cube reading found, CUBE-READING-2026-12-22.md section 5). Read only.
// The owner's device already leaves one `login-done+` entry for each call it answers (login-grant.mjs). This reads them: which grant, whose, when, and whether it was served or refused (with the reason, which holds no
// secret). What was ASKED (method, path, the service's status) is in a note the owner's device sealed to its own key, so only that device can open it: the recipient sees that its call was answered, a third device sees
// that a call was answered, and neither sees what it was. An answer written by anyone but the owner's device is not read (its writer name is no guest's).
// Not done: it is a reading, not an alarm (nothing notices an unusual run of calls); a taken-back offer's trail is read only when asked for; the time is the log's order and the entry's own clock, which the writer chose.
import { deadSet } from '../../history.mjs';
import { ownerOf } from '../con-figure/login-grant.mjs';

/** the calls answered for shared logins, oldest first: [{ call, grant, grantee, at, outcome: 'served'|'refused', why?, method?, path?, status? }]. `grant` limits it to one offer; `limit` keeps the newest few;
 *  `includeTakenBack` also reads the trail of offers that were retracted (a trail is most wanted just after). method, path and status appear only on the owner's device. */
export async function loginUse(space, { grant = null, limit = null, includeTakenBack = false } = {}) {
  const L = space.view(), dead = deadSet(L), offers = new Map();
  for (const e of L) if (e.op === 'login-grant+' && e.body && typeof e.body.id === 'string' && (e.ok || dead.has(e.id)) && ownerOf(space, e)) offers.set(e.body.id, { to: e.body.to, taken: dead.has(e.id) });
  const rows = [];
  for (const e of L) {
    if (e.op !== 'login-done+' || !e.ok || !e.body || dead.has(e.id) || !ownerOf(space, e)) continue;
    const o = offers.get(e.body.grant); if (!o || (o.taken && !includeTakenBack) || (grant != null && e.body.grant !== grant)) continue;
    const row = { call: e.body.req, grant: e.body.grant, grantee: o.to, at: new Date(e.ts).toISOString(), outcome: e.body.refused ? 'refused' : 'served' };
    if (e.body.refused) row.why = String(e.body.refused).slice(0, 160);
    else if (e.body.log) { try { const d = JSON.parse(await space.openSealed(e.body.log)); if (d && typeof d === 'object') { row.method = d.method; row.path = d.path; row.status = d.status; } } catch (err) { /* not this device's to read */ } }
    rows.push(row);
  }
  return limit != null ? rows.slice(-Math.max(0, limit)) : rows;
}
