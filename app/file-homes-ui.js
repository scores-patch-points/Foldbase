// Where a file lives (file-homes.mjs, FILE-HOMES.md): an eye on every file opens the list of its places, and each can be looked into: the bytes exactly as they are there.
// A classic script like big-ui.js. What it says of a place is measured from what came back, never taken from how things are meant to be.
let HOMES = null;   // { what, name, list, at: index opened, seen, rows, side }
/** the eye: quiet, like the folder beside it. `by`: 'hash' a file, 'id' a note or a document, 'video', 'bf' a row of the big folder that is open */
const eyeBtn = (by, key) => '<button class="dmv eye" aria-label="Where it lives" title="Where it lives" onclick="event.stopPropagation();homesSheet({' + by + ':' + (typeof key === 'number' ? key : '\'' + esc(key) + '\'') + '})">' + ic('eye') + '</button>';
const homesNode = (x) => (x.uri && ENGINE.nodes().find((y) => y.uri === x.uri)) || x.node || null;
/** which one it is, when its title alone does not say: the server's own address */
const homesAddress = (x) => { const n = x.uri && homesNode(x); return n ? n.name : ''; };
function homesName(x) { const n = homesNode(x); return x.kind === 'here' ? 'This device' : n ? nodeTitle(n) : x.name || 'Another device'; }
const homesIcon = (x) => ic(x.kind === 'here' || x.kind === 'device' ? 'broadcast' : 'cloud');

