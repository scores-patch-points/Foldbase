// network-ui.mjs: the words and the screens for setting up a network: the badge that says which network and which device this is, the window with its details and how to add someone, and the
// setup wizard. Plain HTML builders (no page, no engine), so each can be tested; the page supplies `esc` and `ic` (and, for the add-a-device sheet, `qr`, its picture-maker) and the actions behind the buttons.
//
// THE RULE FOR THE WORDS: say what a person can DO, not how it works underneath. Every sentence a person reads is in COPY, so a test can check the whole of it: it may not use the technical words in
// JARGON (token, API, encrypt, sealed, route, key and the rest). "Locked" is the word for protected.
import { ROLE_INFO, RULE } from './network-plan.mjs';
import { nodeColor } from './color-word.mjs';

/** words a person never has to read. The test fails if any appears in COPY. (Names of things people already know, like Filen, Fastmail and relay, are fine.) */
export const JARGON = ['oauth', 'api', 'token', 'json', 'encrypt', 'encrypted', 'encryption', 'sealed', 'segment', 'carrier', 'route', 'routes', 'protocol', 'webrtc', 'cors', 'hash', 'pharos', 'ciphertext',
  'bearer', 'scope', 'client id', 'app id', 'key', 'keys', 'secret', 'credential', 'cipher', 'aes', 'ed25519', 'bridge', 'endpoint', 'http', 'https', 'url', 'sync engine', 'log'];

