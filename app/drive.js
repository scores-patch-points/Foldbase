// drive.js: folders inside each part of Drive (Notes, Videos, Audio, Files, Documents, Spreadsheets), and bringing a file in from a web address.
// A folder is an entry; where an item sits is an entry about it (the item itself is never changed), so moving something is one small write and
// can be undone. Items in a folder that is deleted come back to the top of their section.
'use strict';

const DSEC = { notes: 'Notes', videos: 'Videos', audio: 'Audio', files: 'Files', docs: 'Documents', sheets: 'Spreadsheets' };
const DRV = (() => {
  let at = -1, v = null;
  return () => {
    if (at === LOG.length && v) return v;
    const gone = new Set(), name = new Map(), folders = [];
    for (const e of LOG) if (e.op === 'retract') gone.add(e.body.of);
    for (const e of LOG) { if (e.op === 'folder=' && e.body.id) name.set(e.body.id, String(e.body.name || '').slice(0, 80)); }
    for (const e of LOG) if (e.op === 'folder+' && DSEC[e.body.sec] && !gone.has(e.id)) folders.push({ id: e.body.id, sec: e.body.sec, name: name.get(e.body.id) || String(e.body.name || 'Folder').slice(0, 80), parent: e.body.parent || '', eid: e.id });
    const ids = new Set(folders.map((f) => f.id)), place = new Map();
    for (const e of LOG) if (e.op === 'in=' && e.body.ref) place.set(e.body.sec + '|' + e.body.ref, e.body.folder && ids.has(e.body.folder) ? e.body.folder : '');
    at = LOG.length; return (v = { folders, ids, place });
  };
})();
const kidsOf = (sec, parent) => DRV().folders.filter((f) => f.sec === sec && f.parent === (parent || '')).sort((a, b) => a.name.localeCompare(b.name));
/** the folder this part of Drive is showing now ('' is the top) */
function folderOf(sec) { const f = (U.fold || {})[sec]; return f && DRV().ids.has(f) ? f : ''; }
const inHere = (sec, ref) => (DRV().place.get(sec + '|' + ref) || '') === folderOf(sec);
const pathOf = (sec, id) => { const out = []; let f = DRV().folders.find((x) => x.id === id); while (f && out.length < 12) { out.unshift(f); f = DRV().folders.find((x) => x.id === f.parent); } return out; };
const goFolder = (sec, id) => { (U.fold ||= {})[sec] = id || ''; render(); };

/** the bar at the top of each part of Drive: where you are, the folders here, and the icons (a new folder, and whatever else this part adds) */
function driveBar(sec, extra = '') {
  const cur = folderOf(sec), trail = pathOf(sec, cur), kids = kidsOf(sec, cur);
  let h = '<div class="dbar"><nav class="dpath" aria-label="Folders">' + (cur ? '<button onclick="goFolder(\'' + sec + '\',\'\')">' + esc(DSEC[sec]) + '</button>' + trail.map((f, i) => '<i>' + ic('caret-right') + '</i>' + (i === trail.length - 1 ? '<b>' + esc(f.name) + '</b>' : '<button onclick="goFolder(\'' + sec + '\',\'' + f.id + '\')">' + esc(f.name) + '</button>')).join('') : '<b>' + esc(DSEC[sec]) + '</b>') + '</nav>' +
    '<span class="itools">' + extra + (ENGINE.mirror ? '' : '<button class="ibtn" title="New folder" aria-label="New folder" onclick="newFolder(\'' + sec + '\')">' + ic('folder-plus') + '</button>') + '</span></div>';
  if (kids.length) h += '<div class="fgrid">' + kids.map((f) => '<div class="ftile"><button class="fgo" onclick="goFolder(\'' + sec + '\',\'' + f.id + '\')">' + ic('folder') + '<span>' + esc(f.name) + '</span></button>' + (ENGINE.mirror ? '' : '<button class="fmore" aria-label="Rename or delete ' + esc(f.name) + '" onclick="folderMenu(\'' + f.id + '\')">' + ic('dots') + '</button>') + '</div>').join('') + '</div>';
  return h;
}
const moveBtn = (sec, ref) => (ENGINE.mirror ? '' : '<button class="dmv" aria-label="Move to a folder" title="Move to a folder" onclick="event.stopPropagation();moveSheet(\'' + sec + '\',\'' + esc(ref) + '\')">' + ic('folder') + '</button>');