async function homesFind(what) {
  if (what.video) {
    const m = videos().find((x) => x.id === what.video); if (!m) return null; const mine = m.server === myServer(), how = mine ? await EODB_MEDIA.keptHow(m.id) : null;
    const look = async () => { const f = await EODB_MEDIA.fileFor(m.id); if (!f) return null; const b = new Uint8Array(await f.slice(0, 65536).arrayBuffer()); return { in: how === 'folder' ? 'your own folder, where it was' : 'this browser’s database', at: how === 'folder' ? f.name : 'foldbase-media › files › ' + m.id, bytes: b, plain: b, size: f.size }; };
    const locked = async () => { const x = await EODB_MEDIA.look(m.id); return x && { in: 'this browser’s database', ...x, at: 'foldbase-media › files › ' + x.at }; };
    return { name: m.title || 'Video', list: [{ kind: mine ? 'here' : 'device', name: serverName(m.server), why: how === 'vault' ? 'In the locked store on this computer.' : mine ? '' : undefined, see: !mine || how === 'vault' ? null : how === 'locked' ? locked : look }] };
  }
  if (what.bf !== undefined) { const row = BF.rows[what.bf], at = bfAt(); return row && { name: row.name, list: bfs().homes(at.id, row).map((p) => ({ kind: 'large', name: p.label, see: p.look && (async () => { const x = await p.look(); return x && { in: p.label, ...x }; }) })) }; }
  const f = what.hash && D.files.find((x) => x.hash === what.hash), d = what.id && DOC(what.id), a = what.hash && !f && audioItems().find((x) => x.hash === what.hash);
  return { name: f ? shownName(f.name) : d ? d.title || 'Note' : a ? a.title || 'Recording' : 'File', list: await ENGINE.homes(what) };
}
async function homesSheet(what) {
  const mine = HOMES = { what, name: '', list: null, at: -1, seen: null, rows: 12, side: 'there' };
  let x = null, bad = ''; try { x = await homesFind(what); } catch (e) { bad = e && e.message || String(e); } if (HOMES !== mine) return;
  Object.assign(mine, { name: x ? x.name : 'File', list: x ? x.list : [], bad });
  bottomSheet(mine.name, '<div id="homes"></div>'); homesPaint();
  await Promise.all(mine.list.map(async (h) => { if (!h.there) return; try { h.has = await h.there(); } catch (e) { h.has = null; } if (HOMES === mine) homesPaint(); }));
}
const homesNum = (n) => Number(n).toLocaleString();
function homesPaint() {
  const el = document.getElementById('homes'), H = HOMES; if (!el || !H || !H.list) return;
  const live = H.list.filter((h) => h.has !== false).length;
  el.innerHTML = (H.bad ? '<p class="note">' + esc(H.bad) + '</p>' : '<p class="note">' + (live ? 'Lives in ' + live + (live === 1 ? ' place' : ' places') : 'Not saved anywhere yet') + '</p>') + H.list.map((h, i) => {
    const open = H.at === i, sub = h.why || (h.has === false ? 'Not there yet' : h.has === null ? 'Not answering' : h.there && h.has === undefined ? 'Looking…' : !h.see ? (h.kind === 'device' ? 'Look from that device' : 'Connect it here to look') : h.history ? 'In its history' : ''), where = [homesAddress(h) === homesName(h) ? '' : homesAddress(h), sub].filter(Boolean).join(' · ');
    return '<div class="homerow"><div class="homeh"><span class="dic">' + homesIcon(h) + '</span><div class="homen">' + esc(homesName(h)) + (where ? '<small>' + esc(where) + '</small>' : '') + '</div>' + (h.see && h.has !== false ? '<button class="b" aria-expanded="' + open + '" aria-label="See it at ' + esc(homesName(h)) + '" onclick="homesSee(' + i + ')">' + ic(open ? 'caret-down' : 'eye') + ' ' + (open ? 'Hide' : 'See it there') + '</button>' : '') + '</div>' + (open ? homesSeen(H) : '') + '</div>';
  }).join('');
}
async function homesSee(i) {
  const H = HOMES; if (H.at === i) { H.at = -1; return homesPaint(); }
  Object.assign(H, { at: i, seen: null, rows: 12, side: 'there' }); homesPaint(); let s;
  try { const x = await H.list[i].see(); s = x ? { x, m: EODB_HOMES.measure(x) } : { said: 'It is not there.' }; } catch (e) { s = { said: 'It could not be read: ' + (e && e.message || e) }; }
  if (HOMES === H && H.at === i) { H.seen = s; homesPaint(); }
}
/** what was found at one place: how much of it can be read, where exactly, and the bytes */
function homesSeen(H) {
  const s = H.seen; if (!s) return '<p class="note" role="status">Reading it there…</p>'; if (s.said) return '<p class="note" role="status">' + esc(s.said) + '</p>';
  const { x, m } = s, el = document.getElementById('homes'), fit = ((el ? el.clientWidth : 320) - 24) / 6.7, wide = fit > 74 ? 16 : fit > 58 ? 12 : 8, both = !!x.plain && x.plain !== x.bytes, b = H.side === 'opened' && both ? x.plain : x.bytes;
  const say = m.standing === 'locked' ? ['lock-simple', 'Locked', 'None of it can be read there: 0 of ' + homesNum(m.of) + ' parts checked.'] : m.standing === 'open' ? ['warning', 'Not locked', homesNum(m.found) + ' of ' + homesNum(m.of) + ' parts checked can be read there.'] : ['eye', 'As it is there', x.plain ? 'Too short to check.' : 'This device has no copy to check it against.'];
  const rows = EODB_HOMES.dump(b, { rows: H.rows, wide }), tab = (k, w) => '<button type="button" aria-pressed="' + (H.side === k) + '" onclick="HOMES.side=\'' + k + '\';homesPaint()">' + w + '</button>';
  return '<div class="homes-seen"><p class="homes-say ' + m.standing + '" role="status">' + ic(say[0]) + ' <b>' + say[1] + '</b> ' + esc(say[2]) + '</p>'
    + '<dl class="homes-at"><dt>In</dt><dd>' + esc(x.in || homesAddress(H.list[H.at]) || homesName(H.list[H.at])) + '</dd><dt>Called</dt><dd class="mono">' + esc(x.at) + '</dd><dt>Size there</dt><dd>' + homesNum(x.size || x.bytes.length) + ' bytes' + (H.list[H.at].history ? ', one piece of the history' : '') + '</dd></dl>'
    + (both ? '<div class="vmodes">' + tab('there', 'As it is there') + tab('opened', 'Opened here') + '</div>' : '')
    + '<pre class="homes-hex" tabindex="0" aria-label="The bytes">' + rows.map((r) => '<i>' + r.at + '</i>  ' + r.hex + '  <b>' + esc(r.text) + '</b>').join('\n') + '</pre>'
    + '<div class="homes-acts">' + (b.length > H.rows * wide && H.rows < 300 ? '<button class="b" onclick="HOMES.rows+=96;homesPaint()">Show more</button>' : '') + '<button class="b" onclick="homesSave()">' + ic('download-simple') + ' Save these bytes</button></div></div>';
}
function homesSave() {
  const x = HOMES.seen.x, b = HOMES.side === 'opened' && x.plain ? x.plain : x.bytes, url = URL.createObjectURL(new Blob([b], { type: 'application/octet-stream' })), a = document.createElement('a');
  a.href = url; a.download = x.at.split(/[\/ ›]+/).slice(-2).join('-') + '.bin'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);   // regex-ok: a path's parts
}
