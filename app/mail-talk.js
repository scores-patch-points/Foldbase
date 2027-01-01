// mail-talk.js: email as chats in Messages. An ordinary email can be read. What is written back goes locked with the other person's key, or does not go: email itself can be read on the way, and by whoever keeps the
// mailbox. Someone with no key is invited to Foldbase instead. Email comes in through the helper (pim.mjs), into the Foldbase, sealed; once the person has said so, it goes on into the private area from there.
'use strict';
const MAILT = { at: '', all: [], busy: false, next: 0, gone: new Set() };
/** every email there is to show: those in the private area, then those not brought there yet. `here`: its words are in the area */
function mailAll() {
  const t = talkIn(); if (!t) return []; const P = PIM(); if (t === ENGINE) return P.mail; const L = t.view(), sig = L.length + ':' + (L.length ? L[L.length - 1].id : '') + ':' + P.mail.length + ':' + (P.mail[0] ? P.mail[0].id : ''); if (MAILT.at === sig) return MAILT.all;
  const off = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of)), in_ = new Map(); for (const e of talkLog()) if (e.op === 'mail+' && !off.has(e.id)) in_.set(e.body.id, { ...e.body, eid: e.id, here: true });
  MAILT.at = sig; return (MAILT.all = [...in_.values(), ...P.mail.filter((m) => !in_.has(m.id))].sort((a, b) => String(b.date).localeCompare(String(a.date))));
}
const mailById = (id) => mailAll().find((m) => m.id === id) || PIM().mail.find((m) => m.id === id);
/** a conversation is a message and those that answer it, by the ids email carries */
function mailThreads() {
  const all = mailAll(), by = new Map(all.filter((m) => m.mid).map((m) => [m.mid, m])), root = (m) => { let x = m, n = 0; while (x.re && by.has(x.re) && n++ < 50) x = by.get(x.re); return x.id; }, g = new Map();
  for (const m of all) { const k = root(m); (g.get(k) || g.set(k, []).get(k)).push(m); } return [...g].map(([id, msgs]) => { msgs.sort((a, b) => String(a.date).localeCompare(String(b.date))); return { id, msgs, last: msgs[msgs.length - 1], inbound: msgs.filter((m) => m.box === 'in') }; });
}
const mailWith = (t) => { const i = t.inbound[t.inbound.length - 1]; return i ? i.from : strs(t.last.to)[0] || ''; };
function mailTalks() {
  const s = PIM().state, when = (m) => Date.parse(m.date) || 0;
  return mailThreads().filter((t) => MSG.q || !t.inbound.length || !t.inbound.every((m) => s[m.id] === 'archived')).map((t) => { const i = t.inbound[t.inbound.length - 1]; return { via: 'mail', id: t.id, name: nameOf(mailWith(t)), last: t.last.subj || '(no subject)', at: when(t.last), inAt: i && !['read', 'archived'].includes(s[i.id]) ? when(i) : -1, mine: t.last.box === 'sent' }; }).sort((a, b) => b.at - a.at).slice(0, MSG.q ? 500 : 200);
}
const mailKeyOf = (who) => PIM().keys.find((k) => strs(k.emails).includes(bare(who)));
const mailCan = () => [...PIM().accts.values()].some((a) => a.ok && a.mail);
function mailThreadHtml(cur) {
  const t = mailThreads().find((x) => x.id === cur.id); if (!t) return ''; const who = mailWith(t), key = mailKeyOf(who);
  return '<div class="msg-head"><button class="cicon sm iback" aria-label="Back" onclick="msgBack()">' + ic('arrow-left') + '</button>' + avatar(who) + '<b>' + esc(cur.name) + viaMark(cur) + '</b><button class="cicon sm u-push" aria-label="More" onclick="mailMore()">' + ic('dots') + '</button></div><div class="ithread" id="ithread"><p class="note iday">' + esc(cur.last) + '</p>' + summaryCard(t) + t.msgs.map(vMessage).join('') + '</div>'
    + (key && mailCan() ? '<div class="msg-foot"><textarea id="msgq" rows="1" aria-label="Message" placeholder="Message" onfocus="MSG.focus=true" oninput="MSG.draft=this.value;msgFit(this)">' + esc(MSG.draft) + '</textarea>' + sendBtn(cur) + '</div>' + sendSays(cur)
      : '<div class="msg-foot u-wrap"><p class="note">Email is not locked, so nothing is written back from here.</p><button class="b p" onclick="mailInvite()">Invite ' + esc(cur.name) + ' to Foldbase</button></div>');
}
const mailOpen = () => mailThreads().find((t) => MSG.open && t.id === MSG.open.id);
function mailInvite() { const t = mailOpen(); if (t) inviteTo(nameOf(mailWith(t))); }
/** locked with their key and with one's own, here, before it becomes something the helper sends */
async function mailSay(x) {
  const t = mailOpen(), who = t && mailWith(t), key = who && mailKeyOf(who), P = PIM(); if (!key) throw new Error('There is no key for them, so it was not sent.'); const lib = await cryptoLib(), text = await lib.encrypt(x, { to: [key.armor, ...(P.mine ? [P.mine.pub] : [])] }); if (!isArmored(text)) throw new Error('It could not be locked, so it was not sent.');
  const last = t.last, part = await (window.PIM_SEAL ? PIM_SEAL.putPart(ENGINE, new TextEncoder().encode(text)) : ENGINE.putSealed(new TextEncoder().encode(text))), subj = String(last.subj || '');
  await pimAct('mail-out+', { id: uid('o'), acct: last.acct || '', to: [bare(who)], cc: [], subj: subj.toLowerCase().startsWith('re:') ? subj : 'Re: ' + subj, part, pgp: true, re: last.mid, enc: 'key', att: [] }); snack('Your helper sends it');
}
function mailMore() {
  const t = mailOpen(); if (!t) return; const row = (i, w, f, bad) => '<button class="srow' + (bad ? ' danger' : '') + '" onclick="' + f + '">' + ic(i) + '<span>' + w + '</span></button>';
  msgSheet('Email', row('archive', 'Archive', 'mailAway()') + row('note-pencil', 'Make a note', 'closeM();mailToNote(mailOpen().last.id)') + row('trash', 'Delete', 'mailBin()', true));
}
const mailAway = () => msgTry(async () => { const t = mailOpen(); closeM(); for (const m of t.inbound) await pimPut('mail-st+', { of: m.id, s: 'archived' }); MSG.open = null; snack('Archived'); });
const mailBin = () => msgTry(async () => { const t = mailOpen(); closeM(); for (const m of t.msgs) await (m.here ? talkPut('retract', { of: m.eid, why: 'delete' }) : appendQ('retract', { of: m.eid, why: 'delete' })); MSG.open = null; snack('Deleted'); });
/** what used to stand in the Mail place: the accounts, rules, keys, and what waits to be sent */
function mailSheet() {
  const P = PIM(), row = (i, w, f) => '<button class="srow" onclick="' + f + '">' + ic(i) + '<span>' + w + '</span></button>', waiting = P.mout.filter((o) => !P.done[o.id]), failed = P.mout.filter((o) => P.done[o.id] && !P.done[o.id].ok);
  msgSheet('Email', (waiting.length ? '<p class="note">' + waiting.length + ' waiting for your helper to send.</p>' : '') + failed.slice(-3).map((o) => '<p class="note">Not sent: ' + esc(o.subj || '(no subject)') + '. ' + esc(P.done[o.id].err || '') + '</p>').join('')
    + row('plus', 'Connect your email', 'closeM();openLogins()') + (typeof gmailOn === 'function' && gmailOn() ? row('envelope', 'Gmail', 'closeM();goSection(\'mail\')') : '') + row('key', 'Keys', 'closeM();keysSheet()') + row('sliders-horizontal', 'Rules', 'closeM();rulesSheet()'));
}
const mailBar = () => (ENGINE.mirror ? '' : '<button class="b g" onclick="mailSheet()">' + ic('envelope') + ' Email</button>');

