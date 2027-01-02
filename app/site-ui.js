// site-ui.js: the Website page, and a document's link. What may go out, and on whose word, is decided in publish-site.mjs and doc-link.mjs; this shows it and writes
// the person's choice. A button that is not shown here stops nobody: the folds check who signed.
(function () {
  let P = null, L = null, loading = null, said = '';
  const NOT_HERE = 'This is published from the device that made this space, or one marked there as yours.';
  const load = () => loading || (loading = Promise.all([import('./publish-site.mjs'), import('./doc-link.mjs')]).then(([p, l]) => { P = p; L = l; if (U.sel.startsWith('doc:')) stamp(U.sel.slice(4)); render(); }));
  // the page leaves an open document's header as it is while the editor is up, and refreshes only its status line: so that is where a link is said
  const linksNow = () => (L && LOG.some((e) => e.op === 'link=') ? L.foldLinks(LOG, ENGINE.owner()) : null);
  const linked = (id) => !!linksNow()?.out.has(id);
  const stamp = (id) => {
    const d = DOC(id); if (!d || U.sel !== 'doc:' + id) return;
    const at = document.getElementById('dstat'); if (at) at.innerHTML = docStat(d, U.hist);
    const button = document.querySelector('.su-link'); if (button) { button.classList.toggle('su-shared', linked(id)); button.setAttribute('aria-pressed', String(linked(id))); }
  };
  const call = (fn, arg) => esc(fn + "('" + String(arg).replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "')");

  window.openSite = (doc) => { said = ''; goSection(doc ? 'site:' + doc : 'site'); };

  /* one document: what would go out, and the choice */
  function pageView(site, d) {
    const page = site.pages.find((p) => p.doc === d.id), held = site.held.find((p) => p.doc === d.id), stale = page && P.changed(page, d), me = ENGINE.owner();
    let preview = '', refused = '';
    // the preview is the file the builder would write once the owner says so, not a likeness of it
    try {
      const owns = (e) => e.id === 'preview' || me.owns(e);
      const entries = page && !stale ? LOG : [...LOG, { id: 'preview', op: 'site-page=', body: P.approve(LOG, d, { owns }) }];
      const out = P.buildSite(entries, { owns }), mine = out.pages.find((p) => p.doc === d.id);
      preview = mine ? out.files.find((f) => f.path === mine.file).text : '';
    } catch (e) { refused = e.message; }
    let h = '<div class="su-acts">';
    if (!ENGINE.mirror) {
      if (me.here && !refused && (!page || stale)) h += '<button class="b p" onclick="' + call('sitePublic', d.id) + '">' + (page ? 'Publish changes' : 'Make public') + '</button>';
      if (page || held) h += '<button class="b" onclick="' + call('sitePrivate', d.id) + '">Make private</button>';
    }
    h += '</div>';
    if (!ENGINE.mirror && !me.here) h += '<div class="alert">' + esc(NOT_HERE) + '</div>';
    if (refused) h += '<div class="alert">' + esc(refused) + '</div>';
    if (preview) h += '<iframe class="su-preview" sandbox="" title="Preview of ' + esc(d.title) + '" srcdoc="' + esc(preview) + '"></iframe>';
    return h;
  }

  /* the whole site: its name, its domain, its pages, the folder */
  function siteView(site, open) {
    const me = ENGINE.owner(), ro = ENGINE.mirror || !me.here ? ' disabled' : '', out = P.buildSite(LOG, me), gone = out.remove.filter((f) => site.sent.has(f));
    const publishing = (download) => (window.sitePublishView && me.here ? sitePublishView(site, out, download) : download);   // site-publish-ui.js
    if (!site.pages.length && !site.held.length && !gone.length) return publishing('');   // nothing to name or download until a page is public
    const field = (label, key, value, extra) => '<label class="su-field"><span>' + label + '</span><input class="txt" value="' + esc(value) + '"' + extra + ro + ' onchange="siteSet(\'' + key + '\',this.value)"></label>';
    let h = field('Name', 'title', site.settings.title, '') + field('Domain', 'domain', site.settings.domain, ' placeholder="example.com" autocapitalize="off" spellcheck="false"');
    if (site.domainHeld) h += '<div class="alert">' + esc(site.domainHeld + ' was typed on a device that is not marked as yours, so it is not used.') + '</div>';
    for (const p of site.pages) {
      const d = DOC(p.doc), file = (out.pages.find((x) => x.doc === p.doc) || {}).file, held = out.left.find((x) => x.doc === p.doc);
      h += '<div class="su-row"><button class="b g" onclick="' + call('openSite', p.doc) + '"' + (p.doc === open ? ' aria-current="page"' : '') + '>' + esc((d && d.title) || p.title || 'Untitled') + '</button>' +
        '<span class="note">' + esc(file || '') + '</span>' + (held ? '<span class="chip">Held back: ' + esc(held.why) + '</span>' : d && P.changed(p, d) ? '<span class="chip">Changed</span>' : '') + '</div>';
    }
    for (const p of site.held) {
      const d = DOC(p.doc), why = (out.left.find((x) => x.doc === p.doc) || {}).why || '';
      h += '<div class="su-row"><button class="b g" onclick="' + call('openSite', p.doc) + '"' + (p.doc === open ? ' aria-current="page"' : '') + '>' + esc((d && d.title) || p.title || 'Untitled') + '</button><span class="chip">Held back: ' + esc(why) + '</span></div>';
    }
    h += publishing(out.files.length ? '<div class="su-acts"><button class="b" onclick="siteDownload()">Download</button></div>' : '');
    if (gone.length && !(window.sitePublishHas && sitePublishHas('github'))) h += '<div class="su-gone"><b>Delete on GitHub</b>' + gone.map((f) => '<div>' + esc(f) + '</div>').join('') + '</div>';
    return h;
  }

  window.vSite = () => {
    if (!P) { load(); return '<div id="siteui"></div>'; }
    const site = P.foldSite(LOG, ENGINE.owner()), id = U.sel.startsWith('site:') ? U.sel.slice(5) : null, d = id && DOC(id);
    const back = d ? 'U.sel=' + JSON.stringify('doc:' + d.id) + ';render()' : "goSection('home')";   // a document's id is whatever its writer chose: it goes in as a string, never as code
    return '<div id="siteui"><div class="tbar"><button class="tool tback" aria-label="Back" title="Back" onclick="' + esc(back) + '">' + ic('arrow-left') + '</button><h1>Website</h1><button class="b" onclick="siteMake()">One page on IPFS</button></div>' + (said ? '<div class="alert">' + esc(said) + '</div>' : '') + (window.siteOnline && ENGINE.owner().here ? siteOnline.card(site) : '') + (d ? pageView(site, d) : '') + siteView(site, id) + '</div>';
  };

  /* a page of its own, apart from the website: make-page.mjs. In the desktop app it stays in this window, which can keep it */
  window.siteMake = () => { if (window.foldbaseHost?.places?.page) location.href = './make.html'; else window.open('./make.html', '_blank', 'noopener'); };
  window.sitePublic = async (id) => {
    const d = DOC(id); if (!d) return;
    const me = ENGINE.owner();
    if (!me.here) { said = NOT_HERE; render(); return; }
    let body; try { body = P.approve(LOG, d, me); said = ''; } catch (e) { said = e.message; render(); return; }
    await act('site-page=', body);
  };
  window.sitePrivate = async (id) => { said = ''; await act('site-page=', P.withdraw(LOG, { id })); };
  window.siteSet = async (key, value) => {
    const me = ENGINE.owner();
    if (!me.here) { said = NOT_HERE; render(); return; }
    const site = P.foldSite(LOG, me), now = site.settings, next = { title: now.title, domain: now.domain, sent: [...site.sent] };
    if (key === 'domain') { const c = P.checkDomain(value); if (c.error) { said = c.error; render(); return; } next.domain = c.domain; } else next.title = value.trim();
    said = '';
    if (next.title !== now.title || next.domain !== now.domain) await act('site=', next); else render();
  };
  window.siteDownload = () => {
    const out = P.buildSite(LOG, ENGINE.owner()); if (!out.files.length) return;
    const url = URL.createObjectURL(new Blob([P.zipOf(out.files)], { type: 'application/zip' })), a = document.createElement('a');
    a.href = url; a.download = (out.domain || 'website') + '.zip';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    // remembered, so that only files that were handed over are ever listed as ones to delete
    const site = P.foldSite(LOG, ENGINE.owner()), sent = [...new Set([...site.sent, ...out.files.map((f) => f.path)])];
    if (sent.length !== site.sent.size) act('site=', { title: site.settings.title, domain: site.settings.domain, sent });
  };

  /* ---- a link to one document: one tap makes it and copies it ---- */
  const relayFor = () => {
    const own = (ENGINE.routeList ? ENGINE.routeList() : []).map((r) => r.uri).find((u) => u.startsWith('relay:https://'));
    if (own) return L.relayOrigin(own.slice(6));   // with its path: the relay at matrix.foldbase.org is under /relay
    const base = linkBase();
    return base ? relayAt(new URL(base).origin) : null;
  };
  // only the relay owner's key, where one is kept: each link has a pass of its own, never the space's
  const relayKey = async (relay) => { try { const k = (await ENGINE.relayHeaders(relay))['x-relay-key']; return k ? { 'x-relay-key': k } : {}; } catch { return {}; } };
  const making = new Set(), erased = new Set();
  // what writes a link and turns it off is sealed to the owner's devices and the one that made it: null here means this device is neither
  const keysFor = (mark) => L.withKeys(mark, (sealed) => ENGINE.openForMe(sealed));
  async function makeLink(id) {
    await load();
    const d = DOC(id); if (!d) throw new Error('That document is not here any more.');
    const page = P.checkedPage(d), had = L.foldLinks(LOG, ENGINE.owner()).live.get(id);   // only a link of the owner's, or one made on this device, is used again
    let link = had ? await keysFor(had) : null;
    if (had && !link && !P.changed(had.page, d)) return L.linkUrl(had, had.relay, linkBase() || had.relay + '/');   // nothing to send: the link is handed out as it is
    const fresh = !link, relay = fresh ? relayFor() : had.relay;
    if (!relay) throw new Error('This copy has no server to keep links on yet.');
    if (fresh) link = await L.newLink();
    // written down before anything is sent: a copy must never be out there with no record of how to take it down
    if (fresh || P.changed(had.page, d)) await act('link=', await L.onMark(LOG, d, link, relay, (text) => ENGINE.sealForOwners(text)));
    try { await L.publishLink(link, relay, page, { headers: await relayKey(relay), fetcher: ENGINE.pooledFetch }); }
    catch (e) { if (fresh) await act('link=', L.offMark(LOG, d)); throw e; }
    return L.linkUrl(link, relay, linkBase() || relay + '/');
  }
  window.docLinkFor = async (id) => { const url = await makeLink(id); render(); stamp(id); return url; };   // for an invite (messages-ui.js)
  window.docLinkCopy = async (id) => {
    if (making.has(id)) return;
    making.add(id); U.more = false; snack('Making the link\u2026');
    const made = makeLink(id);
    let copied = false;
    // asked for while the tap still counts (Safari allows a copy only then) and filled once the link exists
    try { const text = made.then((u) => new Blob([u], { type: 'text/plain' })); text.catch(() => {}); await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]); copied = true; } catch { /* tried again below */ }
    try {
      const url = await made;
      if (!copied) try { await navigator.clipboard.writeText(url); copied = true; } catch { /* offered through the share sheet instead */ }
      render(); stamp(id);
      if (copied) snack('Link copied. Anyone with it can read this.', 'Turn off', () => docLinkOff(id));
      else snack('Link ready', 'Share', () => sendShare((DOC(id) || {}).title || 'Document', url));
    } catch (e) { snack(e.message); }
    making.delete(id);
  };
  window.docLinkOff = async (id) => {
    U.more = false; await load();
    const f = L.foldLinks(LOG, ENGINE.owner()), on = f.live.get(id) || f.out.get(id); if (!on) { render(); return; }
    await act('link=', L.offMark(LOG, { id }));
    stamp(id);
    const link = await keysFor(on);
    if (!link) { snack('Turned off. The copy comes down when one of the owner\u2019s devices is next open.'); return; }
    try { snack(await L.turnOff(link, on.relay, { headers: await relayKey(on.relay) }) ? 'Link turned off' : 'The link still answers: someone who had it has put a copy back.'); }
    catch { snack('Not off yet: the server did not answer. It will be tried again.'); }
  };
  // tinted while there is a link: a phone has no room for the words, and a person has to be able to see that a document is out
  window.docLinkButton = (d) => (d.kind === 'sheet' || ENGINE.mirror ? '' : '<button class="b g su-link' + (linked(d.id) ? ' su-shared' : '') + '" aria-pressed="' + linked(d.id) + '" title="Copy link" aria-label="Copy link" onclick="' + call('docLinkCopy', d.id) + '">' + ic('link') + '</button>');
  window.docLinkMenu = (d) => (window.lockedMenu ? lockedMenu(d) : '') + (window.archiveMenu ? archiveMenu(d) : '') + (L && !ENGINE.mirror && linked(d.id) ? '<button onclick="' + call('docLinkOff', d.id) + '">' + ic('link') + ' Turn off link</button>' : '');
  /** the documents that have a link out, whoever made it: for Shared and Who can see what. null: not known yet */
  window.docLinksOut = () => {
    if (!LOG.some((e) => e.op === 'link=')) return [];
    if (!L) { load(); return null; }
    return [...linksNow().out.keys()].map((id) => ({ id, name: (DOC(id) || {}).title || 'Untitled' }));
  };
  window.sitePagesOut = () => {
    if (!LOG.some((e) => e.op === 'site-page=')) return [];
    if (!P) { load(); return null; }
    return P.foldSite(LOG, ENGINE.owner()).pages.map((p) => ({ id: p.doc, name: (DOC(p.doc) || {}).title || p.title || 'Untitled' }));
  };
  window.docLinkStat = (d) => {
    const f = linksNow(), on = f && (f.live.get(d.id) || f.out.get(d.id));
    return on ? ' \u00b7 ' + (P.changed(on.page, d) ? 'Link shows an older version' : 'Shared by link') : '';
  };
  // Links that should be off are taken down wherever this space is open: turned off on another device, or the document was deleted.
  let seen = -1, sweeping = false, failed = 0;
  window.docLinksTick = () => {
    if (!ENGINE || ENGINE.mirror || sweeping || LOG.length === seen || Date.now() - failed < 60000) return;
    seen = LOG.length;
    if (!LOG.some((e) => e.op === 'link=')) return;
    sweeping = true;
    load().then(async () => {
      const main = !ENGINE.branch || ENGINE.branch.open === 'main', state = L.foldLinks(LOG, ENGINE.owner());
      for (const m of state.off) {
        if (erased.has(m.reader) || (m.deleted && !main)) continue;   // a document deleted on a draft branch is still there on main
        const link = await keysFor(m); if (!link) continue;   // another device can take it down
        try { await L.turnOff(link, m.relay, { headers: await relayKey(m.relay) }); erased.add(m.reader); } catch { failed = Date.now(); seen = -1; }
      }
    }).catch(() => {}).finally(() => { sweeping = false; });
  };
})();
