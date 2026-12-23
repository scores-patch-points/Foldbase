// syncmap-ui.mjs: the sync rows and the branch history. Pure strings (HTML, and SVG for the history lanes only): no DOM, no globals. The sync part is ROWS and a
// sentence, by the owner's choice: no picture of the devices as a network. The page hands in what it already has
// for escaping and icons: h = { esc, ic, ago }. Every colour is one of the page's own variables, so a theme change needs nothing here.

const num = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : 0);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const shortId = (d) => String(d).replace(/^guest\./, '').slice(0, 4);
/** a size a person reads: 1.2 GB, 340 MB, 12 KB */
export function bytesWords(n) {
  n = Number.isFinite(n) && n > 0 ? n : 0;
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${i === 0 ? Math.round(n) : n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} ${units[i]}`;
}
/** what a device is called: the person's name for it, else its short id */
export const nameOf = (d) => d.name || `Device ${shortId(d.device)}`;

/** the one sentence for the whole map: { tone: ok | warn | bad | off, title, detail } */
export function headline(map) {
  const c = map.counts, n = map.network;
  const waiting = n && n.pending ? ` ${plural(n.pending, 'change')} not sent yet.` : '';
  switch (map.level) {
    case 'solo': return { tone: 'off', title: 'Only this device so far', detail: 'Nothing can be out of step yet. Add a device to use this Foldbase on another computer or phone.' };
    case 'removed': return { tone: 'bad', title: 'This device was removed from this Foldbase', detail: 'It no longer receives anything.' };
    case 'offline': return { tone: 'bad', title: 'Not connected', detail: `None of the routes can be reached, so nothing reaches the other devices.${waiting}` };
    case 'diverged': return { tone: 'warn', title: `${plural(c.diverged, 'device')} may have changed things apart from this one`, detail: 'Each may hold changes the other has not received. Keep both connected for a moment and this settles.' + waiting };
    case 'ahead': return { tone: 'warn', title: `${plural(c.ahead, 'device')} know${c.ahead === 1 ? 's' : ''} changes this device has not received`, detail: 'They have seen things that have not arrived here yet.' + waiting };
    case 'behind': return { tone: 'warn', title: `${plural(c.behind, 'device')} ${c.behind === 1 ? 'has' : 'have'} not seen your latest changes`, detail: 'They catch up next time they connect and make a change.' + waiting };
    case 'mirrors': return { tone: 'off', title: 'Only view-only devices so far', detail: 'A view-only device writes nothing, so how far it has got cannot be read from here. Nothing is wrong with it.' };
    case 'unheard': return { tone: 'off', title: 'Nothing heard from the other devices yet', detail: 'A device shows what it has seen only when it writes something. Until then there is nothing to compare.' };
    default: return { tone: 'ok', title: 'In step with every device heard from', detail: (c.unheard ? `${plural(c.unheard, 'device')} ${c.unheard === 1 ? 'has' : 'have'} not written anything yet. ` : '') + 'Each has seen everything here.' + waiting };
  }
}

/** what to say of one device, in a line */
export function deviceLine(d, h = {}) {
  const heard = d.heardAt && h.ago ? ` · last heard ${h.ago(d.heardAt)}` : '';
  switch (d.level) {
    case 'in-sync': return `Has seen everything here${heard}`;
    case 'behind': return `Has not seen the latest ${plural(d.lag, 'change')} here${heard}`;
    case 'ahead': return `Knows ${plural(d.missing, 'change')} this device has not received${heard}`;
    case 'diverged': return `Knows ${plural(d.missing, 'change')} not received here, and has not shown it saw ${d.lag} that are${heard}`;
    case 'unheard': return 'Has not written anything yet, so nothing can be said';
    case 'mirror': return 'View only: it writes nothing, so how much it has seen cannot be read from here';
    default: return 'This device';
  }
}
const levelWord = { 'in-sync': 'In step', behind: 'Behind', ahead: 'Ahead', diverged: 'Apart', unheard: 'Silent', mirror: 'View only', self: 'This device' };

/** the sync card: the sentence, a row for each device, and the routes */
export function syncCard(map, h) {
  const hl = headline(map), n = map.network;
  const cls = { ok: 'ok', warn: 'bad', bad: 'bad', off: 'solo' }[hl.tone];
  let out = `<div class="gt">${h.esc('SYNC')}</div><div class="nstat ${cls}">${h.ic(hl.tone === 'ok' ? 'check-circle' : hl.tone === 'off' ? 'lock-simple' : 'warning')}<div><b>${h.esc(hl.title)}</b><small>${h.esc(hl.detail)}</small></div></div>`;
  for (const d of map.devices.filter((x) => !x.self)) {
    out += `<div class="lrow"><div class="lmain nrt"><i class="dot ${d.level === 'in-sync' ? 'ok' : d.level === 'unheard' || d.level === 'mirror' ? '' : 'down'}"></i><span><b>${h.esc(nameOf(d))}</b><small>${h.esc(deviceLine(d, h))}</small></span><em>${h.esc(levelWord[d.level])}</em></div></div>`;
  }
  if (n) {
    const bits = [n.routes ? `${n.up} of ${plural(n.routes, 'route')} reachable` : 'no routes'];
    if (n.last) bits.push(`last synced ${h.ago ? h.ago(n.last) : ''}`.trim());
    if (n.pending) bits.push(`${plural(n.pending, 'change')} not sent yet`);
    if (n.quarantined) bits.push(`${plural(n.quarantined, 'entry', 'entries')} held back as not trusted`);
    out += `<div class="note u-my8">${h.esc(bits.join(' · '))}</div>`;
  }
  out += '<details class="setmore"><summary>About this list</summary>';
  if (map.devices.length > 1) out += `<div class="note u-my4">${h.esc('Only your own devices are listed: this one, the view-only devices you linked, and any device whose code you checked on this one. Every device in a Foldbase holds its key, so each can read everything in it. Keeping one client\u2019s data from someone means giving it its own space: reading only part of a Foldbase is not built yet.')}</div>`;
  out += `<div class="note" style="margin:4px 0 10px">${h.esc('Read from what each device has written: a device shows what it had seen only when it makes a change, so this is as of its last one.')}</div>`;
  out += '</details>';
  return out;
}

const KIND_WORD = { video: ['video', 'videos'], audio: ['audio file', 'audio files'], image: ['image', 'images'], other: ['file', 'files'] };
/**
 * what this device keeps of the files, apart from the sync map: the log is the same on every device, the bytes need not be. A device that holds no video library
 * and streams it is not behind. Nothing here is a verdict: it says what is here and where the rest is read from.
 */
export function holdingsCard(hold, h) {
  if (!hold || !hold.files) return '';
  const everything = hold.policy === 'everything', rest = hold.files - hold.here.files;
  let out = `<div class="gt">${h.esc('FILES ON THIS DEVICE')}</div>`;
  out += `<div class="note" style="margin:4px 0 8px">${h.esc(everything
    ? `This device keeps every file of this Foldbase: ${plural(hold.files, 'file')} (${bytesWords(hold.bytes)}).`
    : `${plural(hold.files, 'file')} in this Foldbase (${bytesWords(hold.bytes)}${hold.unsized ? ', not every size is known' : ''}). ${hold.here.files} on this device (${bytesWords(hold.here.bytes)}). ${rest ? `The other ${rest} are read from the devices that keep them when you open one: a video or a recording plays as it arrives and is not copied here.` : ''}`)}</div>`;
  for (const [kind, k] of Object.entries(hold.kinds).sort((a, b) => b[1].bytes - a[1].bytes)) {
    const w = KIND_WORD[kind] || KIND_WORD.other;
    out += `<div class="lrow"><div class="lmain nrt"><i class="dot ${k.here === k.files ? 'ok' : ''}"></i><span><b>${h.esc(plural(k.files, w[0], w[1]))}</b><small>${h.esc(`${bytesWords(k.bytes)} in all \u00b7 ${k.here} here (${bytesWords(k.hereBytes)})`)}</small></span><em>${h.esc(everything || k.here === k.files ? 'All here' : k.here ? 'Some here' : 'Read on demand')}</em></div></div>`;
  }
  const c = hold.cache;
  if (!everything && c && c.budget) out += `<div class="note u-my6">${h.esc(`Room for pieces read on demand: ${bytesWords(c.bytes)} used of ${bytesWords(c.budget)}. The least-read are let go first; a file you pin stays.`)}</div>`;
  if (hold.media) out += `<div class="note u-my6">${h.esc(`${plural(hold.media, 'video')} kept on the device that made ${hold.media === 1 ? 'it' : 'them'} play on the others as a stream.`)}</div>`;
  return out;
}

/** the history as lanes: main on top and a lane for each branch, where it began (a line down from the lane it stands on), where merges joined (a line back), and where each device's newest change stands */
export function historySvg(hist, h, { open = 'main' } = {}) {
  const lanes = hist.lanes, total = Math.max(1, hist.total), LH = 38, top = 22, gutter = 104, W = 560, pad = 18, reach = 36, wide = W - gutter - pad - reach;   // `reach`: room past the newest entry for the curve of a fork made there
  const H = top + lanes.length * LH + 16, row = new Map(lanes.map((l, i) => [l.id, i]));
  const X = (i) => gutter + (Math.max(0, Math.min(total - 1, i)) / Math.max(1, total - 1)) * wide, Y = (id) => top + (row.get(id) ?? 0) * LH + LH / 2;
  let s = `<svg class="hmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h.esc('The history of this space as lines of work')}" style="width:100%;max-width:${W}px;height:auto;display:block;margin:6px auto">`;
  for (const l of lanes) {
    const y = Y(l.id), isOpen = l.id === open;
    s += `<line x1="${gutter}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="var(--line2)" stroke-width="1" ${l.id === 'main' ? '' : 'stroke-dasharray="2 4"'}/>`;
    s += `<text x="${gutter - 10}" y="${y + 4}" text-anchor="end" style="font-size:12px;${isOpen ? 'font-weight:700;fill:var(--ink)' : 'fill:var(--ink2)'}">${isOpen ? '● ' : ''}${h.esc(clip(l.name, 14))}</text>`;
    const buckets = new Map();   // entries that would sit on one pixel are one mark, darker the more it stands for
    for (const x of l.xs) { const k = Math.round(X(x)); buckets.set(k, (buckets.get(k) || 0) + 1); }
    for (const [k, c] of buckets) s += `<rect x="${k - 1.5}" y="${y - 6}" width="3" height="12" rx="1.5" fill="${l.id === 'main' ? 'var(--ink2)' : 'var(--blue)'}" opacity="${Math.min(1, 0.4 + c * 0.15)}"/>`;
    if (l.forkAt != null && l.parent != null && row.has(l.parent)) {
      const x = X(l.forkAt), y0 = Y(l.parent);
      s += `<path d="M${num(x)} ${y0} C${num(x + 14)} ${y0} ${num(x + 14)} ${y} ${num(x + 30)} ${y}" fill="none" stroke="var(--blue)" stroke-width="1.5"/><circle cx="${num(x)}" cy="${y0}" r="3.5" fill="var(--blue)"/>`;
    }
  }
  for (const m of hist.merges) {
    if (!row.has(m.from) || !row.has(m.into)) continue;
    const x = X(m.at), y0 = Y(m.from), y1 = Y(m.into);
    s += `<path d="M${num(x - 30)} ${y0} C${num(x - 14)} ${y0} ${num(x - 14)} ${y1} ${num(x)} ${y1}" fill="none" stroke="var(--acc)" stroke-width="1.5"/><circle cx="${num(x)}" cy="${y1}" r="4" fill="var(--s1)" stroke="var(--acc)" stroke-width="2"/>`;
  }
  for (const d of hist.devices) {
    if (!row.has(d.lane)) continue;
    const x = X(d.at), y = Y(d.lane);
    s += `<g><title>${h.esc((d.self ? 'This device' : 'Device ' + shortId(d.device)) + ' · newest change')}</title><path d="M${num(x)} ${y - 10} l5 5 l-5 5 l-5 -5 z" fill="${d.self ? 'var(--ink)' : 'var(--amber)'}" stroke="var(--s1)" stroke-width="1"/></g>`;
  }
  return s + '</svg>';
}

/** one line for a branch in the list */
export function branchLine(b, h) {
  return `${b.id === 'main' ? 'The line everything started on' : `Started from ${b.parentName || 'main'}`} · ${plural(b.own, 'change')} of its own`;
}
