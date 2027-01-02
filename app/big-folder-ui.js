// big-folder-ui.js: what a person sees of big folders (big-folder.mjs). Everybody in the Foldbase sees one row: its name, how much is in it, whose storage it is and whether this device can reach it. Its list is fetched
// when somebody opens it. Who has the storage connected also sees what it takes to look after it: where it lives, how full that is, how many copies, what is waiting. Nobody is asked about one before a limit is passed.
// A classic script like big-ui.js, and it uses its questions (askBig, bigHome, bigBtn). The page of one is an ordinary place in Files: U.view is `bf:<id>:<directory>`, so Back works.

const BF = { at: '', rows: [], next: null, met: {}, busy: false, error: '', care: null, said: '' };
const bfs = () => (ENGINE && ENGINE.bigFolders) || null;
const bfHas = () => !!bfs() && bfs().all().some((f) => f.here);
const bfKey = () => 'eodb-bigfolder:' + ENGINE.name;
const bfNum = (n) => Number(n).toLocaleString();
const bfGo = (id, dir) => { U.sel = 'files'; U.view = 'bf:' + id + ':' + (dir || ''); render(); };
/** whose storage it is, from who wrote the entry */
function bfWhose(f) {
  const id = String(f.by || '').replace('guest.', '').split('.')[0]; if (id && String(ENGINE.devicePub || '').startsWith(id)) return 'yours';
  const d = (ENGINE.devices() || []).find((x) => x && String(x.pub || '').startsWith(id)), n = d && (personName(d) || d.device); return n ? n + '\u2019s' : 'somebody else\u2019s';
}
const bfLine = (f) => bfNum(f.files) + (f.files === 1 ? ' file' : ' files') + ' · ' + EODB_BIG.amount(f.size) + ' · ' + (bfWhose(f) === 'yours' ? 'your storage' : bfWhose(f) + ' storage') + ': ' + f.places.join(', ') + (f.here ? '' : ' · not reachable from this device');
/** the rows of them in Files */
function bfRows() {
  if (!bfs() || folderOf('files')) return ''; const all = bfs().all(); if (!all.length) return '';
  return '<div class="dlist u-mb10">' + all.map((f) => '<div class="drow" data-bf="' + f.id + '" onclick="bfGo(\'' + f.id + '\')"><span class="dic">' + ic('hard-drives') + '</span><div class="dnm">' + esc(f.name) + '<small class="dsub">' + esc(bfLine(f)) + '</small></div></div>').join('') + '</div>';
}

/** what the page of a big folder is drawn from, in short: drawn again only when that changed (viewing.js keeps a page that did not) */
const bfStamp = () => (bfAt() ? [BF.at, BF.rows.length, BF.next, BF.busy, BF.error, BF.said, JSON.stringify(BF.met), BF.care ? BF.care.line + JSON.stringify(BF.care.places) : '', JSON.stringify(bfs() && bfs().info(bfAt().id))].join('|') : '');

