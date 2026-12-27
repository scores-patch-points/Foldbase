// A project as a disk (the desktop app only). The page holds the keys, so it fills the sealed disk (desktop/disk.cjs) with the
// project's files and takes back what was changed or made there. Scratch is left on the disk: caches and previews go in it.
const DISK_STEP = 4 * 1024 * 1024;
const DISK_BACK = 512 * 1024 * 1024;   // typed gap: a file is taken back whole, in memory, so a bigger one stays on the disk only
const diskHost = () => window.foldbaseHost && window.foldbaseHost.disk;
const diskProjectFiles = (pid) => D.files.filter((f) => isIn(f.hash, f.projectId, pid));
const DISKS = new Map();   // disk id -> project id, while this page knows it
let diskRunning = Promise.resolve();
const diskInTurn = (go) => { const r = diskRunning.then(go); diskRunning = r.catch(() => {}); return r; };
const diskName = (name, taken) => {
  let n = String(name || 'file').split('/').join('_').split('\0').join('_');
  while (n[0] === '.') n = n.slice(1);
  if (!n || n === 'Scratch') n = 'file';
  const dot = n.lastIndexOf('.'), stem = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : '';
  for (let i = 2; taken.has(n); i++) n = stem + ' (' + i + ')' + ext;
  return n;
};
/** what was changed or made on the disk goes into Foldbase as a new version or a new file -> the names that could not. Nothing taken off the disk is removed from Foldbase. */
const diskSave = (id) => diskInTurn(async () => {
  const pid = DISKS.get(id); if (!pid) return [];
  const h = diskHost(), m = await h.manifest(id), left = [];
  for (const it of await h.list(id)) {
    const known = m.files[it.rel];
    if (known && known.size === it.size && known.mtime === it.mtime) continue;
    if (it.size > DISK_BACK) { left.push(it.rel); continue; }
    const bytes = new Uint8Array(it.size);
    for (let at = 0; at < it.size; at += DISK_STEP) bytes.set(await h.read(id, it.rel, at, Math.min(it.size, at + DISK_STEP)), at);
    const hash = await sha(bytes);
    if (known && known.hash === hash) { m.files[it.rel] = { ...known, size: it.size, mtime: it.mtime }; continue; }
    const was = known && D.files.find((f) => f.eid === known.eid);
    const type = (was && was.type) || '';
    ENGINE.blobs.put(hash, bytes, type, { again: true });
    const e = ENGINE.append('file+', { ws: (was && was.ws) || U.ws, hash, name: was ? was.name : it.rel, size: it.size, type, projectId: pid, ...(known ? { prev: known.eid } : {}) });
    if (was) { if (typeof carryPlace === 'function') await carryPlace(was.hash, hash); ENGINE.append('retract', { of: was.eid }); }
    await ENGINE.settle();
    D = fold();
    m.files[it.rel] = { eid: e.id, hash, size: it.size, mtime: it.mtime };
    await h.manifest(id, m);
  }
  await h.manifest(id, m);
  return left;
});
/** the disk holds what the project holds: what is new is written, what left the project (or was deleted) is taken off, unless it was changed there */
const diskFill = (id, say = () => {}) => diskInTurn(async () => {
  const h = diskHost(), m = await h.manifest(id), here = new Map((await h.list(id)).map((x) => [x.rel, x]));
  const want = diskProjectFiles(DISKS.get(id)), relOf = new Map(Object.entries(m.files).map(([rel, k]) => [k.eid, rel]));
  const same = (rel) => { const k = m.files[rel], x = here.get(rel); return !x || (k && k.size === x.size && k.mtime === x.mtime); };
  const stay = new Set(want.map((f) => relOf.get(f.eid)).filter(Boolean));
  for (const rel of Object.keys(m.files)) if (!stay.has(rel) && same(rel)) { await h.remove(id, rel); delete m.files[rel]; here.delete(rel); }
  const taken = new Set([...here.keys(), ...Object.keys(m.files)]), failed = [];
  for (const f of want) {
    let rel = relOf.get(f.eid);
    if (rel && here.has(rel)) continue;
    if (!rel) { rel = diskName(f.name, taken); taken.add(rel); }
    say(rel);
    try {
      const src = await ENGINE.openRemoteFile(f.hash);
      let stat = await h.put(id, rel, 0, src.size ? (await src.read(0, Math.min(src.size, DISK_STEP))).slice() : new Uint8Array(0));
      for (let at = DISK_STEP; at < src.size; at += DISK_STEP) stat = await h.put(id, rel, at, (await src.read(at, Math.min(src.size, at + DISK_STEP))).slice());
      m.files[rel] = { eid: f.eid, hash: f.hash, size: stat.size, mtime: stat.mtime };
    } catch (e) { await h.remove(id, rel); failed.push(rel); }
  }
  await h.manifest(id, m);
  return failed;
});
/** the main process asks this before it closes a disk */
async function diskBefore(id) { try { await diskSave(id); } catch (e) { console.warn('the disk was not read back:', e && e.message); } }