export const COPY = {
  title: 'Set up your network', alreadySetUp: 'Already set up.',
  // my own devices as one account (app/keys/ins-pattern/account-store.mjs): one step to take a lost device out of every network it is in
  account: {
    title: 'My devices, as one',
    intro: 'Link your own phone, laptop and other devices so Foldbase knows they are all you. Taking one away is then a single step, in every network it is in.',
    start: 'Link my devices', join: 'Join my other devices', starting: 'Setting it up…', failed: 'Could not set it up',
    you: 'This device', unnamed: 'One of my devices', gone: 'Removed', waiting: 'Waiting to be added',
    remove: 'Remove', removeAsk: (name) => `Remove ${name || 'this device'} from your devices? It stops working in every network you share, and this cannot be undone.`,
    add: 'Add another of my devices', open: 'Open my devices',
    addHelp: 'Open this on the other device, then compare its short code here and mark it as yours. Nothing else to do.',
    addScan: 'Scan this picture with the other device, or open the link below on it. Then compare its short code here and mark it as yours. Nothing else to do.',
    addPicture: 'A square picture. Scan it with the other device to add it to your devices. The same link is written out below it.',
    addNoPicture: 'No picture could be made here, so use the link below.',
    addCare: 'Only show this to your own device: anyone who opens it can join.',
    joinHelp: 'Paste the link from your other device.', joinGo: 'Add this device',
    count: (n) => (n === 1 ? '1 device' : `${n} devices`),
    // a computer of mine as the way out for my browsing (home-line.mjs): turned on at both ends
    via: 'Browse through it', viaStop: 'Stop browsing through it', serve: 'Let my devices browse through here', serveStop: 'Stop', serving: 'My devices can browse through here. Sites see this computer\u2019s address.',
  },
  badgeTip: (node) => `This device in this network: ${node}. Tap for details.`,
  who: {
    title: 'Who is this network for?',
    me: { name: 'Just me', line: 'My own phone, laptop and other devices.' },
    others: { name: 'Me and other people', line: 'Friends, family or a team.' },
    note: 'You can change this later.',
  },
  meet: {
    title: 'How should your devices meet?',
    intro: 'Devices need a way to pass changes to each other, even when they are not on at the same time. Pick a dead drop, or a device that stays on. You can use more than one.',
    rule: RULE,
  },
  places: {
    relay: {
      name: 'Foldbase relay', tag: 'Dead drop', line: 'A drop box we host. Your devices leave locked updates there and pick them up later. It cannot read anything.',
      good: 'Works for you and for other people. Nothing to set up.', ready: 'Ready now.',
    },
    server: {
      name: 'A device that stays on', tag: 'Server', line: 'It keeps a full copy. Other devices sync with it whenever it is on.',
      good: 'Nothing leaves your own devices.', caution: 'It only helps while it is on.',
      browserHow: 'On this computer, leave this page open. It keeps a full copy while it is open.', programHow: 'On that computer, run this, then leave it on.',
      options: {
        browser: { name: 'This computer', line: 'Leave Foldbase open in a browser on a computer that stays on.' },
        program: { name: 'A computer running the command-line program', line: 'It runs without a screen. Show me how.' },
      },
    },
  },

  done: {
    title: 'All set', add: 'Add a device or person', close: 'Done',
    nothing: 'Nothing is set up yet.',
  },
  details: {
    title: 'This network', networkId: 'Network ID', thisDevice: 'This device', places: 'Where it is kept', devices: 'Devices',
    add: 'Add a device or person', addLine: 'Anyone who gets this link within a week can join, change things and keep what they receive, so share it only with people you trust.', copy: 'Copy link', send: 'Send…',
    guest: 'Ask whoever made this network to add devices or people.', setup: 'Set up network', change: 'Change set-up', none: 'Nothing yet.',
    working: 'Working', notWorking: 'Not answering', askedLess: 'Asked less often', notTried: 'Not tried yet', here: 'This device', copyId: 'Copy',
    missing: 'Some changes made on other devices are missing from the places you keep this network. Open Foldbase on those devices so they can put them back.',
    single: (n) => (n === 1 ? '1 file is kept in only one place' : `${n} files are kept in only one place`), onlyHere: 'Only on this device', onlyAt: (who) => `Only at ${who}`, nowhere: 'Not found at any place',
  },
  // adding a device that is beside this one, with two codes and nothing in between. Plain words: "a code", "straight to each other"; never a link, a server or a key.
  beside: {
    button: 'Add a device beside you', buttonLine: 'Show a code on this screen and point the other device\u2019s camera at it.', title: 'Add a device beside you',
    steps: ['On the other device, open Foldbase and choose \u201cI have a link from another device\u201d.', 'Scan the code below with it, or paste it there.', 'It will show a code of its own. Scan that one here.'],
    fine: 'The two devices connect straight to each other, so they need to be near each other, on the same Wi-Fi. Nothing goes through anyone else. While they are connected they can see each other\u2019s network address.',
    stuck: 'Check that both devices are online, or on the same Wi-Fi, and try again.',
    theirs: 'Its code', scan: 'Scan its code', stopScan: 'Stop scanning', paste: 'Or paste its code here', pastePlaceholder: 'The code it shows', connect: 'Connect', cancel: 'Cancel',
    waiting: 'Waiting for the other device\u2026', connecting: 'Connecting\u2026', connected: 'Connected. The other device is now part of this network.', failed: 'It did not connect',
    notOurs: 'That is not a code made by this app.', noCamera: 'This browser cannot read a code with the camera. Paste it instead.', cameraRefused: 'The camera was not allowed. Paste the code instead.',
    copy: 'Copy the code', copied: 'Copied.', close: 'Close', making: 'Making the code\u2026',
    shortLine: 'Point the other device’s camera at this.', offline: 'No internet?',
    shortFine: 'The code works once, for ten minutes. Your devices connect straight to each other when they can, and sync online, locked, when they can\u2019t.',
    expired: 'This code is more than ten minutes old. Close this and open it again for a new one.',
    sending: 'Connecting to your other device…', sendingLine: 'This can take a few seconds.',
    sasLabel: 'If asked, read these sixteen letters aloud:',
    tap: 'Tap a tag instead', tapWrote: 'The tag holds the code. Hold a phone to it and it reads the code.',
    play: 'Play the short code', stopPlay: 'Stop playing', playNote: 'The other device hears sixteen letters and checks them itself. Nothing to read aloud.',
    listen: 'Listen for it', stopListen: 'Stop listening', heardMatch: 'Heard, and they match. No need to read anything aloud.',
    heardDifferent: 'That is not the same code. Do not connect. Ask them to show it again.',
    heardNothing: 'Heard nothing. Try the camera instead.', micRefused: 'The microphone was not allowed. Type or scan instead.',
  },
  // the new device's side: it has scanned or pasted the first code, and shows its own
  join: {
    title: 'I have a link from another device', line: 'Paste a link or a code from your other device, or scan its code with the camera.', scan: 'Scan a code', stopScan: 'Stop scanning', placeholder: 'Paste the link or code', go: 'Continue', cancel: 'Cancel',
    notOurs: 'That is not a link or a code from this app.', noCamera: 'This browser cannot read a code with the camera. Paste it instead.', cameraRefused: 'The camera was not allowed. Paste it instead.',
    showTitle: 'Show this to the other device', showLine: 'On the device that showed you the first code, press \u201cScan its code\u201d and scan this one.', showCopy: 'Copy the code', showWaiting: 'Waiting for the other device\u2026',
    listen: 'Listen for it', stopListen: 'Stop listening', heardMatch: 'Heard, and they match. No need to read anything aloud.',
    heardDifferent: 'That is not the same code. Do not go on. Ask them to show it again.',
    heardSas: 'Heard sixteen letters. Read them aloud to check, or paste the code above to check them here.',
    heardNothing: 'Heard nothing. Try the camera instead.', micRefused: 'The microphone was not allowed. Type or scan instead.',
    failedTitle: 'It did not connect', failedLine: 'Start again from the other device: it shows a new code each time.',
  },
  // checking a device: before a private conversation is started with someone, the two of them compare a short code by voice. Plain words: it is "a code", never a key.
  people: {
    title: 'Check a device', intro: 'Before you start a private conversation with someone, check that the device is really theirs. A name does not prove it: anyone who runs the network can add a device and call it by someone\u2019s name.',
    checked: 'Checked', notChecked: 'Not checked', changed: 'Changed since you checked it', check: 'Check', again: 'Check again', unnamed: 'A device with no name', admin: 'Administrator', none: 'No one else is in this network yet.',
    mine: 'Yours', makeMine: 'This is mine', notMine: 'Not mine', mineHelp: 'A device you mark as yours can approve the helpers that keep your mail. Check its code first, so a link that leaked cannot pass for it.',
  },
  check: {
    title: 'Check a device', device: (name, id = '') => `${name || 'A device with no name'}${id ? ` \u00b7 ${id}` : ''}`,
    steps: ['Ask them to open this screen on their device. They will see their own code.', 'They read it to you, in person or on a call. Do not ask for it in a message: someone else could answer.', 'Type what they read below, then check.'],
    yours: 'Your code', yoursHelp: 'Read this to them when they ask for it, so they can check you the same way.', theirs: 'Their code', placeholder: 'xxxx-xxxx-xxxx-xxxx', button: 'Check',
    ok: 'It matches. This is their device. You can start a private conversation with it.', bad: 'That is not this device\u2019s code. Do not start a private conversation with it. Ask them to read it again and check the name. If it still does not match, this is not the device it says it is.',
    notReady: 'This device has not shared its code yet. Open the app once more, wait a moment, then try again.', back: 'Back to the network', close: 'Close',
  },
  // a private conversation: a space of its own for two, started from a device whose code was checked, and accepted by the other person from an invitation in their network window
  conversation: {
    label: 'Private conversation', start: 'Start a private conversation', startedTitle: 'Private conversation started', started: (name) => `It is a Foldbase of its own that only you and ${name || 'they'} can open. ${name || 'They'} will see an invitation in the network window the next time the app is open.`,
    open: 'Open it', close: 'Close', failed: 'The conversation was not started', notChecked: 'Check this device\u2019s code first.',
    invitesTitle: 'Invitations', invitedYou: (who) => `${who || 'Someone'} invited you to a private conversation.`, someone: 'Someone', accept: 'Accept',
    inviteHelp: 'It opens as a Foldbase of its own. Only the two of you can read it, not the people who run this network.', acceptFailed: 'The invitation could not be opened',
    badgeTip: 'A private conversation is waiting for you.',
  },
  buttons: { next: 'Next', back: 'Back', skip: 'Skip', choose: 'Choose', setUp: 'Set up', show: 'Show me how', cancel: 'Cancel' },
};

