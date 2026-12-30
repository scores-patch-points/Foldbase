// folders-ui.js: the screens of shared folders (folders.mjs holds the steps, FOLDER-KEYS-2026-12-30.md the reasons). The list and the people are here; the folder itself is the whole app, opened on that folder in a frame of its own.
// It goes with the links of connect-ui.js: one tab at a time holds both.
'use strict';
const isFolderFrame = (n) => /^folder-[0-9a-f]{16}$/.test(String(n || ''));   // regex-ok: our own name for a folder's store
async function foldersFor(E, B) {
  const F = EODB_FOLDERS.makeFolders({ main: E, openLink: B.openLink, dropLink: async (n) => { closeAccountFrame(n); await B.dropLink(n); }, routes: phoneWays(), me: () => myName(), keep: { get: () => E.heldNote('folders'), set: (v) => E.holdNote('folders', v) }, onChange: () => { if (CX.of === ENGINE && U.sel === 'shared') render(); } });
  await F.load(); return F;
}
/** asked by a folder's frame: what opens its store */
function folderOpts(name) { return CX.F ? CX.F.optionsFor(name) : null; }
function folderBack() { const h = accountsHost(); h.showAccount(h.__SPACE); }
const fdNow = async () => { const C = await connections(true); if (!C || !CX.F) throw new Error('Open this from your own Foldbase.'); return CX.F; };
const fdRow = (id) => (CX.F ? CX.F.list().find((r) => r.id === id) : null);
const fdWait = (t) => cxSheet(t, '<div class="note" role="status">Keep this open.</div>');

