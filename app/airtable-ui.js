// airtable-ui.js: "Bring in an Airtable base", what has not been sent yet, the preview before sending, and the swap with a colleague's phone.
// Uses the page's ENGINE, sheet helpers and qrFor(). The rules are in airtable-sync.mjs.
const AT = window.AT = { mods: null, accounts: {}, api: null, preview: null, session: null, cam: null };
AT.load = async () => AT.mods || (AT.mods = { src: await import('./source-airtable.mjs'), sync: await import('./airtable-sync.mjs'), swap: await import('./airtable-swap.mjs') });
/* a stand-in Airtable on this computer may be named for trying things out; nothing else is ever sent the token */
AT.apiBase = () => { const v = localStorage.getItem('eodb-airtable-api') || ''; return /^http:\/\/127\.0\.0\.1:\d+$/.test(v) ? v : 'https://api.airtable.com'; };
AT.client = (token, base) => AT.mods.src.airtable({ token, base, api: AT.apiBase(), ...(AT.apiBase() === 'https://api.airtable.com' ? {} : { everyMs: 0, waitMs: 500 }) });
AT.bases = () => (typeof D !== 'undefined' && D && D.ws ? D.ws.filter((w) => String(w.id).startsWith('src-airtable-')).map((w) => ({ base: w.id.slice(13), name: w.name })) : []);
AT.baseOfTable = (tb) => { const m = /^src-airtable-([A-Za-z0-9]+)-/.exec(String(tb)); return m ? m[1] : null; };
AT.refresh = async () => { AT.accounts = await ENGINE.airtableAccounts(); };
/* what this person may not do in Airtable they may not do in the copy */
AT.blocked = (op, body) => { if (op !== 'cell=' && op !== 'row+') return false; const b = AT.baseOfTable(body && body.tb), a = b && AT.accounts[b]; return !!a && a.level !== 'edit' && a.level !== 'create'; };
AT.refuse = () => { alert('Airtable gives you view access to this base, so it cannot be changed here.'); };
/* people other than you in this space would see whatever your token reads */
AT.others = () => { try { return ENGINE.members().filter((m) => !m.self && !m.mine); } catch (e) { return []; } };
/* a space that holds someone's Airtable copy is not handed to other people */
AT.guard = () => { if (!window.ENGINE || ENGINE._atGuard) return; ENGINE._atGuard = true; AT.refresh(); for (const k of ['share', 'shareLink', 'mirrorLink']) if (typeof ENGINE[k] === 'function') { const real = ENGINE[k]; ENGINE[k] = async (...a) => { if (AT.bases().length && !(k === 'share' && !a.length)) throw new Error('This space holds your copy of an Airtable base. It cannot be shared with other people: they connect their own Airtable token instead, so Airtable decides what each may see.'); return real.apply(ENGINE, a); }; } };

const airtblSheet = (title, html, onClose) => { openSheet('<div class="fh u-mb6"><h2>' + esc(title) + '</h2><button class="b g u-push" onclick="closeM()">' + ic('x') + '</button></div>' + html + '<div class="note u-mt6" id="atsay" role="status"></div>'); window.KEEP_CLOSE = onClose || null; };
const airtblSay = (t) => { const e = document.getElementById('atsay'); if (e) e.textContent = t; };
const airtblShow = () => { refreshLog(); D = fold(); render(); };
const airtblFmt = (v) => (v === null || v === undefined || v === '' ? '(empty)' : String(v));

