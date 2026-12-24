// big-ui.js: what a person sees of large files. One question, once: "This is big. Where should it live?", with the storage they already have; the answer is remembered for this space on this device. Then, on the file
// itself, where it is, whether that is the only copy, and one button to add a second. How the pieces travel is bulk-lane.mjs; what counts as large is LANES in limits.mjs.
// WHAT IS OFFERED FIRST NEEDS NO REGISTRATION: a folder or a drive (one that a cloud's own program keeps in step counts), a computer of one's own, a network folder, a bucket or Filen with one's own keys, this device.
// Dropbox through an app the person made themselves is in Settings only. NOTHING HERE FALLS BACK: with no answer, or a place that stops answering, a large file waits and says so.
// A classic script like drive.js: it uses the page's own helpers (esc, ic, act, render, D, U, ENGINE).

const bigKey = () => 'eodb-big:' + ENGINE.name;
const bigChosen = () => { const id = localStorage.getItem(bigKey()); return id && ENGINE.big.places().find((p) => p.id === id) || null; };
const bigIcon = (kind) => ({ folder: 'folder', device: 'broadcast', server: 'cpu', webdav: 'folder' }[kind] || 'upload-simple');
/** the ways to add a place: [kind, name, what it means] */
const bigWays = () => [
  ...(EODB_BIG.canPickFolder() ? [['folder', 'A folder or drive on this computer', 'A folder that Dropbox, Google Drive, OneDrive or iCloud keeps in step works too']] : []),
  ['server', 'My own computer or server that stays on', 'It needs its address and its password'],
  ['webdav', 'A network folder', 'Such as a home storage box (NAS) or Nextcloud'],
  ['s3', 'A bucket of my own', 'With its key'],
  ['filen', 'Filen', 'With your Filen sign-in'],
];

/** a small form over whatever is on screen: fields are [name, words, type]. Gives what was typed, or null */
function bigForm(title, note, fields) {
  return new Promise((res) => {
    const o = document.createElement('div'); o.className = 'whover';
    o.innerHTML = '<form class="sheet where" role="dialog" aria-modal="true" aria-label="' + esc(title) + '" autocomplete="off"><h2>' + esc(title) + '</h2><p class="note">' + esc(note) + '</p>' +
      fields.map(([n, w, t]) => '<label class="note">' + esc(w) + '<input class="txt" name="' + n + '" type="' + (t || 'text') + '" required spellcheck="false" autocapitalize="off"></label>').join('') +
      '<div class="whbtns"><button class="b" type="button" data-no>Cancel</button><button class="b p" type="submit">Continue</button></div></form>';
    const f = o.querySelector('form'), done = (v) => { o.remove(); res(v); };
    f.onsubmit = (e) => { e.preventDefault(); done(Object.fromEntries(fields.map(([n, , t]) => [n, t === 'password' ? f.elements[n].value : f.elements[n].value.trim()]))); };
    o.querySelector('[data-no]').onclick = () => done(null);
    document.body.appendChild(o); f.querySelector('input').focus();
  });
}
/** add a place of this kind (call it from the press itself: a browser opens its folder window only then) -> its id, or null if the person stopped */
async function bigConnect(kind, as) {
  try {
    let made = null;
    if (kind === 'folder') made = await EODB_BIG.pickFolder();
    else if (kind === 'server') { const c = await bigForm('Your own computer or server', 'It has to run Foldbase\u2019s mailbox with a folder for large files.', [['url', 'Address', 'url'], ['token', 'Password (its token)', 'password']]); made = c && { kind, label: 'your server (' + new URL(c.url).hostname + ')', config: c }; }
    else if (kind === 'webdav') { const c = await bigForm('A network folder', 'What you type stays on this device.', [['url', 'Address of the folder', 'url'], ['user', 'User name'], ['password', 'Password', 'password']]); made = c && { kind, label: 'your network folder (' + new URL(c.url).hostname + ')', config: c }; }
    else if (kind === 'filen') { const c = await askStorage(kind, 'Your Filen'); made = c && { kind, label: 'Filen', config: await EODB_SIGNIN.filenLogin(c) }; }
    else if (kind === 's3' || kind === 'dropbox') { const c = await askStorage(kind, kind === 's3' ? 'Your bucket (it must allow this page to read it: CORS)' : 'Your Dropbox, through an app you made there'); made = c && { kind, label: kind === 's3' ? 'your bucket' : 'Dropbox', config: await EODB_SIGNIN.prepare({ kind, ...c }) }; }
    return made && await ENGINE.big.addPlace({ ...made, ...(as ? { as } : {}) });
  } catch (e) { if (!e || e.name !== 'AbortError') alert('That did not work: ' + (e && e.message || e)); return null; }   // AbortError: the folder window was closed
}

