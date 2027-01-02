// exposure.mjs: who can see what in this space, in plain words. Pure strings: no DOM, no engine, no clock.
// The screen answers three questions for every holder of a key and every provider that keeps a copy:
//   what can they READ, what can they CHANGE, and what can they see ABOUT you.
// Rendered through the page's own helpers ({ esc, ic }), the same way syncmap-ui.mjs and security-guide.mjs are.
//
// The one rule this rests on (sharing-levels.md): whoever holds a space's key can read everything in it, so a
// narrower share is a narrower key, never a nicer request. A provider that has no key keeps only locked bytes.

/** a provider (a route that keeps a locked copy) and what it can see about you; null for a route that is not a provider */
function placeOf(uri) {
  const u = String(uri || '');
  if (u.startsWith('webrtc:') || u.startsWith('nearby:')) return null;   // a device connecting straight, not a third party that keeps a copy
  if (u.startsWith('outlook:')) return { id: 'outlook', name: 'Your Microsoft 365 mail', icon: 'envelope', sees: 'Microsoft sees when you sync and how much, and your account and address. It never has the key.' };
  if (u.startsWith('gmail:')) return { id: 'gmail', name: 'Your Google account', icon: 'envelope', sees: 'Google sees when you sync and how much, and your account and address. If you added no extra password, Google and anyone who can open the mailbox could also open this Foldbase.' };
  if (u.startsWith('jmap:')) return { id: 'jmap', name: 'Your Fastmail', icon: 'envelope', sees: 'Fastmail sees when you sync and how much, and your account and address. It never has the key.' };
  if (u.startsWith('gdrive:')) return { id: 'gdrive', name: 'Your Google Drive', icon: 'hard-drives', sees: 'Google sees your account, which of your own Google apps you used, when you sync and how much, and the name and size of every locked file. It never has the key.' };
  if (u.startsWith('mailbox:')) return { id: 'mailbox', name: 'A mailbox server', icon: 'broadcast', sees: 'Sees when you sync and how big each change is. It holds only locked bytes and has no key.' };
  if (u === 'others:people') return { id: 'people', name: 'Your network', icon: 'broadcast', sees: 'The people you share with, and the people they share with. Each of their devices sees your network address, how many locked parts it holds for you (one of each piece, never the whole), their sizes and when they came. They can not read them. The public relays that introduce you see your address and when you look.' };
  if (u.startsWith('others:')) return { id: 'others', name: 'Other people\u2019s devices', icon: 'broadcast', sees: 'Each sees your network address, how many locked pieces it holds for you, their sizes, when they came and how many of your devices use them. The public relays that introduce them see your address too. None has the key.' };
  if (u.startsWith('matrix:')) { let h = ''; try { h = new URL('https://' + u.slice(7).split('#')[0]).host; } catch { h = ''; } return { id: 'matrix', name: h ? `Your Matrix server (${h})` : 'Your Matrix server', icon: 'broadcast', sees: 'Sees when you sync and how big each change is, and the network address it sees. It holds only locked bytes (sealed shards) and has no key. Deleting here is asking: anything that left never comes back.' }; }
  if (u.startsWith('nostr:')) return { id: 'nostr', name: 'An introduction relay', icon: 'broadcast', sees: 'Helps two devices find each other. It sees the addresses of the devices that talk to it, and holds only short-lived locked notes that are gone in ten minutes, never anything of this Foldbase.' };
  let host = '';
  try { host = new URL(u.replace(/^[a-z]+:/, '').split('#')[0]).host; } catch { host = u.split(':')[0]; }   // regex-ok: splitting a route, not language
  return { id: 'relay', name: host || 'A relay', icon: 'broadcast', sees: 'Sees when you sync and how big each change is, and your network address. It holds only locked bytes and has no key, and it knows no names.' };
}

/** what somebody holding each kind of link reads, and what it is */
const LINKS = {
  door: (l) => ({ read: 'Everything in this Foldbase, earlier versions and deleted things too', about: `${l.sub || 'Open'}. Whoever opens it gets in.` }),
  thing: (l) => ({ read: 'This one thing', about: `${l.sub || 'Anyone with the link can read it'}.` }),
  page: () => ({ read: 'This one page', about: 'Made public for your website.' }),
  form: () => ({ change: 'Can send answers', read: 'The questions, not the answers', about: 'Anyone with its link can fill it in.' }),
  app: () => ({ change: 'Can enter things of their own', read: 'The app, and the table it shows', about: 'Anyone with its link can use it. You read what they enter only while they let you.' }),
  portal: () => ({ change: 'Can send messages', read: 'Their own records', about: 'One person, by their own page.' }),
};

/**
 * the exposure of a space, computed from the facts the engine holds.
 * `facts`: { role: 'solo'|'founder'|'guest', mirror: boolean, devices: [{ name, mirror, assistant }], routes: [{ uri }],
 *            links: [{ name, kind: 'door'|'thing'|'page'|'form'|'app'|'portal', write, sub }] }
 */
