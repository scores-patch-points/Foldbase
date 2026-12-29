// The kinds of delete. "Delete" is the button (into the bin, for everyone, restorable); the rest sit behind the dots.
//   Hide                     out of one's own view on one's own devices; others still see it
//   Remove from this device  gone here only
//   Delete forever           erased; only the owner, and it asks
//   Take back                unsends; they may already have a copy
// Who may do what is the engine's answer (canDelete, ownerHere). The engine refuses the rest at every other device whatever a screen offers.
const delIds = (ids) => [].concat(ids).filter(Boolean);
const delCan = (ids) => !ENGINE.mirror && delIds(ids).every((id) => ENGINE.canDelete(id));
const delRedraw = () => { refreshLog(); D = fold(); render(); };

/** where a "Delete" row is: Delete (or Hide, for what is not yours to delete) and the dots */
function delRow(eid, name, run, word) {
  const can = delCan(eid);
  return '<div style="display:flex;align-items:stretch"><button class="srow' + (can ? ' danger' : '') + '" style="flex:1" onclick="' + (can ? run : "delHide('" + eid + "')") + '">' + ic(can ? 'trash' : 'eye-slash') + '<span>' + (can ? word || 'Delete' : 'Hide') + '</span></button>' + delDots(eid) + '</div>';
}
const delDots = (eid) => (eid ? '<button class="b g" aria-label="More" title="More" onclick="event.stopPropagation();delMore(\'' + eid + '\')">' + ic('dots') + '</button>' : '');

let DELNOW = null;
/** the sheet of kinds. `o`: { del: offer Delete here too, local: only this device has a say, takeBack(), forever(), done() } */
function delMore(ids, o) {
  o = o || {}; DELNOW = { ids: delIds(ids), o };
  const row = (icon, word, run, bad) => '<button class="srow' + (bad ? ' danger' : '') + '" onclick="' + run + '">' + ic(icon) + '<span>' + word + '</span></button>';
  const can = !o.local && delCan(ids);
  const html = (o.del && can ? row('trash', 'Delete', 'delDo()', true) : '') + (o.takeBack ? row('arrow-counter-clockwise', 'Take back', 'delTakeBack()') : '')
    + (o.local || ENGINE.mirror ? '' : row('eye-slash', 'Hide', 'delHide()')) + row('x', 'Remove from this device', 'delHere()')
    + (!o.local && !ENGINE.mirror && ENGINE.ownerHere() ? row('trash', 'Delete forever', 'delForever()', true) : '');
  openSheet('<div class="fh u-mb6"><h2 class="shname">Delete</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' + html);
  document.getElementById('modal').classList.add('on', 'bottom');
}
const delTaken = () => { const n = DELNOW; closeM(); if (n && n.o.done) n.o.done(); return n; };
async function delDo() {
  const n = delTaken(); if (!n) return; const made = [];
  for (const of of n.ids) made.push(await appendQ('retract', { of, why: 'delete' }));
  delRedraw(); snack('Deleted', 'Undo', async () => { for (const r of made) await appendQ('retract', { of: r.id, why: 'undo' }); delRedraw(); });
}
async function delHide(one) {
  const n = one ? (closeM(), { ids: [one] }) : delTaken(); if (!n) return;
  for (const id of n.ids) await ENGINE.hide(id);
  delRedraw(); snack('Hidden', 'Undo', async () => { for (const id of n.ids) await ENGINE.hide(id, false); delRedraw(); });
}
async function delHere() {
  const n = delTaken(); if (!n) return;
  for (const id of n.ids) await ENGINE.removeHere(id);
  delRedraw(); snack('Removed from this device', 'Undo', async () => { for (const id of n.ids) await ENGINE.removeHere(id, false); delRedraw(); });
}
function delTakeBack() {
  const n = DELNOW; if (!n) return;
  openSheet('<div class="fh u-mb6"><h2 class="shname">Take back</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div><p class="note">They may already have a copy.</p><button class="b p wide u-mt10" onclick="delTakeBackNow()">Take back</button>');
}
async function delTakeBackNow() { const n = delTaken(); if (!n) return; await n.o.takeBack(); delRedraw(); }
function delForever() {
  const n = DELNOW; if (!n) return;
  if (n.o.forever) { closeM(); return n.o.forever(); }
  openSheet('<div class="fh u-mb6"><h2 class="shname">Delete forever?</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div><p class="note">This cannot be undone.</p><button class="b p wide u-mt10" onclick="delForeverNow()">' + ic('trash') + ' Delete forever</button>');
  document.getElementById('modal').classList.add('on', 'bottom');
}
async function delForeverNow() {
  const n = delTaken(); if (!n || !ENGINE.ownerHere()) return;
  const gone = [], dead = H.deadSet(LOG);
  for (const eid of n.ids) {
    const e = ENGINE.view().find((x) => x.id === eid); if (!e) continue;
    const t = H.forever({ eid, kind: (H.itemOf(e) || {}).kind || 'item' }, LOG.some((x) => x.id === eid) ? LOG : ENGINE.view()).tombstones;
    if (!dead.has(eid)) await appendQ('retract', { of: eid, why: 'delete' });
    for (const x of t) { await appendQ(x.op, x.body); gone.push(x.body.of); }
  }
  await ENGINE.sweepTombstones(); delRedraw(); snack('Deleted forever');
  if (ENGINE.deleteAtPlaces) ENGINE.deleteAtPlaces(gone).catch((e) => console.warn('delete at places:', e && e.message || e));
}

/** what is hidden or removed here, with the way back */
function hiddenHtml() {
  if (!ENGINE.outOfView) return '';
  const o = ENGINE.outOfView(), ids = [...new Set([...o.hidden, ...o.here])], v = ids.length ? new Map(ENGINE.view().map((e) => [e.id, e])) : null;
  const rows = ids.filter((id) => v.has(id)).map((id) => { const it = (H && H.itemOf(v.get(id))) || { kind: 'item' };
    return '<div class="drow"><span class="dic">' + ic(KIND_ICON[it.kind] || 'archive') + '</span><div class="dnm">' + esc(it.name || it.kind) + '</div><div class="dact"><button class="b" onclick="delShow(\'' + id + '\')">' + ic('eye') + ' Show</button></div></div>'; });
  return rows.length ? '<div class="gt">HIDDEN</div><div class="dlist">' + rows.join('') + '</div>' : '';
}
async function delShow(id) { const o = ENGINE.outOfView(); if (o.hidden.has(id)) await ENGINE.hide(id, false); if (o.here.has(id)) await ENGINE.removeHere(id, false); delRedraw(); }
