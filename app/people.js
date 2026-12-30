// people.js: mail, calendar and contacts. What is shown is folded from the log, where the helper device (pim.mjs) wrote it; what is sent or added is
// a request entry the helper carries out and answers. Mail is shown as words, never as a page. Encryption is OpenPGP (vendor/editors/crypto.js), done
// on this device before a message becomes a request, so the helper and the provider carry only the encrypted text.
'use strict';

/** JS-string-safe escaping for values placed inside `fn('…')` in an HTML attribute */
const jq = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CAL_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
/* THE MAIL KEY (pim-seal.mjs). What carries mail, calendar or contacts is written sealed under a key only the person's own devices hold, and read open here if this device holds it.
   Where no key was ever made (an older space, a space no helper has announced itself in) these are plain writes, as before. */
async function pimPut(op, body) {
  const S = window.PIM_SEAL; if (!S || !S.isSealedOp(op) || ENGINE.mirror) return appendQ(op, body);
  if (UNSAVED && !(SEEDING && op === 'ws+') && !await keepNow()) return { id: null, body };
  try { const e = await S.put(ENGINE, op, body); refreshLog(); return e; }
  catch (e) { if (e && e.code === 'NO_PIM_KEY') { alert('This device does not have the key to your mail yet. On the device that made this Foldbase, open the network window, check this device\u2019s code, and choose \u201cThis is mine\u201d.'); return { id: null, body }; } throw e; }
}
async function pimAct(op, body) { const e = await pimPut(op, body); D = fold(); render(); return e; }
let sealBusy = false, sealAt = '';
/** take the key sealed to this device, and, on a device that is the maker's own, make it and hand it on; then draw again if anything came open */
function sealKick() {
  const S = window.PIM_SEAL; if (!S || !ENGINE || sealBusy) return;
  const sig = LOG.length + ':' + S.version(ENGINE); if (sig === sealAt) return; sealAt = sig; sealBusy = true;
  (async () => {
    try { const a = await S.prime(ENGINE); let m = { made: 0, wrapped: 0 }; if (!ENGINE.mirror && isMine()) m = await S.maintain(ENGINE); if (a || m.made || m.wrapped) { refreshLog(); render(); } }
    catch (e) { /* tried again at the next change */ } finally { sealBusy = false; }
  })();
}
const PIM = (() => {
  let at = -1, v = null;
  return () => {
    sealKick();
    const LP = window.PIM_SEAL && ENGINE ? PIM_SEAL.openView(ENGINE, LOG) : LOG, sig = LOG.length + ':' + (window.PIM_SEAL && ENGINE ? PIM_SEAL.version(ENGINE) : 0);
    if (at === sig && v) return v;
    const gone = new Set(), done = {}, state = {}, byId = (op) => { const m = new Map(); for (const e of LP) if (e.op === op && e.body && e.body.id) m.set(e.body.id, { ...e.body, eid: e.id }); return m; };
    for (const e of LP) { if (e.op === 'retract') gone.add(e.body.of); else if (e.op === 'pim-done+') done[e.body.of] = e.body; else if (e.op === 'mail-st+') state[e.body.of] = e.body.s; }
    const mail = [...byId('mail+').values()].filter((m) => !gone.has(m.eid)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const mout = [...byId('mail-out+').values()].filter((m) => !gone.has(m.eid));
    const cal = [...byId('cal+').values()].filter((e) => !gone.has(e.eid) && !e.cancelled), calOut = [...byId('cal-out+').values()].filter((e) => !gone.has(e.eid));
    const have = new Set(cal.map((e) => e.uid)); const events = [...cal, ...calOut.filter((e) => !have.has(e.id)).map((e) => ({ ...e, uid: e.id, pending: true, src: e.acct ? '' : e.src }))].map((e) => ({ ...e, sid: e.src || (e.acct || 'a0') + '|' + (e.cal || '') })).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    const sources = new Map(); for (const e of LP) if (e.op === 'calsrc+' && !gone.has(e.id)) sources.set(e.body.id, { ...e.body, eid: e.id, writable: e.body.kind === 'local' });
    for (const e of events) if (!sources.has(e.sid) && !e.src) sources.set(e.sid, { id: e.sid, kind: 'caldav', name: e.cal || 'Calendar', acct: e.acct || 'a0', cal: e.cal || '', writable: true });
    for (const [i, x] of [...sources.values()].entries()) if (!x.color) x.color = CAL_COLORS[Math.abs([...x.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % CAL_COLORS.length];
    const ct = [...byId('ct+').values()].filter((c) => !gone.has(c.eid)), ctOut = [...byId('ct-out+').values()].filter((c) => !gone.has(c.eid)), haveC = new Set(ct.map((c) => c.uid));
    const contacts = [...ct, ...ctOut.filter((c) => !haveC.has(c.id)).map((c) => ({ ...c, uid: c.id, pending: true }))].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    let mine = null; for (const e of LP) if (e.op === 'pgp-me=') mine = e.body;
    const keys = [...new Map(LP.filter((e) => e.op === 'pgp+' && !gone.has(e.id)).map((e) => [e.body.fp, { ...e.body, eid: e.id }])).values()];
    const rules = [...byId('rule+').values()].filter((r) => !gone.has(r.eid));
    // a conversation is a message and the messages that answer it, through the ids mail carries (Message-ID, In-Reply-To)
    const byMid = new Map(mail.filter((m) => m.mid).map((m) => [m.mid, m])), rootOf = (m) => { let x = m, n = 0; while (x.re && byMid.has(x.re) && n++ < 50) x = byMid.get(x.re); return x.id; };
    const groups = new Map(); for (const m of mail) { const k = rootOf(m); (groups.get(k) || groups.set(k, []).get(k)).push(m); }
    const known = new Set(contacts.flatMap((c) => strs(c.emails)));
    const own = new Set([...(mine && mine.email ? [mine.email] : []), ...mail.filter((m) => m.box === 'sent').map((m) => bare(m.from))]);
    const threads = [...groups].map(([id, msgs]) => { msgs.sort((a, b) => String(a.date).localeCompare(String(b.date))); const inb = msgs.filter((m) => m.box === 'in'), last = msgs[msgs.length - 1];
      return { id, msgs, last, inbound: inb, unread: inb.filter((m) => !state[m.id] || state[m.id] === 'unread').length, archived: inb.length > 0 && inb.every((m) => state[m.id] === 'archived'), needsReply: last.box === 'in' && !own.has(bare(last.from)) && state[last.id] !== 'archived' && (known.has(bare(last.from)) || msgs.some((m) => m.box === 'sent')) }; })   // someone you know, or a conversation you took part in: not a newsletter
      .sort((a, b) => String(b.last.date).localeCompare(String(a.last.date)));
    const accts = new Map(), helpers = new Map();
    const subStatus = new Map();
    for (const e of LP) { if (e.op === 'pim-acct=' && !gone.has(e.id) && e.body.sub) subStatus.set(e.body.id, e.body); else if (e.op === 'pim-acct=' && !gone.has(e.id)) { if (e.body.removed) accts.delete(e.body.id); else accts.set(e.body.id, e.body); } else if (e.op === 'pim-helper=') helpers.set(e.body.dev, e.body); }
    for (const [id, a] of [...accts]) if (!a.ok && [...accts.values()].some((b) => b.ok && b.address === a.address)) accts.delete(id);   // an attempt that did not work, once the same address has worked
    const asked = new Set(LP.filter((e) => e.op === 'pim-cred+' && !e.body.rm).map((e) => e.body.id));
    at = sig; return (v = { mail, mout, done, events, contacts, mine, keys, rules, state, threads, accts, helpers: [...helpers.values()], asked, sources, subStatus });
  };
})();
const strs = (a) => (Array.isArray(a) ? a : []).map(String);
const bare = (a) => { const m = /<([^<>\s]+@[^<>\s]+)>/.exec(a) || /([^\s<>"]+@[^\s<>"]+)/.exec(a); return m ? m[1].toLowerCase() : ''; };   // regex-ok: address framing
const nameOf = (a) => { const s = String(a).replace(/<[^>]*>/g, '').replace(/"/g, '').trim(); return s || bare(a) || 'Unknown'; };   // regex-ok: address framing
const whenText = (iso) => { const d = new Date(iso); if (!iso || Number.isNaN(d.getTime())) return ''; const n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() === n.getFullYear() ? {} : { year: 'numeric' }) }); };
const setupHint = () => '<div class="empty tight">' + (ENGINE.mirror ? '' : '<button class="b p" onclick="openLogins()">' + ic('plus') + ' Connect your email</button>') + '</div>';
async function copyHelper() {
  if (!mailShareOk()) return; const m = document.getElementById('hmsg');
  // the command carries a fresh invite link: show it as text the person can copy by hand, because the clipboard is not always there (an unfocused document refuses it)
  const show = (cmd, note) => {
    let box = document.getElementById('hcmd');
    if (!box) { box = document.createElement('textarea'); box.id = 'hcmd'; box.readOnly = true; box.rows = 5; box.setAttribute('aria-label', 'Helper command'); box.style.cssText = 'width:100%;margin-top:6px;font:12px/1.4 ui-monospace,monospace'; m.parentElement.appendChild(box); }
    box.value = cmd; box.select();
    if (m) m.textContent = note;
  };
  // the pasted command must run as pasted: it carries its own passphrase (the helper's store is encrypted with it, so save the first line for restarts)
  const pw = btoa(String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, '-').replace(/\//g, '_');
  try { const l = await ENGINE.share({ routes: DEFAULT_ROUTES }); const cmd = 'PW="' + pw + '"\nnode app/headless.mjs --dir ./node --passphrase "$PW" --join "' + l + '" --pim';
    const note = 'Run both lines on the device that stays on, from the app folder — and save the first line, it unlocks the helper every restart. The link opens this whole Foldbase, so keep it to yourself.';
    try { await navigator.clipboard.writeText(cmd); show(cmd, 'Copied. ' + note); }
    catch (e) { show(cmd, 'The browser would not let the page touch the clipboard, so copy the two lines below by hand. ' + note); }
  }
  catch (e) { if (m) m.textContent = 'Could not make the link: ' + e.message; }
}

const peopleHead = (title, actions) => '<div class="phead"><h1>' + esc(title) + '</h1><span class="pact">' + actions + '</span></div>';
const avatar = (who, lock) => '<i class="av">' + (lock ? ic(lock) : esc((nameOf(who).match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase())) + '</i>';   // regex-ok: first letter of a name for a badge
/* ---- Mail ---- */
const TABS = [['in', 'Inbox'], ['reply', 'Needs reply'], ['out', 'Sent'], ['arch', 'Archive']];
function threadRow(t) {
  const m = t.last, out = m.box === 'sent', who = out ? 'To ' + strs(m.to).map(nameOf).join(', ') : nameOf(m.from), sealed = armoredMail(m), unread = t.unread > 0;
  return '<div class="lrow"><button class="lmain mrow' + (unread ? ' unread' : '') + '" onclick="openThread(\'' + t.id + '\')">' + avatar(out ? strs(m.to)[0] || '?' : m.from, sealed ? 'lock-simple' : '') +
    '<span class="mt"><span class="l1"><b>' + esc(who) + (t.msgs.length > 1 ? ' <small class="cnt">' + t.msgs.length + '</small>' : '') + '</b><time>' + esc(whenText(m.date)) + '</time></span><em>' + esc(m.subj || '(no subject)') + '</em><small>' + esc(sealed ? 'Encrypted message' : String((m.part && ENGINE.blobs.has(m.part.h) && wantWords(m), wordsOf(m)) || '').replace(/\s+/g, ' ').slice(0, 110)) + '</small></span></button></div>';   // regex-ok: tidy whitespace for display
}
function vMail() {
  const P = PIM(), box = U.mbox || 'in', filt = U.macct && P.accts.has(U.macct) ? U.macct : '';
  const gm = typeof gmailSection === 'function';   // gmail-ui.js: the Gmail inbox, read-only, kept apart from the mail this space holds
  if (gm && gmailOpenId()) return gmailMessage(gmailOpenId());
  if (U.mid) { const t = P.threads.find((x) => x.id === U.mid); if (t) return vThread(t); }
  const waiting = P.mout.filter((o) => !P.done[o.id]), failed = P.mout.filter((o) => P.done[o.id] && !P.done[o.id].ok);
  const forAcct = (t) => !filt || t.msgs.some((m) => (m.acct || 'a0') === filt);
  const inbox = P.threads.filter((t) => forAcct(t) && t.inbound.length && !t.archived), pools = { in: inbox, reply: inbox.filter((t) => t.needsReply), out: P.threads.filter((t) => forAcct(t) && t.msgs.some((m) => m.box === 'sent')), arch: P.threads.filter((t) => forAcct(t) && t.archived) };
  const list = pools[box] || [];
  let h = peopleHead('Mail', (ENGINE.mirror ? '' : '<button class="tool solid wide-only" onclick="compose()">' + ic('plus') + ' Write</button>') + '<button class="tool icon" aria-label="Logins" onclick="openLogins()">' + ic('user') + '</button><button class="tool icon" aria-label="Rules" onclick="rulesSheet()">' + ic('sliders-horizontal') + '</button><button class="tool icon" aria-label="Keys" onclick="keysSheet()">' + ic('key') + '</button>');
  h += '<div class="dtabs">' + TABS.map(([k, n]) => '<button class="dtab' + (box === k ? ' on' : '') + '" onclick="U.mbox=\'' + k + '\';render()">' + n + (k === 'in' && pools.in.some((t) => t.unread) ? ' <span class="dc">' + pools.in.filter((t) => t.unread).length + '</span>' : k === 'reply' && pools.reply.length ? ' <span class="dc">' + pools.reply.length + '</span>' : '') + '</button>').join('') + '</div>';
  if (P.accts.size > 1) h += '<div class="chips" style="padding:2px 0 6px"><button class="chipb' + (filt ? '' : ' on') + '" onclick="U.macct=\'\';render()">All</button>' + [...P.accts.values()].map((a) => '<button class="chipb' + (filt === a.id ? ' on' : '') + '" onclick="U.macct=\'' + jq(a.id) + '\';render()">' + esc(a.label || a.address) + '</button>').join('') + '</div>';
  const seen = ENGINE.people().map((p) => p.name || p.device || 'a device'), S = window.PIM_SEAL, g = S && S.generation(ENGINE);
  if (g && !S.holdsKey(ENGINE)) h += '<div class="alert">' + ic('lock-simple') + ' This device does not have the key to your mail, so it cannot read or send it. On the device that made this Foldbase, open the network window, check this device\u2019s code, and choose \u201cThis is mine\u201d.</div>';
  else if (g) h += '<div class="note vis">' + ic('lock-simple') + ' Your mail is sealed: only your own devices that were marked as yours, and the helpers you approved, can read it. Mail from before it was sealed stays readable to anyone this Foldbase is shared with.</div>';
  if (!g && P.mail.length && seen.length) h += '<div class="note vis">' + ic('eye') + ' Everything in this Foldbase is readable by ' + esc(seen.slice(0, 3).join(', ')) + (seen.length > 3 ? ' and ' + (seen.length - 3) + ' more' : '') + '.' + (typeof ONE_SPACE !== 'undefined' && ONE_SPACE ? '' : ' <button class="b" onclick="if(confirm(\'Open a new, empty space for mail? Your mail here stays where it is; set up the helper for the new Foldbase.\'))switchSpace(createSpace(\'Mail\'))">Use a Foldbase of its own</button>') + '</div>';
  if (waiting.length) h += '<div class="note vis">' + ic('hourglass') + ' ' + waiting.length + ' waiting for your mail helper to send ' + (waiting.length === 1 ? 'it' : 'them') + '. It must be running.</div>';
  for (const o of failed) h += '<div class="alert">' + ic('warning') + ' “' + esc(o.subj || '(no subject)') + '” was not sent: ' + esc(P.done[o.id].err || 'unknown') + '</div>';
  if (box === 'out') h += waiting.map((o) => '<div class="lrow"><div class="lmain mrow">' + avatar(strs(o.to)[0] || '?', o.enc ? 'lock-simple' : '') + '<span class="mt"><span class="l1"><b>To ' + esc(strs(o.to).map(nameOf).join(', ')) + '</b><time>sending…</time></span><em>' + esc(o.subj || '(no subject)') + '</em><small>' + esc(o.enc ? 'Encrypted' : String(o.text || '').replace(/\s+/g, ' ').slice(0, 90)) + '</small></span></div></div>').join('');   // regex-ok: tidy whitespace for display
  if (gm && box === 'in') h += gmailSection();
  const onGmail = gm && box === 'in' && gmailOn();
  if (!P.mail.length && !waiting.length) return h + (onGmail || (gm && box === 'in' && gmailHere()) ? '' : setupHint());
  if (!list.length && onGmail) return h;
  if (!list.length && !(box === 'out' && waiting.length)) return h + '<div class="empty tight"><p class="note">' + (box === 'reply' ? 'Nothing is waiting for your answer.' : box === 'arch' ? 'Nothing archived.' : 'Nothing here.') + '</p></div>';
  return h + (box === 'in' ? mailTodos(pools.reply) : '') + list.slice(0, 200).map(threadRow).join('');
}
const isArmored = (t) => /^\s*-----BEGIN PGP MESSAGE-----/.test(String(t || ''));   // regex-ok: armor header
const SHOWN = {};   // decrypted words, kept in this page only: never written anywhere
// A message's words are not in the log, which only names them: they are fetched when it is opened. Messages written before this still carry their words.
const TEXTS = new Map(), LOADING = new Set();   // message id -> its words, or why they cannot be had
let redraw = 0;
const wordsOf = (m) => (!m.part ? String(m.text || '') : typeof TEXTS.get(m.id) === 'string' ? TEXTS.get(m.id) : null);
const armoredMail = (m) => !!m.pgp || isArmored(m.text);
async function loadWords(m) {
  const have = wordsOf(m); if (have !== null) return have;
  const words = new TextDecoder().decode(await (window.PIM_SEAL ? PIM_SEAL.readPart(ENGINE, m.part) : ENGINE.readSealed(m.part))); TEXTS.set(m.id, words); return words;
}
function wantWords(m) {
  if (!m.part || TEXTS.has(m.id) || LOADING.has(m.id)) return;
  LOADING.add(m.id);
  loadWords(m).catch((e) => TEXTS.set(m.id, { gap: e.gap || 'no-copy' })).finally(() => { LOADING.delete(m.id); redraw = redraw || setTimeout(() => { redraw = 0; render(); }, 40); });
}
async function fetchAttachment(hash) { snack('Downloading…'); if (!(await ENGINE.fetchFile(hash))) snack('It cannot be reached from here yet'); render(); }
const threadIds = (t) => t.msgs.map((m) => m.eid);
/** into the bin, for everyone who uses this Foldbase */
async function binThread(id) {
  const t = PIM().threads.find((x) => x.id === id); if (!t || ENGINE.mirror) return;
  if (!threadIds(t).every((e) => ENGINE.canDelete(e))) return delMore(threadIds(t));
  const done = []; for (const of of threadIds(t)) done.push(await appendQ('retract', { of, why: 'delete' })); U.mid = null; D = fold(); render();
  snack('Deleted', 'Undo', async () => { for (const r of done) await appendQ('retract', { of: r.id, why: 'undo' }); D = fold(); render(); });
}
/** deleted for good: the key of each message's words is destroyed, here and wherever it was kept. The log is not rewritten */
async function deleteThread(id) {
  const t = PIM().threads.find((x) => x.id === id); if (!t || ENGINE.mirror) return;
  if (!confirm('Delete this conversation for good? Its words cannot be brought back.')) return;
  const sent = new Set(t.msgs.map((m) => m.part && m.part.h).filter(Boolean)), asked = PIM().mout.filter((o) => o.part && sent.has(o.part.h));
  for (const m of [...t.msgs, ...asked]) { TEXTS.delete(m.id); delete SHOWN[m.id]; await appendQ('retract', { of: m.eid }); await appendQ('tomb+', { of: m.eid, kind: 'message' }); }
  U.mid = null; D = fold(); render();
}
async function openThread(id) {
  U.mid = id; const t = PIM().threads.find((x) => x.id === id);
  if (t) for (const m of t.msgs) if (TEXTS.get(m.id) && TEXTS.get(m.id).gap) TEXTS.delete(m.id);   // opening it again asks again
  if (t && !ENGINE.mirror) for (const m of t.inbound) if (!PIM().state[m.id] || PIM().state[m.id] === 'unread') await pimPut('mail-st+', { of: m.id, s: 'read' });
  D = fold(); render();
}
async function archiveThread(id, on) {
  const t = PIM().threads.find((x) => x.id === id); if (!t || ENGINE.mirror) return;
  for (const m of t.inbound) await pimPut('mail-st+', { of: m.id, s: on ? 'archived' : 'read' });
  D = fold(); U.mid = null; render(); snack(on ? 'Archived' : 'Moved back to the inbox', 'Undo', () => archiveThread(id, !on));
}
function threadMore(id) { const t = PIM().threads.find((x) => x.id === id); if (t) delMore(threadIds(t), { forever: () => deleteThread(id), done: () => { U.mid = null; render(); } }); }
function vThread(t) {
  const last = t.last;
  let h = '<div class="vhead"><button class="b g back" onclick="U.mid=null;render()" aria-label="Back">&#8249;</button><span class="nm">' + esc(last.subj || '(no subject)') + '</span>' +
    (ENGINE.mirror ? '' : '<button class="b g" aria-label="' + (t.archived ? 'Move to inbox' : 'Archive') + '" onclick="archiveThread(\'' + t.id + '\',' + !t.archived + ')">' + ic(t.archived ? 'arrow-counter-clockwise' : 'archive') + '</button><button class="b g" aria-label="Make a note" onclick="mailToNote(\'' + last.id + '\')">' + ic('note-pencil') + '</button><button class="b g" aria-label="Reply" onclick="compose(\'' + last.id + '\')">' + ic('arrow-u-up-left') + '</button>') +
    (threadIds(t).every((e) => ENGINE.canDelete(e)) ? '<button class="b g" aria-label="Delete" onclick="binThread(\'' + t.id + '\')">' + ic('trash') + '</button>' : '') + '<button class="b g" aria-label="More" onclick="threadMore(\'' + t.id + '\')">' + ic('dots') + '</button></div>';
  h += summaryCard(t);
  h += t.msgs.map((m) => vMessage(m)).join('');
  return '<div class="vfile mail">' + h + '</div>';
}
function vMessage(m) {
  const sealed = armoredMail(m), words = SHOWN[m.id], plain = wordsOf(m);
  if (plain === null && !words) wantWords(m);   // opening it is asking for it
  let h = '<div class="mhead"><b>' + esc(nameOf(m.from)) + '</b>' + (nameOf(m.from) === bare(m.from) ? '' : ' <small>' + esc(bare(m.from)) + '</small>') + '<br><small>To ' + esc(strs(m.to).map(nameOf).join(', ')) + (strs(m.cc).length ? ' · Cc ' + esc(strs(m.cc).map(nameOf).join(', ')) : '') + ' · ' + esc(whenText(m.date)) + '</small></div>';
  if (sealed && !words) h += '<div class="card mseal">' + ic('lock-simple') + ' <b>This message is encrypted.</b><div class="note">Opened here, on this device. The words are not saved anywhere.</div><div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="b p" onclick="openSealed(\'' + m.id + '\',false)">' + ic('key') + ' Open with my key</button><button class="b" onclick="openSealed(\'' + m.id + '\',true)">Open with a password</button></div><div id="mmsg-' + m.id + '" class="note"></div></div>';
  else if (!words && plain === null) h += '<p class="note" style="padding:0 16px">' + (TEXTS.get(m.id) ? 'The words of this message cannot be reached from here yet.' : 'Getting the message…') + '</p>';
  else h += '<pre class="mbody">' + esc(words ? words.text : plain) + '</pre>' + (words ? '<div class="note" style="padding:0 16px">' + (words.signatureOk ? ic('seal-check') + ' Signed by a key you hold.' : 'Not signed, or signed by a key you do not hold.') + '</div>' : '');
  const att = (Array.isArray(m.att) ? m.att : []).map((a) => ({ ...a, hash: a && typeof a.hash === 'string' && /^[0-9a-f]{64}$/.test(a.hash) ? a.hash : '' }));   // it goes into a handler, and another member may have written it   // regex-ok: a file's hash
  if (att.length) h += '<div class="atts">' + att.map((a, i) => { const f = a.hash && D.files.find((x) => x.hash === a.hash), pgp = /\.(pgp|gpg|asc)$/i.test(a.name || '');   // regex-ok: a file extension
    return '<div class="att">' + ic('paperclip') + '<span>' + esc(a.name || 'attachment') + '<small>' + esc(fmtSize(a.size || 0)) + '</small></span>' +
      (!a.hash ? '<small>too large to keep here</small>' : !BLOBS.has(a.hash) ? '<button class="b" onclick="fetchAttachment(\'' + a.hash + '\')">' + ic('download-simple') + ' Download</button>' : f ? '<button class="b" onclick="U.sel=\'files\';U.view=\'' + a.hash + '\';render()">Open</button>' : (pgp ? '<button class="b" onclick="saveAtt(\'' + m.id + '\',' + i + ',true)">' + ic('lock-simple') + ' Decrypt</button>' : '') + '<button class="b" onclick="saveAtt(\'' + m.id + '\',' + i + ')">Save to Files</button>') + '</div>'; }).join('') + '</div>';
  return '<div class="msg">' + h + '</div>';
}
async function saveAtt(mid, i, decrypt) {
  const m = PIM().mail.find((x) => x.id === mid), a = m && m.att[i], b = a && BLOBS.get(a.hash); if (!b || ENGINE.mirror) return;
  let bytes = a.k && window.PIM_SEAL ? await PIM_SEAL.openBytes(b.bytes, a.k) : b.bytes, name = a.name, type = a.type;   // an attachment sealed under its own key (pim-seal.mjs) is opened with it
  if (decrypt) {
    try { const how = confirm('OK: open it with your key.   Cancel: open it with a password.'), pass = askText(how ? 'Your key passphrase' : 'The password for this file'); if (pass == null) return;
      bytes = await (await cryptoLib()).decryptBytes(bytes, how ? { privateKey: PIM().mine.priv, passphrase: pass } : { password: pass }); name = name.replace(/\.(pgp|gpg|asc)$/i, '') || 'file'; type = ''; }   // regex-ok: a file extension
    catch (e) { return snack('It did not open: wrong passphrase or password, or it was not for you'); }
  }
  const hash = await putBlob(bytes, type), fe = await appendQ('file+', { ws: U.ws, hash, name, size: bytes.length, type, at: 'Today' });
  try { await ingest({ ws: U.ws, hash, name, type, eid: fe.id }); } catch (e) { console.warn(e); }
  D = fold(); U.sel = 'files'; U.view = hash; render();
}
async function mailToNote(mid) {
  const m = PIM().mail.find((x) => x.id === mid); if (!m || ENGINE.mirror) return;
  const plain = await loadWords(m).catch(() => '(its words could not be fetched)');
  const text = armoredMail(m) && SHOWN[m.id] ? SHOWN[m.id].text : armoredMail(m) ? '(encrypted: open it in Mail first)' : plain;
  const id = await newDoc('note', m.subj || 'Mail', 'From ' + nameOf(m.from) + ' <' + bare(m.from) + '>, ' + whenText(m.date) + '\n\n' + text); D = fold(); U.sel = 'doc:' + id; render();
}
async function cryptoLib() { return editorLib('crypto'); }
const askText = (q) => window.askFor(q);
async function openSealed(id, usePassword) {
  const m = PIM().mail.find((x) => x.id === id), P = PIM(), say = (t) => { const e = document.getElementById('mmsg-' + id); if (e) e.textContent = t; };
  try {
    const lib = await cryptoLib();
    const pass = await askText(usePassword ? 'The password for this message' : 'Your key passphrase'); if (pass == null) return;
    if (!usePassword && !P.mine) return say('You have no key yet. Open Keys to make one.');
    SHOWN[id] = await lib.decrypt(await loadWords(m), usePassword ? { password: pass } : { privateKey: P.mine.priv, passphrase: pass, senderKeys: P.keys.map((k) => k.armor) }); render();
  } catch (e) { say('It did not open: ' + (/passphrase|password|Session key|decrypt/i.test(String(e.message)) ? 'wrong passphrase or password, or it was not for you' : e.message)); }   // regex-ok: library error text
}

/* ---- summed up on this device (mail-summary.mjs): what a conversation says and what it asks of you. Kept in this page only; no reply is written ---- */
const SUMS = new Map(); let SUMMING = Promise.resolve();
const sumKey = (t) => t.id + '/' + t.last.id;   // a new message is a new reading
async function localModel() {
  const I = await import('./infer.mjs'), g = I.ollama({});
  const have = await g.models().catch(() => []); if (!have.length) return null;
  return { g, model: have[0] };   // typed gap: which installed model reads mail best is not measured; the runtime's first is taken
}
/* one conversation at a time: a model on this computer is one worker */
function sumThread(t) {
  if (!t || SUMS.has(sumKey(t))) return;
  const key = sumKey(t); SUMS.set(key, { busy: true });
  SUMMING = SUMMING.then(async () => {
    try {
      const L = await localModel(), S = L && await import('./mail-summary.mjs');
      if (!L) { SUMS.set(key, {}); return; }
      const parts = [];
      for (const m of t.msgs) {
        if (armoredMail(m) && !SHOWN[m.id]) continue;   // sealed until you open it
        const words = armoredMail(m) ? SHOWN[m.id].text : await loadWords(m).catch(() => null);
        if (words != null) parts.push({ from: nameOf(m.from), words });
      }
      SUMS.set(key, (await S.sumUp(L.g, L.model, parts)) || {});
    } catch (e) { console.warn('summary:', e && e.message || e); SUMS.set(key, {}); }
    if (U.sel === 'mail') render();
  });
}
function summaryCard(t) {
  sumThread(t);
  const s = SUMS.get(sumKey(t));
  if (!s || (!s.busy && !s.summary)) return '';
  if (s.busy) return '<div class="card msum"><div class="note">Reading…</div></div>';
  return '<div class="card msum"><p>' + esc(s.summary) + '</p>' + s.todos.map((x, i) => todoRow(t, s, x, i)).join('') + '</div>';
}
const todoRow = (t, s, x, i) => '<div class="msumt"><span>' + esc(x) + '</span>' + (ENGINE.mirror ? '' : (s.added || []).includes(i) ? '<em>' + ic('check') + '</em>' : '<button class="b g" aria-label="Add to To do" title="Add to To do" onclick="addTodo(\'' + t.id + '\',' + i + ')">' + ic('plus') + '</button>') + '</div>';
/* to-dos found in conversations that are waiting for you, above the inbox */
function mailTodos(waiting) {
  let h = '';
  for (const t of waiting) {
    sumThread(t);
    const s = SUMS.get(sumKey(t));
    if (s && s.todos) h += s.todos.map((x, i) => ((s.added || []).includes(i) ? '' : todoRow(t, s, x, i))).join('');
  }
  return h ? '<div class="gt">TO DO</div><div class="card msum">' + h + '</div>' : '';
}
/* added by your own tap: a line on your "To do" list, which is made the first time */
async function addTodo(tid, i) {
  const t = PIM().threads.find((x) => x.id === tid), s = t && SUMS.get(sumKey(t)); if (!s || !s.todos || ENGINE.mirror) return;
  let list = D.docs.find((d) => d.kind === 'note' && !d.archived && d.title === 'To do' && d.ws === U.ws);
  const id = list ? list.id : uid('d');
  if (!list) await appendQ('doc+', { id, ws: U.ws, title: 'To do', kind: 'note' });
  const last = list && list.blocks[list.blocks.length - 1];
  await act('blk+', { doc: id, id: uid('b'), after: last ? last.id : null, t: 'todo', x: s.todos[i] });
  (s.added = s.added || []).push(i); render(); snack('Added to To do');
}

/* ---- writing ---- */
let DRAFT = null;
function compose(replyTo, toList, files) {
  if (ENGINE.mirror) return;
  const P = PIM(), r = replyTo && P.mail.find((x) => x.id === replyTo);
  DRAFT = { att: (files || []).slice(), re: r ? r.mid : '', to: toList ? toList.join(', ') : r ? bare(r.from) : '', subj: r ? (/^re:/i.test(r.subj) ? r.subj : 'Re: ' + r.subj) : '', text: r ? '\n\n' + nameOf(r.from) + ' wrote:\n' + String(wordsOf(r) || '').split('\n').slice(0, 30).map((l) => '> ' + l).join('\n') : '' };   // regex-ok: subject prefix
  const emails = [...new Set(P.contacts.flatMap((c) => strs(c.emails)))];
  openSheet('<div class="fh u-mb6"><h2 class="shname">Write</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' +
    '<datalist id="mto">' + emails.map((e) => '<option value="' + esc(e) + '">').join('') + '</datalist>' +
    (P.accts.size > 1 ? '<select id="cfrom" class="txt u-mb8" aria-label="Send from">' + [...P.accts.values()].filter((a) => a.ok && a.mail).map((a) => '<option value="' + esc(a.id) + '"' + (a.id === (U.macct || (r && r.acct)) ? ' selected' : '') + '>From ' + esc(a.label || a.address) + ' &lt;' + esc(a.address) + '&gt;</option>').join('') + '</select>' : '') +
    '<input id="cto" class="txt" list="mto" aria-label="To (separate with commas)" placeholder="To" value="' + esc(DRAFT.to) + '" inputmode="email" autocomplete="off">' +
    '<input id="csub" class="txt u-mt8" aria-label="Subject" placeholder="Subject" value="' + esc(DRAFT.subj) + '">' +
    '<textarea id="ctxt" class="txt u-mt8 u-wide" aria-label="Message" rows="8">' + esc(DRAFT.text) + '</textarea>' +
    '<div id="catts" class="chips u-mt8"></div><select id="cattpick" class="txt u-mt6" aria-label="Attach a file from your Foldbase" onchange="attachPick(this)"><option value="">' + (D.files.length ? 'Attach a file…' : 'No files in this Foldbase to attach') + '</option>' + D.files.slice().reverse().slice(0, 100).map((f) => '<option value="' + f.hash + '">' + esc(f.name) + ' · ' + fmtSize(f.size || 0) + '</option>').join('') + '</select>' +
    '<label class="note" style="display:block;margin-top:8px">Protection <select id="cenc" class="txt" style="width:auto" onchange="encHint()"><option value="">None: readable by the mail provider</option><option value="key">Encrypt to their key</option><option value="pw">Encrypt with a password you tell them separately</option></select></label>' +
    '<div id="chint" class="note"></div><div id="cerr" class="note" style="color:var(--bad)"></div>' +
    '<button class="b p wide u-mt8" id="csend" onclick="sendMailNow()">' + ic('arrow-right') + ' Send</button>');
  document.getElementById('modal').classList.add('on'); if (matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches) document.getElementById('modal').classList.add('bottom');
  drawAtts(); focusId(DRAFT.to ? 'ctxt' : 'cto');
}
function drawAtts() { const e = document.getElementById('catts'); if (e) e.innerHTML = DRAFT.att.map((a, i) => '<span class="chipb on">' + ic('paperclip') + ' ' + esc(a.name) + ' <button class="b g" aria-label="Remove ' + esc(a.name) + '" onclick="DRAFT.att.splice(' + i + ',1);drawAtts()">' + ic('x') + '</button></span>').join(''); }
function attachPick(sel) { const f = D.files.find((x) => x.hash === sel.value); sel.value = ''; if (f && !DRAFT.att.some((a) => a.hash === f.hash)) { DRAFT.att.push({ hash: f.hash, name: f.name, type: f.type || '' }); drawAtts(); } }
function mailFile(hash) { const f = D.files.find((x) => x.hash === hash); if (f) { U.sel = 'mail'; U.mid = null; render(); compose(null, null, [{ hash, name: f.name, type: f.type || '' }]); } }
function encHint() { const v = document.getElementById('cenc').value, h = document.getElementById('chint'); h.textContent = v === 'key' ? 'Everyone you write to needs a key in Keys. Subject and who it is to stay readable; the words do not.' : v === 'pw' ? 'They open it with the password in any app that reads OpenPGP. Choose a long one, and send it another way.' : ''; }
async function sendMailNow() {
  const say = (t) => { document.getElementById('cerr').textContent = t; };
  const to = document.getElementById('cto').value.split(',').map((s) => s.trim()).filter(Boolean), subj = document.getElementById('csub').value.trim(), mode = document.getElementById('cenc').value; let text = document.getElementById('ctxt').value;
  if (!to.length || to.some((a) => !bare(a))) return say('Add at least one address, separated by commas.');
  const b = document.getElementById('csend'); b.disabled = true;
  try {
    let enc = '', files = (DRAFT.att || []).map((a) => ({ hash: a.hash, name: a.name, type: a.type }));
    if (mode) {
      const lib = await cryptoLib(), P = PIM(); enc = mode;
      if (mode === 'key') {
        const keys = to.map((a) => P.keys.find((k) => strs(k.emails).includes(bare(a)))); const missing = to.filter((a, i) => !keys[i]);
        if (missing.length) { b.disabled = false; return say('No key yet for ' + missing.map(bare).join(', ') + '. Add one in Keys, or choose a password.'); }
        let sign = null, pass = null; if (P.mine) { pass = await askText('Your key passphrase, to sign it (cancel to send unsigned)'); sign = pass == null ? null : P.mine.priv; }
        const recips = keys.map((k) => k.armor).concat(P.mine ? [P.mine.pub] : []);
        text = await lib.encrypt(text, { to: recips, signWith: sign, passphrase: pass });
        files = await sealFiles(lib, files, { to: recips });
      } else {
        const pw = await askText('A password for this message. Tell them it another way.'); if (!pw) { b.disabled = false; return; }
        text = await lib.encrypt(text, { password: pw });
        files = await sealFiles(lib, files, { password: pw });
      }
    }
    const part = await (window.PIM_SEAL ? PIM_SEAL.putPart(ENGINE, new TextEncoder().encode(String(text || ''))) : ENGINE.putSealed(new TextEncoder().encode(String(text || ''))));   // the request names the words, it does not hold them
    await pimAct('mail-out+', { id: uid('o'), acct: (document.getElementById('cfrom') || {}).value || '', to, cc: [], subj, part, pgp: isArmored(text), re: DRAFT ? DRAFT.re : '', enc, att: files }); closeM(); U.mid = null; U.mbox = 'out'; render();
  } catch (e) { say('Not sent: ' + (e && e.message || e)); b.disabled = false; }
}

/** each attached file encrypted the same way as the words, kept as a new file in the space and named .pgp */
async function sealFiles(lib, files, how) {
  const out = []; for (const a of files) { const b = BLOBS.get(a.hash); if (!b) throw new Error('the file ' + a.name + ' is not on this device yet'); const bytes = await lib.encryptBytes(b.bytes, how); out.push({ hash: await putBlob(bytes, 'application/pgp-encrypted'), name: a.name + '.pgp', type: 'application/pgp-encrypted' }); }
  return out;
}

/* ---- keys ---- */
function keysSheet() {
  const P = PIM(), mine = P.mine;
  bottomSheet('Keys',
    '<p class="note">An OpenPGP key lets you send and read encrypted mail with anyone whose program supports it. Your private key is stored locked with your passphrase; nobody, including this app, can open it without that.</p>' +
    (mine ? '<div class="card"><b>' + ic('key') + ' Your key</b><div class="note">' + esc(mine.email || '') + ' · ' + esc(String(mine.fp || '').toUpperCase().match(/.{1,4}/g)?.join(' ') || '') + '</div><button class="b" onclick="copyMyKey()">' + ic('link') + ' Copy my public key</button></div>' :   // regex-ok: fingerprint grouping
      '<div class="card"><b>Make your key</b><input id="kname" class="txt u-mt6" placeholder="Your name" aria-label="Your name"><input id="kmail" class="txt u-mt6" placeholder="Your email address" aria-label="Your email address"><input id="kpass" class="txt u-mt6" type="password" placeholder="A passphrase you will remember" aria-label="Passphrase"><button class="b p wide u-mt8" onclick="makeMyKey()">Make key</button><div id="kerr" class="note"></div></div>') +
    '<div class="card"><b>People\'s keys</b>' + (P.keys.length ? P.keys.map((k) => '<div class="ver"><span>' + esc(strs(k.emails).join(', ')) + '<br><small>' + esc(String(k.fp).slice(0, 16).toUpperCase()) + '…</small></span><button class="b g" aria-label="Remove" onclick="act(\'retract\',{of:\'' + k.eid + '\'});closeM()">' + ic('trash') + '</button></div>').join('') : '<div class="note">None yet.</div>') +
    '<textarea id="kpaste" class="txt u-mt8 u-wide" rows="4" placeholder="Paste a public key here" aria-label="Paste a public key"></textarea><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><button class="b" onclick="addKey()">Add this key</button><input id="kfind" class="txt u-grow u-minw150" placeholder="or an address to look up" aria-label="Look up an address"><button class="b" onclick="findKey()">Look up</button></div><div id="kmsg" class="note"></div></div>');
}
const kmsg = (t) => { const e = document.getElementById('kmsg') || document.getElementById('kerr'); if (e) e.textContent = t; };
async function makeMyKey() {
  const name = document.getElementById('kname').value.trim(), email = bare(document.getElementById('kmail').value), pass = document.getElementById('kpass').value;
  if (!name || !email || pass.length < 8) return kmsg('A name, an address and a passphrase of at least 8 characters.');
  kmsg('Making your key…');
  try { const k = await (await cryptoLib()).makeKey(name, email, pass); await appendQ('pgp-me=', { pub: k.publicKey, priv: k.privateKey, fp: k.fp, email }); D = fold(); closeM(); keysSheet(); } catch (e) { kmsg('Could not make a key: ' + e.message); }
}
async function addKey(armored) {
  try { const k = await (await cryptoLib()).readPublic(armored || document.getElementById('kpaste').value); await appendQ('pgp+', { fp: k.fp, emails: k.emails, armor: k.armor }); D = fold(); closeM(); keysSheet(); } catch (e) { kmsg('That is not a usable public key: ' + e.message); }
}
async function findKey() {
  const a = bare(document.getElementById('kfind').value); if (!a) return kmsg('Type an address.');
  if (guard('private')) return kmsg('Looking up keys is off while "Use no outside services" is on.');
  kmsg('Asking keys.openpgp.org for ' + a + ' (it will see this address)…');
  try { const r = await fetch('https://keys.openpgp.org/vks/v1/by-email/' + encodeURIComponent(a)); if (!r.ok) return kmsg('No published key for ' + a + '. They can send you theirs.'); await addKey(await r.text()); } catch (e) { kmsg('Could not reach the key server: ' + e.message); }
}
function copyMyKey() { const k = PIM().mine; if (k) navigator.clipboard.writeText(k.pub).then(() => kmsg('Copied. Send it to anyone who should write to you encrypted.')); }

/* ---- Calendar: a real calendar (month, week, day, list) over every calendar you add: kept here, followed by a link, imported from a file, or on a CalDAV server ---- */
const hiddenCals = () => { try { return new Set(JSON.parse(localStorage.getItem('eodb-cal-hidden') || '[]')); } catch (e) { return new Set(); } };
const icsDate = (iso, allDay) => (allDay ? String(iso).slice(0, 10).split('-').join('') : String(iso).replace(/[-:]/g, '').replace(/\.\d+/, ''));   // regex-ok: iCalendar date
/** the rule the grid may draw: daily at the most. One that comes round every second, or never moves on, would hold the page for ever; its event is shown once */
const gridRule = (r) => { const s = String(r || '').split('\n')[0].split('\r')[0].slice(0, 500); return /FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/i.test(s) && !/BY(HOUR|MINUTE|SECOND)=|INTERVAL=0*(;|$)/i.test(s) ? s : ''; };   // regex-ok: iCalendar rule
/** the events as the calendar grid takes them: repeating ones as a rule, the person's own calendars draggable */
function gridEvents() {
  const P = PIM(), hide = hiddenCals(), out = [];
  for (const e of P.events) {
    const src = P.sources.get(e.sid) || { color: CAL_COLORS[0], kind: 'caldav' }; if (hide.has(e.sid)) continue;
    const base = { id: e.id, title: e.title || '(no title)', allDay: !!e.allDay, color: src.color, editable: src.kind === 'local', extendedProps: { sid: e.sid } };
    const rule = gridRule(e.repeats);
    if (rule && !e.pending) {
      const dur = e.end && !e.allDay ? Math.max(0, new Date(e.end) - new Date(e.start)) : 0;
      out.push({ ...base, rrule: (e.allDay ? 'DTSTART;VALUE=DATE:' : 'DTSTART:') + icsDate(e.start, e.allDay) + '\nRRULE:' + rule, ...(dur ? { duration: dur } : {}), editable: false });
    } else out.push({ ...base, start: e.start, ...(e.end ? { end: e.end } : {}) });
  }
  return out;
}
let CAL = null;
const calKey = () => (U.sel === 'calendar' ? ['cal', isDark(), [...hiddenCals()].join(',')].join('|') : null);
const calSig = () => JSON.stringify(gridEvents());
function closeCalendar() { const c = CAL; CAL = null; if (!c) return; try { c.api.destroy(); } catch (e) { /* gone */ } c.el.remove(); }
async function mountCalendar() {
  const slot = document.getElementById('calhost');
  if (!slot) { closeCalendar(); return; }
  if (CAL) { if (CAL.el.parentNode !== slot) slot.appendChild(CAL.el); CAL.key = calKey(); CAL.refresh && CAL.refresh(); CAL.api.size(); return; }
  const el = document.createElement('div'); el.className = 'calgrid'; slot.appendChild(el);
  const me = CAL = { el, api: null, sig: '' };
  try {
    const lib = await editorLib('calendar'); if (CAL !== me) return;
    me.api = lib.mount(el, { events: gridEvents(), phone: matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches, onSelect: (r) => { if (!ENGINE.mirror) eventForm(null, r); }, onClick: (id) => eventSheet(id),
      onMove: (id, start, end, allDay, revert) => moveEvent(id, start, end, allDay, revert) });
    me.sig = calSig(); me.key = calKey(); me.refresh = () => { const sig = calSig(); if (sig !== me.sig) { me.sig = sig; me.api.setEvents(gridEvents()); } };
  } catch (e) { el.textContent = 'The calendar could not be loaded: ' + (e && e.message || e); if (CAL === me) CAL = null; }
}
function vCalendar() {
  const P = PIM();
  let h = peopleHead('Calendar', '<button class="tool icon" aria-label="Calendars" onclick="calendarsSheet()">' + ic('list-checks') + '</button>' + (ENGINE.mirror ? '' : '<button class="tool solid wide-only" onclick="newEvent()">' + ic('plus') + ' New event</button>'));
  if (!P.sources.size) h += '<div class="empty tight"><p class="note" style="max-width:34em;margin:0 auto">Add the calendars you use: follow one by its link (Outlook, holidays, sports), import a file, keep one here, or connect one from iCloud, Fastmail or Nextcloud.</p>' + (ENGINE.mirror ? '' : '<button class="b p u-mt10" onclick="addCalendarSheet()">' + ic('plus') + ' Add a calendar</button>') + '</div>';
  return h + '<div id="calhost" class="calhost"></div>';
}
function srcWritable() { return [...PIM().sources.values()].filter((x) => x.writable); }
function eventSheet(id) {
  const P = PIM(), e = P.events.find((x) => x.id === id); if (!e) return; const src = P.sources.get(e.sid) || { name: e.cal || 'Calendar', kind: 'caldav', color: CAL_COLORS[0] };
  const t = (x) => new Date(x).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), d = (x) => new Date(x).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  bottomSheet(e.title || '(no title)', '<div class="evd"><i class="cdot" style="background:' + esc(src.color) + '"></i><span>' + esc(src.name) + (src.kind === 'ics' ? ' · followed' : '') + '</span></div><p>' + (e.allDay ? esc(d(e.start + 'T12:00:00')) + ', all day' : esc(d(e.start)) + '<br>' + esc(t(e.start)) + (e.end ? ' – ' + esc(t(e.end)) : '')) + (e.repeats ? '<br><small>Repeats</small>' : '') + '</p>' + (e.place ? '<p>' + ic('map-pin') + ' ' + esc(e.place) + '</p>' : '') + (e.notes ? '<p class="note" style="white-space:pre-wrap">' + esc(e.notes) + '</p>' : '') +
    (ENGINE.mirror ? '' : src.kind === 'local' ? '<div style="display:flex;gap:8px;margin-top:10px"><button class="b p" onclick="closeM();eventForm(\'' + e.id + '\')">' + ic('note-pencil') + ' Edit</button><button class="b" onclick="deleteEvent(\'' + e.id + '\')">' + ic('trash') + ' Delete</button></div>' : '<p class="note">This calendar is managed elsewhere, so it is read-only here.</p>'));
}
function newEvent() { eventForm(null); }
function eventForm(id, range) {
  const P = PIM(), ex = id && P.events.find((x) => x.id === id), w = srcWritable();
  if (!w.length) return addCalendarSheet('Make a calendar to keep your events in first.');
  const start = ex ? new Date(ex.start) : range ? new Date(range.start) : new Date(Date.now() + 36e5 - ((Date.now() + 36e5) % 36e5)), all = ex ? ex.allDay : range ? range.allDay : false;
  const day = (d) => (all && ex ? String(ex.start).slice(0, 10) : d.toLocaleDateString('en-CA')), tm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const end = ex && ex.end ? new Date(ex.end) : range && range.end && !range.allDay ? new Date(range.end) : new Date(start.getTime() + 36e5);
  bottomSheet(ex ? 'Edit event' : 'New event', '<input id="etitle" class="txt" placeholder="Title" aria-label="Title" value="' + esc(ex ? ex.title : '') + '">' +
    '<select id="esrc" class="txt u-mt8" aria-label="Calendar">' + w.map((x) => '<option value="' + esc(x.id) + '"' + ((ex ? ex.sid : U.calnew) === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' +
    '<div class="ewhen"><input id="eday" class="txt" type="date" value="' + day(start) + '" aria-label="Day"><input id="etime" class="txt" type="time" value="' + tm(start) + '" aria-label="From"><input id="eend" class="txt" type="time" value="' + tm(end) + '" aria-label="To"></div>' +
    '<label class="note" style="display:block;margin-top:6px"><input id="eall" type="checkbox"' + (all ? ' checked' : '') + '> All day</label><input id="eplace" class="txt u-mt6" placeholder="Place" aria-label="Place" value="' + esc(ex ? ex.place : '') + '"><textarea id="enotes" class="txt u-mt6 u-wide" rows="2" placeholder="Notes" aria-label="Notes">' + esc(ex ? ex.notes : '') + '</textarea><div id="eerr" class="note" style="color:var(--bad)"></div><button class="b p wide u-mt8" onclick="saveEvent(' + (ex ? "'" + ex.id + "'" : 'null') + ')">' + (ex ? 'Save' : 'Add') + '</button>');
  // Tor Browser reports UTC wherever the person is, so a time typed as local would be saved hours out
  if (['Atlantic/Reykjavik', 'UTC', 'Etc/UTC'].includes(Intl.DateTimeFormat().resolvedOptions().timeZone)) document.getElementById('etime').parentNode.insertAdjacentHTML('afterend', '<div class="note u-mt6">This browser says its time zone is UTC, so enter times in UTC.</div>');
  focusId('etitle');
}
async function saveEvent(id) {
  const P = PIM(), title = document.getElementById('etitle').value.trim(), sid = document.getElementById('esrc').value, day = document.getElementById('eday').value, from = document.getElementById('etime').value, to = document.getElementById('eend').value, all = document.getElementById('eall').checked, src = P.sources.get(sid);
  if (!title || !day || !src) return (document.getElementById('eerr').textContent = 'A title and a day.');
  const start = all ? day : new Date(day + 'T' + (from || '09:00')).toISOString(); let end = all ? '' : new Date(day + 'T' + (to || from || '10:00')).toISOString(); if (!all && end <= start) end = new Date(new Date(start).getTime() + 36e5).toISOString();
  const body = { id: id || uid('ev') + Date.now().toString(36), title, start, end, allDay: all, place: document.getElementById('eplace').value.trim(), notes: document.getElementById('enotes').value.trim(), repeats: '', cancelled: false };
  U.calnew = sid;
  if (src.kind === 'local') await pimAct('cal+', { ...body, uid: body.id, src: sid, cal: src.name });
  else await pimAct('cal-out+', { id: body.id, acct: src.acct, cal: src.cal, title, start, end, allDay: all, place: body.place, notes: body.notes });
  closeM();
}
async function moveEvent(id, start, end, allDay, revert) {
  const e = PIM().events.find((x) => x.id === id), src = e && PIM().sources.get(e.sid); if (!e || !src || src.kind !== 'local' || ENGINE.mirror) return revert && revert();
  const iso = (d) => (allDay ? d.toLocaleDateString('en-CA') : d.toISOString());
  await pimAct('cal+', { id: e.id, uid: e.uid || e.id, src: e.sid, cal: src.name, title: e.title, start: iso(start), end: end ? iso(end) : '', allDay, place: e.place || '', notes: e.notes || '', repeats: e.repeats || '', cancelled: false });
}
async function deleteEvent(id) { const e = PIM().events.find((x) => x.id === id); if (!e) return; await pimAct('cal+', { ...e, cancelled: true, eid: undefined, sid: undefined, pending: undefined }); closeM(); snack('Deleted “' + String(e.title).slice(0, 30) + '”', 'Undo', () => act('cal+', { ...e, cancelled: false, eid: undefined, sid: undefined, pending: undefined })); }

/* ---- the calendars themselves ---- */
function calendarsSheet() {
  const P = PIM(), hide = hiddenCals(), list = [...P.sources.values()];
  bottomSheet('Calendars', (list.length ? list.map((x) => { const st = P.subStatus.get(x.id); return '<div class="ver"><label class="calrow"><input type="checkbox" ' + (hide.has(x.id) ? '' : 'checked') + ' onchange="toggleCal(this.dataset.id)" data-id="' + esc(x.id) + '"><i class="cdot" style="background:' + esc(x.color) + '"></i><span><b>' + esc(x.name) + '</b><small>' + (x.kind === 'local' ? 'Kept here' : x.kind === 'ics' ? (st ? (st.ok ? 'Followed · ' + (st.found > st.count ? 'the newest ' + st.count + ' of ' + st.found : (st.count ?? '')) + ' events' : '<span style="color:var(--bad)">' + esc(st.err) + '</span>') : (hostFetch() ? 'Followed · waiting to be read' : 'Followed · waiting for your helper')) : 'From your login') + '</small></span></label>' + (x.kind === 'ics' && !ENGINE.mirror && hostFetch() ? '<button class="b g" aria-label="Refresh ' + esc(x.name) + '" onclick="refreshOne(this.dataset.id)" data-id="' + esc(x.id) + '">' + ic('arrow-clockwise') + '</button>' : '') + (ENGINE.mirror || x.kind === 'caldav' ? '' : '<button class="b g" aria-label="Remove ' + esc(x.name) + '" onclick="removeCalendar(this.dataset.id)" data-id="' + esc(x.id) + '">' + ic('trash') + '</button>') + '</div>'; }).join('') : '<p class="note">No calendars yet.</p>') + (ENGINE.mirror ? '' : '<button class="b p wide u-mt10" onclick="addCalendarSheet()">' + ic('plus') + ' Add a calendar</button>'));
}
function toggleCal(id) { const h = hiddenCals(); if (h.has(id)) h.delete(id); else h.add(id); localStorage.setItem('eodb-cal-hidden', JSON.stringify([...h])); render(); }
async function removeCalendar(id) { const x = PIM().sources.get(id); if (!x || !confirm('Remove “' + x.name + '” and its events from this Foldbase?')) return; await act('retract', { of: x.eid }); for (const e of PIM().events.filter((v) => v.sid === id)) await appendQ('retract', { of: e.eid, why: 'cascade' }); D = fold(); closeM(); render(); }
function addCalendarSheet(why) {
  bottomSheet('Add a calendar', (why ? '<p class="note">' + esc(why) + '</p>' : '') +
    '<button class="srow" onclick="followSheet()">' + ic('link') + '<span>Follow a link<small>Outlook, holidays, sports: any calendar with an .ics or webcal address</small></span></button>' +
    '<button class="srow" onclick="importIcs()">' + ic('upload-simple') + '<span>Import a file<small>An .ics file, kept here</small></span></button>' +
    '<button class="srow" onclick="localSheet()">' + ic('calendar-plus') + '<span>A calendar kept here<small>Yours alone, no login needed</small></span></button>' +
    '<button class="srow" onclick="addAccount(\'caldav\')">' + ic('cloud') + '<span>Add a calendar login<small>iCloud, Fastmail, Nextcloud, or any CalDAV address</small></span></button>');
}
const COLOR_PICK = (id) => '<div class="swatches" id="' + id + '">' + CAL_COLORS.map((c, i) => '<button type="button" class="sw' + (i ? '' : ' on') + '" data-c="' + c + '" style="background:' + c + '" aria-label="Colour ' + (i + 1) + '" onclick="for(const b of this.parentNode.children)b.classList.toggle(\'on\',b===this)"></button>').join('') + '</div>';
const pickedColor = (id) => (document.querySelector('#' + id + ' .sw.on') || {}).dataset?.c || CAL_COLORS[0];
function localSheet() { bottomSheet('A calendar kept here', '<input id="lname" class="txt" placeholder="Name, e.g. Home" aria-label="Name">' + COLOR_PICK('lcol') + '<button class="b p wide u-mt8" onclick="saveLocal()">Make calendar</button>'); focusId('lname'); }
async function saveLocal() { const name = document.getElementById('lname').value.trim(); if (!name) return; U.calnew = uid('c') + Date.now().toString(36); await pimPut('calsrc+', { id: U.calnew, kind: 'local', name, color: pickedColor('lcol') }); D = fold(); closeM(); render(); }
function followSheet() {
  bottomSheet('Follow a link', '<input id="furl" class="txt" placeholder="webcal:// or https:// address" aria-label="Calendar address" inputmode="url" autocapitalize="off"><input id="fname" class="txt u-mt8" placeholder="Name, e.g. Holidays" aria-label="Name">' + COLOR_PICK('fcol') +
    '<p class="note">Outlook: open Publish calendar and copy the ICS link. It is looked at again every hour while this app is open.</p><div id="ferr" class="note" style="color:var(--bad)"></div><button class="b p wide" id="fok" onclick="saveFollow()">Follow</button>' + (hostFetch() ? '' : helperNote()));
  focusId('furl');
}
async function saveFollow() {
  const url = document.getElementById('furl').value.trim(), name = document.getElementById('fname').value.trim(), say = (t) => { const e = document.getElementById('ferr'); if (e) e.textContent = t; };
  if (!/^(https?|webcal):\/\/\S+$/i.test(url)) return say('A web address that starts with webcal:// or https://');   // regex-ok: a web address
  const b = document.getElementById('fok'); if (b) b.disabled = true; say('Reading it…');
  let text; try { text = await feedText(url); } catch (e) { if (b) b.disabled = false; return say(e.message || String(e)); }
  const { parseEvents } = await import('./dav.mjs'); if (!parseEvents(text).length) { if (b) b.disabled = false; return say('That address did not return a calendar with events in it.'); }
  const src = { id: uid('c') + Date.now().toString(36), kind: 'ics', name: name || new URL(url.replace(/^webcal/i, 'http')).hostname, url, color: pickedColor('fcol') };   // regex-ok: a web address scheme
  await pimPut('calsrc+', src); D = fold();
  try { const plan = await syncSource(src, text); closeM(); render(); snack('Added ' + plan.add.length + ' events to “' + src.name + '”'); } catch (e) { closeM(); render(); snack('Followed, but reading it failed: ' + (e && e.message || e)); }
}
/* A calendar address is read by whoever can reach it: the desktop app hands the page a fetch that is not held to a site's browser rules; a plain
   browser tries directly and, if the site refuses, says what else works. A helper, if there is one, also keeps these up to date. */
const hostFetch = () => { const h = window.foldbaseHost || (window.parent !== window && window.parent.foldbaseHost); return h && h.fetchText ? h.fetchText : null; };
async function feedText(url) {
  const u = String(url).replace(/^webcal/i, 'http'), host = hostFetch();   // regex-ok: a web address scheme
  if (host) { const r = await host(u); if (r.status >= 200 && r.status < 300) return r.body; throw new Error('The address answered ' + (r.status || 'with an error') + (r.status === 0 && r.body ? ': ' + r.body : '') + '.'); }
  try { const r = await fetch(u); if (!r.ok) throw new Error('The address answered ' + r.status + '.'); return await r.text(); }
  catch (e) { throw new Error(/answered/.test(String(e.message)) ? e.message : 'This browser is not allowed to read that address. The desktop app can, or a helper can; or download the .ics file and import it.'); }
}
const SUB_MS = 60 * 60 * 1000;
function synced() { try { return JSON.parse(localStorage.getItem('eodb-cal-synced') || '{}'); } catch { return {}; } }
async function syncSource(src, text) {
  const { planFeed } = await import('./subscribe.mjs'), { sha } = await import('./engine.mjs'), te = new TextEncoder();
  const held = PIM().events.filter((e) => e.sid === src.id), plan = planFeed({ text: text ?? await feedText(src.url), source: src, held, idOf: (t) => 'e' + sha(te.encode(t)).slice(0, 14) });
  for (const body of plan.add) await pimPut('cal+', body);
  for (const of of plan.retract) await appendQ('retract', { of, why: 'feed' });
  await pimPut('pim-acct=', { id: src.id, label: src.name, address: new URL(String(src.url).replace(/^webcal/i, 'http')).host, ok: true, err: '', at: Date.now(), sub: true, count: plan.count, found: plan.found });   // regex-ok: a web address scheme
  const m = synced(); m[src.id] = Date.now(); localStorage.setItem('eodb-cal-synced', JSON.stringify(m));
  D = fold(); return plan;
}
async function refreshFollowed(force) {
  if (!ENGINE || ENGINE.mirror || !hostFetch()) return; const m = synced(); let any = false;   // boot slow or failed: there is nothing to sync against yet
  for (const src of PIM().sources.values()) {
    if (src.kind !== 'ics' || !src.url || (!force && Date.now() - (m[src.id] || 0) < SUB_MS)) continue;
    try { await syncSource(src); any = true; } catch (e) {
      const m2 = synced(); m2[src.id] = Date.now() - SUB_MS + 5 * 60 * 1000; localStorage.setItem('eodb-cal-synced', JSON.stringify(m2));   // try again in five minutes
      await pimPut('pim-acct=', { id: src.id, label: src.name, address: String(src.url).slice(0, 60), ok: false, err: String(e && e.message || e), at: Date.now(), sub: true }); D = fold(); any = true;
    }
  }
  if (any) render();
}
async function refreshOne(id) { const src = PIM().sources.get(id); if (!src) return; try { const plan = await syncSource(src); snack(plan.add.length || plan.retract.length ? 'Updated “' + src.name + '”' : '“' + src.name + '” is up to date'); } catch (e) { snack('Could not read it: ' + (e && e.message || e)); } render(); calendarsSheet(); }
setTimeout(() => refreshFollowed(false), 8000); setInterval(() => refreshFollowed(false), 10 * 60 * 1000);
function importIcs() {
  const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = '.ics,text/calendar';
  i.onchange = () => importIcsFiles([...i.files]);
  i.click();
}
async function importIcsFiles(files) {
  let events = 0, all = 0, made = 0;
  for (const f of files) {
    try {
      const { parseEvents, keepNewest } = await import('./dav.mjs'), { kept: evs, found } = keepNewest(parseEvents(await f.text()), 2000); if (!evs.length) { snack('No events in ' + f.name); continue; }
      const sid = uid('c') + Date.now().toString(36), name = f.name.replace(/\.[^.]+$/, '') || 'Imported';
      await pimPut('calsrc+', { id: sid, kind: 'local', name, color: CAL_COLORS[Math.floor(Math.random() * CAL_COLORS.length)] });
      for (const e of evs) await pimPut('cal+', { id: uid('ev') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), uid: e.uid, src: sid, cal: name, title: e.title, start: e.start, end: e.end, allDay: e.allDay, place: e.place, notes: e.notes, repeats: e.repeats, cancelled: e.cancelled });
      events += evs.length; all += found; made++;
    } catch (e) { snack('That file could not be read: ' + (e && e.message || e)); }
  }
  if (made) { D = fold(); closeM(); render(); snack('Added ' + (all > events ? 'the newest ' + events + ' of ' + all : events) + ' events' + (made > 1 ? ' in ' + made + ' calendars' : '')); }
}
// dropping .ics files onto the Calendar page imports them
addEventListener('dragover', (e) => { if (U.sel === 'calendar' && !ENGINE.mirror && [...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (U.sel !== 'calendar' || ENGINE.mirror) return; const files = [...(e.dataTransfer?.files || [])].filter((f) => /\.ics$/i.test(f.name) || f.type === 'text/calendar'); if (!files.length) return; e.preventDefault(); importIcsFiles(files); });   // regex-ok: a file name

const dayKey = (e) => (e.allDay ? String(e.start).slice(0, 10) : new Date(e.start).toLocaleDateString('en-CA'));

/* ---- Contacts ---- */
const digits = (t) => [...String(t)].filter((c) => c >= '0' && c <= '9').join('');
function vContacts() {
  if (U.pid && PIM().contacts.some((c) => c.id === U.pid)) return vPerson(PIM().contacts.find((c) => c.id === U.pid));
  const P = PIM(), q = (U.cq || '').toLowerCase().trim(), n = digits(q), most = U.cmost || 200, list = P.contacts.filter((c) => !q || (String(c.name) + ' ' + strs(c.emails).join(' ') + ' ' + (c.org || '')).toLowerCase().includes(q) || (n.length > 2 && strs(c.phones).some((t) => digits(t).includes(n))));
  let h = peopleHead('Contacts', ENGINE.mirror ? '' : '<button class="tool" onclick="contactsImport()">' + ic('download-simple') + ' Import</button><button class="tool solid wide-only" onclick="newContact()">' + ic('plus') + ' New contact</button>');
  if (!P.contacts.length) return h + (ENGINE.mirror ? '' : '<div class="iask">' + ic('users-three') + '<h1>No contacts yet</h1><button class="b p" onclick="contactsImport()">Import</button><button class="b" onclick="newContact()">Add one</button></div>');
  h += '<input class="txt" id="cqs" placeholder="Search contacts" aria-label="Search contacts" value="' + esc(U.cq || '') + '" oninput="U.cq=this.value;render();focusId(\'cqs\')" style="margin:0 0 4px">';
  if (!list.length) return h + '<div class="empty tight"><p class="note">Nobody by that name.</p></div>';
  return h + list.slice(0, most).map((c) => { const key = P.keys.some((k) => strs(k.emails).some((e) => strs(c.emails).includes(e))), sub = [strs(c.emails)[0] || strs(c.phones)[0] || '', c.org, key ? 'has a key' : '', c.gid ? 'Google' : '', c.pending && !c.gid && c.acct !== 'here' && P.accts.size ? 'not on your mail account yet' : ''].filter(Boolean).join(' · ');
    return '<div class="lrow"><button class="lmain" data-c="' + esc(c.id) + '" onclick="U.pid=this.dataset.c;render()">' + avatar(c.name || strs(c.emails)[0] || '?') + '<span class="mt"><b>' + esc(c.name || strs(c.emails)[0] || strs(c.phones)[0] || 'No name') + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span></button></div>'; }).join('')
    + (list.length > most ? '<button class="b wide u-mt8" onclick="U.cmost=' + (most + 500) + ';render()">' + (list.length - most) + ' more</button>' : '');
}
/* bringing an address book in (contacts-import.mjs): a file, the phone's own picker, or who mail already goes to. `acct: 'here'` is no mail account, so no helper
   (pim.mjs) ever sends these to one */
function contactsImport() {
  const pick = !!(navigator.contacts && navigator.contacts.select);
  bottomSheet('Import contacts', '<div class="ibox">' + (contactsGoogleCan() ? '<button class="srow" onclick="contactsGoogle()">' + ic('user') + '<span>From Google<small>Kept up to date</small></span></button>' : '') + (pick ? '<button class="srow" onclick="contactsPick()">' + ic('phone') + '<span>From this phone</span></button>' : '') + '<label class="srow">' + ic('file') + '<span>From a file<small>.vcf or .csv</small></span><input type="file" accept=".vcf,.csv,text/vcard,text/csv" multiple hidden onchange="contactsFiles([...this.files])"></label>'
    + (PIM().mail.length ? '<button class="srow" onclick="contactsFromMail()">' + ic('envelope') + '<span>From mail</span></button>' : '') + '</div>');
}
async function contactsTake(list) {
  const I = await import('./contacts-import.mjs'), { add, change } = I.sortOut(PIM().contacts, list); let n = 0;
  if (!await keepNow()) return;
  for (const c of [...add, ...change]) await pimPut('ct-out+', { id: c.id || uid('ct') + Date.now().toString(36) + n, name: c.name || c.emails[0] || c.phones[0] || '', emails: c.emails, phones: c.phones, org: c.org || '', notes: c.notes || '', book: c.book || '', ...(c.gid ? { gid: c.gid, adopted: !!c.adopted, acct: 'google' } : { acct: 'here' }) }).then(() => n++);
  D = fold(); closeM(); render(); snack(!list.length ? 'No contacts there' : add.length + ' added' + (change.length ? ', ' + change.length + ' updated' : ''));
}
async function contactsFiles(files) { try { const I = await import('./contacts-import.mjs'), l = []; for (const f of files) l.push(...I.fromFile(I.textOf(await f.arrayBuffer()))); await contactsTake(l); } catch (e) { alert('That file could not be read: ' + (e && e.message || e)); } }
async function contactsPick() { try { const I = await import('./contacts-import.mjs'); await contactsTake(I.fromPicker(await navigator.contacts.select(['name', 'email', 'tel'], { multiple: true }))); } catch (e) { alert(e && e.message || e); } }
/* from Google (contacts-google.mjs), for those signed in with their own Google app. The desktop app keeps its sign-in, so it stays up to date by itself; a browser's
   does too where their key is on the device (google-ui.js googleRenew); without it the sign-in lasts an hour, and it is brought up to date while that lasts, or when asked again */
const contactsGoogleCan = () => !ENGINE.mirror && typeof googleCanOAuth === 'function' && googleCanOAuth();
const contactsGoogleKey = () => 'eodb-google-contacts:' + (window.__SPACE || '');
const contactsGoogleToken = () => { const t = googleWeb(); return t ? t.token : ''; };
/** one page of the list from whoever holds the sign-in, or null when nobody does */
async function contactsGoogleGet() {
  const M = await import('./contacts-google.mjs'), desk = gmailDesk();
  if (desk) { const s = await desk.status(); return desk.contacts && s && s.full && s.signedIn ? async (page) => { const r = await desk.contacts(page); if (r && r.error) throw new Error(r.error); return r; } : null; }
  const token = contactsGoogleToken() || ((await googleRenew()) || {}).token; if (!token) return null;
  return async (page) => { const r = await fetch(gmailAt().people + M.listPath(page), { headers: { authorization: 'Bearer ' + token } }); return { status: r.status, body: await r.json().catch(() => null) }; };
}
let CONTACTS_PULLING = null;
function contactsGooglePull(get) {
  return CONTACTS_PULLING ||= (async () => {
    const M = await import('./contacts-google.mjs'), incoming = await M.pull(get), { add, change, drop } = M.plan(PIM().contacts, incoming); let n = 0;
    for (const c of [...add, ...change]) await pimPut('ct-out+', { id: c.id, name: c.name || c.emails[0] || c.phones[0] || '', emails: c.emails, phones: c.phones, org: c.org || '', notes: c.notes || '', book: c.book || '', acct: c.acct, ...(c.gid ? { gid: c.gid, adopted: !!c.adopted } : {}) }).then(() => n++);
    for (const c of drop) await appendQ('retract', { of: c.eid });
    localStorage.setItem(contactsGoogleKey(), String(Date.now()));
    if (n || drop.length) { D = fold(); render(); }
    return { total: incoming.length, added: add.length, updated: change.length, removed: drop.length };
  })().finally(() => { CONTACTS_PULLING = null; });
}
async function contactsGoogle() {
  try {
    closeM(); if (!gmailDesk() && !contactsGoogleToken() && !await googleWebSignIn()) return;   // first: the window opens from the tap itself
    const get = await contactsGoogleGet(); if (!get) return gmailOwnStart();
    if (!await keepNow()) return;
    snack('Reading Google contacts\u2026'); const r = await contactsGooglePull(get);
    snack(r.total ? r.added + ' added' + (r.updated ? ', ' + r.updated + ' updated' : '') + (r.removed ? ', ' + r.removed + ' removed' : '') : 'No contacts there');
  } catch (e) { if (!(e && e.code === 'cancelled')) alert((e && e.message) || e); }
}
/* once brought in, looked at again every six hours while the app is open and signed in; quietly, and never for a Foldbase that is not saved yet */
async function contactsGoogleKeepUp() {
  const last = +localStorage.getItem(contactsGoogleKey()) || 0; if (!last || Date.now() - last < 6 * 3600e3 || UNSAVED || !contactsGoogleCan()) return;
  try { const get = await contactsGoogleGet(); if (get) await contactsGooglePull(get); } catch (e) { console.warn('Google contacts:', (e && e.message) || e); }
}
setTimeout(contactsGoogleKeepUp, 15000); setInterval(contactsGoogleKeepUp, 30 * 60 * 1000);
let MAILED = [];
async function contactsFromMail() {
  const I = await import('./contacts-import.mjs'), P = PIM(); MAILED = I.fromMail(P.mail, P.contacts, P.mine && P.mine.email ? [P.mine.email] : []);
  bottomSheet('From mail', MAILED.length ? '<div class="ibox">' + MAILED.map((c, i) => '<label class="srow"><input type="checkbox" data-m="' + i + '"><span>' + esc(c.name) + '<small>' + esc(c.emails[0]) + '</small></span></label>').join('') + '</div><button class="b p wide u-mt8" onclick="contactsTake([...document.querySelectorAll(\'[data-m]:checked\')].map(x=>MAILED[+x.dataset.m]))">Add</button>' : '<p class="note">Nobody new.</p>');
}
/* a contact made or changed by hand. Only ones kept here can be changed: one that comes from a mail account is changed there */
let EDITED = null;
function newContact(id) {
  const c = EDITED = id ? PIM().contacts.find((x) => x.id === id) : null, f = (k, word, v, more) => '<input id="' + k + '" class="txt u-mt8" placeholder="' + word + '" aria-label="' + word + '" value="' + esc(v || '') + '"' + (more || '') + '>';
  bottomSheet(c ? 'Edit' : 'New contact', f('nname', 'Name', c && c.name) + f('nmail', 'Email', c && strs(c.emails).join(', '), ' inputmode="email"') + f('ntel', 'Phone', c && strs(c.phones).join(', '), ' inputmode="tel"') + f('norg', 'Company', c && c.org)
    + '<div id="nerr" class="note" style="color:var(--bad)"></div><button class="b p wide u-mt8" onclick="saveContact()">' + (c ? 'Save' : 'Add') + '</button>');
}
async function saveContact() {
  const v = (id) => document.getElementById(id).value, many = (t) => t.split(',').map((x) => x.trim()).filter(Boolean), c = EDITED, name = v('nname').trim(), emails = many(v('nmail')).map(bare), phones = many(v('ntel'));
  if (!name && !emails.length && !phones.length) return (document.getElementById('nerr').textContent = 'A name.');
  await pimAct('ct-out+', { id: c ? c.id : uid('ct') + Date.now().toString(36), name: name || emails[0] || phones[0], emails, phones, org: v('norg').trim(), notes: (c && c.notes) || '', book: (c && c.book) || '', ...(c && c.acct ? { acct: c.acct } : {}) }); closeM();
}
async function deleteContact(id) { const c = PIM().contacts.find((x) => x.id === id); if (!c) return; if (ENGINE.canDelete(c.eid)) U.pid = null; await trash(c.eid, c.name); }

/* ---- asking about all of it: Ask reads mail, events and contacts the way it reads files and tables ---- */
const SNIP = 380;   // typed gap: how much of a message is quoted into an answer
function mailFacts(hit, q) {
  const P = PIM(), out = [], day = (iso) => (iso ? new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');
  for (const m of P.mail.slice(0, 3000)) {
    // search reaches the words opened on this device
    const sealed = armoredMail(m), body = sealed ? '' : wordsOf(m) || '', sc = hit(`${m.from} ${m.subj} ${body.slice(0, 4000)}`); if (!sc) continue;
    out.push({ sc: sc + 0.5, addr: 'mail:' + m.id, str: (m.box === 'sent' ? 'sent mail to ' + strs(m.to).join(', ') : 'mail from ' + m.from) + ' on ' + day(m.date) + ', subject "' + m.subj + '"' + (sealed ? ' (encrypted: open it in Mail to read it)' : ': ' + body.replace(/\s+/g, ' ').slice(0, SNIP)) });   // regex-ok: tidy whitespace for display
  }
  for (const e of P.events) { const sc = hit(`${e.title} ${e.place} ${e.notes}`); if (sc) out.push({ sc: sc + 0.4, addr: 'cal:' + e.id, str: 'event "' + e.title + '" ' + (e.allDay ? 'on ' + day(e.start) + ' (all day)' : 'on ' + day(e.start) + ' at ' + new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) + (e.place ? ', at ' + e.place : '') + (e.repeats ? ', repeating' : '') }); }
  for (const c of P.contacts) { const sc = hit(`${c.name} ${strs(c.emails).join(' ')} ${c.org}`); if (sc) out.push({ sc: sc + 0.4, addr: 'ct:' + c.id, str: 'contact ' + c.name + (strs(c.emails).length ? ' <' + strs(c.emails).join(', ') + '>' : '') + (c.org ? ', ' + c.org : '') }); }
  return out;
}

/** one space key opens everything in a space, so a link to this space opens the mail in it too: say so before a link is made */
let MAIL_WARNED = false;
function mailShareOk() {
  if (MAIL_WARNED) return true; const P = PIM(); if (!P.mail.length && !P.mine) return true;
  MAIL_WARNED = confirm('This Foldbase holds your mail' + (P.mine ? ' and your encrypted key' : '') + '. Anyone who opens a link to this Foldbase can read it all.\n\nOnly continue to link your own devices. To share with other people, make a separate Foldbase for them.');
  return MAIL_WARNED;
}

/* ---- a person: everything the space holds about them, gathered by their address (mail) and by name (the rest, read by the Fold) ---- */
function vPerson(c) {
  const P = PIM(), emails = strs(c.emails), mine = (m) => [m.from, ...strs(m.to), ...strs(m.cc)].some((a) => emails.includes(bare(a)));
  const threads = P.threads.filter((t) => t.msgs.some(mine)).slice(0, 8), key = P.keys.find((k) => strs(k.emails).some((e) => emails.includes(e)));
  let elsewhere = []; try { elsewhere = retrieve(c.name || emails[0] || '', []).filter((f) => !/^\[(mail|ct):/.test(f)).slice(0, 6); } catch (e) { elsewhere = []; }
  let h = '<div class="vhead"><button class="b g back" onclick="U.pid=null;render()" aria-label="Back">&#8249;</button><span class="nm">' + esc(c.name || emails[0] || 'Contact') + '</span>' + (c.pending && !c.gid && !ENGINE.mirror ? '<button class="b g u-push" aria-label="Edit" title="Edit" data-c="' + esc(c.id) + '" onclick="newContact(this.dataset.c)">' + ic('note-pencil') + '</button>' + (ENGINE.canDelete(c.eid) ? '<button class="b g" aria-label="Delete" title="Delete" data-c="' + esc(c.id) + '" onclick="deleteContact(this.dataset.c)">' + ic('trash') + '</button>' : '') : '<span class="u-push"></span>') + delDots(c.eid) + '</div>';
  h += '<div class="pcard">' + avatar(c.name || emails[0] || '?') + '<div><b>' + esc(c.name || '') + '</b><small>' + esc(c.org || '') + '</small></div></div>';
  h += '<div class="pbtns">' + (typeof msgTo === 'function' ? '<button class="b p" onclick="msgTo(this.dataset.n,this.dataset.c)" data-c="' + esc(c.id) + '" data-n="' + esc(c.name || emails[0] || 'Contact') + '">' + ic('chat-text') + ' Message</button>' : '') + strs(c.phones).map((t) => '<a class="b" href="tel:' + esc(t.split(' ').join('')) + '">' + ic('phone') + ' ' + esc(t) + '</a>').join('') + emails.map((e) => '<button class="b" onclick="compose(null,[this.dataset.to])" data-to="' + esc(e) + '">' + ic('envelope') + ' ' + esc(e) + '</button>').join('') + '<span class="note">' + (key ? ic('seal-check') + ' You hold their key.' : emails.length && P.mail.length ? 'No key yet: ' + 'add one in Mail → Keys to write encrypted.' : '') + '</span></div>';
  if (P.mail.length) h += '<div class="gt">MAIL</div>' + (threads.length ? threads.map(threadRow).join('') : '<p class="note" style="padding:0 2px">No mail with them yet.</p>');
  if (elsewhere.length) h += '<div class="gt">ELSEWHERE IN YOUR SPACE</div>' + elsewhere.map((f) => { const m = /^\[([^\]]+)\]\s*(.*)$/s.exec(f) || [0, '', f]; return '<div class="lrow"><button class="lmain"' + (m[1] ? ' onclick="goSrc(\'' + esc(m[1]) + '\')"' : '') + '><span class="note" style="white-space:normal">' + esc(m[2].split('\n')[0]) + '</span></button></div>'; }).join('');
  return '<div class="vfile mail">' + h + '</div>';
}

/* ---- Today (on Home): what is on, and who is waiting for an answer ---- */
function todayCard() {
  const P = PIM(); if (!P.mail.length && !P.events.length) return '';
  const today = new Date().toLocaleDateString('en-CA'), tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  const listed = typeof widgetOn === 'function' && widgetOn('calendar');   // the calendar widget already lists them
  const evs = listed ? [] : P.events.filter((e) => [today, tomorrow].includes(dayKey(e))).slice(0, 4), need = P.threads.filter((t) => t.needsReply).slice(0, 3);
  if (!evs.length && !need.length) return '';
  const t = (x) => new Date(x).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return '<div class="today"><div class="gt">TODAY</div>' + evs.map((e) => '<button class="trow" onclick="U.sel=\'calendar\';render()">' + ic('calendar-check') + '<span><b>' + esc(e.title) + '</b><small>' + (dayKey(e) === today ? 'Today' : 'Tomorrow') + ' · ' + (e.allDay ? 'All day' : esc(t(e.start))) + (e.place ? ' · ' + esc(e.place) : '') + '</small></span></button>').join('') +
    need.map((th) => '<button class="trow" onclick="U.sel=\'mail\';openThread(\'' + th.id + '\')">' + ic('envelope') + '<span><b>' + esc(nameOf(th.last.from)) + ' is waiting for an answer</b><small>' + esc(th.last.subj || '(no subject)') + '</small></span></button>').join('') + '</div>';
}

/* ---- rules: what to do with mail from one sender. The sender is an address or @domain; nothing in the words is read. ---- */
function rulesSheet() {
  const P = PIM(), tables = D.tb.slice();
  bottomSheet('Rules', '<p class="note">Applied by your mail helper to new mail, by who it is from.</p>' +
    (P.rules.length ? P.rules.map((r) => '<div class="ver"><span><b>' + esc(r.from) + '</b><br><small>' + (r.do === 'archive' ? 'Archive it' : 'Add a row to ' + esc((TB(r.table) || { name: 'a table' }).name)) + '</small></span><button class="b g" aria-label="Remove rule" onclick="act(\'retract\',{of:\'' + r.eid + '\'});closeM()">' + ic('trash') + '</button></div>').join('') : '<p class="note">No rules yet.</p>') +
    '<div class="card"><b>New rule</b><input id="rfrom" class="txt u-mt6" placeholder="Mail from (address or @domain)" aria-label="Mail from"><select id="rdo" class="txt u-mt6" aria-label="Then" onchange="document.getElementById(\'rtb\').hidden=this.value!==\'table\'"><option value="archive">Archive it</option><option value="table">Add a row to a table</option></select><select id="rtb" class="txt u-mt6" aria-label="Table" hidden><option value="">A new table called Mail</option>' + tables.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select><div id="rerr" class="note" style="color:var(--bad)"></div><button class="b p wide u-mt8" onclick="saveRule()">Add rule</button></div>');
}
async function saveRule() {
  const from = document.getElementById('rfrom').value.trim().toLowerCase(), act_ = document.getElementById('rdo').value; let table = document.getElementById('rtb').value;
  if (!(bare(from) || /^@[^\s@]+\.[^\s@]+$/.test(from))) return (document.getElementById('rerr').textContent = 'An address like ada@x.org, or a domain like @x.org.');   // regex-ok: address framing
  const rule = { id: uid('r') + Date.now().toString(36), from: bare(from) || from, do: act_ };
  if (act_ === 'table') {
    const fields = {};
    if (!table) { table = uid('t'); await appendQ('tb+', { id: table, ws: U.ws, name: 'Mail', std: null }); for (const [k, n] of [['from', 'From'], ['subject', 'Subject'], ['date', 'Date'], ['text', 'Text']]) { const id = uid('f'); fields[k] = id; await appendQ('fld+', { tb: table, id, n, t: 'text' }); } }
    else { const t = TB(table); for (const [k, n] of [['from', 'from'], ['subject', 'subject'], ['date', 'date'], ['text', 'text']]) { const f = t && t.f.find((x) => String(x.n).toLowerCase() === n); if (f) fields[k] = f.id; } if (!Object.keys(fields).length) return (document.getElementById('rerr').textContent = 'That table has no From, Subject, Date or Text column.'); }
    rule.table = table; rule.fields = fields;
  }
  await pimPut('rule+', rule); D = fold(); closeM(); render();
}

/* ---- accounts: connect iCloud, Fastmail, Yahoo, Outlook or any IMAP/SMTP server. The service password is sealed to the helper's key. ---- */
const PROV = {
  icloud: { name: 'iCloud', page: 'https://account.apple.com/account/manage', open: 'Open your Apple Account', note: 'Sign-In and Security, then create a password for this app and paste it here.' },
  fastmail: { name: 'Fastmail', page: 'https://app.fastmail.com/settings/security/devicekeys/new', open: 'Open Fastmail service passwords', note: 'Choose “Mail (IMAP/SMTP)” and “Calendars and Contacts” so it can also read those.' },
  yahoo: { name: 'Yahoo', page: 'https://login.yahoo.com/account/security/app-passwords', open: 'Open Yahoo service passwords', note: 'Choose “Other app” and paste the password it shows.' },
  outlook: { name: 'Outlook.com', page: 'https://account.live.com/proofs/manage/additional', open: 'Open Microsoft security settings', note: 'Two-step verification must be on to make a service password.' },
  caldav: { name: 'Calendar login (CalDAV)', page: '', note: 'iCloud: https://caldav.icloud.com/ · Fastmail: https://caldav.fastmail.com/ · Nextcloud: your server’s /remote.php/dav address. Use a service password if there is one.' },
  other: { name: 'Other mail server', page: '', note: 'Any provider that offers IMAP and SMTP. Use a service password if it has them.' },
};
/* Which devices may hold the accounts (pim-trust.mjs): only helpers the founder approved, each under the key it was approved with. An account is sealed to every approved
   helper, so the password is typed once and any of them that is on keeps the mail coming; one approved later is given it by the others. */
function helperStates() { return window.PIM_TRUST ? PIM_TRUST.helpersOf(ENGINE.view(), ENGINE.members(), PIM_TRUST.trustOf(ENGINE)) : []; }
function approvedHelpers() { return helperStates().filter((h) => h.approved); }
// who may approve a helper to hold mail accounts: the device that made the space, and a device it named as its own after comparing codes (Devices → check, then "this is mine")
const isMine = () => ENGINE.role === 'founder' || (typeof ENGINE.members === 'function' && ENGINE.members().some((m) => m.self && m.mine));
// a space for other people too holds no one's mail: whoever joins reads all of it (engine.setAudience, pim.mjs)
const forOthers = () => typeof ENGINE.audience === 'function' && ENGINE.audience() !== 'me';
const FOR_OTHERS = 'This Foldbase is for other people too, so your mail is not connected here: everyone who joins reads everything in it. Connect your mail in a Foldbase that only your own devices are in.';
async function approveHelper(dev) {
  const h = helperStates().find((x) => x.dev === dev); if (!h || !isMine()) return;
  if (!confirm('Let ' + (h.name || 'this device') + ' (' + h.dev.slice(0, 8) + ') hold your mail logins?\n\nIt will be able to read your mail and send as you. Approve only a device that is yours.')) return;
  await appendQ('pim-ok=', { dev: h.dev, box: h.box, on: true }); D = fold(); render();
}
async function revokeHelper(dev) {
  if (!isMine() || !confirm('Take back this device\'s access to your mail logins?\n\nIt is asked to forget them. If the device is lost or is not yours, also make a new service password at your provider: a device that does not obey keeps what it already has.')) return;
  await appendQ('pim-ok=', { dev, box: '', on: false });
  if (window.PIM_SEAL) await PIM_SEAL.rotate(ENGINE).catch(() => {});   // a helper taken back is given no new key: what it holds stays with it, what is written after is sealed under one it never gets
  D = fold(); render();
}
function helperNote() {
  if (forOthers()) return '';
  const all = helperStates(), ok = all.filter((h) => h.approved), wait = all.filter((h) => !h.approved), founder = isMine();
  const who = (h) => esc(h.name || 'a helper') + ' (' + esc(String(h.dev).slice(0, 8)) + ')';
  let html = '';
  if (ok.length) html += '<div class="note">' + ic('check-circle') + ' A login you add is sealed to ' + (ok.length > 1 ? 'each of these devices, and only they can open it' : 'this device, and only it can open it') + ': ' + ok.map((h) => '<b>' + who(h) + '</b>' + (founder ? ' <a onclick="revokeHelper(\'' + h.dev + '\')">stop sharing</a>' : '')).join(' · ') + '.</div>';
  for (const h of wait) html += '<div class="alert">' + ic('warning') + ' <b>' + who(h) + '</b> is running and has asked to hold your logins' + (h.rekeyed ? ' (it has a new key since you approved it)' : '') + '. Approve it only if it is one of your own devices. ' + (founder ? '<button class="b" onclick="approveHelper(\'' + h.dev + '\')">' + ic('check') + ' Approve</button>' : 'Only the person who made this Foldbase can approve a device.') + '</div>';
  if (!all.length) html += '<div class="alert">' + ic('warning') + ' No helper is running yet. On a device of yours that stays on (it can be this computer), run the command below, then come back.<div class="u-mt6"><button class="b" onclick="copyHelper()">' + ic('link') + ' Copy the helper command</button> <span id="hmsg" class="note"></span></div></div>';
  return html;
}
/* ---- Logins: a page, not a pop-up. Signing in is signing in on the service's own page, in the app's Browser where there is one, and the sign-in stays there.
   Keeping a copy of the mail inside the space is the older way (a helper and a service password), folded under Advanced. The list of sites is kept on this device, where the sign-ins are. ---- */
const LOGIN_SITES = [['Google', 'https://accounts.google.com/'], ['iCloud Mail', 'https://www.icloud.com/mail'], ['Fastmail', 'https://app.fastmail.com/'], ['Outlook', 'https://outlook.live.com/mail/'], ['Yahoo Mail', 'https://mail.yahoo.com/']];
const loginSites = () => [...LOGIN_SITES, ...((typeof CM !== 'undefined' && CM && CM.SERVICES) || []).filter((x) => x.page && !LOGIN_SITES.some((s) => s[1] === x.page)).map((x) => [x.name, x.page])];   // the page-only services Connections knows. CM is index.html's `let`, which is not on window
const LOGINS_KEY = 'foldbase-logins';
// the services above, by their mark. Drawn here: nothing is fetched to show them. Any other site gets the globe.
const lgMark = (box, inside) => '<svg class="i" viewBox="0 0 ' + box + ' ' + box + '" aria-hidden="true">' + inside + '</svg>';
const lgTile = (colour, inside) => lgMark(24, '<rect width="24" height="24" rx="5" fill="' + colour + '"/>' + inside);
const LOGIN_LOGOS = {
  'accounts.google.com': lgMark(48, '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>'),
  'www.icloud.com': lgMark(24, '<path fill="#3693F3" d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.99 5.99 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"/>'),
  'app.fastmail.com': lgTile('#0067B9', '<path fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" d="M5 7.5h14v9H5zM5 8l7 5.2L19 8"/>'),
  'outlook.live.com': lgTile('#0078D4', '<ellipse cx="12" cy="12" rx="5" ry="5.8" fill="none" stroke="#fff" stroke-width="2.6"/>'),
  'mail.yahoo.com': lgTile('#6001D2', '<path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M5.5 7l4 5.2 4-5.2M9.5 12.2v5.3M18 7v6.2"/><circle cx="18" cy="17.2" r="1.5" fill="#fff"/>'),
};
const loginLogo = (url) => LOGIN_LOGOS[siteHost(url)] || ic('globe');
const loginsKept = () => { try { const a = JSON.parse(localStorage.getItem(LOGINS_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const loginsKeep = (a) => { try { localStorage.setItem(LOGINS_KEY, JSON.stringify(a)); } catch (e) { /* this browser will not keep it */ } };
const siteHost = (u) => { try { return new URL(u).host; } catch (e) { return u; } };
function loginGo(name, url) {
  const a = loginsKept(); if (!a.some((x) => x.url === url)) { a.push({ name, url }); loginsKeep(a); }
  render(); openPageInBrowser(url);   // in the same click, so a browser window lets the new tab open
}
function loginSite(i) { const x = loginSites()[i]; if (x) loginGo(x[0], x[1]); }
function loginOpen(i) { const x = loginsKept()[i]; if (x) loginGo(x.name, x.url); }
function loginForget(i) { const a = loginsKept(); a.splice(i, 1); loginsKeep(a); render(); }
function loginAnother() {
  const typed = document.getElementById('lurl').value.trim(), say = (t) => { document.getElementById('lerr').textContent = t; };
  let url = null; try { url = new URL(typed.includes('://') ? typed : 'https://' + typed); } catch (e) { /* not an address */ }
  if (!typed || !url || (url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname.includes('.')) return say('Type the site\u2019s address, such as example.com.');
  loginGo(url.hostname.startsWith('www.') ? url.hostname.slice(4) : url.hostname, url.href);
}
function openLogins() { U.lform = null; goSection('logins'); }
function vLogins() {
  const P = PIM(), kept = loginsKept();
  const row = (name, under, go, side, mark) => '<div class="lgrow"><button class="lgopen"' + (go ? ' onclick="' + go + '"' : ' disabled') + '>' + (mark || ic('globe')) + '<span><b>' + esc(name) + '</b><small>' + under + '</small></span></button>' + side + '</div>';
  const mine = [...P.accts.values()].map((a) => row(a.label || a.address, esc(a.address) + ' · ' + (a.ok ? 'mail is copied into Foldbase' : '<span style="color:var(--bad)">' + esc(a.err || 'not connected') + '</span>'), '', ENGINE.mirror ? '' : '<button class="b g" aria-label="Remove ' + esc(a.address) + '" onclick="removeAccount(\'' + a.id + '\')">' + ic('trash') + '</button>'))
    .concat((window.EODB_SHELL ? [] : kept).map((x, i) => row(x.name, esc(siteHost(x.url)), 'loginOpen(' + i + ')', '<button class="b g" aria-label="Remove ' + esc(x.name) + ' from this list" title="Remove from this list" onclick="loginForget(' + i + ')">' + ic('x') + '</button>', loginLogo(x.url))));
  let h = window.EODB_SHELL ? '' : '<p class="note">Sign in on the service\u2019s own page, as you would in any browser. There is nothing else to set up.</p>';
  if (typeof gmailHere === 'function' && gmailHere()) { const g = gmailApp(); h = '<div class="card"><div class="mrow">' + ic('envelope') + '<span><b>Gmail</b>' + (g ? '<div class="note">' + esc(g.address) + '</div>' : '') + '</span>' + (g ? '<button class="b" onclick="gmailSignOut()">Sign out</button>' : '<button class="b p" onclick="gmailConnect()">Connect</button>') + '</div></div>' + h; }
  if (mine.length) h += '<div class="gt">SIGNED IN TO</div><div class="card">' + mine.join('') + '</div>';
  if (window.EODB_SHELL) return h + mailCopyHtml();   // the Android app: a service's own sign-in page (and a token made on one) opens another browser and never comes back here, so none is offered
  if (window.AT) h += AT.loginsCard();
  h += '<div class="gt">SIGN IN TO</div><div class="lgsites">' + loginSites().map((x, i) => '<button class="b" onclick="loginSite(' + i + ')">' + loginLogo(x[1]) + ' ' + esc(x[0]) + '</button>').join('') + '</div>';
  h += '<div class="lgany"><input id="lurl" class="txt" placeholder="Another site, e.g. example.com" aria-label="Address of another site" inputmode="url" autocapitalize="off" autocomplete="off" onkeydown="if(event.key===\'Enter\')loginAnother()"><button class="b" onclick="loginAnother()">Open</button></div><div id="lerr" class="note" style="color:var(--bad)" role="status"></div>';
  if (!(window.foldbaseHost && window.foldbaseHost.browser)) h += '<p class="note">Here a sign-in opens in a new tab and stays in your web browser. The desktop app keeps sign-ins inside Foldbase.</p>';
  return h + mailCopyHtml();
}
function mailCopyHtml() {
  if (ENGINE.mirror) return '';
  const inside = forOthers() ? '<div class="alert">' + ic('warning') + ' ' + esc(FOR_OTHERS) + '</div>'
    : '<p class="note">For mail that Foldbase can search and answer from, a computer of yours that stays on fetches it, using a password your provider makes for this.</p><div class="provs">' + Object.entries(PROV).map(([k, p]) => '<button class="b' + (U.lform === k ? ' p' : '') + '" onclick="addAccount(\'' + k + '\')">' + ic('envelope') + ' ' + esc(p.name) + '</button>').join('') + '</div>' + (PROV[U.lform] ? mailFormHtml(U.lform) : helperNote());
  return '<details class="lgadv"' + (U.lform ? ' open' : '') + '><summary class="note">Advanced: keep a copy of your mail in Foldbase</summary>' + inside + '</details>';
}
function mailFormHtml(kind) {
  const p = PROV[kind], other = kind === 'other';
  return '<div class="card u-mt8"><b>' + esc(p.name) + '</b>' +
    (p.page ? '<div class="step"><b>1</b><span>Make a service password.<br><small>' + esc(p.note) + '</small><br><span class="links"><a class="b p" href="' + p.page + '" target="_blank" rel="noopener noreferrer">' + ic('arrow-right') + ' ' + esc(p.open || 'Open ' + p.name) + '</a>' + (p.also || []).map(([t, u]) => ' <a class="b" href="' + u + '" target="_blank" rel="noopener noreferrer">' + ic('arrow-right') + ' ' + esc(t) + '</a>').join('') + '</span></span></div>' : '<p class="note">' + esc(p.note) + '</p>') +
    '<div class="step"><b>' + (p.page ? '2' : '1') + '</b><span>Paste it here.</span></div>' +
    '<input id="aaddr" class="txt" type="email" inputmode="email" autocomplete="off" autocapitalize="off" placeholder="Email address" aria-label="Email address">' +
    '<input id="apass" class="txt u-mt8" type="password" autocomplete="new-password" placeholder="Service password (spaces are fine)" aria-label="Service password">' +
    '<input id="alabel" class="txt u-mt8" placeholder="A name for it, e.g. Work (optional)" aria-label="Name">' +
    (kind === 'caldav' ? '<input id="adav" class="txt u-mt8" placeholder="Calendar address, https://…" aria-label="CalDAV address" inputmode="url">' : '') + (other ? '<div style="display:flex;gap:8px;margin-top:8px"><input id="aimap" class="txt u-grow" placeholder="IMAP server" aria-label="IMAP server"><input id="aimapp" class="txt" placeholder="993" value="993" inputmode="numeric" aria-label="IMAP port" style="width:76px"></div><div style="display:flex;gap:8px;margin-top:8px"><input id="asmtp" class="txt u-grow" placeholder="SMTP server" aria-label="SMTP server"><input id="asmtpp" class="txt" placeholder="465 or 587" value="465" inputmode="numeric" aria-label="SMTP port" style="width:76px"></div><input id="adav" class="txt u-mt8" placeholder="Calendar and contacts address, https://… (optional)" aria-label="CalDAV address">' : '') +
    '<div id="aerr" class="note" style="color:var(--bad)"></div><button class="b p wide u-mt8" id="aok" onclick="connectAccount(\'' + kind + '\')">Connect</button>' + helperNote() + '</div>';
}
function addAccount(kind) {
  if (!PROV[kind]) return;
  U.lform = kind; if (!(U.sel === 'profile' && U.setsec === 'conn')) goSection('logins'); else render();
  focusId('aaddr');
}
async function connectAccount(kind) {
  const say = (t, bad) => { const e = document.getElementById('aerr'); if (e) { e.textContent = t; e.style.color = bad ? 'var(--bad)' : 'var(--mut)'; } };
  if (forOthers()) return say(FOR_OTHERS, true);
  if (!isMine()) return say('Only the device that made this Foldbase, or one it has marked as yours, can add a login, because only those can approve the device that keeps it.', true);
  const hs = approvedHelpers(); if (!hs.length) return say(helperStates().length ? 'Approve a helper first: it is listed below.' : 'Start a helper first: copy the command below and run it on the device that stays on.', true);
  const address = bare(document.getElementById('aaddr').value), pass = document.getElementById('apass').value.split(' ').join('').trim(), label = document.getElementById('alabel').value.trim() || address;
  if (!address || pass.length < 8) return say('An email address, and the service password you just made.', true);
  const spec = { address, pass, label, provider: kind === 'other' || kind === 'caldav' ? '' : kind };
  if (kind === 'caldav') { const dav = document.getElementById('adav').value.trim(); if (!/^https?:\/\/\S+$/i.test(dav)) return say('The calendar address, starting with https://', true); spec.calOnly = true; spec.dav = { url: dav }; }   // regex-ok: a web address
  if (kind === 'other') {
    const port = (id) => Number(document.getElementById(id).value), imap = document.getElementById('aimap').value.trim(), smtp = document.getElementById('asmtp').value.trim(), dav = document.getElementById('adav').value.trim();
    if (!imap || !smtp) return say('Both servers, as the provider lists them.', true);
    spec.imap = { host: imap, port: port('aimapp') || 993 }; spec.smtp = { host: smtp, port: port('asmtpp') || 465 }; if (dav) spec.dav = { url: dav };
  }
  const id = uid('a') + Date.now().toString(36), b = document.getElementById('aok'); b.disabled = true; say(hs.length > 1 ? 'Sending it to your ' + hs.length + ' helpers…' : 'Sending it to your helper…');
  try {
    for (const h of hs) await pimPut('pim-cred+', { id, to: h.dev, label, w: await ENGINE.sealFor(h.box, JSON.stringify(spec)) });   // one sealed copy each: a device opens only its own
    D = fold();
    say('Your helper is checking the sign-in with ' + (PROV[kind].name) + '…');
    for (let i = 0; i < 40; i++) {   // typed gap: how long this waits for the helper (it looks every minute)
      await new Promise((r) => setTimeout(r, 2000)); refreshLog(); D = fold(); const st = PIM().accts.get(id);
      if (st && st.ok) { U.lform = null; render(); return snack('Connected ' + st.address); }
      if (st && !st.ok) { b.disabled = false; return say('Not connected: ' + (st.err || 'the sign-in did not work') + '. Check the address and make a fresh service password.', true); }
    }
    b.disabled = false; say('The helper has not answered yet. It looks for new logins about every minute; is it running? You can leave this page and look again later.', true);
  } catch (e) { b.disabled = false; say('Could not send it: ' + (e && e.message || e), true); }
}
async function removeAccount(id) {
  const hs = approvedHelpers(); if (!hs.length || !confirm('Remove this login from your helpers? Mail already in your Foldbase stays.')) return;
  for (const h of hs) await pimPut('pim-cred+', { id, to: h.dev, rm: true });
  D = fold(); closeM(); snack('Asked your helpers to remove it');
}
