// account-pockets.mjs: the meeting point of an account (hyphae/account.mjs) and a pocket (a space, engine.mjs). Foldbase's side of the line: it knows both, and
// each of them knows only itself.
//
// An account is signed by DEVICE keys and kept on the person's own devices. A pocket has NODE keys of its own, one per device. A device joins the two once per pocket
// with `bindNode`: the pocket key signs its consent (the engine's signBinding), the device key signs the binding, and the record goes in the account's log, never in
// the pocket's. So no pocket learns which others a device is in, and revoking the device in the account is the only thing a person does.
//
// ENFORCING a revocation in a pocket is the pocket's own mechanism, engine removeDevices: a new key that the devices that stay receive, and the grants of the
// removed ones revoked. Only the device that FOUNDED a pocket can do that (removeDevices throws NOT_FOUNDER for any other), so:
//   - in a pocket this account's own device founded, `enforce` removes every node the account has revoked;
//   - in a pocket someone else founded, it cannot: it returns the nodes under `askFounder`. Nothing carries that request yet. Until it does, a revoked device stays a
//     member of such a pocket until its founder removes it.
// Typed gap: removeDevices keeps what the removed device wrote before (the founder vouches for it), so the account's `keptThrough` plays no part here: what a pocket keeps
// of a removed node's earlier entries is the pocket's rule.
import * as H from '../hyphae/index.mjs';

/** the log record that binds this space's key to `deviceKey`'s account: the pocket key consents (signBinding), the device signs. Returns the record to append to the account's log. */
export function bindNode(space, log, deviceKey) {
  const st = H.fold(log);
  return H.bind(log, deviceKey, { pocketNode: space.devicePub, proof: space.signBinding(H.bindText(st.acct, deviceKey.pub, space.devicePub)) });
}

/** the other devices of this pocket whose node the account has revoked. The founder reads the devices it holds grants for (the ones it can remove); any other device reads who has published a key. */
export function revokedIn(space, state) {
  const others = space.networkSummary().founder ? space.devices() : space.members().filter((m) => !m.self);
  return others.filter((d) => H.nodeStatus(state, d.pub) === 'revoked');
}

/**
 * take every device the account has revoked out of this pocket, in one removal (one new key). Safe to call again: it does nothing when nothing is left to remove.
 * @returns { removed:[pub], askFounder:[pub], refused?:string }
 */
export async function enforce(space, state) {
  if (H.nodeStatus(state, space.devicePub) === 'revoked') return { removed: [], askFounder: [], refused: 'this device is itself revoked: it does not act for the account' };
  const out = revokedIn(space, state).map((d) => d.pub);
  if (!out.length) return { removed: [], askFounder: [] };
  if (!space.networkSummary().founder) return { removed: [], askFounder: out };
  await space.removeDevices(out);
  return { removed: out, askFounder: [] };
}
