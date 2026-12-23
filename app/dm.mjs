// dm.mjs: a conversation between people, made as a space of its own. PROTOTYPE; tested in test/dm.test.mjs with real engines and a real relay, not yet in the app.
//
// WHY A SPACE OF ITS OWN. Everything in one network is under one key, so everyone in it, administrators included, can read everything in it. A conversation that must stay between people cannot live there. It lives in
// a new space made for it, with a key of its own that only the devices it was made for ever receive. Whoever runs the network, its relay, or its mailbox holds no key to it.
//
// WHO IT IS FOR. A device's name in a network is what its owner called it. Nothing but a person comparing its short code with the person it belongs to (`memberCode`, `verifyMember`) says that the key published under
// "Bob" is Bob's: a network's founder could add a device of their own and name it Bob. So a conversation is refused for any device whose code was not compared, and for one whose key has changed since it was.
//
// HOW THE KEY GETS THERE. The person starting it makes the space and its invitation, and seals that invitation, separately, to the key of each device it is for (`sealInvite`, which uses the key every member
// device publishes in the network's log). The sealed invitations sit in the network's log: everyone there can see THAT one was made, by whom, for which devices and when, and nobody but those devices can read
// what it says. Said so it is not found out later: that is metadata an administrator sees. Only the key is private.
//
// WHAT CLOSES IT. The space is told how many devices it is for. When they are all in it takes its invitation back and gives each its own grant, so that a link that leaked cannot add a writer afterwards and an
// administrator cannot be added later by the usual way. A leaked link is still a key to READ with: closing cannot change that. The way out is to change the key (`removeDevices([])` makes a new one and hands it
// to the devices that are in).
export async function startDm({ org, open, to, routes = [], allowUnverified = false }) {
  if (!Array.isArray(to) || !to.length) throw Object.assign(new Error('a conversation is for at least one device'), { code: 'NO_ONE' });
  const known = new Map(org.members().map((m) => [m.pub, m]));
  for (const pub of to) if (!known.has(pub)) throw Object.assign(new Error('a device named for the conversation has not published a key to be invited with'), { code: 'NO_SUCH_MEMBER' });
  const loose = to.filter((pub) => !known.get(pub).verified);   // asked BEFORE anything is made: a conversation is not set up and then found to be for a device nobody checked
  if (loose.length && !allowUnverified) throw Object.assign(new Error('compare the code of every device the conversation is for with the person it belongs to, then try again'), { code: 'UNVERIFIED', pubs: loose });
  const space = await open({ dm: { expect: to.length } }), link = await space.share({ routes, until: null }), invites = [];
  for (const pub of to) invites.push(await org.sealInvite(pub, link, 'dm', { allowUnverified }));
  return { space, invites };
}
/** the conversations this device has been invited to and has not yet opened: joins each one. `taken` is what it has done already (a Set of invitation ids, kept by the caller). */
export async function acceptDms({ org, open, taken = new Set() }) {
  const out = [];
  for (const inv of await org.invitesForMe()) {
    if (inv.purpose !== 'dm' || taken.has(inv.id)) continue; taken.add(inv.id);
    out.push({ id: inv.id, by: inv.by, space: await open({ join: inv.link }) });
  }
  return out;
}
