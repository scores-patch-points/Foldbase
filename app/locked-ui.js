// locked-ui.js: "Share with a code" on a document: a plain web page that asks for a code, and codes that can be withdrawn (locked-page.mjs). The person's always-on server shows it and keeps the keys; the desktop app can put a copy on IPFS.
(function () {
  let X = null, S = null, P = null, doc = null, state = null, busy = false, said = '';
  const host = () => { const p = window.foldbaseHost && window.foldbaseHost.places; return p && p.site ? p : null; };
  const save = async () => { await ENGINE.keepHostingSecret(JSON.stringify(state)); if (window.sitePublishReload) sitePublishReload(); };
  const lock = () => (state && state.locked && state.locked[doc]) || null;
  const code = (fn, arg) => esc(fn + '(' + JSON.stringify(arg) + ')');
  async function boxes() {
    const I = await import('./inbox/client.mjs'), out = [];
    for (const a of ENGINE.inboxAccounts().use) { const ownerKey = await I.heldOwnerKey(ENGINE, a.id); if (ownerKey) { const c = I.inboxClient(a, undefined, { ownerKey }); out.push({ server: a.server, lock: c.lock, unlock: c.unlock, off: c.off, put: async (at, html) => { await c.on(at); await c.page(at, html); } }); } }
    return out;
  }
  window.lockedMenu = (d) => (ENGINE.owner().here && !ENGINE.mirror && d.kind !== 'sheet' && !guard('private') ? '<button onclick="' + code('lockedOpen', d.id) + '">' + ic('lock') + ' Share with a code</button>' : '');
  window.lockedOpen = async (id) => {
    U.more = false; doc = id; said = ''; busy = false; [X, S, P] = [await import('./locked-page.mjs'), await import('./site-publish.mjs'), await import('./publish-site.mjs')];
    state = S.readState(await ENGINE.hostingSecret()); render(); draw();
  };
  function draw() {
    const l = lock(), d = DOC(doc), live = l && l.page, old = live && d && (() => { try { return X.stale(l, pageNow(d)); } catch (e) { return true; } })();
    let h = '<div id="lockedui"><div class="fh u-mb10"><h2>Share with a code</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>';
    h += '<div class="note u-mb8">They see a plain web page that asks for a code. Withdrawing a code stops it opening; it cannot take back what someone already read.</div>';
    if (said) h += '<div class="alert">' + esc(said) + '</div>';
    if (live) h += '<div class="fu-row"><input class="txt" readonly aria-label="Link" value="' + esc(X.linkOf(l)) + '"><button class="b" onclick="lockedCopy()">Copy link</button></div>' + (old ? '<div class="su-acts"><button class="b p" onclick="lockedPut()"' + (busy ? ' disabled' : '') + '>Update the page</button></div>' : '');
    for (const r of l ? l.readers : []) h += '<div class="mrow"><span class="u-grow"><b>' + esc(r.name) + '</b><div class="note">' + (r.gone ? 'Not withdrawn everywhere yet' : esc(r.code)) + '</div></span><button class="b" onclick="' + code('lockedWithdraw', r.code) + '"' + (busy ? ' disabled' : '') + '>' + (r.gone ? 'Try again' : 'Withdraw') + '</button></div>';
    h += '<form class="fu-row" onsubmit="lockedAdd();return false"><input class="txt" id="lockedname" placeholder="Who is it for?" aria-label="Who is it for?"><button class="b' + (live ? '' : ' p') + '"' + (busy ? ' disabled' : '') + '>' + (live ? 'Add' : 'Share') + '</button></form>';
    if (live) h += '<div class="note">Send the code another way than the link.</div>' + (l.ipfs ? '<div class="note">IPFS URL: ' + esc(X.ipfsLinkOf(l)) + '</div>' : '') + '<div class="su-acts">' + (host() && !l.ipfs ? '<button class="b g" onclick="lockedIpfs()"' + (busy ? ' disabled' : '') + '>Also put on IPFS</button>' : '') + '<button class="b g" onclick="lockedEnd()"' + (busy ? ' disabled' : '') + '>Stop sharing</button></div>';
    openSheet(h + (busy ? '<div class="note" role="status">Working\u2026</div>' : '') + '</div>');
  }
  const pageNow = (d) => P.checkedPage(d);
  async function work(run) {
    if (busy) return; busy = true; said = ''; draw();
    try { await run({ ipfs: host(), boxes: await boxes(), save }); } catch (e) { said = e.message; }
    busy = false; draw();
  }
  const put = async (o) => {
    const l = lock(), G = await import('./live-gate.mjs'), page = pageNow(DOC(doc)), text = G.textOf(P.contentOf(page));
    if (!await liveRun(async (judge) => { await G.gate(state, 'locked:' + doc, [text], judge); return true; }, state, save)) return;
    await X.putLocked(l, page, o);
  };
  window.lockedAdd = () => {
    const name = document.getElementById('lockedname').value; if (!name.trim()) return;
    work(async (o) => {
      if (!o.boxes.length) throw new Error('This needs an always-on server. Add one under My cloud.');
      if (!lock()) { state.locked = { ...state.locked, [doc]: X.newLock() }; }
      await X.addReader(lock(), name, o); if (!lock().page) await put(o);
    });
  };
  window.lockedPut = () => work(put);
  window.lockedIpfs = () => { if (confirm('Put a locked copy on IPFS? Anyone can copy the locked file, for good. Your internet address shows.')) work(async (o) => { const l = lock(); l.ipfs = true; try { await put(o); } finally { if (!l.name) l.ipfs = false; await save(); } }); };
  window.lockedWithdraw = (c) => work((o) => X.withdraw(lock(), c, o));
  window.lockedEnd = () => { if (confirm('Stop sharing? No code will open it any more.')) work(async (o) => { await X.endLocked(lock(), o); const { [doc]: _, ...rest } = state.locked; state.locked = rest; await save(); }); };
  window.lockedCopy = async () => { try { await navigator.clipboard.writeText(X.linkOf(lock())); snack('Link copied'); } catch (e) { snack('Select the link and copy it'); } };
})();