// ---- one opened ----------------------------------------------------------------------------------------------------------------
const bfAt = () => { const v = String(U.view || ''); if (!v.startsWith('bf:')) return null; const i = v.indexOf(':', 3); return { id: v.slice(3, i), dir: v.slice(i + 1), key: v }; };
async function bfLoad(more) {
  const at = bfAt(); if (!at || (BF.busy && BF.at === at.key)) return; BF.busy = true; BF.at = at.key; const from = more ? BF.next : null; if (!more) { BF.rows = []; BF.next = null; BF.met = {}; } BF.error = '';
  try { const r = await bfs().list(at.id, at.dir, { from }); if (BF.at !== at.key) return; BF.rows = BF.rows.concat(r.rows); BF.next = r.next; BF.met = { lost: r.lost, about: r.about, mended: r.mended, none: r.none }; }
  catch (e) { if (BF.at === at.key) BF.error = e && e.message || String(e); }
  if (BF.at !== at.key) return; BF.busy = false; render();
  const f = bfs().info(at.id); if (!more && f && f.here) try { const c = await bfs().upkeep(at.id); if (BF.at === at.key) { BF.care = { id: at.id, ...c }; render(); } } catch (e) { /* the list says what is wrong */ }
}
function bfMet() {
  const m = BF.met; if (m.none) return 'The list of this folder cannot be found where it lives. If the storage was moved or emptied, put it back. Without the list its files cannot be named.';
  return (m.lost ? (m.about ? 'Up to ' : '') + bfNum(m.lost) + ' files cannot be named any more: that part of the list is damaged. ' : '') + (m.mended && !m.lost ? 'Part of the list was damaged and was read from the record of changes instead. Nothing is missing from it.' : '');
}
function bfView() {
  bfWatch(); const at = bfAt(), f = bfs() && bfs().info(at.id), up = at.dir ? 'bfGo(\'' + at.id + '\',' + esc(JSON.stringify(at.dir.split('/').slice(0, -1).join('/'))) + ')' : 'bfClose()';
  if (!f) return '<div class="vfile"><div class="vhead"><button class="b g back" onclick="bfClose()" aria-label="Back">&#8249;</button><span class="nm">Big folder</span></div><div class="u-p16"><p class="note">This folder is not here any more.</p></div></div>';
  if (BF.at !== at.key) setTimeout(() => bfLoad(), 0);
  const h = "'" + at.id + "'", here = BF.at === at.key, can = f.here && !ENGINE.mirror, met = here ? bfMet() : '';
  let body = '<p class="note">' + esc(bfLine(f)) + '</p>';
  if (!f.here) body += '<p class="note">Its files stay where they live. To open them on this device, connect that storage here.</p>' + (ENGINE.mirror ? '' : bfReach(at.id));
  else {
    if (can) body += '<p>' + bigBtn('bfAddFiles(' + h + ')', 'upload-simple', 'Add files') + (typeof showDirectoryPicker === 'function' ? bigBtn('bfAddFolder(' + h + ')', 'folder', 'Add a folder') : '') + '<input id="bffind" class="txt" style="width:auto" aria-label="Find in this folder" placeholder="Find in this folder" onkeydown="if(event.key===\'Enter\')bfFind(' + h + ',this.value)"></p><div data-bfjobs="' + at.id + '">' + bfJobs(at.id) + '</div>';
    if (met) body += '<div class="alert" role="status">' + ic('warning') + ' ' + esc(met) + '</div>';
    body += here && BF.error ? '<p class="note">' + esc(BF.error) + '</p><p>' + bigBtn('bfAgain()', 'arrows-clockwise', 'Try again') + '</p>'
      : '<div class="dlist">' + (here ? BF.rows : []).map((x, i) => (x.dir ? '<div class="drow" onclick="bfGo(' + h + ',' + esc(JSON.stringify(x.dir)) + ')"><span class="dic">' + ic('folder') + '</span><div class="dnm">' + esc(x.name) + '</div></div>'
        : '<div class="drow" onclick="bfOpen(' + h + ',' + i + ')"><span class="dic">' + ic('file-text') + '</span><div class="dnm">' + esc(x.name) + (x.twin ? '<small class="dsub">Two devices added a file of this name: both are kept</small>' : '') + '</div><div class="dmeta">' + fmtSize(x.size) + '</div>' + eyeBtn('bf', i) + '</div>')).join('') + '</div>'
      + (BF.busy || !here ? '<p class="note" role="status">Getting the list…</p>' : BF.next ? '<p>' + bigBtn('bfLoad(true)', 'caret-down', 'Show more') + '</p>' : BF.rows.length ? '' : '<p class="note">Nothing here.</p>');
    if (can && !at.dir) body += bfCare(f);
  }
  return '<div class="vfile"><div class="vhead"><button class="b g back" onclick="' + up + '" aria-label="Back">&#8249;</button><span class="nm">' + esc(f.name) + (at.dir ? ' › ' + esc(at.dir.split('/').join(' › ')) : '') + '</span></div><div class="u-p16">' + body + '</div></div>';
}
function bfClose() { U.view = null; BF.at = ''; BF.rows = []; BF.care = null; bfs().forget(); render(); }
const bfAgain = () => { BF.at = ''; render(); };
const bfReach = (id) => { const kinds = new Set(bfs().kinds(id)); return '<p>' + bigWays().filter(([k]) => kinds.has(k)).map(([k, n]) => bigBtn("bfConnect('" + k + "')", 'link', 'Connect: ' + n)).join('') + '</p>'; };
async function bfConnect(kind) { if (await bigConnect(kind)) { BF.at = ''; render(); } }
/** what only the person who looks after it sees */
function bfCare(f) {
  const c = BF.care && BF.care.id === f.id ? BF.care : null, h = "'" + f.id + "'";
  return '<div class="gt">LOOKING AFTER IT</div><div class="card"><div class="note">' + (c ? esc(c.line) : 'Looking…') + '</div>' + (c ? c.places.map((p) => '<div class="note u-mt6">' + esc(p.label[0].toUpperCase() + p.label.slice(1)) + ': ' + (p.reachable ? (p.free === null ? 'room left not known' : EODB_BIG.amount(p.free) + ' free') + (p.behind ? ', not up to date' : '') : 'not answering') + '</div>').join('') : '') +
    '<div class="u-mt10">' + (c && c.action ? bigBtn('bfSecond(' + h + ')', 'plus', 'Add a second copy', true) : '') + (c && c.places.some((p) => p.behind) ? bigBtn('bfCatchUp(' + h + ')', 'arrows-clockwise', 'Bring it up to date') : '') + bigBtn('bfCheck(' + h + ')', 'check', 'Check every file is there') + bigBtn('bfErase(' + h + ')', 'trash', 'Delete this folder') + '</div><p class="note" data-bfsaid role="status">' + esc(BF.said) + '</p></div>';
}
function bfJobs(id) {
  return bfs().jobs().filter((j) => j.id === id).map((j) => '<div class="note">' + (j.kind === 'copy' ? 'Copying to ' + esc(j.label) + ': ' + EODB_BIG.amount(j.bytes) + ' so far' : j.kind === 'remove' ? 'Deleting: ' + bfNum(j.files) + ' so far' : 'Adding: ' + bfNum(j.files) + ' files, ' + EODB_BIG.amount(j.bytes) + ' so far. Keep this page open') + '.' + (j.why ? ' ' + esc(j.why) : '') + ' ' +
    (j.metered ? bigBtn('ENGINE.big.carryOn({anyConnection:true}).then(()=>ENGINE.bigFolders.carryOn())', 'arrow-right', 'Use this connection anyway') : j.held ? bigBtn('ENGINE.bigFolders.carryOn()', 'arrow-right', 'Continue', true) : '') + bigBtn("ENGINE.bigFolders.stop('" + j.key + "')", 'x', 'Stop') + '</div>').join('');
}
let bfPainted = 0; const bfWatched = new WeakSet();
const bfWatch = () => { if (bfs() && !bfWatched.has(bfs())) { bfWatched.add(bfs()); bfs().onChange(bfPaint); } };
function bfPaint() { if (bfPainted) return; bfPainted = setTimeout(() => { bfPainted = 0; if (bfs()) for (const el of document.querySelectorAll('[data-bfjobs]')) { const w = bfJobs(el.dataset.bfjobs); if (el.dataset.was !== w) { el.dataset.was = w; el.innerHTML = w; } } }, 1000); }
const bfSay = (t) => { BF.said = t; for (const el of document.querySelectorAll('[data-bfsaid]')) el.textContent = t; };
async function bfTry(work, after) { bfSay(''); try { const v = await work(); if (after) after(v); } catch (e) { if (!e || e.name !== 'AbortError') bfSay('That did not work: ' + (e && (e.say || e.message) || e)); } refreshLog(); D = fold(); BF.at = ''; render(); }

