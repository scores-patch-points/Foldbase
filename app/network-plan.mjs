// network-plan.mjs: what each place and each device in a network is FOR, and whether everyone can stay in sync. One answer, used by the badge, the details window and the setup wizard, so they
// can never say different things.
//
// The words (the whole idea, in plain terms):
//   a DEAD DROP        a place that holds locked updates until each device collects them, so devices can stay in step even when nobody else is on
//   a SERVER           a device that stays on and keeps a full copy; others sync with it whenever it is on (a computer with Foldbase open in a browser, or the command-line node)
//   PERSONAL STORAGE   a private copy only you use. It keeps your data safe; it does not keep other devices in step
// To keep everyone in sync you need a dead drop or a server. A place can be either: the same Google Drive can be your personal backup, or the dead drop for your own devices.
//
// Google Drive has two roles open to it. The private folder (`gdrive`) belongs to one account, so it is personal storage, or a dead drop for one person's own devices. A Google Drive DEAD DROP (`gdrop`) is a
// public folder per member holding only locked bytes: it reaches everyone, and several accounts work because each person drops into their own. That second one is NOT BUILT (see the catalog's `gdrop` gap).
//
// Typed gap: how far each kind of place reaches (`reaches`) and which role it starts with are OUR judgment of how the service works, not something measured. In particular a private Google Drive folder,
// a mailbox and a Filen account belong to one account, so they can keep one person's devices in step but not other people's; a relay, a mailbox server, a Google Apps Script of yours and a Reticulum or
// radio store can be reached by everyone who has the network's link. The test (network-plan.test.mjs) checks that every kind of route the catalog knows is classified, and the shape of every answer.
import { isLoopbackRoute } from './route-policy.mjs';

/** the roles, in the words a person sees */
export const ROLE_INFO = {
  'dead-drop': { name: 'Dead drop', short: 'Holds locked updates until each device collects them. Works even when nobody else is on.' },
  personal: { name: 'Personal storage', short: 'A private copy only you use. It keeps your data safe, but it does not keep other devices in step.' },
  server: { name: 'Server', short: 'A device that stays on and keeps a full copy. Others sync with it whenever it is on.' },
  node: { name: 'Device', short: 'An ordinary device. It keeps what it uses and fetches the rest when you open it.' },
};
export const RULE = 'To let devices exchange changes when they are not on at the same time, you need a dead drop or a server. A dead drop holds locked updates until each device collects them. A server is a device that stays on and keeps a full copy. Nobody has to keep everything: other devices keep what they use and fetch the rest when they open it. Personal storage only keeps a safe copy for you.';