const DISK_WARN = '<p class="note" role="status">⚠ While it is open, other programs on this Mac can read it.</p>';
async function diskProject(pid) {
  const h = diskHost(); if (!h) return;
  const p = PROJ(pid), { id } = ENGINE.diskKey(pid), s = await h.status(), on = s.open.find((o) => o.id === id);
  if (on) DISKS.set(id, pid);
  const head = p ? p.name : 'Project';
  if (on) return bottomSheet(head, DISK_WARN + '<input class="txt" id="diskat" readonly aria-label="Folder" value="' + esc(on.path) + '"><button class="b wide u-mt8" onclick="navigator.clipboard.writeText(document.getElementById(\'diskat\').value);snack(\'Copied\')">Copy</button>'
    + '<p class="note">Put Premiere’s cache and previews in Scratch. Open until ' + esc(new Date(on.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '.</p>'
    + (on.busy && on.busy.length ? '<p class="note" role="alert">Still open: ' + esc(on.busy.join(', ')) + ' is using it. Close it there.</p>' : '')
    + '<button class="b p wide" onclick="diskStop(\'' + pid + '\')">Close</button>');
  bottomSheet(head, '<p class="note">These files as a disk, sealed when closed. A file you delete for good stays on it until you open it again.</p>' + DISK_WARN
    + [1, 4, 8].map((n) => '<button class="b wide u-mt8" onclick="diskStart(\'' + pid + '\',' + n * 60 + ')">Open for ' + n + (n > 1 ? ' hours' : ' hour') + '</button>').join('')
    + (s.images.includes(id) ? '<button class="b g wide u-mt8" onclick="diskDrop(\'' + pid + '\')">Remove the disk from this Mac</button>' : ''));
}
async function diskStart(pid, minutes) {
  const h = diskHost(), { id, key } = ENGINE.diskKey(pid);
  try {
    await h.open({ id, key, name: (PROJ(pid) || {}).name || 'Project', minutes });
    DISKS.set(id, pid);
    const left = await diskSave(id), failed = await diskFill(id);
    if (failed.length || left.length) snack([failed.length ? 'Not on the disk: ' + failed.join(', ') : '', left.length ? 'Too big to take back: ' + left.join(', ') : ''].filter(Boolean).join('. '));
  } catch (e) { snack(String((e && e.message) || e)); }
  return diskProject(pid);
}
async function diskStop(pid) {
  const h = diskHost(), { id } = ENGINE.diskKey(pid);
  DISKS.set(id, pid);
  const r = await h.close(id);
  if (!r.closed) return diskProject(pid);
  closeM(); snack('Closed');
}
async function diskDrop(pid) {
  if (!confirm('Remove the disk? What is only on it, like Scratch, is lost.')) return;
  await diskHost().drop(ENGINE.diskKey(pid).id); closeM();
}