/** put files in: a stream or a list of { path, file | open() }. The page has to stay open meanwhile */
async function bfPut(id, source) {
  const token = {}; BIG_LEFT.add(token);
  await bfTry(() => bfs().add(id, source), (r) => bfSay(bfNum(r.files) + ' files are in it.' + (r.skippedCount ? ' ' + bfNum(r.skippedCount) + ' could not be read and were left out: ' + r.skipped.slice(0, 5).join(', ') + (r.skippedCount > 5 ? '…' : '') + '.' : '')));
  BIG_LEFT.delete(token);
}
const bfOrder = (l) => l.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
function bfAddFiles(id) { const at = bfAt(), i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => bfPut(id, bfOrder([...i.files].map((file) => ({ path: (at && at.dir ? at.dir + '/' : '') + file.name, file })))); i.click(); }
async function bfAddFolder(id) { const at = bfAt(); let h; try { h = await showDirectoryPicker({ mode: 'read' }); } catch (e) { return; } bfPut(id, EODB_BIG.walkFolder(h, (at && at.dir ? at.dir + '/' : '') + h.name + '/')); }
async function bfFind(id, text) { if (!text.trim()) return; BF.busy = true; BF.rows = []; BF.next = null; render(); try { const r = await bfs().find(id, text.trim()); BF.rows = r.rows; if (r.more) BF.said = 'More were found than fit here: use more of the name.'; } catch (e) { BF.error = e.message; } BF.busy = false; render(); }
async function bfSecond(id) { const f = bfs().info(id), to = await askBig(f.name + ', ' + EODB_BIG.amount(f.size), { title: 'Where should the second copy live?', foot: '', not: bfs().placeIds(id) }); if (to) bfTry(() => bfs().copyTo(id, to)); }
const bfCatchUp = (id) => bfTry(async () => { for (const p of bfs().placeIds(id)) await bfs().copyTo(id, p); });
function bfCheck(id) { bfSay('Looking at every file…'); return bfTry(() => bfs().check(id), (r) => bfSay((r.missing ? bfNum(r.missing) + ' of ' + bfNum(r.files) + ' files have a part missing: ' + r.names.slice(0, 5).join(', ') + (r.missing > 5 ? '…' : '') + '.' : bfNum(r.files) + ' files' + (r.sure ? ', and every part of them is there.' : '. That storage cannot list what it holds, so this is not certain.')) + (r.lost ? ' ' + (r.about ? 'Up to ' : '') + bfNum(r.lost) + ' files cannot be named any more.' : '') + (r.unnamed ? ' ' + bfNum(r.unnamed) + ' parts are there that belong to no file in the list.' : ''))); }
async function bfErase(id) { const f = bfs().info(id); if (!confirm('Delete \u201c' + f.name + '\u201d and its ' + bfNum(f.files) + ' files for good, for everybody, wherever they are kept? This cannot be undone.')) return; const r = await bfs().erase(id).catch((e) => { alert(e && e.message || e); return null; }); if (!r) return; const left = r.filter((x) => x.state !== 'removed').map((x) => x.name); refreshLog(); D = fold(); bfClose(); if (left.length) alert('What is in ' + left.join(', ') + ' could not be removed from here. It is locked, and it can be deleted there by hand.'); }