async function airtblOpen() {
  await AT.load(); await AT.refresh();
  const held = AT.bases();
  airtblSheet('Airtable', held.map((b) => { const n = AT.mods.sync.unsent(ENGINE, b.base).length, a = AT.accounts[b.base];
    return '<div class="card u-mt8"><b>' + esc(b.name) + '</b><div class="note">' + (a ? 'Signed in as ' + esc(a.email || a.user) + ', access: ' + esc(a.level) : 'Not connected on this device') + '. ' + n + ' change' + (n === 1 ? '' : 's') + ' not sent.</div>'
      + (a ? '<button class="b p u-mt6" data-at="preview" onclick="airtblPreview(\'' + b.base + '\')">Check Airtable and preview</button> <button class="b u-mt6" data-at="swap" onclick="airtblSwap(\'' + b.base + '\')">Swap with a colleague’s phone</button> <button class="b g u-mt6" onclick="airtblForget(\'' + b.base + '\')">Forget my token</button>' : '') + '</div>'; }).join('')
    + '<div class="gt">BRING IN AN AIRTABLE BASE</div><div class="note">Use your own personal access token (airtable.com/create/tokens) with data.records:read, data.records:write, schema.bases:read and user.email:read. It stays sealed on this device and is sent only to Airtable. Airtable counts every request against the workspace’s monthly allowance.</div>'
    + '<input class="txt u-mt8" id="attoken" type="password" autocomplete="off" aria-label="Airtable token" placeholder="pat…"><button class="b p u-mt8" data-at="list" onclick="airtblList()">Show my bases</button><div id="atbases"></div>');
}
async function airtblList() {
  const token = document.getElementById('attoken').value.trim(); if (!token) return;
  airtblSay('Asking Airtable…');
  try {
    await AT.load();
    const list = await AT.client(token, 'appnone').bases();
    document.getElementById('atbases').innerHTML = list.map((b) => '<div class="mrow"><span><b>' + esc(b.name) + '</b><div class="note">your access: ' + esc(b.permissionLevel) + '</div></span>'
      + (AT.mods.sync.canSee(b.permissionLevel) ? '<button class="b p" data-at="bring" onclick="airtblBring(\'' + esc(b.id) + '\')">Bring in</button>' : '<span class="note">no access to its tables</span>') + '</div>').join('') || '<div class="note">This token has no bases.</div>';
    airtblSay('');
  } catch (e) { airtblSay(e.message); }
}
async function airtblBring(base) {
  const token = document.getElementById('attoken').value.trim();
  if (AT.others().length) return airtblSay('Other people are in this space, and they would see whatever your token reads. Make a new space for your Airtable copy, then bring it in there.');
  try {
    if (!await keepNow()) return airtblSay('Nothing was saved, so nothing was brought in.');
    airtblSay('Reading the base…');
    const c = AT.client(token, base);
    const { access, report } = await AT.mods.sync.bringIn(ENGINE, c, { log: (t) => airtblSay(t) });
    await ENGINE.keepAirtableAccount(base, { token, user: access.user, email: access.email, level: access.level, checkedAt: Date.now() });
    await ENGINE.settle(); await AT.refresh(); U.ws = AT.mods.sync.wsOf(base); airtblShow();
    const records = report.datasets.reduce((n, d) => n + d.records, 0);
    airtblSheet('Brought in', '<div class="note">' + records + ' records in ' + report.datasets.length + ' tables, ' + report.files + ' files, all read back.' + (report.missing.length ? ' NOT COMPLETE: ' + report.missing.length + ' things did not arrive (attachments a browser may not download).' : '') + '</div><button class="b p u-mt10" onclick="closeM()">Done</button>');
  } catch (e) { airtblSay(e.message); }
}
async function airtblForget(base) { await ENGINE.keepAirtableAccount(base, null); await AT.refresh(); airtblOpen(); }
/* the level as last checked is kept with the token; a lost one is said, and the changes stay here */
async function airtblClient(base) { await AT.load(); await AT.refresh(); const a = AT.accounts[base]; if (!a) throw new Error('This device has no token for that base.'); return AT.client(a.token, base); }
async function airtblNote(base, access) { const a = AT.accounts[base]; if (a) { await ENGINE.keepAirtableAccount(base, { ...a, level: access.level, checkedAt: Date.now() }); await AT.refresh(); } }

