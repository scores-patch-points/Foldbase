// A row belongs to whoever wrote it (whose.mjs): what the screens say of it. A change to somebody else's row is a suggestion beside it; its writer uses it or not.
const rowName = (id) => { const p = id && ENGINE.people().find((x) => x.id === id); return p ? personName(p) : id ? 'somebody' : 'the owner'; };
const rowSuggested = (tb, rid) => (ENGINE.suggestions ? ENGINE.suggestions().filter((s) => s.tb === tb && s.rid === rid) : []);
function rowTheirs(eid) { return !!ENGINE.rowsOfAnother && ENGINE.rowsOfAnother(eid); }
/** a dot on a cell somebody suggests something else for: its row's writer and whoever suggested it see it */
function rowMark(tb, rid, fid) {
  const s = rowSuggested(tb, rid).filter((x) => x.fid === fid && (x.forMe || x.mine)); if (!s.length) return '';
  const say = s.some((x) => x.forMe) ? 'Suggestion' : 'Suggested'; return '<span class="rowdot" role="img" aria-label="' + say + '" title="' + say + '"></span>';
}
/** the top of a record: whose it is, when that is not simply this person's */
function rowWhose(t, r) {
  const o = ENGINE.rowOwner && ENGINE.rowOwner(t.id, r.id); if (!o || !o.several) return '';
  const say = !o.mine ? 'Written by ' + esc(rowName(o.device)) + '. Your changes are suggestions.' : ENGINE.hiddenByOwner().has(r.eid) ? 'Hidden from everyone else by the owner.' : '';
  return say ? '<p class="note rownote">' + say + '</p>' : '';
}
/** under a field of the record: what is suggested for it, and the answers */
function rowSuggest(tb, rid, f) {
  const btn = (s, word, use, main) => '<button class="b' + (main ? ' p' : ' g') + '" onclick="rowAnswer(\'' + esc(s.id) + '\',' + use + ')">' + word + '</button>';
  return rowSuggested(tb, rid).filter((s) => s.fid === f.id && (s.mine || s.forMe)).map((s) => {
    const name = rowName(ENGINE.writerDevice(s.writer)), who = s.mine ? 'You suggest' : (name === 'the owner' ? 'The owner' : name === 'somebody' ? 'Somebody' : esc(name)) + ' suggests';
    return '<div class="rowsug"><div class="rowsugw"><span>' + who + '</span><div>' + cell(f, s.v) + '</div></div>' + (ENGINE.mirror ? '' : '<div class="rowsugb">' + (s.mine ? btn(s, 'Take back', false) : btn(s, 'Dismiss', false) + btn(s, 'Use', true, true)) + '</div>') + '</div>';
  }).join('');
}
function rowAnswer(id, use) { const s = ENGINE.suggestions().find((x) => x.id === id); if (!s) return; ENGINE.answerSuggestion(id, use); refreshLog(); D = fold(); render(); recordSheet(s.tb, s.rid); }
/** said once a change to somebody else's row is written */
function rowSaid(b) { const o = ENGINE.rowOwner && ENGINE.rowOwner(b.tb, b.rid); if (o && !o.mine && ENGINE.suggestions().some((s) => s.mine && s.tb === b.tb && s.rid === b.rid && s.fid === b.fid)) if (!document.getElementById('modal').classList.contains('on')) snack('Suggested to ' + rowName(o.device)); }
