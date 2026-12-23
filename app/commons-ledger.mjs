// commons-ledger.mjs: one commons over two resources, storage and AI answers, worked out from the log alone (Ostrom: the users can monitor it themselves).
// It uses commons-pool.mjs (who holds what) and commons-fairness.mjs ("borrow compute, offer storage"; no price, nothing accumulates, zero-sum).
// ADVICE ONLY. It orders who is answered first; it never refuses anyone, writes nothing, and names no one as at fault.
// TYPED GAPS: an answer counts as one unit whatever its length (length is sealed to the asker). One unit is worth BYTES_PER_ANSWER of storage, a number set by
// hand, not measured. "Holds" is what the log says a device keeps, not a proof it still has it (redundancy.mjs reads copies back). Two devices of one person
// can ask and answer each other to look generous: a device's own requests are not counted, collusion is not detected.
import { poolBalances } from './commons-pool.mjs';
import { assess } from './commons-fairness.mjs';

export const BYTES_PER_ANSWER = 10_000_000;
const deviceOf = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');

/** `entries`: { id, kind, by, body, of } as the log holds them. `answers`: [{ asker, server }]. -> assess()'s result, one row per device */
export function ledger(entries, answers = []) {
  const gone = new Set(); for (const e of entries) if (e.kind === 'retract') for (const id of e.of || []) gone.add(id);
  const added = new Map();   // hash -> { by, size }
  for (const e of entries) if (e.kind === 'file+' && !gone.has(e.id) && e.body && !added.has(e.body.hash)) added.set(e.body.hash, { by: deviceOf(e.by), size: Number(e.body.size) || 0 });
  const devices = new Set([...[...added.values()].map((f) => f.by), ...answers.flatMap((a) => [a.asker, a.server])]);
  const held = poolBalances(entries, [...devices]).balances;
  const rows = new Map([...devices, ...Object.keys(held)].map((d) => [d, { device: d, storageGiven: 0, storageUsed: 0, computeGiven: 0, computeUsed: 0 }]));
  for (const [device, h] of Object.entries(held)) for (const hash of h.files) {
    const f = added.get(hash), row = rows.get(device);
    if (!f || !row || f.by === device) continue;
    row.storageGiven += f.size; rows.get(f.by).storageUsed += f.size;
  }
  for (const a of answers) if (a.asker !== a.server) { rows.get(a.server).computeGiven += 1; rows.get(a.asker).computeUsed += 1; }
  return assess([...rows.values()], { rate: BYTES_PER_ANSWER });
}

/** the requests in the order to take them: from those who have given most first, the order they came otherwise. Every one stays in the list. */
export function inTurn(requests, books) {
  const bal = new Map((books.perDevice || []).map((d) => [d.device, d.balance]));
  return requests.map((r, i) => ({ r, i })).sort((a, b) => (bal.get(deviceOf(b.r.by)) || 0) - (bal.get(deviceOf(a.r.by)) || 0) || a.i - b.i).map((x) => x.r);
}
export { deviceOf };
