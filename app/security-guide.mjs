// security-guide.mjs: what each way of keeping or sharing a space protects you from, and a badge for each that is worked out from that table, not typed in beside it.
//
// The threats are people, each with a goal: people who want to see what you are saying, who you talk to, when you are active, where you connect from, and so on. Every option is judged
// against the same list. A cell is 'yes' (protected from them), 'part' (partly) or 'no' (not), with the reason in words. The badge is how many of them it covers: a 'part' counts half.
// Its colour band is a third of that scale, so there is no cut-off to tune: an option moves band only when a cell in the table is changed.
//
// Everything is locked before it leaves the device and sent over an encrypted connection, so someone listening on the way sees only locked bytes in every row. That is why "listening on the
// way" is a note under the table and not a column that would say the same thing ten times.
//
// Typed gap: the cells are OUR judgment of what each place can see and do, written from how the app works and what the provider's own terms say. They are not an audit, and a provider can
// change what it does. The reasons are there so that anyone can disagree with a cell for a stated reason, and the test checks the table's shape and a few orderings that must hold.
export const THREATS = [
  { id: 'read', title: 'People who want to see what you are saying', short: 'See what you say' },
  { id: 'who', title: 'People who want to see who you talk to', short: 'See who you talk to' },
  { id: 'when', title: 'People who want to see when you are active and how much you use it', short: 'See when you are active' },
  { id: 'where', title: 'People who want to see where you connect from', short: 'See where you are' },
  { id: 'find', title: 'People who want to get at your files if they find the address', short: 'Get your files' },
  { id: 'force', title: 'People who want to make a company hand your data over', short: 'Force a hand-over' },
  { id: 'lose', title: 'People who want to take your data away, or lock you out', short: 'Lock you out' },
  { id: 'reach', title: 'People who want to break in from the open internet', short: 'Break in' },
];
const y = (why) => ['yes', why], p = (why) => ['part', why], n = (why) => ['no', why];
export const OPTIONS = [
  { id: 'device', kind: 'keep', name: 'Only on this device', cells: {
    read: y('Nothing leaves the device.'), who: y('Nobody else is involved.'), when: y('Nobody else is involved.'), where: y('Nothing connects anywhere.'),
    find: y('There is no address to find.'), force: y('There is no one to ask.'),
    lose: n('If the device is lost or wiped, so is the space, unless it is kept somewhere else too.'), reach: y('Nothing listens for anyone.') } },
  { id: 'relay', kind: 'keep', name: 'The Foldbase relay', cells: {
    read: y('It holds locked bytes and no key.'), who: p('It knows no names or accounts, but it can see that several addresses use the same box.'),
    when: n('It sees every time you sync and how big each change is.'), where: n('It sees your network address, unless you come through a VPN.'),
    find: y('The box can be found only from your space\'s key.'), force: p('It could hand over locked bytes and addresses, never content.'),
    lose: p('A relay can be wiped or switched off: keep a second copy.'), reach: p('Anyone can reach a public relay, but finding a box needs your space\'s key. A relay that answers only on your VPN is stronger.') } },
  { id: 'gdrive', kind: 'keep', name: 'Google Drive (private folder)', cells: {
    read: y('Locked before it goes; Google never has the key.'), who: y('Only your own account is involved: Google never learns who you share with.'),
    when: n('Google sees when you save and how much.'), where: n('Google sees your network address and your account.'),
    find: y('Only your signed-in account can open that folder.'), force: p('Google could hand over locked bytes and account details, never content.'),
    lose: p('One account is one point of failure: Google can lock or lose it.'), reach: p('Anyone can reach Google, but only your signed-in account opens that folder.') } },
  { id: 'gmail', kind: 'keep', name: 'Gmail (own label)', cells: {
    read: y('Locked before it goes; Google never has the key.'), who: y('Only your own account is involved: Google never learns who you share with.'),
    when: n('Google sees when you save and how much.'), where: n('Google sees your network address and your account.'),
    find: y('Only your signed-in account can open that mailbox.'), force: p('Google could hand over locked messages and account details, never content.'),
    lose: p('One account is one point of failure, and someone could delete the label by mistake.'), reach: p('Anyone can reach Google, but only your signed-in account opens that mailbox.') } },
  { id: 'relay-vpn', kind: 'keep', name: 'A relay that answers only on your VPN', cells: {
    read: y('It holds locked bytes and no key.'), who: p('It can see that several VPN addresses use the same box, but no names.'),
    when: n('It sees every time you sync and how big each change is.'), where: p('It sees only your VPN\'s address; whoever runs the VPN can still see yours.'),
    find: y('The box can be found only from your space\'s key, and only from inside your VPN.'), force: p('It could hand over locked bytes and VPN addresses, never content.'),
    lose: p('A relay can be wiped or switched off: keep a second copy.'), reach: y('It does not answer anyone outside your VPN.') } },
  { id: 'direct', kind: 'keep', name: 'Straight between your devices', cells: {
    read: y('Locked before it is sent.'), who: p('The relay that introduces them sees which addresses connect.'),
    when: p('The introducing relay sees when they meet; what they send is not seen.'), where: p('The two devices see each other\'s network addresses.'),
    find: y('Only a device you linked can connect.'), force: y('No third party holds it.'),
    lose: p('It lives on whichever devices are on; keep another copy.'), reach: y('Only a device you linked can connect.') } },
  { id: 'file', kind: 'share', name: 'A sealed file you carry (USB, AirDrop, email)', cells: {
    read: y('It opens only with the password or a linked device.'), who: p('If you email it, the email company sees who you sent it to; a USB stick or AirDrop does not.'),
    when: p('Whatever carries it sees when it moves.'), where: p('Email and cloud carriers see your address; a USB stick sees nothing.'),
    find: p('Anyone who holds the file has the locked bytes; they still need the password.'), force: p('A carrier could hand over the file and who sent it, never what is in it.'),
    lose: n('A file can be lost, and you cannot take it back from someone who has it.'), reach: y('There is no address: it is only where you carry it.') } },
  { id: 'gshare', kind: 'share', name: 'A Google link to a sealed file', cells: {
    read: y('It opens only with the password; Google holds locked bytes.'), who: n('Google sees every account or address that opens the link.'),
    when: n('Google sees when each person opens it.'), where: n('Google sees where each person opens it from.'),
    find: p('Anyone with the link can download the locked file; only someone with the password can open it.'), force: p('Google could hand over the locked file and who opened it, never what is in it.'),
    lose: p('You can delete it, but copies people already downloaded stay.'), reach: n('The link is on the open internet: anyone who has it can ask.') } },
  { id: 'gshare-pull', kind: 'share', name: 'A Google link, opened through a relay', cells: {
    read: y('It opens only with the password; Google and the relay hold locked bytes.'), who: p('Google sees only the relay, not who opens it. The relay sees who asks, but not what; one you run sees only your own people.'),
    when: p('Google sees only the relay\'s requests. The relay sees when each person asks.'), where: p('Google sees only the relay\'s address. The relay sees each person\'s address, unless they come through your VPN.'),
    find: p('Anyone with the link can still ask for the locked file; only someone with the password can open it.'), force: p('Google and the relay could each hand over locked bytes and what they saw, never content.'),
    lose: p('You can delete it, but the relay may keep a locked copy, and so may anyone who downloaded one.'), reach: n('The link and the relay are both on the open internet: anyone who has the link can ask.') } },
  { id: 'rshare', kind: 'share', name: 'A sealed file on a relay only your VPN reaches', cells: {
    read: y('It opens only with the password; the relay holds locked bytes.'), who: p('The relay sees which VPN addresses fetch it, but no names and no accounts.'),
    when: p('The relay sees when each fetch happens.'), where: p('The relay sees only VPN addresses; whoever runs the VPN can still see the real ones.'),
    find: y('Only people on your VPN can ask, and only for the exact name in the link.'), force: p('The relay could hand over locked bytes and VPN addresses, never content.'),
    lose: p('You can delete it, but copies people already downloaded stay.'), reach: y('It does not answer anyone outside your VPN.') } },
  { id: 'pshare', kind: 'share', name: 'A OneDrive or Dropbox link, via a relay', cells: {
    read: y('It opens only with the password; the platform holds locked bytes.'), who: p('The platform sees only the relay, not who opens it. The relay sees who asks, but not what.'),
    when: p('The platform sees only the relay\'s requests. The relay sees when each person asks.'), where: p('The platform sees only the relay\'s address. The relay sees each person\'s address, unless they come through your VPN.'),
    find: p('Anyone with the link can still ask for the locked file; only someone with the password can open it.'), force: p('The platform and the relay could each hand over locked bytes and what they saw, never content.'),
    lose: p('You can delete it, but copies stay with anyone who downloaded one.'), reach: n('The link and the relay are both on the open internet: anyone who has the link can ask.') } },
];

const POINTS = { yes: 1, part: 0.5, no: 0 };
/** how many of the threats this option covers: a 'part' counts half */
export const score = (o) => THREATS.reduce((sum, t) => sum + POINTS[o.cells[t.id][0]], 0);
/** the badge: its score out of the number of threats, and the band that score falls in (a third of the scale each) */
export function badge(o) {
  const s = score(o), of = THREATS.length, third = of / 3, band = s > 2 * third ? 'strong' : s > third ? 'good' : 'basic';
  return { score: s, of, band, label: { strong: 'Strong', good: 'Good', basic: 'Basic' }[band], text: `${s} of ${of}` };
}
export const option = (id) => OPTIONS.find((o) => o.id === id);