// reaches: everyone (anyone with the network's link) | same-account (only devices signed in to the same account) | bridge (a program on this computer; every device needs its own) | live (both ends on at once) | hand (a file)
const K = (id, label, reaches, defaultRole, note) => ({ id, label, reaches, defaultRole, note, live: reaches === 'live' || reaches === 'hand' });
export const PLACE_KINDS = {
  relay: K('relay', 'Relay', 'everyone', 'dead-drop', 'Anyone with the network\'s link can use it. It holds locked bytes and cannot read them.'),
  http: K('relay', 'Relay', 'everyone', 'dead-drop', 'Anyone with the network\'s link can use it. It holds locked bytes and cannot read them.'),
  mailbox: K('mailbox', 'Mailbox server', 'everyone', 'dead-drop', 'A server you run that holds locked objects. Anyone with the link can use it.'),
  lora: K('lora', 'Radio gateway', 'everyone', 'dead-drop', 'A gateway on a radio network. Everyone in range of the network can use it.'),
  gscript: K('gscript', 'Google Apps Script', 'everyone', 'dead-drop', 'A script in your own Google Drive that others use with the secret in the network.'),
  reticulum: K('reticulum', 'Radio mesh', 'everyone', 'dead-drop', 'A store on a Reticulum mesh. Everyone who can reach the mesh can use it.'),
  lxmf: K('lxmf', 'Radio mesh (messages)', 'everyone', 'dead-drop', 'Store-and-forward over Reticulum: members collect what was left for them.'),
  gdrive: K('gdrive', 'Google Drive', 'same-account', 'personal', 'A private folder in one Google account. Only devices signed in to that account can use it.'),
  gdrop: K('gdrop', 'Google Drive dead drop', 'everyone', 'dead-drop', 'A public folder in each member\'s own Google Drive that holds only locked bytes. Everyone with the network\'s key can read it, and each person drops into their own account, so several accounts work.'),
  gmail: K('gmail', 'Gmail', 'same-account', 'personal', 'A label of its own in one Gmail account. Only devices signed in to that account can use it.'),
  outlook: K('outlook', 'Microsoft 365', 'same-account', 'personal', 'A folder in one Microsoft mailbox. Only devices signed in to that account can use it.'),
  jmap: K('jmap', 'Fastmail', 'same-account', 'personal', 'A folder in one Fastmail account. Only devices signed in to that account can use it.'),
  filen: K('filen', 'Filen', 'same-account', 'personal', 'A folder in one Filen account. Only devices signed in to that account can use it.'),
  direct: K('direct', 'Direct link', 'live', 'node', 'Devices connect straight to each other. Both must be on at the same moment.'),
  webrtc: K('webrtc', 'Straight between devices', 'live', 'node', 'Devices connect straight to each other. Both must be on at the same moment.'),
  nearby: K('nearby', 'Phone nearby', 'live', 'node', 'Over Bluetooth, only while the phones are beside each other.'),
  file: K('file', 'A sealed file', 'hand', 'node', 'Changes travel when you carry a sealed file between devices.'),
};
const BRIDGE = K('bridge', 'Bridge on this computer', 'bridge', 'personal', 'A program on this computer reaches it for you. Other devices need a bridge of their own to the same place.');
const OTHER = K('other', 'Other place', 'unknown', 'personal', 'A place this app does not know how to describe.');

/** what kind of place a route is. A device-only route (a bridge on 127.0.0.1) is a bridge whatever its scheme. */
export function placeKind(uri) {
  const u = String(uri || '');
  if (isLoopbackRoute(u)) return BRIDGE;
  return PLACE_KINDS[u.slice(0, Math.max(0, u.indexOf(':')))] || OTHER;
}

/** the role a place plays: what was chosen for it, if that is a role a place can have, else what its kind starts as. Direct and file routes keep nothing, so they have none ('live'). */
export function roleOf(uri, chosen) {
  const k = placeKind(uri);
  if (k.live) return 'live';
  return chosen === 'dead-drop' || chosen === 'personal' ? chosen : k.defaultRole;
}

/** the roles a place can take, for the wizard: each with whether it fits and why, in the person's own situation (`people`: how many people share this network) */
export function describeChoices(uri, { people = 1 } = {}) {
  const k = placeKind(uri), alone = people <= 1;
  if (k.live) return [];
  const drop = k.reaches === 'everyone' ? { fits: true, why: 'Everyone with the network\'s link can use it, so it keeps everyone in step.' }
    : k.reaches === 'same-account' ? { fits: alone, why: alone ? `Your devices, signed in to the same account, can use it to stay in step. It does not reach other people.` : 'Other people are in this network, and a private Drive folder reaches only one account. It would keep your own devices in step but not theirs. A Google Drive dead drop (public, locked) lets each person use their own account.' }
    : k.reaches === 'bridge' ? { fits: true, why: 'Only if every device runs its own bridge to the same place.' } : { fits: false, why: 'This app cannot tell who can reach it.' };
  return [
    { role: 'personal', name: ROLE_INFO.personal.name, fits: true, why: 'A private copy of your data. Nothing else depends on it.', recommended: k.defaultRole === 'personal' || !drop.fits },
    { role: 'dead-drop', name: ROLE_INFO['dead-drop'].name, fits: drop.fits, why: drop.why, recommended: drop.fits && k.defaultRole === 'dead-drop' },
  ];
}

const ORDER = { solo: 0, 'by-hand': 0, 'needs-meeting-point': 1, down: 2, partial: 3, ready: 4 };
/** how good a state is, from nothing yet (0) to ready (4): states are only ever compared by this */
export const stateRank = (s) => ORDER[s];

