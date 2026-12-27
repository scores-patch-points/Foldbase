// drive.js: folders inside each part of Drive (Notes, Videos, Audio, Files, Documents, Spreadsheets), and bringing a file in from a web address.
// A folder is an entry; where an item sits is an entry about it (the item itself is never changed), so moving something is one small write and
// can be undone. Items in a folder that is deleted come back to the top of their section.
'use strict';

const DSEC = { home: 'Home', notes: 'Notes', videos: 'Videos', audio: 'Audio', files: 'Files', docs: 'Documents', sheets: 'Spreadsheets' };
const DRV = (() => {
  let at = -1, v = null;
  return () => {
    if (at === LOG.length && v) return v;
    const gone = new Set(), name = new Map(), folders = [];
    for (const e of LOG) if (e.op === 'retract') gone.add(e.body.of);
    for (const e of LOG) { if (e.op === 'folder=' && e.body.id) name.set(e.body.id, String(e.body.name || '').slice(0, 80)); }
    for (const e of LOG) if (e.op === 'folder+' && DSEC[e.body.sec] && !gone.has(e.id)) folders.push({ id: e.body.id, sec: e.body.sec, name: name.get(e.body.id) || String(e.body.name || 'Folder').slice(0, 80), parent: e.body.parent || '', projectId: e.body.projectId || '', eid: e.id });
    const ids = new Set(folders.map((f) => f.id)), place = new Map();
    for (const e of LOG) if (e.op === 'in=' && e.body.ref && !gone.has(e.id)) place.set(e.body.sec + '|' + e.body.ref, e.body.folder && (e.body.sec === 'proj' || String(e.body.sec).startsWith('ent:') || ids.has(e.body.folder)) ? e.body.folder : '');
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
function driveBar(sec, extra = '', noFolderButton = false) {
  const cur = folderOf(sec), trail = pathOf(sec, cur), kids = kidsOf(sec, cur);
  // the path is only shown once there is one to show (inside an actual folder): at the top of a section its name is already the page's own <h1>, so a plain, unclickable repeat of it here said nothing
  let h = '<div class="dbar">' + (cur ? '<button class="tool tback" aria-label="Back" title="Back" onclick="goFolder(\'' + sec + '\',\'' + (trail.length > 1 ? trail[trail.length - 2].id : '') + '\')">' + ic('arrow-left') + '</button>' : '') + '<nav class="dpath" aria-label="Folders">' + (cur ? '<button onclick="goFolder(\'' + sec + '\',\'\')">' + esc(DSEC[sec]) + '</button>' + trail.map((f, i) => '<i>' + ic('caret-right') + '</i>' + (i === trail.length - 1 ? '<b>' + esc(f.name) + '</b>' : '<button onclick="goFolder(\'' + sec + '\',\'' + f.id + '\')">' + esc(f.name) + '</button>')).join('') : '') + '</nav>' +
    '<span class="itools">' + viewToggle(sec) + extra + (sec === 'files' ? '<button class="ibtn" title="Earlier" aria-label="Earlier" onclick="folderPast(\'' + cur + '\')">' + ic('clock-counter-clockwise') + '</button>' : '') + (ENGINE.mirror || noFolderButton ? '' : '<button class="ibtn" title="New folder" aria-label="New folder" onclick="newFolder(\'' + sec + '\')">' + ic('folder-plus') + '</button>') + '</span></div>';
  if (kids.length) h += '<div class="fgrid">' + kids.map((f) => '<div class="ftile" data-menu="folder" data-key="' + f.id + '"><button class="fgo" onclick="goFolder(\'' + sec + '\',\'' + f.id + '\')">' + ic('folder') + '<span>' + esc(f.name) + '</span></button>' + (ENGINE.mirror ? '' : '<button class="fmore" aria-label="Rename or delete ' + esc(f.name) + '" onclick="folderMenu(\'' + f.id + '\')">' + ic('dots') + '</button>') + '</div>').join('') + '</div>';
  return h;
}
/** the project row of a folder's sheet */
const folderProjectRow = (id) => (typeof projectSheet === 'function' && D.projects.length ? '<button class="b wide u-mt8" onclick="closeM();projectSheet(\'f:' + id + '\')">' + ic('folder-open') + ' Move or copy to a project</button>' : '');
const moveBtn = (sec, ref) => (ENGINE.mirror ? '' : '<button class="dmv" aria-label="Move to a folder" title="Move to a folder" onclick="event.stopPropagation();moveSheet(\'' + sec + '\',\'' + esc(ref) + '\')">' + ic('folder') + '</button>');

function newFolder(sec) {
  bottomSheet('New folder', '<input id="fname" class="txt" placeholder="Folder name" aria-label="Folder name" onkeydown="if(event.key===\'Enter\')saveFolder(\'' + sec + '\')"><button class="b p wide u-mt8" onclick="saveFolder(\'' + sec + '\')">Make folder</button>');
  focusId('fname');
}
async function saveFolder(sec) {
  const name = document.getElementById('fname').value.trim().slice(0, 80); if (!name) return;
  const id = uid('fo') + Date.now().toString(36); await appendQ('folder+', { id, sec, name, parent: (U.sel === 'project' && sec === 'home' ? U.pfold : folderOf(sec)) || null }); D = fold(); closeM(); render();
}
function folderMenu(id) {
  const f = DRV().folders.find((x) => x.id === id); if (!f || ENGINE.mirror) return;
  bottomSheet('Folder', '<input id="fren" class="txt" aria-label="Folder name" value="' + esc(f.name) + '" onkeydown="if(event.key===\'Enter\')renameFolder(\'' + id + '\')"><button class="b p wide u-mt8" onclick="renameFolder(\'' + id + '\')">Rename</button>' + (f.sec === 'files' ? '<button class="srow" onclick="folderPast(\'' + id + '\')">' + ic('clock-counter-clockwise') + '<span>Earlier</span></button>' : '') + (f.sec === 'home' ? '<label class="srow">' + ic('image') + '<span>Choose a picture</span><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onchange="folderImage(\'' + id + '\',this.files)"></label>' + (FIC().get('home:' + id) ? '<button class="srow" onclick="folderImageClear(\'' + id + '\')">' + ic('arrow-counter-clockwise') + '<span>Automatic icon</span></button>' : '') : '') + '<button class="srow danger" onclick="deleteFolder(\'' + id + '\')">' + ic('trash') + '<span>Delete folder<small>What is inside goes back to the top of ' + esc(DSEC[f.sec]) + '</small></span></button>' + folderProjectRow(id));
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
async function moveTo(sec, ref, folder) { closeM(); const r = await act('in=', { ref, sec, folder: folder || null }); if (r && r.id) snack('Moved', 'Undo', () => act('retract', { of: r.id })); }
/** a new item made while a folder is open lands in that folder */
window.dropIn = (op, body) => {
  const sec = op === 'doc+' ? ({ note: 'notes', doc: 'docs', sheet: 'sheets' })[body.kind] : op === 'file+' ? 'files' : op === 'media+' ? 'videos' : '', ref = op === 'file+' ? body.hash : body.id;
  if (!sec || !ref || U.sel !== sec || !folderOf(sec) || (op === 'file+' && body.url)) return;
  ENGINE.append('in=', { ref, sec, folder: folderOf(sec) });
};

/* ---- where a file is stored: asked when one is added, whenever there is somewhere besides this device (engine.mjs: nodes, keepAt) ---- */
const PLACE_KIND = { relay: 'Relay', http: 'Relay', mailbox: 'Mailbox', direct: 'Direct link', reticulum: 'Radio mesh', lxmf: 'Radio mesh', lora: 'Radio gateway' };
const nodeTitle = (n) => (n.kind === 'device' ? personName({ id: n.dev, name: n.name, device: n.device }) : n.name.endsWith('.workers.dev') ? 'Cloudflare relay' : PLACE_KIND[n.type] || 'Connection');
const nodeSub = (n) => (n.kind === 'device' ? (n.mirror ? 'View-only device' : 'Linked device') : n.name);
/** the ticks: this device (when it holds the file), the places, then the other devices, which are only reached through a place */
function whereBoxes(nodes, off, here) {
  const places = nodes.filter((n) => n.kind === 'place'), devices = nodes.filter((n) => n.kind === 'device');
  // two places of one company (Outlook and OneDrive, Gmail and Drive) go down together: ticking both is one copy, and each says so
  const twin = (n) => { const same = n.operator ? places.filter((x) => x.id !== n.id && x.operator === n.operator).map((x) => x.name) : []; return same.length ? '<small>Same owner as ' + esc(same.join(', ')) + '. They count as one copy.</small>' : ''; };
  const row = (n) => '<label class="whr"><input type="checkbox" data-kind="' + n.kind + '" value="' + esc(n.id) + '"' + (off.has(n.id) ? '' : ' checked') + '><span><b>' + esc(nodeTitle(n)) + '</b><small>' + esc(nodeSub(n)) + '</small>' + (n.kind === 'place' ? twin(n) : '') + '</span></label>';
  return (here ? '<label class="whr"><input type="checkbox" checked disabled><span><b>This device</b><small>Always keeps what you add here</small></span></label>' : '') +
    '<div class="gt">PLACES</div>' + places.map(row).join('') + (devices.length ? '<div class="gt">OTHER DEVICES</div>' + devices.map(row).join('') : '') +
    '<p class="note whnone" hidden>With no place ticked it stays on this device only.</p><p class="note">Other devices get a file through the places you tick. Its name and a short description (such as column or sheet names) go to the whole Foldbase either way.</p>';
}
function whereWire(box) {
  const sync = () => { const any = !!box.querySelector('input[data-kind="place"]:checked'); for (const i of box.querySelectorAll('input[data-kind="device"]')) i.disabled = !any; box.querySelector('.whnone').hidden = any; };
  box.addEventListener('change', sync); sync();
}
/** null when everything is ticked (everywhere, including what is linked later), else the ticked nodes */
function whereChosen(box) {
  const all = [...box.querySelectorAll('input[data-kind]')], on = all.filter((i) => i.checked && !i.disabled);
  return on.length === all.length ? null : on.map((i) => i.value);
}
// what was left unticked last time starts unticked next time, in this space, on this device
const whereKey = () => 'eodb-where:' + ENGINE.name;
const leftOut = () => { try { return new Set(JSON.parse(localStorage.getItem(whereKey()) || '[]')); } catch (e) { return new Set(); } };
/** ask where something being added is stored. Resolves null if the person backs out, else { nodes } (null: everywhere). */
function askWhere(what) {
  const nodes = ENGINE.nodes();
  if (!nodes.some((n) => n.kind === 'place')) return Promise.resolve({ nodes: null });   // nothing is shared: there is nowhere else to choose
  return new Promise((res) => {
    const o = document.createElement('div'); o.className = 'whover';
    o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="Where to store it"><h2>Where should ' + esc(what) + ' be stored?</h2>' + whereBoxes(nodes, leftOut(), true) + '<div class="whbtns"><button class="b" data-no>Cancel</button><button class="b p" data-ok>Add</button></div></div>';
    const done = (v) => { removeEventListener('keydown', key, true); o.remove(); res(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    o.onclick = (e) => {
      if (e.target === o || e.target.closest('[data-no]')) return done(null);
      if (!e.target.closest('[data-ok]')) return;
      const chosen = whereChosen(o); localStorage.setItem(whereKey(), JSON.stringify([...o.querySelectorAll('input[data-kind]')].filter((i) => !i.checked).map((i) => i.value)));
      done({ nodes: chosen && [ENGINE.nodeId, ...chosen] });
    };
    addEventListener('keydown', key, true);
    document.body.appendChild(o); whereWire(o); o.querySelector('[data-ok]').focus();
  });
}
/** record where a file is stored, BEFORE its bytes go in the store. Nothing is written for "everywhere" unless an earlier choice is being undone. */
function keepWhere(hash, nodes) { if (nodes || ENGINE.keptAt(hash)) ENGINE.keepAt(hash, nodes); }

/* ---- adding to Files: one button, one window: files, a folder, links, or pasted text, dropped or chosen, with each one's progress shown ---- */
const LINK_MAX = 20 * 1024 * 1024;   // typed gap: the biggest file brought in from a link
const PICKIN = (id, attrs) => '<input id="' + id + '" type="file" multiple hidden ' + (attrs || '') + '>';
function addToFiles() {
  if (ENGINE.mirror) return;
  const cur = folderOf('files'), where = cur ? pathOf('files', cur).map((f) => f.name).join(' › ') : 'Files';
  openSheet('<div class="addm" id="addm"><div class="addh"><h2>Add to ' + esc(where) + '</h2><button class="b g" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' +
    '<div class="addin">' + ic('link-simple') + '<input id="addurl" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste a link" aria-label="Paste a link" onkeydown="if(event.key===\'Enter\'){event.preventDefault();addLinks()}"><button class="go" aria-label="Add the link" onclick="addLinks()">' + ic('arrow-right') + '</button></div>' +
    '<div class="addchips"><label class="chipx">' + ic('upload-simple') + 'Upload files' + PICKIN('addfiles') + '</label>' + (window.EODB_SHELL ? '' : '<label class="chipx">' + ic('folder') + 'Folder' + PICKIN('adddir', 'webkitdirectory') + '</label>') + '<button class="chipx" onclick="document.getElementById(\'addurl\').focus()">' + ic('link') + 'Website</button><button class="chipx" onclick="findSources(\'textbooks\')">' + ic('book-open-text') + 'Textbooks</button><button class="chipx" onclick="findSources(\'books\')">' + ic('book-open') + 'Books</button><button class="chipx" onclick="findSources(\'articles\')">' + ic('globe') + 'Wikipedia</button><button class="chipx" onclick="addTextPanel()">' + ic('text-aa') + 'Copied text</button><button class="chipx" onclick="closeM();newFolder(\'files\')">' + ic('folder-plus') + 'New folder</button></div>' +
    '<div id="addtext" hidden><textarea id="addtxt" class="txt" rows="5" placeholder="Paste or type text. It is kept as a text file." aria-label="Text"></textarea><button class="b p" onclick="addText()">Add text</button></div>' +
    '<label class="addzone" id="addzone" for="addfiles">' + ic('upload-simple') + '<span>Drag and drop files here, or choose them. PDFs, pictures, documents, spreadsheets, audio, video: anything is kept, and what can be read is read.</span></label>' +
    '<div id="addlist" class="addlist" aria-live="polite"></div></div>');
  const m = document.getElementById('modal'); m.classList.add('on'); m.classList.toggle('bottom', matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches);
  document.getElementById('addfiles').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  const dir = document.getElementById('adddir'); if (dir) dir.onchange = (e) => { addFiles([...e.target.files], true); e.target.value = ''; };
  const z = document.getElementById('addm'); z.ondragover = (e) => { e.preventDefault(); z.classList.add('over'); }; z.ondragleave = () => z.classList.remove('over');
  z.ondrop = (e) => { e.preventDefault(); z.classList.remove('over'); addDropped(e.dataTransfer); };
  focusId('addurl');
}
// dropping anywhere on Files opens the window and adds what was dropped
addEventListener('dragover', (e) => { if (U.sel === 'files' && !U.view && !ENGINE.mirror && e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (U.sel !== 'files' || U.view || ENGINE.mirror || !e.dataTransfer || !e.dataTransfer.files.length || e.target.closest('#addm')) return; e.preventDefault(); if (!document.getElementById('addm')) addToFiles(); addDropped(e.dataTransfer); });
async function addDropped(dt) {
  const files = [...dt.files]; if (!files.length) return;
  const dirs = [...(dt.items || [])].some((i) => i.webkitGetAsEntry && i.webkitGetAsEntry() && i.webkitGetAsEntry().isDirectory);
  if (!dirs) return addFiles(files);
  const out = []; const walk = async (en, path) => { if (en.isFile) { const f = await new Promise((r) => en.file(r)); Object.defineProperty(f, 'webkitRelativePath', { value: path + en.name }); out.push(f); } else { const rd = en.createReader(); let all = []; for (;;) { const b = await new Promise((r) => rd.readEntries(r)); if (!b.length) break; all = all.concat(b); } for (const c of all) await walk(c, path + en.name + '/'); } };
  for (const i of dt.items) { const en = i.webkitGetAsEntry && i.webkitGetAsEntry(); if (en) await walk(en, ''); }
  addFiles(out, true);
}
function addRow(name, icon = 'file') {
  const list = document.getElementById('addlist'); if (!list) return { set() {} };
  const r = document.createElement('div'); r.className = 'addrow'; r.innerHTML = '<span class="aic">' + ic(icon) + '</span><span class="anm"></span><span class="ast">Adding…</span>'; r.querySelector('.anm').textContent = name; list.prepend(r);
  return { set(t, bad) { r.querySelector('.ast').textContent = t; r.classList.toggle('bad', !!bad); r.classList.toggle('ok', !bad && t !== 'Adding…'); } };
}
/** put one file's bytes in the space: the same file twice is kept once; it lands in the folder that is open (or the one given) and is read */
async function storeFile({ name, bytes, type, url, folder, nodes }) {
  const hash = await sha(bytes); if (D.files.some((x) => x.hash === hash)) return 'It is already here';
  keepWhere(hash, nodes);
  BLOBS.set(hash, { bytes, type: type || '' }); const fe = await appendQ('file+', { ws: U.ws, hash, name, size: bytes.length, type: type || '', at: 'Today', ...(url ? { url } : {}) });
  if (folder !== undefined) await appendQ('in=', { ref: hash, sec: 'files', folder: folder || null });
  else if (url && folderOf('files')) await appendQ('in=', { ref: hash, sec: 'files', folder: folderOf('files') });
  try { await ingest({ ws: U.ws, hash, name, type: type || '', eid: fe.id }); } catch (e) { console.warn(e); }
  return '';
}
async function folderFor(parts) {   // the folders for a path inside an uploaded folder, made when missing, under the open one
  let parent = folderOf('files') || ''; for (const p of parts) {
    let f = DRV().folders.find((x) => x.sec === 'files' && x.parent === parent && x.name === p);
    if (!f) { const id = uid('fo') + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); await appendQ('folder+', { id, sec: 'files', name: p.slice(0, 80), parent: parent || null }); D = fold(); f = DRV().folders.find((x) => x.id === id); }
    parent = f.id;
  } return parent;
}
async function addFiles(list, keepTree) {
  list = await bigSort(list, keepTree); if (!list.length) return;   // what is too big for the shared network has a lane of its own (big-ui.js)
  const where = await askWhere(list.length === 1 ? list[0].name : list.length + ' files'); if (!where) return;
  for (const f of list) {
    const row = addRow(keepTree && f.webkitRelativePath ? f.webkitRelativePath : f.name, 'file');
    try {
      const parts = keepTree && f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(0, -1) : [];
      const dup = await storeFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: f.type, folder: parts.length ? await folderFor(parts) : undefined, nodes: where.nodes });
      row.set(dup || 'Added', false); if (dup) row.set(dup);
    } catch (e) { console.error(e); row.set('Could not add: ' + (e && e.message || e), true); }
  }
  D = fold(); refreshFilesBehind();
}
const refreshFilesBehind = () => { if (U.sel === 'files' && !U.view) render(); };   // the window is not part of the page, so it stays open
function addTextPanel() { const p = document.getElementById('addtext'); p.hidden = !p.hidden; if (!p.hidden) document.getElementById('addtxt').focus(); }
async function addText() {
  const t = document.getElementById('addtxt'), text = t.value; if (!text.trim()) return;
  const first = text.trim().split('\n')[0].replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 40), name = (first || 'Pasted text') + '.txt';   // regex-ok: a file name
  const where = await askWhere(name); if (!where) return;
  const row = addRow(name, 'file-text'); try { const dup = await storeFile({ name, bytes: new TextEncoder().encode(text), type: 'text/plain', nodes: where.nodes }); row.set(dup || 'Added'); if (!dup) t.value = ''; } catch (e) { row.set('Could not add: ' + (e && e.message || e), true); }
  D = fold(); refreshFilesBehind();
}
async function addLinks() {
  const box = document.getElementById('addurl'), urls = box.value.split(/\s+/).map((x) => x.trim()).filter(Boolean); if (!urls.length) return;   // regex-ok: separating pasted addresses
  const where = await askWhere(urls.length === 1 ? 'this link' : urls.length + ' links'); if (!where) return; box.value = '';
  for (const u of urls) { const row = addRow(u, 'link-simple'); await fetchLink(u, row, undefined, where.nodes); }
  D = fold(); refreshFilesBehind();
}
/** a web address: this page tries first (it works for sites that allow it); otherwise a helper device fetches it */
async function fetchLink(text, row, forceName, nodes) {
  let url; try { url = new URL(/^[a-z]+:\/\//i.test(text) ? text : 'https://' + text); } catch (e) { return row.set('That is not a web address', true); }   // regex-ok: a web address scheme
  if (!['http:', 'https:'].includes(url.protocol)) return row.set('Only web addresses (http or https)', true);
  if (guard('private')) return row.set('Off while "Use no outside services" is on', true);
  try {
    const r = await fetch(url.href, { signal: AbortSignal.timeout(30000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) return row.set('The site answered ' + r.status, true);
    if (Number(r.headers.get('content-length')) > LINK_MAX) return row.set('Larger than ' + LINK_MAX / 1048576 + ' MB', true);
    const bytes = new Uint8Array(await r.arrayBuffer()); if (bytes.length > LINK_MAX) return row.set('Larger than ' + LINK_MAX / 1048576 + ' MB', true);
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    let name = forceName || decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '').replace(/[\\/\r\n]/g, '_').slice(0, 160) || url.hostname; if (!forceName && type === 'text/html' && !/\.html?$/i.test(name)) name += '.html';   // regex-ok: a file name
    const dup = await storeFile({ name, bytes, type, url: url.href, nodes }); row.set(dup || 'Added ' + name);
  } catch (e) {
    if (!PIM().helpers.length) return row.set('This site does not let the browser read it. A helper device can: connect one in Mail → Logins', true);
    await appendQ('url-in+', { id: uid('u') + Date.now().toString(36), url: url.href, ws: U.ws, folder: folderOf('files') || null, ...(forceName ? { name: forceName } : {}), ...(nodes ? { nodes } : {}) }); row.set('Asked your helper to fetch it: it will appear in a minute');
  }
}
