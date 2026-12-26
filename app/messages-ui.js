// messages-ui.js: one list of talks with people. A talk goes by Matrix (matrix-chat.mjs), by Foldbase (a space of its own, shared with a link),
// or by radio (radio-chat.mjs; a computer with a LoRa radio carries it).
'use strict';
// a server's sign-in page comes back with ?loginToken=: taken out of the address at once
(() => { const u = new URL(location.href), token = u.searchParams.get('loginToken'), kept = JSON.parse(sessionStorage.getItem('eodb-matrix-sso') || 'null'); if (!token) return;
  u.searchParams.delete('loginToken'); history.replaceState(null, '', u.pathname + u.search + u.hash); if (kept) sessionStorage.setItem('eodb-matrix-sso', JSON.stringify({ ...kept, token })); })();
const MSG = { open: null, mx: null, mxBusy: '', mxErr: '', draft: '', radio: null, sig: '', timer: null, ok: null };
const chatSpaces = () => { try { return JSON.parse(localStorage.getItem('eodb-chats') || '[]'); } catch { return []; } };
function chatAdd(name) { const l = chatSpaces(); if (!l.includes(name)) localStorage.setItem('eodb-chats', JSON.stringify([...l, name])); }
const msgDraw = () => { if (U.sel === 'messages') render(); };
const msgTry = async (f) => { try { await f(); } catch (e) { alert(String((e && e.message) || e)); } msgDraw(); };
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/* ---- Matrix ---- */
const MX_KEPT = 'matrix-chat';
async function mxOpen(session, password) {
  const M = await import('./matrix-chat.mjs');
  // one tab at a time: two would spoil each other's encryption keys
  const mine = !navigator.locks || await new Promise((ok) => { navigator.locks.request('foldbase-matrix', { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise((end) => { MSG.unlock = end; }) : null; }); });
  if (!mine) throw new Error('Matrix is open in another tab.');
  try { MSG.mx = await M.openChat(session, { password, onChange: () => { clearTimeout(MSG.soon); MSG.soon = setTimeout(msgDraw, 150); } }); }
  catch (e) { if (MSG.unlock) MSG.unlock(); if (e.code === 'SIGNED_OUT') await ENGINE.keepSecret(MX_KEPT, null); throw e; }
  MSG.ok = await MSG.mx.verified().catch(() => false);
}
/** on opening Messages: sign back in from what this device kept, or finish a sign-in that went through the server's own page */
async function mxResume() {
  if (MSG.resumed || MSG.mx || !ENGINE || typeof ENGINE.keptSecret !== 'function') return;
  MSG.resumed = true;   // once: what it draws calls here again
  MSG.mxBusy = 'Matrix…'; MSG.mxErr = '';
  try {
    const back = JSON.parse(sessionStorage.getItem('eodb-matrix-sso') || 'null');
    if (back && back.token) { sessionStorage.removeItem('eodb-matrix-sso'); await mxKeep(await (await import('./matrix-chat.mjs')).signIn({ server: back.server, loginToken: back.token })); }
    else { const s = await ENGINE.keptSecret(MX_KEPT); if (s) await mxOpen(s); }
  } catch (e) { MSG.mxErr = String(e.message || e); }
  MSG.mxBusy = ''; msgDraw();
}
async function mxKeep(session, password) {
  if (window.keepNow && !await keepNow()) throw new Error('This Foldbase could not be saved.');
  await ENGINE.keepSecret(MX_KEPT, session);
  await mxOpen(session, password);
  const k = MSG.mx.recovery();
  if (k) openSheet('<h3>Matrix recovery key</h3><p><code class="u-wrap">' + esc(k) + '</code></p><button class="b p" onclick="navigator.clipboard.writeText(\'' + esc(k) + '\');closeM()">Copy</button>');
}
const val = (id) => ((document.getElementById(id) || {}).value || '').trim();
function mxSignIn() {
  const server = val('mxs'), user = val('mxu'), password = (document.getElementById('mxp') || {}).value || '';
  return msgTry(async () => { if (!server || !user || !password) throw new Error('Server, name and password.'); const M = await import('./matrix-chat.mjs'); const session = await M.signIn({ server, user, password }); closeM(); await mxKeep(session, password); });
}
function mxSso() {
  return msgTry(async () => {
    const server = val('mxs'); if (!server) throw new Error('Name your server.');
    const M = await import('./matrix-chat.mjs');
    sessionStorage.setItem('eodb-matrix-sso', JSON.stringify({ server }));
    location.href = M.ssoUrl(server, location.origin + location.pathname);
  });
}
function mxSignOut() { return msgTry(async () => { if (!confirm('Sign out of Matrix on this device?')) return; await MSG.mx.signOut(); await ENGINE.keepSecret(MX_KEPT, null); MSG.mx = null; MSG.open = null; if (MSG.unlock) MSG.unlock(); }); }
function mxVerify() { const k = val('mxrk'); return msgTry(async () => { await MSG.mx.verify(k); MSG.ok = await MSG.mx.verified(); closeM(); }); }