/** the order of the screens, and what each needs before the person can go on */
export const STEPS = ['who', 'meet', 'done'];
export const wizardStart = (summary) => ({ step: 'who', who: summary && summary.audience === 'others' ? 'others' : 'me', meet: [] });
export const canContinue = (s) => (s.step === 'who' ? s.who === 'me' || s.who === 'others' : s.step === 'meet' ? s.meet.length > 0 : true);
export const nextStep = (s) => (canContinue(s) && STEPS.indexOf(s.step) < STEPS.length - 1 ? { ...s, step: STEPS[STEPS.indexOf(s.step) + 1] } : s);
export const prevStep = (s) => (STEPS.indexOf(s.step) > 0 ? { ...s, step: STEPS[STEPS.indexOf(s.step) - 1] } : s);
export const toggle = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

const plainHelpers = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: () => '' };
const H = (h) => ({ ...plainHelpers, ...(h || {}) });
const roleName = (role) => (ROLE_INFO[role] || ROLE_INFO.node).name;
/** what an operator (repack.mjs operatorOf) is called; one not named here is shown as the domain it is */
const OWNERS = { google: 'Google', microsoft: 'Microsoft', fastmail: 'Fastmail', filen: 'Filen' };
/** the files held by one owner or fewer, out of the way until asked for: nothing at all when there are none */
function singleHtml(files, esc, ic) {
  const D = COPY.details, list = files || []; if (!list.length) return '';
  const where = (f) => (f.operators.length ? D.onlyAt(OWNERS[f.operators[0]] || f.operators[0]) : f.local ? D.onlyHere : D.nowhere);
  return `<details class="u-mt10"><summary class="note" style="cursor:pointer">${esc(D.single(list.length))}</summary>${list.map((f) => `<div class="mrow">${ic('file')}<span><b>${esc(f.name)}</b><div class="note">${esc(where(f))}</div></span></div>`).join('')}</details>`;
}

/** a device node's name, read as its colour word + its noun, the word said in the app's language; the dot is the chip,
 *  coloured with the word's own colour. The hex the node carries is its deeper name and is not shown. */
const named = (name, esc) => {
  const x = nodeColor(name);
  const dot = `<i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${x.colorHex};margin-right:5px;vertical-align:1px"></i>`;
  return `${dot}${esc(x.colorWord)} · ${esc(x.word)}`;
};

/** the small badge next to the network's name: a dot for how things stand, and this device's short ID */
export function badgeHtml(summary, h) {
  const { esc } = H(h), dot = summary.plan.dot;
  const tip = COPY.badgeTip(summary.ids.node) + (summary.pendingInvites ? ` ${COPY.conversation.badgeTip}` : '');
  return `<button class="netbadge nb-${dot}${summary.pendingInvites ? ' nb-ask' : ''}" type="button" onclick="openNetwork(event)" title="${esc(tip)}" aria-label="${esc(tip)}"><i class="dot"></i><span>${esc(summary.ids.nodeShort)}</span></button>`;
}