/** the question. `not`: places that already have it (a second copy goes elsewhere). Resolves to a place's id, or null */
function askBig(what, { title = 'This is big. Where should it live?', foot = 'You will not be asked again. You can change it in Settings, under Copies and files.', not = [] } = {}) {
  return new Promise((res) => {
    const row = (attr, icon, name, small) => '<button class="b wide" style="text-align:left;justify-content:flex-start;margin-top:6px" ' + attr + '>' + ic(icon) + ' <span>' + esc(name) + (small ? '<small class="note" style="display:block">' + esc(small) + '</small>' : '') + '</span></button>';
    const have = ENGINE.big.places().filter((p) => !not.includes(p.id)), own = have.filter((p) => p.kind !== 'device'), dev = have.find((p) => p.kind === 'device');
    const o = document.createElement('div'); o.className = 'whover';
    o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><h2>' + esc(title) + '</h2><p class="note">' + esc(what) + '</p>' +
      own.map((p) => row('data-place="' + esc(p.id) + '"', bigIcon(p.kind), p.label[0].toUpperCase() + p.label.slice(1), 'Already connected')).join('') +
      bigWays().map(([k, name, small]) => row('data-kind="' + k + '"', bigIcon(k), name, small)).join('') +
      (dev ? row('data-place="' + esc(dev.id) + '"', 'broadcast', 'On this device', 'Your other devices will see it listed but cannot open it') : '') +
      '<p class="note">It is locked before it leaves this device, wherever it goes. ' + esc(foot) + '</p><div class="whbtns"><button class="b" data-no>Not now</button></div></div>';
    const done = (v) => { removeEventListener('keydown', key, true); o.remove(); res(v); };
    const key = (e) => { if (e.key === 'Escape' && document.body.lastElementChild === o) { e.stopPropagation(); done(null); } };
    o.onclick = async (e) => {
      if (e.target === o || e.target.closest('[data-no]')) return done(null);
      const b = e.target.closest('[data-place],[data-kind]'); if (!b) return;
      if (b.dataset.place) return done(b.dataset.place);
      const id = await bigConnect(b.dataset.kind); if (id) done(id);   // stopped, or it did not work: the question is still there
    };
    addEventListener('keydown', key, true); document.body.appendChild(o); (o.querySelector('[data-place],[data-kind]') || o.querySelector('[data-no]')).focus();
  });
}
/** where large files live here: the remembered answer, or the question */
async function bigHome(what) { await ENGINE.big.ready; const had = bigChosen(); if (had) return had.id; const id = await askBig(what); if (id) localStorage.setItem(bigKey(), id); return id; }

/** take the large ones out of what is being added and see to them; gives back the rest, for the way everything else goes. Together counts too: a folder of small pictures that would fill the shared network is large */
async function bigSort(list, keepTree) {
  if (!ENGINE.big || ENGINE.mirror) return list;
  list = await bfOffer(list, keepTree); if (!list.length) return list;   // very many files: a big folder (big-folder-ui.js)
  const small = [], big = []; let used = ENGINE.big.smallBytes();
  for (const f of list) if (f.size && EODB_BIG.laneFor(f.size, used) === 'big') big.push(f); else { small.push(f); used += f.size; }
  if (!big.length) return list;
  if (UNSAVED && !await keepNow()) return small;
  const size = EODB_BIG.amount(big.reduce((n, f) => n + f.size, 0)), to = await bigHome(big.length === 1 ? big[0].name + ', ' + size : big.length + ' files, ' + size + ' together');
  localStorage.setItem('eodb-big-met:' + ENGINE.name, '1');
  if (!to) { for (const f of big.slice(0, 20)) addRow(f.name).set('Not added: it needs somewhere to live', true); return small; }
  bigAdd(big, to, keepTree);   // not waited for: it can take days, and the rest goes meanwhile
  return small;
}
const BIG_LEFT = new Set();   // what this page is still copying from a file the person chose
async function bigAdd(files, to, keepTree) {
  const label = (ENGINE.big.places().find((p) => p.id === to) || {}).label || 'your storage', going = new Set(), at = folderOf('files') || '';
  for (const f of files) {
    const row = files.length <= 200 ? addRow(keepTree && f.webkitRelativePath ? f.webkitRelativePath : f.name, 'file') : { set() {} };   // typed gap: rows drawn for one batch
    BIG_LEFT.add(f);
    try {
      const parts = keepTree && f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(0, -1) : [], folder = parts.length ? await folderFor(parts) : at;
      const r = await ENGINE.big.add(f, { ws: U.ws, to, entry: { at: 'Today' } });
      if (r.same) { BIG_LEFT.delete(f); row.set('It is already here'); continue; }
      if (folder && !r.resumed) await appendQ('in=', { ref: r.hash, sec: 'files', folder });
      row.set('Going to ' + label + '. Keep this page open.');
      const p = r.finished.then((x) => { going.delete(p); BIG_LEFT.delete(f); row.set(x && x.cancelled ? 'Stopped' : 'In ' + label); }); going.add(p);
      if (going.size >= ENGINE.big.limits.addAtOnce) await Promise.race(going);
    } catch (e) { BIG_LEFT.delete(f); console.error(e); row.set('Could not add: ' + (e && e.message || e), true); }
  }
  refreshLog(); D = fold(); refreshFilesBehind();
}
addEventListener('beforeunload', (e) => { if (BIG_LEFT.size) e.preventDefault(); });   // the browser asks before the page closes on a file that is still being copied