function newFolder(sec) {
  bottomSheet('New folder', '<input id="fname" class="txt" placeholder="Folder name" aria-label="Folder name" onkeydown="if(event.key===\'Enter\')saveFolder(\'' + sec + '\')"><button class="b p wide" style="margin-top:8px" onclick="saveFolder(\'' + sec + '\')">Make folder</button>');
  focusId('fname');
}
async function saveFolder(sec) {
  const name = document.getElementById('fname').value.trim().slice(0, 80); if (!name) return;
  const id = uid('fo') + Date.now().toString(36); await appendQ('folder+', { id, sec, name, parent: folderOf(sec) || null }); D = fold(); closeM(); render();
}
function folderMenu(id) {
  const f = DRV().folders.find((x) => x.id === id); if (!f || ENGINE.mirror) return;
  bottomSheet('Folder', '<input id="fren" class="txt" aria-label="Folder name" value="' + esc(f.name) + '" onkeydown="if(event.key===\'Enter\')renameFolder(\'' + id + '\')"><button class="b p wide" style="margin-top:8px" onclick="renameFolder(\'' + id + '\')">Rename</button><button class="srow danger" onclick="deleteFolder(\'' + id + '\')">' + ic('trash') + '<span>Delete folder<small>What is inside goes back to the top of ' + esc(DSEC[f.sec]) + '</small></span></button>');
}
async function renameFolder(id) { const n = document.getElementById('fren').value.trim().slice(0, 80); closeM(); if (n) await act('folder=', { id, name: n }); }
async function deleteFolder(id) {
  const f = DRV().folders.find((x) => x.id === id); if (!f) return; closeM();
  const all = [id], walk = (p) => { for (const k of DRV().folders.filter((x) => x.parent === p)) { all.push(k.id); walk(k.id); } }; walk(id);
  if (all.includes((U.fold || {})[f.sec])) U.fold[f.sec] = f.parent || '';
  for (const x of all) await appendQ('retract', { of: DRV().folders.find((y) => y.id === x).eid }); D = fold(); render();
}
/** put an item in a folder of its own part of Drive (the top, or any folder, however deep) */
function moveSheet(sec, ref) {
  const here = DRV().place.get(sec + '|' + ref) || '', row = (f, depth) => '<button class="srow' + (f.id === here ? ' on' : '') + '" style="padding-left:' + (14 + depth * 18) + 'px" onclick="moveTo(\'' + sec + '\',\'' + esc(ref) + '\',\'' + f.id + '\')">' + ic('folder') + '<span>' + esc(f.name) + '</span>' + (f.id === here ? ic('check') : '') + '</button>' + kidsOf(sec, f.id).map((k) => row(k, depth + 1)).join('');
  bottomSheet('Move to', '<button class="srow' + (!here ? ' on' : '') + '" onclick="moveTo(\'' + sec + '\',\'' + esc(ref) + '\',\'\')">' + ic('hard-drives') + '<span>' + esc(DSEC[sec]) + '</span>' + (!here ? ic('check') : '') + '</button>' + kidsOf(sec, '').map((k) => row(k, 1)).join('') + '<button class="srow" onclick="closeM();newFolder(\'' + sec + '\')">' + ic('folder-plus') + '<span>New folder…</span></button>');
}
async function moveTo(sec, ref, folder) { closeM(); await act('in=', { ref, sec, folder: folder || null }); }
/** a new item made while a folder is open lands in that folder */
window.dropIn = (op, body) => {
  const sec = op === 'doc+' ? ({ note: 'notes', doc: 'docs', sheet: 'sheets' })[body.kind] : op === 'file+' ? 'files' : op === 'media+' ? 'videos' : '', ref = op === 'file+' ? body.hash : body.id;
  if (!sec || !ref || U.sel !== sec || !folderOf(sec) || (op === 'file+' && body.url)) return;
  ENGINE.append('in=', { ref, sec, folder: folderOf(sec) });
};