async function airtblPreview(base, report) {
  airtblSheet('Preview', '<div class="note">Reading Airtable again…</div>');
  try {
    const c = await airtblClient(base), p = await AT.mods.sync.plan(ENGINE, c);
    await airtblNote(base, p.access); AT.preview = { base, p };
    const line = (s) => s.kind === 'create' ? 'New record “' + esc(s.name) + '” in ' + esc(s.tableName) : s.kind === 'delete' ? 'Delete “' + esc(s.name) + '” from ' + esc(s.tableName) : esc(s.tableName) + ' · “' + esc(s.name) + '” · ' + esc(s.fieldName) + ': ' + esc(airtblFmt(s.from)) + ' → <b>' + esc(airtblFmt(s.to)) + '</b>';
    const ask = (x, i) => {
      const at = esc(x.tableName) + ' · “' + esc(x.name) + '”' + (x.fieldName ? ' · ' + esc(x.fieldName) : '');
      const opt = (v, label) => '<label class="fck"><input type="radio" name="atc' + i + '" value="' + esc(v) + '"> ' + label + '</label>';
      const opts = x.type === 'field' ? opt('airtable', 'Keep Airtable’s:&nbsp;<b>' + esc(airtblFmt(x.airtable)) + '</b>') + x.mine.map((m, n) => opt('mine:' + n, 'Keep mine:&nbsp;<b>' + esc(airtblFmt(m)) + '</b>')).join('') + x.theirs.map((t) => opt('theirs:' + t.user, 'Leave it to ' + esc(t.who) + ', who has:&nbsp;<b>' + esc(airtblFmt(t.value)) + '</b>')).join('')
        : x.type === 'deleted-here' ? opt('airtable', 'Keep the record as Airtable has it') + opt('mine', 'Delete it anyway') : opt('airtable', 'Let it go (it was deleted in Airtable)') + opt('mine', 'Make it again with my values');
      return '<div class="card u-mt8" data-key="' + esc(x.key) + '"><b>' + at + '</b><div class="note">' + (x.type === 'field' ? 'Changed here and elsewhere. Was: ' + esc(airtblFmt(x.was)) : x.type === 'deleted-here' ? 'You deleted it, but it has changed in Airtable' : 'Deleted in Airtable, but you changed it') + '. Nothing is sent until you choose.</div>' + opts + '</div>';
    };
    airtblSheet('Preview', (report ? '<div class="card"><b>' + report.sent.length + ' sent.</b>' + (report.refused.length ? ' ' + report.refused.map((r) => 'Refused and kept here: ' + esc(r.name) + ' (' + esc(r.why) + ')').join('. ') : '') + (report.interrupted ? ' Stopped part way: ' + esc(report.interrupted) + '. Send again; nothing is sent twice.' : '') + '</div>' : '')
      + '<div class="note u-mt6">Your access: ' + esc(p.access.level) + '. Sent under your name, ' + esc(p.access.email || p.access.user) + '.</div>'
      + '<div class="gt">TO SEND (' + p.send.length + ')</div>' + (p.send.map((s) => '<div class="mrow"><span>' + line(s) + '</span></div>').join('') || '<div class="note">Nothing to send.</div>')
      + (p.conflicts.length ? '<div class="gt">YOU CHOOSE (' + p.conflicts.length + ')</div>' + p.conflicts.map(ask).join('') : '')
      + (p.skipped.length ? '<div class="gt">NOT SENT (' + p.skipped.length + ')</div>' + p.skipped.map((s) => '<div class="note">' + esc(s.tableName) + ' · “' + esc(s.name) + '”' + (s.fieldName ? ' · ' + esc(s.fieldName) : '') + ': ' + esc(s.why) + '</div>').join('') : '')
      + (p.waiting.length ? '<div class="gt">COLLEAGUES’ CHANGES, THEIRS TO SEND (' + p.waiting.length + ')</div>' + p.waiting.map((w) => '<div class="note">' + esc(w.who) + ' · “' + esc(w.name) + '”' + (w.fieldName ? ' · ' + esc(w.fieldName) + ': ' + esc(airtblFmt(w.value)) : ' (new record)') + '</div>').join('') : '')
      + (p.pull.length ? '<div class="note u-mt6">' + p.pull.length + ' change' + (p.pull.length === 1 ? '' : 's') + ' from Airtable will be brought in.</div>' : '')
      + '<div id="atlog"></div><button class="b p u-mt10" data-at="send" onclick="airtblSend()">' + (p.send.length || p.conflicts.length ? 'Send' : 'Bring in changes') + '</button>');
    if (AT.logPreview) AT.logPreview(base, p);
    airtblShow();
  } catch (e) { if (e.code === 'NO_ACCESS') { await airtblNote(base, e.access); airtblSheet('No access', '<div class="note">' + esc(e.message) + '. Your unsent changes are kept here. Copies already on this device cannot be taken back.</div>'); } else airtblSheet('Could not check', '<div class="note">' + esc(e.message) + '. Your changes are kept here.</div>'); }
}
async function airtblSend() {
  const { base, p } = AT.preview, choices = {};
  p.conflicts.forEach((c, i) => { const el = document.querySelector('input[name="atc' + i + '"]:checked'); if (el) choices[c.key] = el.value; });
  airtblSay('Sending…');
  try {
    const c = await airtblClient(base), hooks = AT.logHooks ? AT.logHooks(base, p) : {};
    const report = await AT.mods.sync.apply(ENGINE, c, p, { choices, ...hooks });
    if (hooks.finish) report.log = await hooks.finish(c, report);
    await ENGINE.settle(); airtblShow(); await airtblPreview(base, report);
    if (report.log) airtblSay(report.log);
  } catch (e) { airtblSay(e.message); }
}