/** one file of it, over the list: shown where that is simple, and saved to a file of the person's own */
let BFONE = null;
async function bfOpen(id, i) {
  const row = BF.rows[i]; if (!row) return; BFONE = { id, row }; const kind = String(row.type || '').split('/')[0], media = (kind === 'video' || kind === 'audio') && navigator.serviceWorker && navigator.serviceWorker.controller, pic = /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(row.type) && row.size <= bfs().limits.viewWhole;   // regex-ok: picture types a browser draws, never one that can carry a script
  let name = ''; if (media) { name = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id + '|' + row.shelf + '|' + row.s)))].map((b) => b.toString(16).padStart(2, '0')).join(''); STREAMS.set(name, bfs().open(id, row)); }
  bottomSheet(row.name, (media ? '<' + kind + ' controls playsinline src="/media/00000000/' + name + '" style="width:100%;max-height:60vh"></' + kind + '>' : pic ? '<img id="bfpic" alt="' + esc(row.name) + '" style="max-width:100%;max-height:60vh">' : '') +
    '<p class="note">' + EODB_BIG.amount(row.size) + (row.mtime ? ' · changed ' + esc(new Date(row.mtime).toLocaleDateString()) : '') + '</p><p>' + bigBtn('bfSave()', 'download-simple', 'Save a copy to a file') + (ENGINE.mirror ? '' : bigBtn('bfDelete()', 'trash', 'Delete')) + '</p><p class="note" data-bigmsg></p>');
  if (pic) try { const f = await bfs().open(id, row), url = URL.createObjectURL(new Blob([await f.read(0, f.size)], { type: row.type })), el = document.getElementById('bfpic'); if (el && BFONE.row === row) { el.onload = () => URL.revokeObjectURL(url); el.src = url; } else URL.revokeObjectURL(url); } catch (e) { bigSay(e.message); }
}
const bfSave = () => bigSaveAs(BFONE.row.path.split('/').at(-1), BFONE.row.size, bfs().limits.piece, () => bfs().open(BFONE.id, BFONE.row));
async function bfDelete() { const { id, row } = BFONE; if (!confirm('Delete \u201c' + row.path + '\u201d for good, for everybody?')) return; closeM(); await bfTry(() => bfs().remove(id, [row])); }