export function exposure(facts = {}) {
  const role = facts.role || 'solo';
  const mirror = !!facts.mirror;
  const devices = Array.isArray(facts.devices) ? facts.devices : [];
  const routes = (facts.routes || []).map((r) => placeOf(r.uri)).filter(Boolean);

  const full = [], readonly = [], providers = [];

  const selfAbout = role === 'guest'
    ? 'Joined this Foldbase: it holds the key, so it can read everything in it.'
    : role === 'solo'
      ? (routes.length ? 'The only device with the key.' : 'The only place this Foldbase lives. Nothing leaves this device.')
      : 'Made this Foldbase and holds its key.';
  const self = { name: 'This device', icon: 'key', read: 'Everything in this Foldbase', level: 'everything', change: mirror ? 'View only' : 'Can change', chip: mirror ? 'c-b' : 'c-w', about: selfAbout };
  (mirror ? readonly : full).push(self);

  for (const d of devices) {
    const a = {
      name: d.name || 'A device',
      icon: d.assistant ? 'note-pencil' : d.mirror ? 'eye' : 'user',
      read: 'Everything in this Foldbase',
      level: 'everything',
      change: d.assistant ? (d.mirror ? 'View only' : 'Can add and change, not delete') : d.mirror ? 'View only' : 'Can change',
      chip: d.assistant && !d.mirror ? 'c-w' : d.mirror ? 'c-b' : 'c-w',
      about: d.assistant
        ? 'An assistant you connected. What it reads also goes to its AI service as part of your conversation.'
        : d.mirror
          ? 'A view-only device. It reads everything, but nothing it writes is accepted.'
          : 'Holds the key, so it reads every table, note, file and message, and can change them.',
    };
    (d.mirror ? readonly : full).push(a);
  }

  for (const r of routes) {
    providers.push({ name: r.name, icon: r.icon, read: 'Nothing readable (locked bytes, no key)', level: 'locked', change: 'Nothing', chip: 'c-ok', about: r.sees });
  }

  const links = (facts.links || []).map((l) => ({ name: l.name, icon: l.kind === 'door' ? 'link' : 'globe', level: l.kind === 'door' ? 'everything' : 'one', change: l.write ? 'Can change' : 'View only', chip: l.write ? 'c-w' : 'c-b', ...LINKS[l.kind](l) }));

  // this device and every other device all hold the key: all read everything
  const holders = 1 + devices.length;
  const headline = role === 'solo'
    ? { tone: 'off', icon: 'lock-simple', title: 'Only this device can see this Foldbase', detail: routes.length ? 'Nobody else has the key. The places below keep only locked copies, and can read nothing.' : 'Nothing is shared yet, so nothing leaves it. Add a device to use it on your phone or another computer.' }
    : { tone: 'ok', icon: 'eye', title: role === 'guest' && !devices.length ? 'You and everyone else in it can read everything' : `${holders} ${holders === 1 ? 'holder' : 'holders'} can read everything in it`, detail: 'Whoever holds the key reads it all. The places below keep only locked copies, and can read nothing.' };

  const groups = [
    { title: 'READS AND CHANGES EVERYTHING', actors: full },
    { title: 'READS EVERYTHING, CHANGES NOTHING', actors: readonly },
    { title: 'LINKS AND PUBLIC PAGES', actors: links },
    { title: 'PROVIDERS THAT KEEP A LOCKED COPY', actors: providers },
  ].filter((g) => g.actors.length);

  const notes = [
    'A file you share by link carries only that file\u2019s own key: it opens one file and nothing else, and the sharer cannot see whether it was opened. The device that made this Foldbase can end it, under Shared.',
    'A sealed copy you share is locked with a password. Whoever carries it sees only locked bytes; with the password, everything inside opens. Send the password a different way from the link.',
    'What this screen cannot promise: a holder that already received a key keeps what it saw; cutting one off stops the future, not the past. A provider can change what it does.',
  ];

  return { headline, groups, notes, solo: role === 'solo' };
}

const DOT = { everything: 'var(--bad)', locked: 'var(--ok)', one: 'var(--warn)', answers: 'var(--warn)' };

/** the card as HTML, drawn with the page's own colours and helpers */
export function exposureCard(facts, h = {}) {
  const esc = h.esc || ((s) => String(s ?? ''));
  const ic = h.ic || (() => '');
  const m = exposure(facts);
  let out = `<div class="nstat ${m.headline.tone === 'off' ? 'solo' : ''}">${ic(m.headline.icon)}<div><b>${esc(m.headline.title)}</b><small>${esc(m.headline.detail)}</small></div></div>`;
  for (const g of m.groups) {
    out += `<div class="gt">${esc(g.title)}</div><div class="card" style="padding:0;overflow:hidden">`;
    for (const a of g.actors) {
      out += '<div style="display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border-bottom:1px solid var(--line)">'
        + `<span style="flex:none;width:10px;height:10px;border-radius:50%;background:${DOT[a.level] || 'var(--mut)'};margin-top:5px"></span>`
        + '<div class="u-minw0 u-grow">'
        + `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:14px">${esc(a.name)}</b><span class="chip ${a.chip}">${esc(a.change)}</span></div>`
        + `<div style="margin-top:3px;font-size:13px">${esc(a.read)}</div>`
        + `<div style="margin-top:2px;font-size:12.5px;color:var(--mut)">${esc(a.about)}</div>`
        + '</div></div>';
    }
    out += '</div>';
  }
  out += `<div class="note" style="margin:8px 0 0">${m.notes.map((n) => esc(n)).join('<br>')}</div>`;
  return out;
}
