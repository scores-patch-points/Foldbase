// past.js: the past of a file or a folder, on screen. history.mjs reads it from the log (H); going back adds a version and removes nothing.
'use strict';

const pastWhen = (ts) => new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' });
/** rows in levels (history.mjs levels): the last hour, the last day, earlier. `row(v)` draws one; `redraw`: what opens "more" again */
function pastRows(vs, row, redraw) {
  const l = H.levels(vs, Date.now(), { offset: -new Date().getTimezoneOffset() * 60000 });
  const one = (v) => { const more = l.within.get(v.seq) || []; return row(v) + (more.length ? '<button class="b g hvmore" onclick="VEROPEN.has(' + v.seq + ')?VEROPEN.delete(' + v.seq + '):VEROPEN.add(' + v.seq + ');' + redraw + '">' + (VEROPEN.has(v.seq) ? 'Fewer' : '+' + more.length + ' more') + '</button>' + (VEROPEN.has(v.seq) ? more.map(row).join('') : '') : ''); };
  return [['Last hour', l.hour], ['Last day', l.day], ['Earlier', l.earlier]].map(([h, list]) => (list.length ? '<div class="gt">' + h + '</div>' + list.map(one).join('') : '')).join('');
}

function versionPanel(f) {
  if (!H) return '';
  const vs = H.fileVersions(LOG, f.eid); if (vs.length < 2) return '';
  return '<div class="card vers"><b>Versions</b>' + pastRows(vs, (v) => '<div class="ver"><span>' + esc(pastWhen(v.ts)) + ' · ' + fmtSize(v.size || 0) + '</span>'
    + (v.eid === f.eid ? '<span class="chip">Now</span>' : '<button class="b" onclick="seeVersion(\'' + v.eid + '\',\'' + f.eid + '\')">See</button>') + '</div>', 'render()') + '</div>';
}

let pastUrl = '';
/** one version's content. `now`: the file's entry as it is, so this one can be put back; without it, only looked at */
async function seeVersion(eid, now) {
  const e = LOG.find((x) => x.id === eid); if (!e) return; const v = e.body, title = esc(String(v.name || '').slice(0, 40));
  let b = BLOBS.get(v.hash);
  if (!b && !v.big) { bottomSheet(title, '<p class="note" role="status">Getting it…</p>'); try { await ENGINE.fetchFile(v.hash); } catch (x) { console.warn(x); } b = BLOBS.get(v.hash); }
  if (pastUrl) URL.revokeObjectURL(pastUrl); pastUrl = '';
  const type = v.type || (b && b.type) || '', media = ['image', 'video', 'audio'].find((k) => type.startsWith(k + '/') && type !== 'image/svg+xml');
  let body = '<p class="note">' + (b || v.big ? 'No preview.' : 'Not on this device yet.') + '</p>';
  if (b && media) { pastUrl = URL.createObjectURL(new Blob([b.bytes], { type })); body = media === 'image' ? '<img src="' + pastUrl + '" alt="" style="max-width:100%;max-height:60vh">' : '<' + media + ' controls src="' + pastUrl + '" style="width:100%;max-height:60vh"></' + media + '>'; }
  else if (b && (type.startsWith('text/') || ['json', 'xml', 'csv'].some((x) => type.includes(x)))) body = '<pre class="vsrc">' + esc(new TextDecoder().decode(b.bytes.subarray(0, 200000))) + '</pre>';   // regex-ok: a media type
  bottomSheet(title + ' · ' + esc(pastWhen(e.ts)), body
    + (now && !ENGINE.mirror ? '<button class="b p wide u-mt10" onclick="restoreVersion(\'' + eid + '\',\'' + now + '\')">' + ic('arrow-counter-clockwise') + ' Restore</button>' : '')
    + (b ? '<button class="b wide u-mt8" onclick="downloadVersion(\'' + eid + '\')">' + ic('download-simple') + ' Download</button>' : ''));
}
function downloadVersion(eid) { const v = (LOG.find((x) => x.id === eid) || {}).body, b = v && BLOBS.get(v.hash); if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b.bytes])); a.download = v.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

/** put an old version back as a new one. No bytes are needed: the entry names them */
async function restoreVersion(eid, now) {
  const f = D.files.find((x) => x.eid === now), old = (LOG.find((x) => x.id === eid) || {}).body; closeM();
  if (!f || !old || ENGINE.mirror || old.hash === f.hash) return;
  const { parts, prev, ...v } = old;
  const made = await appendQ('file+', { ...v, ws: f.ws, name: f.name, prev: f.eid, ...(f.projectId ? { projectId: f.projectId } : {}) });
  if (!made.id) return;
  await carryPlace(f.hash, old.hash); await appendQ('retract', { of: f.eid });
  D = fold(); U.view = old.hash; U.fpanel = null; render(); snack('Restored');
}

function folderPast(id) {
  if (!H) return; closeM();
  const vs = H.folderVersions(LOG, id);
  bottomSheet('Earlier', pastRows(vs, (v) => '<button class="srow" onclick="folderThen(\'' + id + '\',' + v.seq + ')">' + ic('clock-counter-clockwise') + '<span>' + esc(pastWhen(v.ts)) + '</span></button>', 'folderPast(\'' + id + '\')') || '<p class="note">Nothing yet.</p>');
}
function folderThen(id, seq) {
  const s = H.folderAt(LOG, id, seq), path = (f) => { const out = []; for (let x = f.folder; x && x !== id && out.length < 12; x = s.folders.get(x)?.parent) out.unshift(s.folders.get(x)?.name || ''); return [...out, f.body.name].join(' / '); };
  const when = (LOG.find((e) => e.seq === seq) || {}).ts;
  bottomSheet(esc(pastWhen(when)), (s.files.map((f) => '<button class="srow" onclick="seeVersion(\'' + f.eid + '\')">' + ic('file') + '<span>' + esc(path(f)) + '</span></button>').join('') || '<p class="note">Empty.</p>')
    + (ENGINE.mirror ? '' : '<button class="b p wide u-mt10" onclick="this.disabled=true;restoreFolder(\'' + id + '\',' + seq + ')">' + ic('arrow-counter-clockwise') + ' Restore</button><p class="note">New files stay.</p>'));
}
async function restoreFolder(id, seq) {
  for (const o of H.folderRestore(LOG, id, seq)) { const made = await appendQ(o.op, o.body); if (!made.id) break; }
  closeM(); D = fold(); render(); snack('Restored');
}
