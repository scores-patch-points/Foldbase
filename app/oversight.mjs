// oversight.mjs: administrators who can read what a network's people write, as a setting, and never a conversation between people. PROTOTYPE; tested in test/dm.test.mjs, not yet in the app.
//
// THE SHAPE. Reading is membership. An administrator reads a space by being let into it, as a device that every member of that space can see in its list of devices. There is no second key, no copy of a key
// kept for them, and nothing that reads without being seen (the covert kind, which the 2018 "ghost user" proposal was, is what this is not). Who the administrators are is the founder's word in the network's log
// (`markAdmin`), visible to every member.
// THE CARVE-OUT. A conversation made by `startDm` is a space that says what it is. `grantOversight` refuses it, and so does the way an administrator accepts (`acceptOversight` only opens invitations made for
// oversight). The conversation's key never leaves the devices it was made for.
// WHAT THIS DOES NOT STOP: a person who is in a conversation inviting an administrator in themselves (they hold the key, and could as well hand it over), and whoever controls which version of the app people run
// shipping one that leaks. The first is a choice, and visible (a new device appears). The second is the limit of every system that has an administrator, and the answer there is seeing, not cryptography.
export const adminsOf = (org) => org.members().filter((m) => m.admin && !m.self);

export async function grantOversight({ work, org, routes = [] }) {
  if (work.report().dm) throw Object.assign(new Error('a conversation between people is never opened to administrators'), { code: 'DM_NO_OVERSIGHT' });
  const admins = adminsOf(org); if (!admins.length) return { invited: [] };
  const link = await work.share({ routes, until: null }), invited = [];
  for (const a of admins) { await org.sealInvite(a.pub, link, 'oversight'); invited.push(a.pub); }
  return { invited };
}
/** an administrator's device: joins the spaces it was invited to for oversight. Anything else addressed to it (it cannot open a conversation's invitation, which is sealed to other devices) is left alone. */
export async function acceptOversight({ org, open, taken = new Set() }) {
  const out = [];
  for (const inv of await org.invitesForMe()) {
    if (inv.purpose !== 'oversight' || taken.has(inv.id)) continue; taken.add(inv.id);
    out.push({ id: inv.id, by: inv.by, space: await open({ join: inv.link }) });
  }
  return out;
}