/* ---- a file from a web address: this page tries first (it works for sites that allow it); otherwise a helper device fetches it ---- */
function linkSheet() {
  bottomSheet('Add from a link', '<input id="lurl" class="txt" type="url" inputmode="url" autocapitalize="off" placeholder="https://…" aria-label="Web address" onkeydown="if(event.key===\'Enter\')addByLink()"><div id="lmsg" class="note"></div><button class="b p wide" id="lgo" style="margin-top:8px" onclick="addByLink()">' + ic('link') + ' Add</button>');
  focusId('lurl');
}
const LINK_MAX = 20 * 1024 * 1024;   // typed gap: the biggest file brought in from a link
async function addByLink() {
  const say = (t, bad) => { const e = document.getElementById('lmsg'); if (e) { e.textContent = t; e.style.color = bad ? 'var(--bad)' : 'var(--mut)'; } };
  let url; try { url = new URL(document.getElementById('lurl').value.trim()); } catch (e) { return say('That is not a web address.', true); }
  if (!['http:', 'https:'].includes(url.protocol)) return say('Only web addresses (http or https).', true);
  if (guard('private')) return say('Fetching from the web is off while "Use no outside services" is on.', true);
  const go = document.getElementById('lgo'); go.disabled = true; say('Fetching…');
  try {
    const r = await fetch(url.href, { signal: AbortSignal.timeout(30000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw Object.assign(new Error('The site answered ' + r.status + '.'), { site: true });
    if (Number(r.headers.get('content-length')) > LINK_MAX) throw Object.assign(new Error('That file is larger than ' + LINK_MAX / 1048576 + ' MB.'), { site: true });
    const bytes = new Uint8Array(await r.arrayBuffer()); if (bytes.length > LINK_MAX) throw Object.assign(new Error('That file is larger than ' + LINK_MAX / 1048576 + ' MB.'), { site: true });
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    let name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '').replace(/[\\/\r\n]/g, '_').slice(0, 160) || url.hostname; if (type === 'text/html' && !/\.html?$/i.test(name)) name += '.html';   // regex-ok: a file extension
    const hash = await sha(bytes); closeM();
    if (D.files.some((x) => x.hash === hash)) { U.drop = 'That file is already here.'; return render(); }
    BLOBS.set(hash, { bytes, type }); const fe = await appendQ('file+', { ws: U.ws, hash, name, size: bytes.length, type, at: 'Today', url: url.href });
    if (folderOf('files')) await appendQ('in=', { ref: hash, sec: 'files', folder: folderOf('files') });
    try { await ingest({ ws: U.ws, hash, name, type, eid: fe.id }); } catch (e) { console.warn(e); }
    D = fold(); U.drop = 'Added ' + name + '.'; render();
  } catch (e) {
    go.disabled = false; if (e.site) return say(e.message, true);
    // most sites do not let a page read them: a helper device can
    const h = PIM().helpers.length;
    if (!h || ENGINE.mirror) return say('This site does not let the browser read it. A helper device can fetch it for you: connect one from Mail → Accounts.', true);
    await appendQ('url-in+', { id: uid('u') + Date.now().toString(36), url: url.href, ws: U.ws, folder: folderOf('files') || null }); D = fold(); closeM(); snack('Asked your helper to fetch it. It will appear in Files in a minute.');
  }
}