/** the window that opens from the badge: which network and device this is, how it stands, where it is kept, who is in it, and how to add someone */
/** the others in the network, and for each whether its code was checked: the list a person starts a check from. Nothing when there is no one else. */
export function peopleHtml(members, h, { founder = false, extra = null } = {}) {   // `extra(member)`: more buttons for a row, asked for in the founder's window only (the page adds cutting someone off)
  const { esc, ic } = H(h), P = COPY.people, others = (members || []).filter((m) => !m.self); if (!others.length) return '';
  const rows = others.map((m) => {
    const state = m.changed ? ['c-w', P.changed] : m.verified ? ['c-ok', P.checked] : ['', P.notChecked];
    return `<div class="mrow">${ic('shield-check')}<span><b>${esc(m.name || P.unnamed)}</b>${m.admin ? ` <i class="chip u-upright">${esc(P.admin)}</i>` : ''}${m.mine ? ` <i class="chip c-ok u-upright">${esc(P.mine)}</i>` : ''} <i class="u-upright chip ${state[0]}">${esc(state[1])}</i><div class="note mono">${esc(m.id)}</div></span><span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${m.verified && !m.changed ? `<button class="b p" type="button" onclick="startConversation('${esc(m.pub)}')">${esc(COPY.conversation.start)}</button>` : ''}${founder && m.verified && !m.changed ? `<button class="b${m.mine ? ' g' : ''}" type="button" onclick="markMine('${esc(m.pub)}',${m.mine ? 'false' : 'true'})">${esc(m.mine ? P.notMine : P.makeMine)}</button>` : ''}${founder && extra ? extra(m) : ''}<button class="b${m.verified ? ' g' : ''}" type="button" onclick="openCheck('${esc(m.pub)}')">${esc(m.verified ? P.again : P.check)}</button></span></div>`;
  }).join('');
  return `<div class="gt">${esc(P.title)}</div><div class="note u-mb8">${esc(P.intro)}${founder ? ' ' + esc(P.mineHelp) : ''}</div>${rows}`;
}
/** the invitations to private conversations waiting for this device: [{ id, who }] */
export function invitesHtml(invites, h) {
  const { esc, ic } = H(h), V = COPY.conversation; if (!invites || !invites.length) return '';
  return `<div class="gt">${esc(V.invitesTitle)}</div><div class="note u-mb8">${esc(V.inviteHelp)}</div>` + invites.map((i) => `<div class="mrow">${ic('chat-circle-text')}<span><b>${esc(V.invitedYou(i.who))}</b></span><button class="b p" type="button" onclick="acceptConversation('${esc(i.id)}')">${esc(V.accept)}</button></div>`).join('');
}
/** what is shown once a conversation has been started: where it is, and the way in */
export function conversationStartedHtml(name, spaceName, h) {
  const { esc, ic } = H(h), V = COPY.conversation;
  return `<div class="fh u-mb6"><h2>${esc(V.startedTitle)}</h2><button class="b g u-push" type="button" aria-label="${esc(V.close)}" onclick="closeM()">${ic('x')}</button></div>`
    + `<div class="nstat ok">${ic('shield-check')}<div><b>${esc(V.started(name))}</b></div></div><button class="b p" type="button" onclick="openConversation('${esc(spaceName)}')">${esc(V.open)}</button>`;
}
/** the screen for checking one device: your own code to read out, a box for theirs. `mine` is this device's code (null if it has none yet). */
export function checkHtml(member, { mine = null } = {}, h) {
  const { esc, ic } = H(h), C = COPY.check;
  return `<div class="fh u-mb6"><h2>${esc(C.title)}</h2><button class="b g u-push" type="button" aria-label="${esc(C.close)}" onclick="closeM()">${ic('x')}</button></div>`
    + `<div class="card u-mb10"><b>${esc(C.device(member.name, member.id))}</b></div>`
    + `<ol class="nhow">${C.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`
    + `<div class="gt">${esc(C.theirs)}</div><div style="display:flex;gap:8px"><input id="checkcode" class="txt mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(C.placeholder)}" aria-label="${esc(C.theirs)}" onkeydown="if(event.key==='Enter')checkDevice('${esc(member.pub)}')"><button class="b p" type="button" onclick="checkDevice('${esc(member.pub)}')">${esc(C.button)}</button></div>`
    + `<div id="checkresult" role="status" aria-live="polite" class="u-mt10"></div>`
    + `<div class="gt">${esc(C.yours)}</div>${mine ? `<div class="codebig mono" aria-label="${esc(C.yours)}">${esc(mine)}</div><div class="note">${esc(C.yoursHelp)}</div>` : `<div class="note">${esc(C.notReady)}</div>`}`;
}
/** what the check said: shown under the box, and read out to a screen reader */
export function checkResultHtml(ok, h) {
  const { esc, ic } = H(h), C = COPY.check;
  return ok ? `<div class="nstat ok">${ic('shield-check')}<div><b>${esc(C.ok)}</b></div></div><button class="b" type="button" onclick="openNetwork()">${esc(C.back)}</button>`
    : `<div class="nstat warn">${ic('warning')}<div><b>${esc(C.bad)}</b></div></div>`;
}