function foldersCard() {
  if (!window.EODB_FOLDERS || ENGINE.mirror || privatePocket()) return ''; const L = CX.F && CX.of === ENGINE ? CX.F.list() : [];
  return '<div class="gt">SHARED FOLDERS</div><div class="card rowcard" id="folders">' + L.map((r) => '<div class="mrow">' + ic('folder') + '<span><b>' + esc(r.title) + '</b>' + (r.out ? '<div class="note">You were taken out. You keep what you had.</div>' : r.error ? '<div class="note">Not reached just now.</div>' : '') + '</span><button class="b" type="button" onclick="fdOpen(\'' + r.id + '\')">Open</button></div>').join('')
    + '<div class="mrow"><span class="u-grow"><div class="note">People in a folder see that folder only.</div></span><button class="b p" type="button" onclick="fdNew()">New shared folder</button></div></div>';
}
function fdNew() {
  cxSheet('New shared folder', '<form id="fdform" autocomplete="off"><input class="txt" style="width:100%" id="fdname" placeholder="Folder name" aria-label="Folder name" maxlength="60">' + cxNameBox() + '<button class="b p wide u-mt8" type="submit" style="width:100%;min-height:46px;justify-content:center">Make it</button></form>');
  document.getElementById('fdform').onsubmit = async (e) => { e.preventDefault(); const t = val('fdname'); if (!t) return; try { if (UNSAVED && !await keepNow()) return; fdWait('Making it\u2026'); const r = await (await fdNow()).make(t); render(); fdOpen(r.id); } catch (x) { cxFail(x); } };
  focusId('fdname');
}
async function fdOpen(id) {
  try {
    const F = await fdNow(), r = fdRow(id); if (!r) return;
    cxSheet(r.title, cxWide('Open', "fdShow('" + id + "')", true) + '<div class="gt">PEOPLE</div><div id="fdpeople"><div class="note">Looking\u2026</div></div>' + (r.mine ? cxWide('Add a person', "fdAdd('" + id + "')") : '') + (r.out ? '' : cxWide('Copy something in', "fdPick('" + id + "')"))
      + '<details class="u-mt10"><summary class="note" style="cursor:pointer">More</summary>' + cxWide('Copy all of it to my Foldbase', "fdKeep('" + id + "')") + (r.own ? '' : cxWide(r.mine ? 'Delete the folder' : 'Leave', "fdLeave('" + id + "')")) + '</details>');
    await pairsNow(); const show = async () => { talksNow(); const L = await F.people(id, MSG.pairs.vouched(id)), box = document.getElementById('fdpeople'); if (!box) return; box.innerHTML = L.map((p) => { const name = p.who ? fdName(p.who) : p.name, can = p.maker ? 'Made it' : p.edit ? 'Can change things' : 'Can look', word = p.self || (p.who && (p.who.asked || !r.mine)) ? '' : p.who ? 'You didn\u2019t add them' : r.mine ? 'Not confirmed as someone you added' : 'The name they chose'; return '<div class="mrow">' + avatar(name || '?') + (p.who && !p.self ? '<button class="b g u-grow" type="button" style="text-align:left;display:block" onclick="fdWho(\'' + id + '\',\'' + p.who.pair + '\')">' : '<span>') + '<b>' + esc(name || 'Someone') + (p.self ? ' (you)' : '') + '</b><div class="note">' + can + (word ? ' \u00b7 ' + word : '') + '</div>' + (p.who && !p.self ? '</button>' : '</span>') + (r.mine && !p.self ? '<button class="b g" type="button" onclick="fdOut(\'' + id + '\',\'' + p.pub + '\')">Take out</button>' : '') + '</div>'; }).join(''); };
    await show(); F.tend().then(show, () => {});
  } catch (e) { cxFail(e); }
}
/** the name this person gave them: their contact's, or else the talk's */
const fdContact = (ct) => (ct ? PIM().contacts.find((x) => x.id === ct) : null);
const fdName = (w) => (fdContact(w.ct) || {}).name || w.name;
/** one person of a folder: their talk, and which contact they are */
function fdWho(id, pair) {
  const p = pairOf(pair); if (!p) return; const c = fdContact(p.ct), L = PIM().contacts.filter((x) => x.name);
  cxSheet(c ? c.name : p.name, cxWide('Message', "closeM();MSG.open={via:'pair',id:'" + pair + "'};goSection('messages')", true)
    + (L.length ? '<label class="note" style="display:block;margin-top:12px">Contact<select class="txt" id="fdct" style="width:100%" onchange="fdIs(\'' + id + '\',\'' + pair + '\',this.value)"><option value="">None</option>' + L.map((x) => '<option value="' + esc(x.id) + '"' + (c && c.id === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label><div class="note">Only your devices know this.</div>' : '')
    + cxWide('Back', "fdOpen('" + id + "')"));
}
async function fdIs(id, pair, ct) { try { await (await pairsNow()).contact(pair, ct); talksNow(); fdOpen(id); } catch (e) { cxFail(e); } }
async function fdShow(id) { try { const F = await fdNow(); await F.engine(id); const r = fdRow(id); if (!r) return; closeM(); showAccount(r.name); } catch (e) { cxFail(e); } }
async function fdAdd(id) {
  try {
    await pairsNow(); talksNow(); const people = MSG.talks.pairs.filter((p) => !p.blocked);
    cxSheet('Add a person', (people.length ? '<label class="note" style="display:block;margin-bottom:8px"><input type="checkbox" id="fdedit" checked> Can change things</label><div class="ibox">' + people.map((p) => '<button class="irow" type="button" onclick="fdSend(\'' + id + '\',\'' + p.id + '\')">' + avatar(p.name) + '<b>' + esc(p.name) + '</b></button>').join('') + '</div>' : '') + cxWide('Connect with a user', 'closeM();inviteSheet()', !people.length));
  } catch (e) { cxFail(e); }
}
async function fdSend(id, pair) {
  const edit = !!(document.getElementById('fdedit') || {}).checked; fdWait('Sending\u2026');
  try { const F = await fdNow(), r = fdRow(id), link = await F.invite(id, { edit }); await (await pairsNow()).send(pair, 'I shared a folder with you. Update Foldbase to see it.', { k: 'folder', link, t: r.title, f: id, by: await F.claim(id, pair).then(({ key, g }) => ({ key, g })) }); snack('Sent'); fdOpen(id); } catch (e) { cxFail(e); }   // the words are for a copy too old to show the card
}
/** the card was pressed: this person comes in, on all of their devices as one */
async function fdCome(pair, mid) {
  try {
    const m = (pairOf(pair) || { messages: [] }).messages.find((x) => x.id === mid); if (!m || !m.card) return; const F = await fdNow(); fdWait('Opening\u2026');
    const bits = await (await pairsNow()).ownBits(pair, 'link'), r = await F.join(m.card.link, { secret: bits ? Uint8Array.from(bits.match(/../g), (x) => parseInt(x, 16)) : null }); if (!(pairOf(pair) || { all: [] }).all.some((x) => x.mine && x.card && x.card.k === 'member' && x.card.f === r.id)) await (await pairsNow()).send(pair, '', { k: 'member', ...(await F.claim(r.id, pair)) }); await fdShow(r.id);
  } catch (e) { cxFail(e); }
}
async function fdOut(id, pub) { if (!confirm('Take them out? They keep what they have, and get nothing new.')) return; try { const F = await fdNow(); fdWait('Changing the key\u2026'); await F.takeOut(id, pub); fdOpen(id); } catch (e) { cxFail(e); } }
async function fdPick(id) {
  try {
    await ENGINE.settle(); const L = (await fdNow()).givable().reverse(); CX.pick = { folder: id, L };
    cxSheet('Copy into the folder', '<div class="note u-mb8">Yours stays as it is. After that, a change to one does not reach the other.</div>' + (L.length ? '<input class="txt" style="width:100%" placeholder="Find" aria-label="Find" oninput="const q=this.value.toLowerCase();for(const b of document.querySelectorAll(\'#fdpick .srow\'))b.hidden=!b.textContent.toLowerCase().includes(q)"><div class="ibox u-mt8" id="fdpick" style="max-height:48vh;overflow:auto">' + L.map((x, i) => '<button class="srow" type="button" onclick="fdCopy(' + i + ')">' + cxIcon(x.kind) + '<span>' + esc(x.title) + '</span></button>').join('') + '</div>' : '<div class="note">Nothing to copy yet.</div>'));
  } catch (e) { cxFail(e); }
}
async function fdCopy(i) {
  const { folder, L } = CX.pick; fdWait('Copying\u2026');
  try { const got = await (await fdNow()).copyIn(folder, itemOf(L[i])); if (got.left.length) cxSheet('Copied', '<div class="note" id="fdleft">Not copied with it: ' + esc(got.left.join(', ')) + '.</div>' + cxWide('Close', "fdOpen('" + folder + "')")); else { snack('Copied'); fdOpen(folder); } } catch (e) { cxFail(e); }
}
async function fdKeep(id) { fdWait('Copying\u2026'); try { const n = await (await fdNow()).keepCopy(id, { uid }), line = EODB_GOOGLE_ONE.broughtLine(n, { locked: 0, later: 0 }); refreshLog(); D = fold(); render(); closeM(); snack(line ? 'Copied into your Foldbase' : 'You have all of it already'); } catch (e) { cxFail(e); } }
async function fdLeave(id) {
  const r = fdRow(id); if (!r || !confirm(r.mine ? 'Delete the folder for everyone? What people already have stays with them.' : 'Leave this folder? It goes from all your devices.')) return;
  fdWait(r.mine ? 'Deleting\u2026' : 'Leaving\u2026'); try { await (await fdNow()).leave(id); closeM(); render(); } catch (e) { cxFail(e); }
}