// ---- the offer, once ----------------------------------------------------------------------------------------------------------
/** many files at once: kept together, or one by one? The answer is remembered here. -> 'together' | 'loose' | null (not now) */
function bfAsk(n, size) {
  const had = localStorage.getItem(bfKey()); if (had === 'together' || had === 'loose') return Promise.resolve(had);
  return new Promise((res) => {
    const o = document.createElement('div'), title = 'That is ' + bfNum(n) + ' files. Keep them together?'; o.className = 'whover';
    o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><h2>' + esc(title) + '</h2><p class="note">' + esc(EODB_BIG.amount(size)) + ' in all. Kept together, they live in storage of yours as one big folder, and other devices fetch only what somebody opens. One by one, every device in this Foldbase keeps track of every file, and gets slower.</p>' +
      '<button class="b p wide" data-a="together">Keep them together</button><button class="b wide u-mt6" data-a="loose">Add them one by one</button><p class="note">You will not be asked again.</p><div class="whbtns"><button class="b" data-no>Not now</button></div></div>';
    const done = (v) => { o.remove(); if (v) localStorage.setItem(bfKey(), v); res(v); };
    o.onclick = (e) => { if (e.target === o || e.target.closest('[data-no]')) return done(null); const b = e.target.closest('[data-a]'); if (b) done(b.dataset.a); };
    document.body.appendChild(o); const first = o.querySelector('[data-a]'); if (first) first.focus();
  });
}
/** before anything else is asked about what is being added: gives back the files that go on their own (none, when they went into a big folder or the person stopped) */
async function bfOffer(list, keepTree) {
  if (!bfs() || ENGINE.mirror || !bfs().offer(list.length, D.files.length)) return list;
  const size = list.reduce((n, f) => n + f.size, 0), answer = await bfAsk(list.length, size); if (answer === 'loose') return list; if (!answer) return [];
  if (UNSAVED && !await keepNow()) return [];
  const to = await bigHome(bfNum(list.length) + ' files, ' + EODB_BIG.amount(size) + ' together'); if (!to) { U.drop = 'Not added: they need somewhere to live.'; render(); return []; }
  const paths = list.map((f) => (keepTree && f.webkitRelativePath) || f.name), top = paths[0].split('/')[0], one = paths.every((p) => p.startsWith(top + '/')), name = one ? top : 'Files of ' + new Date().toLocaleDateString();
  const id = await bfs().create({ name, ws: U.ws, at: to }); refreshLog(); D = fold(); closeM(); bfGo(id);
  bfPut(id, bfOrder(list.map((file, i) => ({ path: one ? paths[i].slice(top.length + 1) : paths[i], file })))); return [];
}
/** in Settings, for who has answered */
const bfSetting = () => { const v = localStorage.getItem(bfKey()); return v ? '<div class="whline"><span class="note">Many files at once are ' + (v === 'together' ? 'kept together in a big folder' : 'added one by one') + '.</span><button class="b" onclick="localStorage.removeItem(bfKey());render()">Ask me again</button></div>' : ''; };