export function detailsHtml(summary, { link = '', invites = [], extra = null } = {}, h) {
  const { esc, ic } = H(h), D = COPY.details, p = summary.plan;
  const places = p.places.length ? p.places.map((x) => `<div class="mrow">${ic('broadcast')}<span><b>${esc(x.label)}</b><div class="note">${esc(roleName(x.role))} · ${esc(x.standing && x.standing.state === 'suspect' ? D.askedLess : x.down ? D.notWorking : D.working)}</div>${x.check && x.check.words ? `<div class="note wwarn">${esc(x.check.words)}</div>` : ''}${x.standing && x.standing.words ? `<div class="note">${esc(x.standing.words)}</div>` : ''}</span></div>`).join('') : `<div class="note">${esc(D.none)}</div>`;
  const devices = summary.nodes.map((n) => `<div class="mrow">${ic('device-mobile')}<span><b>${named(n.name || n.nodeId, esc)}</b>${n.self ? ` <i class="chip c-ok u-upright">${esc(D.here)}</i>` : ''}<div class="note">${esc(n.nodeId)} · ${esc(roleName(n.role))}</div></span></div>`).join('');
  const add = summary.founder && !summary.mirror
    ? `<div class="gt">${esc(D.add)}</div><div class="note u-mb8">${esc(D.addLine)}</div>${link ? `<div style="display:flex;gap:8px"><input class="txt mono" readonly value="${esc(link)}" aria-label="${esc(D.add)}" onclick="this.select()"><button class="b" type="button" onclick="netCopyLink()">${esc(D.copy)}</button><button class="b p" type="button" onclick="netSendLink()">${esc(D.send)}</button></div>` : `<button class="b p" type="button" onclick="netMakeLink()">${esc(D.add)}</button>`}`
    : `<div class="gt">${esc(D.add)}</div><div class="note">${esc(D.guest)}</div>`;
  const nearby = summary.founder && !summary.mirror ? `<div class="note" style="margin:10px 0 6px">${esc(COPY.beside.buttonLine)}</div><button class="b" type="button" onclick="besideOpen()">${esc(COPY.beside.button)}</button>` : '';
  return `<div class="fh u-mb6"><h2>${esc(D.title)}</h2><button class="b g u-push" type="button" aria-label="Close" onclick="closeM()">${ic('x')}</button></div>`
    + invitesHtml(invites, h) + `<div class="netid"><div><span class="note">${esc(D.networkId)}</span><b class="mono">${esc(summary.ids.network)}</b></div><div><span class="note">${esc(D.thisDevice)}</span><b class="mono">${esc(summary.ids.node)}</b><small>${named(summary.deviceName, esc)} · ${esc(roleName(summary.role))}</small></div></div>`
    + `<div class="nstat ${p.dot}"><div><b>${esc(p.headline)}</b><small>${esc(p.detail)}</small></div></div>${summary.missing ? `<div class="note wwarn u-my6">${esc(D.missing)}</div>` : ''}${p.next.length ? `<div class="note u-my6">${p.next.map((n) => esc(n.say)).join(' ')}</div>` : ''}`
    + (summary.founder && !summary.mirror ? `<button class="b ${p.state === 'ready' ? 'g' : 'p'}" type="button" onclick="openWizard()">${esc(p.state === 'ready' ? D.change : D.setup)}</button>` : '')
    + `<div class="gt">${esc(D.places)}</div>${places}${singleHtml(summary.redundancy && summary.redundancy.single, esc, ic)}<div class="gt">${esc(D.devices)}</div>${devices}${peopleHtml(summary.members, h, { founder: summary.founder && !summary.mirror, extra })}${add}${nearby}`;
}