/* ---- Foldbase ---- */
const fbEngine = (name) => { const f = name === window.__SPACE ? window : (accountsHost() === window ? ACCOUNTS.get(name) : null); try { const E = (f && (f.contentWindow || f)).ENGINE; return E && E.role ? E : null; } catch { return null; } };
function fbWake(name) { if (name !== window.__SPACE && !fbEngine(name)) { privateFrame(accountsHost(), name); accountsHost().openAccountFrame(name, '', false); } }
const fbMessages = (name) => { const E = fbEngine(name); return E ? E.view().filter((e) => e.op === 'msg+' && e.ok !== false).map((e) => ({ mine: e.writer === E.writer, x: String(e.body.x), at: e.ts })) : []; };
const fbTitle = (name) => { const E = fbEngine(name); if (!E) return name; let t = ''; for (const e of E.view()) if (e.op === 'space=') t = e.body.name; return t || name; };
function fbNew() {
  return msgTry(async () => {
    const who = val('fbwho') || 'Chat', name = convName('Chat ' + newId().slice(0, 4)), host = accountsHost();
    openSheet('<p>Making a link…</p>'); convRegister(name); privateFrame(host, name);
    try {
      const f = host.openAccountFrame(name, '', false); let E = await frameEngine(f);
      if (f.contentWindow.keepNow) { if (!await f.contentWindow.keepNow()) throw new Error('It could not be saved.'); E = await frameEngine(f); }
      await E.beDm(1);
      const routes = ENGINE.shareRoutes().length ? ENGINE.shareRoutes() : DEFAULT_ROUTES;
      if (!routes.length) throw new Error('There is no place to meet. Share this Foldbase first.');
      const link = await E.share({ routes, until: null });
      try { await E.append('space=', { name: who }); } catch { /* only a label */ }
      chatAdd(name); MSG.open = { via: 'fold', id: name };
      const url = String(link).startsWith('eodb-join') ? location.origin + location.pathname + '#join=' + link : String(link);
      openSheet('<h3>Send this link</h3><input class="u-w100" readonly value="' + esc(url) + '" onclick="this.select()"><button class="b p u-mt10" data-l="' + esc(url) + '" onclick="navigator.clipboard.writeText(this.dataset.l);closeM()">Copy</button>');
    } catch (e) { convForget(name); host.closeAccountFrame(name); closeM(); throw e; }
  });
}
function fbJoin() {
  return msgTry(async () => {
    const typed = val('fblink'), i = typed.indexOf('#join='), link = i >= 0 ? typed.slice(i + 6) : typed;
    if (!link.startsWith('eodb-join')) throw new Error('That is not a chat link.');
    const B = await waitBoot(), base = (B.spaceOf && B.spaceOf(link)) || 'Chat'; let name = base, n = 2;
    while (listSpaces().includes(name) || (await B.keymodeFor(name)) != null) name = base + ' ' + n++;
    privateFrame(accountsHost(), name); accountsHost().openAccountFrame(name, '#join=' + link, false);
    chatAdd(name); MSG.open = { via: 'fold', id: name }; closeM();
  });
}

/* ---- radio ---- */
const radioRows = () => { const out = new Map(), done = new Map(); for (const e of LOG) if (e.op === 'radio-done+') done.set(e.body.of, e.body);
  for (const e of LOG) if (e.op === 'radio+' || e.op === 'radio-out+') { const mine = e.op === 'radio-out+', d = mine ? done.get(e.body.id) : null;
    (out.get(e.body.peer) || out.set(e.body.peer, []).get(e.body.peer)).push({ mine, x: String(e.body.x), at: e.ts, state: mine ? (!d ? 'waiting for a radio' : d.ok ? '' : d.why) : '' }); }
  return out; };
