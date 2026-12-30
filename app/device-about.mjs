// device-about.mjs: what a device says of itself to the devices it is linked to (its own name, what kind it is, what it runs), and what is known here of each linked device.
// The first is a device's own word, kept in its profile entry (engine.mjs setAbout) and shown as that. The second is worked out from the log, the grants and the places, so it is there for a device that has said nothing.
// WHEN IT IS SHARED BY ITSELF: only where this device is known to be among the person's own and nobody else is linked. A computer's name often holds its owner's. Anywhere else the person says so (`mayTell`).

/** what this device runs, from the browser's own word: { computer, kind, system }. `host` is what the desktop app read (desktop/system-info.cjs) */
export function aboutOf(nav = globalThis.navigator, host = null) {
  if (host && host.name) return { computer: host.name, kind: 'computer', system: host.system || '' };
  const ua = String(nav?.userAgent || ''), has = (w) => ua.includes(w), pad = has('iPad') || (has('Macintosh') && (nav?.maxTouchPoints || 0) > 1), phone = has('iPhone') || (has('Android') && has('Mobile'));
  const system = pad ? 'iPadOS' : has('iPhone') ? 'iOS' : has('Android') ? 'Android' : has('Macintosh') ? 'macOS' : has('Windows') ? 'Windows' : has('CrOS') ? 'ChromeOS' : has('Linux') ? 'Linux' : '';
  const browser = has('Firefox/') || has('FxiOS/') ? 'Firefox' : has('Edg') ? 'Edge' : has('OPR/') ? 'Opera' : has('Chrome/') || has('CriOS/') ? 'Chrome' : has('Safari/') ? 'Safari' : '';
  return { computer: [browser, system].filter(Boolean).join(' on '), kind: pad ? 'tablet' : phone ? 'phone' : has('Android') ? 'tablet' : system ? 'computer' : '', system };
}

/** may this device tell the others its name? `said` is the person's own choice, 'on' or 'off'; without one, only among their own devices */
export function mayTell(space, said) {
  if (space.role === 'solo' || space.mirror) return false;
  if (said) return said === 'on';
  try { const d = space.ownDevices(); return !d.others.length && space.audience() !== 'others' && space.onOwnList(); } catch { return false; }
}

/** every linked device, those that have written and those that only hold a grant: what each says of itself, and what this device knows of it */
export function linkedDevices(space) {
  const out = new Map(), get = (id) => out.get(id) || out.set(id, { id, pub: '', name: '', device: '', about: null, first: 0, last: 0, wrote: 0 }).get(id);
  for (const p of space.people()) Object.assign(get(p.id), p);
  let own = new Set(), map = { linked: [], peers: [] };
  try { own = new Set(space.ownDevices().own); } catch { /* not shared */ }
  for (const c of space.standing()) {
    const m = /^(?:guest\.)?([0-9a-f]{8})\.\*$/.exec(String(c.writer));   // regex-ok: writer format
    if (!m || !String(c.subject).startsWith(m[1]) || c.subject === space.devicePub) continue;
    const x = get(m[1]); x.pub = c.subject; x.edits = !!x.edits || c.rights.includes('write'); x.mine = own.has(c.subject);
  }
  try { for (const d of space.devices()) Object.assign(get(d.id), { alwaysOn: !!d.alwaysOn, admin: !!d.admin, assistant: !!d.assistant, ...(d.name && !get(d.id).name ? { name: d.name } : {}) }); } catch { /* a device that joined is told less */ }
  try { map = space.linkMap(); } catch { /* not shared */ }
  for (const l of map.linked) if (out.has(l.id)) { const [way, at] = Object.entries(l.arrived || {}).sort((a, b) => b[1] - a[1])[0] || []; Object.assign(out.get(l.id), { heard: at || 0, by: way || '' }); }
  for (const p of map.peers) if (out.has(p.id)) Object.assign(out.get(p.id), { now: true, path: p.path || '' });
  return [...out.values()];
}

const KINDS = { computer: 'Computer', phone: 'Phone', tablet: 'Tablet', server: 'Always-on computer' };
const hostOf = (uri) => { const u = String(uri), i = u.indexOf(':'); if (u.startsWith('direct') || u.startsWith('webrtc')) return 'a direct line'; try { return new URL(u.slice(i + 1)).host || u.slice(0, i); } catch { return i < 0 ? u : u.slice(0, i); } };
/** the lines under a device's name, in plain words. `ago` says how long since */
export function lines(x, ago, controllable = false) {
  const a = x.about || {}, what = [KINDS[a.kind], a.system].filter(Boolean).join(', ');
  return [
    [what, x.pub ? (x.mine ? 'yours' : 'not marked as yours') : 'no longer linked', x.pub ? (x.edits ? 'can edit' : 'can only look') : '', x.admin ? 'administrator' : '', x.alwaysOn ? 'always on' : ''].filter(Boolean).join(' · '),
    [x.now ? 'Connected now, directly' : x.heard ? `Last heard ${ago(x.heard)}, by ${hostOf(x.by)}` : '', x.last ? `last change ${ago(x.last)}` : 'has written nothing', x.wrote ? `${x.wrote} ${x.wrote === 1 ? 'entry' : 'entries'} since ${new Date(x.first).toLocaleDateString()}` : ''].filter(Boolean).join(' · '),
    controllable ? 'You can control it from here, in Devices, if it allows that' : '',
    x.about ? '' : 'Has not shared its name. It will once its Foldbase is up to date and allowed to.',
    `Code ${x.id}`,
  ].filter(Boolean);
}