/** the first device's sheet: its code (a picture, set by the page), a way to read the other's code back, and what happens. `canScan`: this browser can read a code with the camera. `canNfc`, `canChirp`: this browser can write a tag, play the short code aloud. */
export function besideHtml({ video = false, short = false, canScan = false, canNfc = false, canChirp = false } = {}, h) {
  const { esc, ic } = H(h), C = COPY.beside;
  const head = `<div class="fh u-mb6"><h2>${esc(C.title)}</h2><button class="b g u-push" type="button" aria-label="${esc(C.close)}" onclick="besideClose()">${ic('x')}</button></div>`;
  // the long way: the whole code on the screen and a second one read back. It needs no internet, so it is the whole sheet when no short code could be made and a fold when one was
  const long = `<ol class="nhow">${C.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`
    + `<div style="display:flex;justify-content:center"><img id="besideqr" alt="${esc(C.title)}" style="width:min(340px,100%);aspect-ratio:1;background:#fff;border-radius:8px;border:1px solid var(--line)"></div>`
    + `<div class="note" style="text-align:center;margin-top:6px">${esc(C.sasLabel)} <span class="mono" id="besidesas" aria-live="polite"></span></div>`
    + `<div style="display:flex;gap:8px;margin:8px 0;flex-wrap:wrap"><button class="b" type="button" onclick="besideCopy('first')">${esc(C.copy)}</button>`
    + (canNfc ? `<button class="b" type="button" onclick="besideTap()">${esc(C.tap)}</button>` : '')
    + (canChirp ? `<button class="b" type="button" id="besideplay" onclick="besideChirp()">${esc(C.play)}</button>` : '') + `</div>`
    + (canChirp ? `<div class="note">${esc(C.playNote)}</div>` : '')
    + `<div class="gt">${esc(C.theirs)}</div>`
    + (canScan ? `<div id="besidecam" hidden><video id="besidevideo" playsinline muted style="width:100%;max-height:260px;border-radius:8px;background:#000"></video></div><button class="b p" id="besidescan" type="button" onclick="besideScan()">${esc(C.scan)}</button>` : '')
    + `<div class="note u-mt8">${esc(C.paste)}</div><div style="display:flex;gap:8px;margin-top:4px"><input id="besidein" class="txt mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(C.pastePlaceholder)}" aria-label="${esc(C.theirs)}" onkeydown="if(event.key==='Enter')besideReply()"><button class="b" type="button" onclick="besideReply()">${esc(C.connect)}</button></div>`;
  const says = `<div id="besidesays" role="status" aria-live="polite" class="u-mt10"${short ? ' style="text-align:center"' : ''}><div class="note">${esc(C.waiting)}</div></div>`;
  const fine = `<div class="note u-mt12">${esc(short ? C.shortFine : C.fine)}</div>`;
  if (!short && video) return head
    + `<div style="display:flex;justify-content:center"><canvas id="videoqr" role="img" aria-label="${esc(C.title)}" style="width:min(340px,100%);aspect-ratio:1;background:#fff;border-radius:8px;border:1px solid var(--line)"></canvas></div>`
    + `<p style="text-align:center;margin:12px 0 6px">Open it with the phone's camera.</p><div class="note" id="videosays" role="status" style="text-align:center"></div>` + says
    + `<details class="u-mt12"><summary class="note" style="cursor:pointer">Same Wi-Fi</summary><div class="u-mt8">${long}</div></details>`;
  if (!short) return head + long + says + fine;
  return head
    + `<div style="display:flex;justify-content:center"><img id="besideshort" alt="${esc(C.title)}" style="width:min(280px,100%);aspect-ratio:1;background:#fff;border-radius:8px;border:1px solid var(--line)"></div>`
    + `<p style="text-align:center;margin:12px 0 10px">${esc(C.shortLine)}</p>`
    + `<div style="display:flex;justify-content:center"><button class="b" type="button" onclick="besideCopy('short')">${esc(C.copy)}</button></div>`
    + says
    + `<details class="u-mt12"><summary class="note" style="cursor:pointer">${esc(C.offline)}</summary><div class="u-mt8">${long}</div></details>`
    + fine;
}
/** the new device, when its answer goes back by itself: nothing to show and nothing to press */
export function besideSendingHtml(h) {
  const { esc } = H(h), C = COPY.beside;
  return `<div class="bootwrap"><div class="bootcard"><span class="spin"></span><h2>${esc(C.sending)}</h2><p class="sub">${esc(C.sendingLine)}</p></div></div>`;
}
/** the new device's first screen: a box for the link or code, the camera if this browser can use it, and an ear if it can hear the short code. */
export function joinHtml({ canScan = false, canListen = false } = {}, h) {
  const { esc, ic } = H(h), C = COPY.join;
  return `<div class="fh u-mb6"><h2>${esc(C.title)}</h2><button class="b g u-push" type="button" aria-label="${esc(C.cancel)}" onclick="joinClose()">${ic('x')}</button></div>`
    + `<div class="note u-mb8">${esc(C.line)}</div>`
    + (canScan ? `<div id="joincam" hidden><video id="joinvideo" playsinline muted style="width:100%;max-height:260px;border-radius:8px;background:#000"></video></div><button class="b p" id="joinscan" type="button" onclick="joinScan()">${esc(C.scan)}</button>` : '')
    + (canListen ? ` <button class="b" id="joinlisten" type="button" onclick="joinListen()">${esc(C.listen)}</button>` : '')
    + `<div style="display:flex;gap:8px;margin-top:8px"><input id="joinin" class="txt mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(C.placeholder)}" aria-label="${esc(C.title)}" onkeydown="if(event.key==='Enter')joinGo()"><button class="b" type="button" onclick="joinGo()">${esc(C.go)}</button></div>`
    + `<div id="joinsays" role="status" aria-live="polite" class="u-mt10"></div>`;
}
/** what the new device shows while the connection is made: its own code, to be scanned by the first device */
export function besideShowHtml(h) {
  const { esc } = H(h), C = COPY.join;
  return `<div class="bootwrap"><div class="bootcard"><h2>${esc(C.showTitle)}</h2><p class="sub">${esc(C.showLine)}</p>`
    + `<div style="display:flex;justify-content:center"><img id="besideqr2" alt="${esc(C.showTitle)}" style="width:min(340px,100%);aspect-ratio:1;background:#fff;border-radius:8px"></div>`
    + `<button class="b u-mt10" type="button" onclick="besideCopy('reply')">${esc(C.showCopy)}</button><div class="note u-mt10" id="besidesays2" role="status">${esc(C.showWaiting)}</div></div></div>`;
}

