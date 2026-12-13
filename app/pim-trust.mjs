// pim-trust.mjs: which devices may hold a person's mail accounts, and who is allowed to say so. No Node in here, so the helper (pim.mjs) and the page
// (people.js) read the same rules from the same file.
//
// A service password is sealed to a helper device's key and kept there, so who counts as a helper decides who can read the mailbox. Three facts about this
// space shape the rule (each was checked by running it, app/test/pim-trust.test.mjs):
//   - A helper started from the app's own "copy the helper command" link writes as a GUEST (`guest.<id>.<tab>`). "Not a guest" therefore cannot mean
//     "mine"; only the device that made the space, and devices it linked with full rights, write as a non-guest. That is the root of trust here.
//   - What a helper announces about itself (its device, its key) is its own word. The space verifies a device's encryption key by the device's signature
//     (engine members()), so a helper is recognized only through that, and an announcement that names another device is ignored.
//   - So a helper holds accounts only when a founder-level entry approves it, naming the device AND the key it was approved with. A later announcement
//     with another key does not move an approval; it has to be approved again.
//
// Typed gap: the engine names a device by the first 8 hex characters of its key (writers, grants and members all do). An entry written by an approved
// helper (an account passed on to another approved helper) is recognized by that id, so its strength is the engine's own, not more. What an approval pins
// is the full key and the encryption key.
// Whose devices count as the maker's: the one that made the space, and any device the maker NAMED as its own (engine markMine), which it can do only for a
// device whose code it compared, and which it can take back. A named device may approve a helper and hand it an account (the maker's phone, a second
// laptop); a device that merely joined may not, so a person invited to the space, or a link that leaked, never holds anyone's mail.
// This is not a way to share a mailbox between people. A space holds one person's mail: whoever is in it reads the whole log, so the engine refuses to
// open a space that holds mail to other people (setAudience), and a helper reads no mail into a space that is for others. Another person's mail is kept
// in their own space; what they share with someone is a copy, in that someone's space.
// Typed gap: naming is one-way trust in the maker's judgement of a code compared aloud; it is as strong as that comparison.

const isGuest = (writer) => String(writer).startsWith('guest.');
/** the device id a writer name carries: `guest.612aa2ea.2008` and `612aa2ea.2008` are both device 612aa2ea */
export const writerId = (writer) => String(writer).split('.')[isGuest(writer) ? 1 : 0];

/** the devices the maker named as theirs (engine markMine, after comparing each one's code): the pubs of members() rows that say `mine` */
export const ownedPubs = (members) => new Set((members || []).filter((m) => m && m.mine === true && typeof m.pub === 'string').map((m) => m.pub));
const isOwnedWriter = (writer, owned) => {
  if (!owned || !owned.size) return false; const id = writerId(writer);
  return /^[0-9a-f]{8}$/.test(id) && [...owned].some((p) => p.startsWith(id));   // regex-ok: a device id
};

/**
 * An entry written by a founder-level device: the one that made the space, or a device it named as its own (`owned`, ownedPubs), and verified against the space's own grants.
 * A device is named only by the maker, after its code was compared, so a link that leaked, or a person who joined, is never one. What this lets a named device do is what
 * the maker could do about mail accounts and nothing wider: the other things the maker alone may write (the space's frame, its routes) stay the maker's, in the engine.
 */
export const founderLevel = (e, owned) => !!e && e.ok === true && (!isGuest(e.writer) || isOwnedWriter(e.writer, owned));

/** the helpers approved to hold accounts: Map of device -> { box, at, by }. The last approval entry for a device counts; one a guest wrote (not named as the maker's) counts for nothing.
 *  Typed gap: when a device stops being named, what it wrote stops counting, so an approval it superseded counts again; the maker takes that back by revoking the helper. */
export function approvals(L, owned) {
  const out = new Map();
  for (const e of L) {
    if (e.op !== 'pim-ok=' || !e.body || typeof e.body.dev !== 'string' || !founderLevel(e, owned)) continue;
    if (e.body.on === true && typeof e.body.box === 'string') out.set(e.body.dev, { box: e.body.box, at: e.ts, by: e.writer });
    else out.delete(e.body.dev);
  }
  return out;
}

/**
 * The helpers that have announced themselves and are real devices of this space. `members` is engine members(): devices with a key the space verified.
 * The key returned is the verified one, never the announcement's. An announcement is ignored when it names a device other than the one that wrote it.
 */
export function announced(L, members) {
  const known = new Map(members.map((m) => [m.pub, m])), out = new Map();
  for (const e of L) {
    if (e.op !== 'pim-helper=' || !e.body || typeof e.body.dev !== 'string') continue;
    const m = known.get(e.body.dev);
    if (!m || !m.box || !e.body.dev.startsWith(writerId(e.writer))) continue;
    out.set(e.body.dev, { dev: m.pub, box: m.box, name: String(e.body.name || m.name || '').slice(0, 60) });
  }
  return [...out.values()];
}

/** the announced helpers, each with what the person has decided: approved (with the key it was approved with), waiting, or approved before under another key */
export function helpersOf(L, members) {
  const appr = approvals(L, ownedPubs(members));
  return announced(L, members).map((h) => {
    const a = appr.get(h.dev);
    return { ...h, approved: !!a && a.box === h.box, rekeyed: !!a && a.box !== h.box };
  });
}

/** may a helper act on this account entry (one that names it)? The maker's own devices (the maker, and those it named), and an approved helper passing an account on with `fwd` */
export function mayDeliver(e, appr, owned) {
  if (founderLevel(e, owned)) return true;
  return e.ok === true && e.body?.fwd === true && [...appr.keys()].some((dev) => dev.startsWith(writerId(e.writer)));
}

/** the account as the person gave it (what the page sealed), made again from what a helper keeps, so an approved helper can seal it to another */
export function specOf(acct) {
  if (!acct.mail) return { address: acct.address, pass: acct.dav?.pass, label: acct.label, calOnly: true, dav: acct.dav && { url: acct.dav.url, user: acct.dav.user, pass: acct.dav.pass } };
  return {
    address: acct.address, pass: acct.mail.pass, label: acct.label, imap: acct.mail.imap, smtp: acct.mail.smtp,
    ...(acct.dav ? { dav: { url: acct.dav.url, user: acct.dav.user, pass: acct.dav.pass } } : {}),
  };
}