/* ---- two phones ---- */
function airtblSwapStop() { if (AT.cam) { AT.cam.stop(); AT.cam = null; } if (AT.session) { AT.session.close(); AT.session = null; } }
async function airtblSwap(base) {
  await AT.load(); await AT.refresh();
  airtblSheet('Swap with a colleague', '<div class="note">Both phones on the same Wi-Fi, or one on the other’s hotspot. No internet is needed. Only changes not yet sent are swapped, and only for records and fields you both have.</div>'
    + '<button class="b p u-mt10" data-at="start" onclick="airtblSwapStart(\'' + base + '\')">Show my code</button> <button class="b u-mt10" data-at="join" onclick="airtblSwapJoin(\'' + base + '\')">Read their code</button>', airtblSwapStop);
}
const airtblMe = (base) => { const a = AT.accounts[base]; return { user: a.user, name: a.email || a.user }; };
const airtblCodeBox = (id, text) => '<img id="' + id + 'img" alt="Code for the other phone" style="max-width:100%;display:none"><textarea class="txt u-mt6" id="' + id + '" rows="3" readonly style="width:100%;font-size:11px">' + esc(text) + '</textarea>';
const airtblReadBox = '<div class="note u-mt10">Their code:</div>' + '<textarea class="txt" id="attheirs" rows="3" style="width:100%;font-size:11px" aria-label="Their code"></textarea><video id="atvideo" hidden style="width:100%"></video>';
async function airtblQr(id, text) { try { const el = document.getElementById(id + 'img'); el.src = await qrFor(text); el.style.display = ''; } catch (e) { /* too long for one code: the text is there to copy */ } }
async function airtblScan() { try { const v = document.getElementById('atvideo'), S = window.EODB_SCAN; if (!S.canScan()) return airtblSay('This browser cannot read a code with its camera. Read it with the phone’s camera app and paste the text.'); v.hidden = false; AT.cam = await S.startScan(v, (t) => { if (!t.startsWith('FBAS1.')) return false; document.getElementById('attheirs').value = t; v.hidden = true; AT.cam = null; return true; }); } catch (e) { airtblSay(e.message); } }
async function airtblSwapStart(base) {
  try {
    const s = AT.session = await AT.mods.swap.swap({ space: ENGINE, base, who: airtblMe(base) });
    airtblSheet('Step 1 of 2: show this', airtblCodeBox('atmine', s.code) + airtblReadBox + '<button class="b u-mt6" onclick="airtblScan()">Scan their reply</button> <button class="b p u-mt6" data-at="next" onclick="airtblSwapReply()">Next</button>', airtblSwapStop);
    airtblQr('atmine', s.code);
  } catch (e) { airtblSay(e.message); }
}
function airtblSwapJoin(base) { airtblSheet('Read their code', airtblReadBox + '<button class="b u-mt6" onclick="airtblScan()">Scan</button> <button class="b p u-mt6" data-at="next" onclick="airtblSwapAnswer(\'' + base + '\')">Next</button>', airtblSwapStop); }
async function airtblSwapAnswer(base) {
  try {
    const s = AT.session = await AT.mods.swap.swap({ space: ENGINE, base, who: airtblMe(base), offer: document.getElementById('attheirs').value });
    airtblSheet('Step 2 of 2: show this back', airtblWho(s) + airtblCodeBox('atmine', s.code) + '<button class="b p u-mt10" data-at="confirm" onclick="airtblSwapGo()">The codes match: swap</button>', airtblSwapStop);
    airtblQr('atmine', s.code);
  } catch (e) { airtblSay(e.message); }
}
const airtblWho = (s) => '<div class="card"><b>Swapping with ' + esc(s.peer.name) + '</b><div class="note">Both screens should show <b data-at="sas">' + esc(s.sas) + '</b></div></div>';
async function airtblSwapReply() {
  try { const s = AT.session; await s.answer(document.getElementById('attheirs').value); airtblSheet('Check who it is', airtblWho(s) + '<button class="b p u-mt10" data-at="confirm" onclick="airtblSwapGo()">The codes match: swap</button>', airtblSwapStop); } catch (e) { airtblSay(e.message); }
}
async function airtblSwapGo() {
  const s = AT.session; if (!s) return; s.confirm(); airtblSay('Waiting for the other phone, then swapping…');
  try {
    const r = await s.done; await ENGINE.settle(); airtblShow();
    airtblSheet('Swapped', '<div class="card"><b>With ' + esc(s.peer.name) + '</b><div class="note">You gave ' + r.sent + ' change' + (r.sent === 1 ? '' : 's') + ' and received ' + r.taken + '.' + (r.held ? ' ' + r.held + ' of yours stayed here: they do not have that record or field.' : '') + '</div></div>'
      + r.differ.map((d) => '<div class="note">You both changed ' + esc(d.table) + ' · ' + esc(d.field) + ': yours ' + esc(airtblFmt(d.mine)) + ', theirs ' + esc(airtblFmt(d.theirs)) + '. Both are kept; you will be asked when you send.</div>').join('')
      + '<div class="note u-mt6">Each of you sends your own changes when you have internet.</div><button class="b p u-mt10" onclick="closeM()">Done</button>', airtblSwapStop);
    setTimeout(airtblSwapStop, 3000);
  } catch (e) { airtblSay(e.message); }
}