const card = (id, c, state, esc, extra = '') => {
  const on = state.meet.includes(id);
  return `<div class="wcard${on ? ' on' : ''}"><button type="button" class="wpick" aria-pressed="${on}" onclick="wizPick('meet','${id}')"><b>${esc(c.name)}</b><span class="wtag">${esc(c.tag)}</span><span class="note">${esc(c.line)}</span></button>${on ? extra : ''}</div>`;
};

/** one screen of the wizard. `have` says what is already set up here: { relay } as booleans. */
export function wizardHtml(state, summary, have = {}, h) {
  const { esc, ic } = H(h), C = COPY, B = C.buttons, others = state.who === 'others';
  const nav = (back, next, nextLabel) => `<div class="note wwarn" id="wizerr" role="status"></div><div class="wnav">${back ? `<button class="b g" type="button" onclick="wizBack()">${esc(B.back)}</button>` : '<span></span>'}${next ? `<button class="b p" type="button" ${canContinue(state) ? '' : 'disabled'} onclick="wizNext()">${esc(nextLabel || B.next)}</button>` : ''}</div>`;
  const head = (t) => `<div class="fh u-mb6"><h2>${esc(t)}</h2><button class="b g u-push" type="button" aria-label="Close" onclick="closeM()">${ic('x')}</button></div><div class="wdots" aria-hidden="true">${STEPS.map((s) => `<i class="${s === state.step ? 'on' : ''}"></i>`).join('')}</div>`;
  const setup = (id, c) => (have[id] ? `<div class="note wready">${esc(C.alreadySetUp)}</div>` : `<div class="wmore"><button class="b p" type="button" onclick="wizSetup('${id}')">${esc(B.setUp)} ${esc(c.name)}</button><span class="note">${esc(c.setup || '')}</span><div id="wizsetup-${id}"></div></div>`);
  if (state.step === 'who') {
    return head(C.who.title) + ['me', 'others'].map((k) => `<button type="button" class="wpick wbig${state.who === k ? ' on' : ''}" aria-pressed="${state.who === k}" onclick="wizPick('who','${k}')"><b>${esc(C.who[k].name)}</b><span class="note">${esc(C.who[k].line)}</span></button>`).join('') + `<div class="note u-mt8">${esc(C.who.note)}</div>` + nav(false, true);
  }
  if (state.step === 'meet') {
    const P = C.places;
    const server = `<div class="wdetail"><div class="note">${esc(P.server.good)} ${esc(P.server.caution)}</div>${['browser', 'program'].map((k) => `<button type="button" class="wpick wsmall${state.serverHow === k ? ' on' : ''}" onclick="wizServer('${k}')"><b>${esc(P.server.options[k].name)}</b><span class="note">${esc(P.server.options[k].line)}</span></button>`).join('')}<div id="wizserver"></div></div>`;
    return head(C.meet.title) + `<div class="note u-mb8">${esc(C.meet.intro)}</div>`
      + card('relay', P.relay, state, esc, `<div class="wdetail"><div class="note">${esc(P.relay.good)}</div>${have.relay ? `<div class="note wready">${esc(P.relay.ready)}</div>` : ''}</div>`)
      + card('server', P.server, state, esc, server)
      + `<div class="note u-mt8">${esc(C.meet.rule)}</div>` + nav(true, true);
  }
  const p = summary.plan, rows = p.places.map((x) => `<div class="mrow">${ic('broadcast')}<span><b>${esc(x.label)}</b><div class="note">${esc(roleName(x.role))}</div></span></div>`).join('') + p.servers.map((n) => `<div class="mrow">${ic('device-mobile')}<span><b>${named(n.name || n.nodeId, esc)}</b><div class="note">${esc(roleName('server'))}</div></span></div>`).join('');
  return head(C.done.title) + `<div class="nstat ${p.dot}"><div><b>${esc(p.headline)}</b><small>${esc(p.detail)}</small></div></div>${rows || `<div class="note">${esc(C.done.nothing)}</div>`}`
    + `<div class="wnav"><button class="b g" type="button" onclick="wizBack()">${esc(B.back)}</button><button class="b" type="button" onclick="closeM();netMakeLink(true)">${esc(C.done.add)}</button><button class="b p" type="button" onclick="closeM()">${esc(C.done.close)}</button></div>`;
}