/* ---- into the private area ---- */
const MAIL_IN = 'mail-comes-here';
/** the bytes of an attachment, or null while they are not on this device */
async function mailBytes(a) { const b = a.hash && BLOBS.get(a.hash); return !b ? null : a.k && window.PIM_SEAL ? PIM_SEAL.openBytes(b.bytes, a.k) : b.bytes; }
/** bring what is in the Foldbase; what was read back the same is then deleted for good there, which destroys the keys to its words. One that is not whole on this device yet waits */
async function mailBring() {
  const t = talkIn(); if (!t || t === ENGINE || MAILT.busy) return 0; MAILT.busy = true; let n = 0;
  try {
    const M = await import('./private-move.mjs');
    for (const m of PIM().mail.slice()) { if (talkIn() !== t) break; if (MAILT.gone.has(m.eid) || !ENGINE.canDelete(m.eid)) continue;
      try { if (await M.takeMail(t, m, { words: () => mailWordsIn(m), bytes: mailBytes })) { MAILT.gone.add(m.eid); await appendQ('retract', { of: m.eid, why: 'moved' }); await appendQ('tomb+', { of: m.eid, kind: 'message' }); n++; } } catch (e) { console.warn('email:', (e && e.message) || e); } }
    if (n) { await ENGINE.sweepTombstones(); refreshLog(); msgDraw(); }
  } finally { MAILT.busy = false; } return n;
}
const mailWordsIn = async (m) => (m.part ? new TextDecoder().decode(await (window.PIM_SEAL ? PIM_SEAL.readPart(ENGINE, m.part) : ENGINE.readSealed(m.part))) : String(m.text || ''));
/** new email goes on into the area by itself once the person has brought the first */
setInterval(async () => { const t = talkIn(); if (!t || t === ENGINE || UNSAVED || Date.now() < MAILT.next || !PIM().mail.length) return; MAILT.next = Date.now() + 15_000; try { if (await t.keptSecret(MAIL_IN)) await mailBring(); } catch (e) { console.warn('email:', (e && e.message) || e); } }, 3000);
