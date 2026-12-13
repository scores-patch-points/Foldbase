// node.mjs: what a role promises. A role is what a node DOES, not a title: durable (holds without being asked), serving (answers), maySleep (rests), wakable (can be woken).
// From the spec roles table. Pure: no I/O, no network.
export const ROLES = Object.freeze({
  box: { durable: true, serving: true, maySleep: false, wakable: false },
  device: { durable: 'local', serving: false, maySleep: true, wakable: true },
  relay: { durable: 'ttl', serving: true, maySleep: false, wakable: false },
  bridge: { durable: false, serving: true, maySleep: 'maybe', wakable: true },
  rendezvous: { durable: 'policy', serving: true, maySleep: false, wakable: false },
});

/** the promises of a role, or null for no such role. A box that stops serving is degraded, not a box: check promises, not names. */
export function promises(role) {
  const p = ROLES[role];
  return p ? { ...p } : null;
}