// ---- a file, once it is here -------------------------------------------------------------------------------------------------
/** the words after its size in the Files list */
function bigRow(hash) {
  const s = ENGINE.big && ENGINE.big.standing(hash); if (!s) return '';
  const j = ENGINE.big.jobs().length && ENGINE.big.jobs().find((x) => x.hash === hash);
  return ' · ' + (s.state === 'storing' ? (j ? Math.floor(100 * j.done) + '% stored' : 'not stored yet') : s.state === 'elsewhere' ? 'not stored yet' : s.state === 'one' ? 'one copy' : s.copies + ' copies');
}
const bigBtn = (run, icon, words, p) => '<button class="b' + (p ? ' p' : '') + '" onclick="' + run + '">' + ic(icon) + ' ' + esc(words) + '</button> ';
function bigActs(hash) {
  const s = ENGINE.big.standing(hash), info = ENGINE.big.info(hash), places = ENGINE.big.places(), h = "'" + hash + "'"; if (!s || !info || ENGINE.mirror) return '';
  let out = '';
  for (const j of ENGINE.big.jobs().filter((x) => x.hash === hash)) {
    if (j.needsFile) out += '<label class="b p" style="cursor:pointer">' + ic('upload-simple') + ' Choose the file again<input type="file" hidden onchange="bigAgain(' + h + ',this.files[0])"></label> ';
    else if (j.signIn) out += bigBtn("bigSignIn('" + esc(j.place) + "')", 'link', 'Sign in again', true);
    else if (j.metered) out += bigBtn('ENGINE.big.carryOn({anyConnection:true})', 'arrow-right', 'Use this connection anyway');
    else if (j.held) out += bigBtn('ENGINE.big.carryOn()', 'arrow-right', 'Continue', true);
  }
  if (s.action === 'second-copy' && [...info.places.keys()].some((id) => places.some((p) => p.id === id))) out += bigBtn('bigSecond(' + h + ')', 'plus', 'Add a second copy', true);
  const dev = places.find((p) => p.kind === 'device');
  if (dev && info.places.size && !info.places.has(dev.id) && !ENGINE.big.jobs().some((j) => j.hash === hash && j.place === dev.id)) out += bigBtn('bigKeepHere(' + h + ')', 'download-simple', 'Keep on this device');
  if (info.places.size && ![...info.places.keys()].some((id) => places.some((p) => p.id === id)))
    for (const p of info.places.values()) if (p.kind !== 'device' && p.kind !== 'gdrive') out += bigBtn("bigReach('" + esc(p.kind) + "')", 'link', (p.kind === 'folder' ? 'Choose ' : 'Sign in to ') + p.label, true);
  if (info.places.size) out += bigBtn('bigSave(' + h + ')', 'download-simple', 'Save a copy to a file');
  return out;
}
/** the page of a large file: it opens at once from what the list says of it, and only what is looked at is fetched */
function bigView(hash, f, head, av) {
  bigWatch();
  const info = ENGINE.big.info(hash), s = ENGINE.big.standing(hash), reach = s.copies && [...info.places.keys()].some((id) => ENGINE.big.places().some((p) => p.id === id));
  let body = '';
  if (reach && av && navigator.serviceWorker && navigator.serviceWorker.controller) body = '<' + av + ' controls playsinline src="/media/00000000/' + hash + '" style="width:100%;max-height:70vh"></' + av + '>';
  else if (reach && /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.type || '') && info.size <= ENGINE.big.limits.viewWhole) { body = '<img data-bigimg="' + hash + '" alt="' + esc(f.name) + '" style="max-width:100%;max-height:70vh">'; setTimeout(() => bigPicture(hash), 0); }   // regex-ok: picture types a browser draws, never one that can carry a script
  return '<div class="vfile">' + head + '<div class="u-p16">' + body + '<p class="note"><b>' + EODB_BIG.amount(info.size) + '</b></p><p class="note" role="status" data-bigline="' + hash + '">' + esc(s.line) + '</p><p data-bigacts="' + hash + '">' + bigActs(hash) + '</p><p class="note" data-bigmsg></p></div></div>';
}
let BIGPIC = null;   // the one picture held: the next one opened takes its place
async function bigPicture(hash) {
  try {
    if (!BIGPIC || BIGPIC.hash !== hash) { const f = await ENGINE.big.open(hash), url = URL.createObjectURL(new Blob([await f.read(0, f.size)], { type: f.type })); if (BIGPIC) URL.revokeObjectURL(BIGPIC.url); BIGPIC = { hash, url }; }
    for (const el of document.querySelectorAll('[data-bigimg="' + hash + '"]')) el.src = BIGPIC.url;
  } catch (e) { bigSay(e && e.message || String(e)); }
}
const bigSay = (t) => { for (const el of document.querySelectorAll('[data-bigmsg]')) el.textContent = t; };
async function bigSecond(hash) {
  const info = ENGINE.big.info(hash), to = await askBig(info.name + ', ' + EODB_BIG.amount(info.size), { title: 'Where should the second copy live?', foot: '', not: [...info.places.keys()] });
  if (to) try { await ENGINE.big.copy(hash, to); } catch (e) { bigSay(e.message); }
}
async function bigKeepHere(hash) { try { await ENGINE.big.keepHere(hash); } catch (e) { bigSay(e.message); } }
async function bigReach(kind) { if (await bigConnect(kind)) render(); }
async function bigSignIn(id) { const p = ENGINE.big.places().find((x) => x.id === id); if (p) await bigConnect(p.kind, id); }
async function bigAgain(hash, file) {
  const info = ENGINE.big.info(hash); if (!file || !info) return; if (file.size !== info.size || file.name !== info.name) return bigSay('That is another file: this one is ' + info.name + ', ' + EODB_BIG.amount(info.size) + '.');
  const j = ENGINE.big.jobs().find((x) => x.hash === hash); BIG_LEFT.add(file); try { const r = await ENGINE.big.add(file, { ws: info.ws, to: j.place, entry: { at: 'Today' } }); await r.finished; if (r.hash !== hash) bigSay('That was not the same file, so it was added as another one.'); } catch (e) { bigSay(e.message); } finally { BIG_LEFT.delete(file); }
}
/** out of its pieces and into a file the person chooses, piece by piece; where the browser cannot do that, in memory as far as that is sensible */
const bigSave = (hash) => { const info = ENGINE.big.info(hash); return bigSaveAs(info.name, info.size, info.step, () => ENGINE.big.open(hash)); };
async function bigSaveAs(name, size, step, open) {
  let out = null, parts = null;
  try {
    if (typeof showSaveFilePicker === 'function') out = await (await showSaveFilePicker({ suggestedName: name })).createWritable();
    else if (size <= ENGINE.big.limits.saveInMemory) parts = [];
    else return bigSay('This browser cannot save a file this large. Chrome or Edge on a computer can.');
    const f = await open();
    for (let a = 0; a < f.size; a += step) { const b = await f.read(a, Math.min(f.size, a + step)); if (out) await out.write(b); else parts.push(b); bigSay('Saving: ' + Math.floor(100 * Math.min(1, (a + step) / f.size)) + '%'); }
    if (out) await out.close(); else { const url = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' })), a = document.createElement('a'); a.href = url; a.download = name || 'file'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    bigSay('Saved.');
  } catch (e) { if (out) try { await out.abort(); } catch (x) { /* already */ } if (!e || e.name !== 'AbortError') bigSay('It could not be saved: ' + (e && e.message || e)); }
}
/** a file from before this lane, too big for the shared network and still only here: give it a home. The old entry goes to the Trash once the new one is stored */
const bigRehomeBtn = (f, probs) => (ENGINE.big && !ENGINE.mirror && !f.big && BLOBS.has(f.hash) && probs.some((p) => p.why.startsWith('it is too big for the shared network')) ? '<p>' + bigBtn("bigRehome('" + f.hash + "')", 'arrow-right', 'Choose where it should live', true) + '</p>' : '');
async function bigRehome(hash) {
  const f = D.files.find((x) => x.hash === hash), b = BLOBS.get(hash), to = f && b && await bigHome(f.name + ', ' + EODB_BIG.amount(f.size)); if (!to) return;
  try {
    const r = await ENGINE.big.add(new File([b.bytes], f.name, { type: f.type || '' }), { ws: f.ws, to, entry: { at: 'Today' } }), folder = DRV().place.get('files|' + hash);
    if (folder) await appendQ('in=', { ref: r.hash, sec: 'files', folder });
    r.finished.then(async (x) => { if (x && x.cancelled) return; await act('retract', { of: f.eid }); refreshLog(); D = fold(); if (U.view === hash) U.view = r.hash; render(); });
    alert('It is being stored. The copy here moves to the Trash when that is finished.');
  } catch (e) { alert(e && e.message || e); }
}

// ---- Settings ----------------------------------------------------------------------------------------------------------------
function bigCard() {
  if (!ENGINE.big || ENGINE.mirror) return '';
  if (!bigChosen() && !ENGINE.big.jobs().length && !bfHas() && !localStorage.getItem('eodb-big-met:' + ENGINE.name) && !ENGINE.big.places().some((p) => p.id.startsWith('b:'))) return '';   // who has no large files reads nothing about them
  const now = bigChosen(), places = ENGINE.big.places().filter((p) => p.kind !== 'device'), jobs = ENGINE.big.jobs();
  return '<div class="gt">LARGE FILES</div><div class="card"><div class="note">' + (now ? 'Large files go to <b>' + esc(now.kind === 'device' ? 'this device' : now.label) + '</b>. Files already stored stay where they are.' : 'You will be asked where large files should live the first time you add one.') + '</div>' +
    (jobs.length ? '<div class="note u-mt6">' + jobs.length + ' on the way.</div>' : '') + '<div class="u-mt10">' + bigBtn('bigChange()', 'folder', now ? 'Change' : 'Choose now') + '</div>' + bfSetting() +
    places.map((p) => '<div class="whline"><span class="note">' + esc(p.label) + '</span>' + (p.id.startsWith('b:') ? '<button class="b" onclick="bigForget(\'' + esc(p.id) + '\')">Disconnect</button>' : '') + '</div>').join('') +
    '<details class="setmore"><summary>Use an app of your own</summary><p class="note">Foldbase has no app at Dropbox or Google. If you made one yourself at Dropbox, large files can go there directly. Most people do not need this: choose the folder Dropbox keeps on your computer instead.</p>' + bigBtn('bigOwnApp()', 'link', 'Dropbox, with my own app') + '</details></div>';
}
async function bigChange() { const id = await askBig('For large files from now on.', { title: 'Where should large files live?', foot: '' }); if (id) { localStorage.setItem(bigKey(), id); render(); } }
async function bigOwnApp() { const id = await bigConnect('dropbox'); if (id) { localStorage.setItem(bigKey(), id); render(); } }
async function bigForget(id) {
  const p = ENGINE.big.places().find((x) => x.id === id), n = ENGINE.big.files().filter((f) => f.places.has(id)).length;
  if (n && !confirm(n + (n === 1 ? ' file lives' : ' files live') + ' in ' + p.label + '. They stay there, but this device cannot open them from there until you connect it again. Disconnect?')) return;
  await ENGINE.big.forgetPlace(id); if (localStorage.getItem(bigKey()) === id) localStorage.removeItem(bigKey()); render();
}

/** progress, painted where it is shown: the page is not drawn again under a film that is playing */
let bigPainted = 0; const bigWatched = new WeakSet();
const bigWatch = () => { if (!bigWatched.has(ENGINE.big)) { bigWatched.add(ENGINE.big); ENGINE.big.onChange(bigPaint); } };   // each space opened has a lane of its own
function bigPaint() {
  if (bigPainted) return; bigPainted = setTimeout(() => {
    bigPainted = 0; if (!ENGINE || !ENGINE.big) return;
    for (const el of document.querySelectorAll('[data-bigline]')) { const s = ENGINE.big.standing(el.dataset.bigline); if (s && el.textContent !== s.line) el.textContent = s.line; }
    for (const el of document.querySelectorAll('[data-bigacts]')) { const a = bigActs(el.dataset.bigacts); if (el.dataset.was !== a) { el.dataset.was = a; el.innerHTML = a; } }
  }, 1000);
}