/** on the desktop app this window carries: it writes what the radio heard, and sends what is waiting */
async function radioTick() {
  const h = window.foldbaseHost && window.foldbaseHost.radio;
  if (!h || !h.take || !ENGINE || FRAMED || ENGINE.mirror || MSG.radioBusy) return; MSG.radioBusy = true;
  try {
    const s = await h.status(); MSG.radio = s;
    if (!s.on) return;
    const R = await import('./radio-chat.mjs'), rc = MSG.carrier || (MSG.carrier = R.radioChat(ENGINE, { send: (to, text) => window.foldbaseHost.radio.send(to, text) }));
    const got = await h.take(0);
    if (got.length) { if (!await keepNow()) return; for (const m of got) rc.incoming(m.from, m.text); await ENGINE.settle(); await h.take(got.length); }
    const sent = await rc.flush();
    if (got.length || sent) { refreshLog(); render(); }
  } catch (e) { console.warn('radio:', e && e.message || e); } finally { MSG.radioBusy = false; }
}
setInterval(radioTick, 4000);
function radioNew() { const to = val('rdto').toLowerCase().split('<').join('').split('>').join(''); if (to.length !== 32 || [...to].some((c) => !'0123456789abcdef'.includes(c))) return alert('A radio address is 32 letters and digits.'); MSG.open = { via: 'lora', id: to }; closeM(); render(); }

/* ---- unread, notices, and the ways in from elsewhere ---- */
const seenAll = () => { try { return JSON.parse(localStorage.getItem('eodb-msg-seen') || '{}'); } catch { return {}; } };
const markSeen = (c) => { const s = seenAll(), k = c.via + ':' + c.id; if ((s[k] || 0) >= c.at) return false; s[k] = c.at; localStorage.setItem('eodb-msg-seen', JSON.stringify(s)); return true; };
const isUnread = (c) => (c.invite || (!c.mine && c.last !== '')) && c.at > (seenAll()[c.via + ':' + c.id] || 0);
let UNREAD = 0;
function msgUnread() { return UNREAD; }
/** a notice with the name only, never the words, and only while this window is not being looked at */
async function msgNotice(c) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  const title = c.name, o = { body: 'New message', tag: 'msg-' + c.via + ':' + c.id };
  try { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r) await r.showNotification(title, o); else new Notification(title, o); } catch { /* no notices here */ }
}
const askNotices = () => { try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission(); } catch { /* none */ } };
const TOLD = new Map();
/** every few seconds, wherever the person is: count what is new */
function msgTick() {
  if (!window.ENGINE || !ENGINE.role || FRAMED) return;
  if (chatSpaces().length || (ENGINE.keptSecret && !MSG.resumed)) mxResume();
  let n = 0;
  const open = U.sel === 'messages' && !document.hidden && MSG.open;
  for (const c of msgList()) {
    const k = c.via + ':' + c.id;
    if (open && open.via === c.via && open.id === c.id) markSeen(c);
    if (!isUnread(c)) continue; n++;
    if (TOLD.get(k) !== c.at) { if (TOLD.has(k) || MSG.ticked) msgNotice(c); TOLD.set(k, c.at); }
  }
  MSG.ticked = true;
  if (n !== UNREAD) { UNREAD = n; render(); }
}
setInterval(msgTick, 3000);
/** for the search palette */
function msgJumps() { try { return msgList().map((c) => ({ icon: 'chat-text', label: c.name, hint: 'Message', run: () => { MSG.open = { via: c.via, id: c.id }; MSG.draft = ''; goSection('messages'); } })); } catch { return []; } }
/** from a contact: the chat with that name, or a new one with the name filled in */
function msgTo(name) {
  const had = msgList().find((c) => c.name === name);
  MSG.open = had ? { via: had.via, id: had.id } : null; goSection('messages');
  if (!had) { msgNew(); const el = document.getElementById('fbwho'); if (el) el.value = name; }
}
/** Settings > Connected apps */
function msgSettingsCard() {
  mxResume();
  return '<div class="gt">MATRIX</div><div class="card"><div class="mrow">' + ic('chat-text') + '<span><b>' + esc(MSG.mx ? MSG.mx.me : 'Matrix') + '</b></span>'
    + (MSG.mx ? (MSG.ok ? '' : '<button class="b" onclick="mxAskKey()">Verify</button>') + '<button class="b g" onclick="mxSignOut()">Sign out</button>' : '<button class="b p" onclick="msgNew()">Sign in</button>') + '</div></div>';
}
const mxAskKey = () => openSheet('<h3>Verify this device</h3><div class="msg-form"><input id="mxrk" placeholder="Matrix recovery key"><button class="b p" onclick="mxVerify()">Verify</button></div>');