/** every sentence a person can read in this module, for the test that checks the words */
/**
 * the card on the Devices screen for the person's own devices as one account.
 * view: { have: an account is set up here, ready: its network is open, busy, error, devices: [{ pub, name, self, status }], home: { via: the device browsed through, serving, canServe } }
 * The page supplies accountStart(), accountJoinAsk(), accountAdd(), accountOpen(), accountRemove(pub, name), accountWayOut(pub), accountBeWayOut().
 */
export function accountHtml(view, h) {
  const { esc, ic } = H(h), A = COPY.account, v = view || {};
  let out = `<div class="gt">${esc(A.title.toUpperCase())}</div>`;
  if (v.error) out += `<div class="note" style="color:var(--bad,#c0392b)">${esc(A.failed)}: ${esc(v.error)}</div>`;
  if (!v.have) {
    out += `<div class="note u-mb8">${esc(A.intro)}</div>`;
    if (v.busy) return out + `<div class="note">${esc(A.starting)}</div>`;
    return out + `<button class="b nadd" onclick="accountStart()">${ic('link')} ${esc(A.start)}</button> <button class="b nadd" onclick="accountJoinAsk()">${ic('plus')} ${esc(A.join)}</button>`;
  }
  const list = (v.devices || []).slice().sort((a, b) => Number(b.self) - Number(a.self) || (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1));
  if (!v.ready || !list.length) return out + `<div class="note">${esc(A.waiting)}</div><button class="b nadd" onclick="accountOpen()">${ic('broadcast')} ${esc(A.open)}</button>`;
  const active = list.filter((d) => d.status === 'active').length, home = v.home || {};
  out += `<div class="note u-mb8">${esc(A.count(active))}</div>`;
  out += list.map((d) => {
    // this device, when it has no name, is called what it is; another device with no name is not called that. The tag says which is this one only when the name does not already.
    const name = d.name || (d.self ? A.you : A.unnamed), tag = d.self ? (d.name ? ` <i class="chip c-ok u-upright">${esc(A.you)}</i>` : '') : d.status !== 'active' ? ` <i class="chip u-upright">${esc(A.gone)}</i>` : '';
    const rm = !d.self && d.status === 'active' ? `<button class="b" onclick="accountRemove('${esc(d.pub)}')">${esc(A.remove)}</button>` : '';
    const way = !d.self && d.status === 'active' ? `<button class="b" onclick="accountWayOut('${esc(d.pub)}')">${esc(home.via === d.pub ? A.viaStop : A.via)}</button>` : d.self && home.canServe ? `<button class="b" onclick="accountBeWayOut()">${esc(home.serving ? A.serveStop : A.serve)}</button>` : '';
    return `<div class="lrow"><div class="lmain ndev">${ic('device-mobile')}<span><b>${esc(name)}</b>${tag}${d.self && home.serving && home.canServe ? `<div class="note">${esc(A.serving)}</div>` : ''}</span></div>${way}${rm}</div>`;
  }).join('');
  return out + `<button class="b nadd" onclick="accountAdd()">${ic('plus')} ${esc(A.add)}</button> <button class="b nadd" onclick="accountOpen()">${ic('broadcast')} ${esc(A.open)}</button>`;
}
/**
 * the sheet that shows how to add another of the person's own devices: a picture of the link to scan with the new device, and the same link as text.
 * The link is a BEARER SECRET (whoever holds it can join), so it goes only to what this person reads: the picture is drawn here, on this device, by `h.qr` (the page's own picture-maker, handed in like `esc`
 * and `ic`; async), which is given the link as it is (never the escaped copy: that would scan as a different link) and nothing else; it is never logged, put in an address or sent. `h.qr` must give back
 * a picture to show IN the page (a `data:image/` source): anything else, an error, or no `h.qr`, leaves no picture, and the sheet says so; the text link is there either way.
 * A refusal is not logged: its message could carry the link. Typed gap: how large a picture a phone can still read is not measured here: a link that fits is drawn, one the generator refuses is not.
 */
export async function accountAddHtml(link, h) {
  const { esc } = H(h), A = COPY.account, qr = h && h.qr;
  let src = '';
  try { src = qr ? await qr(link) : ''; } catch (e) { src = ''; }   // no picture: said on the sheet below, never logged
  const pic = typeof src === 'string' && src.startsWith('data:image/') ? src : '';
  return `<div class="gt">${esc(A.add)}</div><div class="note u-mb8">${esc(pic ? A.addScan : A.addHelp)}</div>`
    + (pic ? `<div style="display:flex;justify-content:center"><img alt="${esc(A.addPicture)}" src="${esc(pic)}" style="width:min(340px,100%);aspect-ratio:1;background:#fff;border-radius:8px;border:1px solid var(--line)"></div>` : `<div class="note u-mb8">${esc(A.addNoPicture)}</div>`)
    + `<div class="note u-my8">${esc(A.addCare)}</div><textarea readonly rows="4" class="u-wide" onclick="this.select()">${esc(link)}</textarea>`;
}
export function allWords() {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); else if (typeof v === 'function') out.push(v('XXXX-XXXX')); };
  walk(COPY); for (const r of Object.values(ROLE_INFO)) { out.push(r.name, r.short); } out.push(RULE);
  return out;
}