/**
 * Can everyone stay in sync? `places`: [{ uri, ok, role? }] (ok false when it does not answer; role as chosen, if any). `nodes`: [{ id, self, role: 'node' | 'server' }] (every device that has said what it is).
 * `people`: how many people (accounts) share the network. `linked`: whether the network is shared with anything yet. `byHand`: it moves by sealed file only.
 * Returns { state, dot, headline, detail, places, deadDrops, servers, personal, next }.
 *   state: solo | by-hand | needs-meeting-point | down | partial | ready     dot: ok | warn | solo (for a badge)
 */
export function plan({ places = [], nodes = [], people = 1, linked = false, byHand = false } = {}) {
  const ps = places.map((p) => { const k = placeKind(p.uri); return { uri: p.uri, kind: k.id, label: p.label || k.label, reaches: k.reaches, role: roleOf(p.uri, p.role), down: p.ok === false, note: k.note }; }).filter((p) => p.role !== 'live');
  const drops = ps.filter((p) => p.role === 'dead-drop'), personal = ps.filter((p) => p.role === 'personal'), servers = nodes.filter((n) => n.role === 'server');
  const live = drops.filter((p) => !p.down), everyone = live.filter((p) => p.reaches === 'everyone' || p.reaches === 'bridge'), ownOnly = live.filter((p) => p.reaches === 'same-account');
  const names = (l) => l.map((p) => p.label).join(', ');
  const alone = people <= 1, out = { places: ps, deadDrops: drops, servers, personal, next: [] };
  const done = (state, dot, headline, detail) => ({ ...out, state, dot, headline, detail });
  const advice = (r) => {
    if (!personal.length && !drops.length) r.next.push({ id: 'add-backup', say: 'Keep a private copy too, in your Google Drive or your Gmail.' });
    if (r.state === 'ready' && !everyone.length && servers.length && !live.length) r.next.push({ id: 'add-dead-drop', say: 'Add a dead drop as well, so syncing does not depend on one device being on.' });
    return r;
  };

  if (byHand && !ps.length && !servers.length) return done('by-hand', 'solo', 'Moves by file', 'Changes travel when you carry a sealed file between devices. Add a dead drop or a server to stay in step on their own.');
  if (!linked && !drops.length && !servers.length) return advice(done('solo', 'solo', 'Only on this device', `${personal.length ? `${names(personal)} keeps a private copy. ` : 'Nothing is shared yet. '}To use this network on another device you need a dead drop or a server.`));
  if (everyone.length) return advice(done('ready', 'ok', 'Everyone can stay in sync', `${names(everyone)} ${everyone.length > 1 ? 'hold' : 'holds'} locked updates until each device collects them.${servers.length ? ' A server is on as well.' : ''}`));
  if (ownOnly.length && alone) return advice(done('ready', 'ok', 'Your devices can stay in sync', `${names(ownOnly)} holds locked updates for your devices, signed in to the same account.`));
  if (servers.length) return advice(done('ready', 'ok', 'Everyone can sync while a server is on', `${servers.length > 1 ? 'Servers stay' : 'A server stays'} on and ${servers.length > 1 ? 'keep' : 'keeps'} a full copy. Devices sync with it whenever it is on.`));
  if (ownOnly.length) { const r = done('partial', 'warn', 'Other people cannot sync yet', `${names(ownOnly)} reaches only devices signed in to one account. It keeps your own devices in step, but other people need a dead drop they can all reach, or a server.`); r.next.push({ id: 'add-dead-drop', say: 'Add a dead drop everyone can reach, or turn a device on as a server.' }); return r; }
  if (drops.length) { const r = done('down', 'warn', 'Your dead drop is not answering', `${names(drops)} did not answer the last time. Changes wait on each device until it does, or until a server is on.`); r.next.push({ id: 'fix-dead-drop', say: 'Check the dead drop, or add another one.' }, { id: 'add-server', say: 'Or turn a device on as a server.' }); return r; }
  const r = done('needs-meeting-point', 'warn', 'No way to stay in sync yet', personal.length ? `${names(personal)} ${personal.length > 1 ? 'keep' : 'keeps'} a safe copy for you, but devices need a dead drop or a server to meet.` : 'Devices need a dead drop or a server to meet.');
  r.next.push({ id: 'add-dead-drop', say: 'Add a dead drop: a place that holds locked updates until each device collects them.' }, { id: 'add-server', say: 'Or turn a device on as a server: a device that stays on and keeps a full copy.' });
  return r;
}