/* ---- the screen ---- */
function msgNew() {
  askNotices();
  openSheet('<h3>New chat</h3>'
    + '<div class="gt">FOLDBASE</div><div class="msg-form"><input id="fbwho" placeholder="Their name"><button class="b p" onclick="fbNew()">Make link</button></div><div class="msg-form"><input id="fblink" placeholder="Paste their link"><button class="b" onclick="fbJoin()">Join</button></div>'
    + '<div class="gt">MATRIX</div>' + (MSG.mx ? '<div class="msg-form"><input id="mxto" placeholder="@name:server or #room:server"><button class="b p" onclick="mxNew()">Start</button></div>'
      : '<div class="msg-form"><input id="mxs" placeholder="Server" value="matrix.org"><input id="mxu" placeholder="Name" autocomplete="username"><input id="mxp" type="password" placeholder="Password" autocomplete="current-password"><button class="b p" onclick="mxSignIn()">Sign in</button><button class="b" onclick="mxSso()">Use server’s page</button></div>')
    + '<div class="gt">RADIO</div><div class="msg-form"><input id="rdto" placeholder="Their radio address"><button class="b" onclick="radioNew()">Write</button></div>'
    + (MSG.radio && MSG.radio.address ? '<div class="note">Mine: <code class="u-wrap">' + esc(MSG.radio.address) + '</code></div>' : ''));
}
function mxNew() {
  const to = val('mxto');
  return msgTry(async () => { if (to[0] !== '@' && to[0] !== '#' && to[0] !== '!') throw new Error('@name:server or #room:server'); const id = to[0] === '@' ? await MSG.mx.start(to) : await MSG.mx.join(to); MSG.open = { via: 'matrix', id }; closeM(); });
}
function msgList() {
  const out = [];
  if (MSG.mx) for (const r of MSG.mx.rooms()) out.push({ via: 'matrix', id: r.id, name: r.name, last: r.invite ? 'Invite' : r.last, at: r.at, invite: r.invite, mine: r.mine });
  for (const n of chatSpaces().filter((x) => listSpaces().includes(x))) { fbWake(n); const m = fbMessages(n), l = m[m.length - 1]; out.push({ via: 'fold', id: n, name: fbTitle(n), last: l ? l.x : '', at: l ? l.at : 0, mine: l ? l.mine : false }); }
  for (const [peer, m] of radioRows()) { const l = m[m.length - 1]; out.push({ via: 'lora', id: peer, name: peer.slice(0, 8), last: l.x, at: l.at, mine: l.mine }); }
  if (MSG.open && MSG.open.via === 'lora' && !out.some((c) => c.via === 'lora' && c.id === MSG.open.id)) out.push({ via: 'lora', id: MSG.open.id, name: MSG.open.id.slice(0, 8), last: '', at: Date.now() });
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}
const VIA = { matrix: 'Matrix', fold: 'Foldbase', lora: 'Radio' };
const msgOpenAt = (i) => { const c = MSG.shown[i]; MSG.open = { via: c.via, id: c.id }; MSG.draft = ''; markSeen(c); msgDraw(); };
const msgBack = () => { MSG.open = null; msgDraw(); };
function msgSend() {
  const el = document.getElementById('msgq'), x = (el && el.value || '').trim(), o = MSG.open; if (!x || !o) return;
  el.value = ''; MSG.draft = '';
  return msgTry(async () => {
    try {
      if (o.via === 'matrix') await MSG.mx.send(o.id, x);
      else if (o.via === 'fold') { const E = fbEngine(o.id); if (!E) throw new Error('Still opening.'); await E.append('msg+', { id: newId(), x }); }
      else { await appendQ('radio-out+', { id: newId(), peer: o.id, x: x.slice(0, 500) }); radioTick(); }
    } catch (e) { MSG.draft = x; throw e; }
  });
}
/** redraw when something arrived in a talk: other spaces and Matrix do not redraw this window by themselves */
function msgWatch() {
  if (MSG.timer) return;
  MSG.timer = setInterval(() => {
    if (U.sel !== 'messages') { clearInterval(MSG.timer); MSG.timer = null; return; }
    let sig = ''; for (const n of chatSpaces()) { const E = fbEngine(n); sig += n + ':' + (E ? E.view().length : '-') + ';'; }
    if (sig !== MSG.sig) { MSG.sig = sig; render(); }
  }, 1500);
}
function vMessages() {
  msgWatch(); mxResume();
  const list = MSG.shown = msgList(), o = MSG.open, cur = o && list.find((c) => c.via === o.via && c.id === o.id);
  if (!cur) {
    let h = '<h1>Messages</h1><div class="msg-form"><button class="b p" onclick="msgNew()">' + ic('plus') + ' Chat</button>' + (MSG.mx ? (MSG.ok ? '' : '<button class="b" onclick="mxAskKey()">Verify</button>') + '<button class="b g" onclick="mxSignOut()">Sign out of Matrix</button>' : '') + '</div>';
    if (MSG.mxBusy) h += '<div class="note">' + MSG.mxBusy + '</div>'; if (MSG.mxErr) h += '<div class="note">' + esc(MSG.mxErr) + '</div>';
    return h + (list.length ? '<div class="card">' + list.map((c, i) => '<button class="srow" onclick="msgOpenAt(' + i + ')">' + ic(c.via === 'lora' ? 'broadcast' : 'chat-text') + '<span>' + (isUnread(c) ? '<i class="msg-dot" role="img" aria-label="New"></i>' : '') + esc(c.name) + '<small>' + esc(String(c.last).slice(0, 60)) + '</small></span><em>' + VIA[c.via] + '</em></button>').join('') + '</div>' : '<div class="note">No chats yet.</div>');
  }
  markSeen(cur);
  let rows = [], foot = true;
  if (cur.via === 'matrix') { if (cur.invite) foot = false; else rows = MSG.mx.messages(cur.id); }
  else if (cur.via === 'fold') rows = fbMessages(cur.id); else rows = radioRows().get(cur.id) || [];
  setTimeout(() => { const el = document.getElementById('msgq'); if (el && !MSG.typingElsewhere) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } const b = document.getElementById('msgend'); if (b) b.scrollIntoView({ block: 'nearest' }); });
  return '<div class="msg-head"><button class="cicon sm" aria-label="Back" onclick="msgBack()">' + ic('arrow-left') + '</button><b>' + esc(cur.name) + '</b><em>' + VIA[cur.via] + '</em></div>'
    + (cur.invite ? '<div class="msg-form"><button class="b p" onclick="msgTry(()=>MSG.mx.join(MSG.open.id))">Accept</button><button class="b" onclick="msgTry(async()=>{await MSG.mx.leave(MSG.open.id);MSG.open=null})">Decline</button></div>' : '')
    + '<div class="cmsgs">' + (cur.via === 'matrix' && !cur.invite ? '<button class="b g" onclick="msgTry(()=>MSG.mx.older(MSG.open.id))">Earlier</button>' : '')
    + rows.map((m) => '<div class="cmsg ' + (m.mine ? 'cu' : 'cs') + '"><div class="cbody">' + (!m.mine && cur.via === 'matrix' ? '<small>' + esc(m.name) + '</small> ' : '') + esc(m.x) + (m.state ? ' <small>' + esc(m.state) + '</small>' : '') + '</div></div>').join('') + '<div id="msgend"></div></div>'
    + (foot ? '<div class="msg-form msg-foot"><input id="msgq" aria-label="Message" placeholder="Message" value="' + esc(MSG.draft) + '" oninput="MSG.draft=this.value" onkeydown="if(event.key===\'Enter\'&&!event.isComposing)msgSend()"><button class="b p" onclick="msgSend()">Send</button></div>' : '');
}
