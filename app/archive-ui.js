// archive-ui.js: "Save to archive.org" on a document: the choice of way, the steps to an account's keys, and what was saved. What is done is in archive-org.mjs, which checks for personal details itself before anything leaves.
// The desktop app only: the standard checker runs there, and nothing goes up unchecked. Keys and what was saved are kept with the website's secrets, on this device.
(function () {
  let A = null, S = null, P = null, state = null, doc = null, step = 'choose', said = '', busy = '', files = [], done = '';
  const host = () => { const p = window.foldbaseHost && window.foldbaseHost.places; return p && p.judge && p.wayback ? p : null; };
  const save = async () => { await ENGINE.keepHostingSecret(JSON.stringify(state)); if (window.sitePublishReload) sitePublishReload(); };
  const btn = (label, call, main) => '<button type="button" class="b' + (main ? ' p' : '') + '" onclick="' + call + '"' + (busy ? ' disabled' : '') + '>' + label + '</button>';
  const out = (url, label) => '<a class="b" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  const acts = (...b) => '<div class="su-acts u-mt8">' + b.join('') + '</div>';
  window.archiveMenu = (d) => (host() && ENGINE.owner().here && !ENGINE.mirror && d.kind !== 'sheet' && !guard('private') ? '<button onclick="' + esc('archiveOpen(' + JSON.stringify(d.id) + ')') + '">' + ic('globe') + ' Save to archive.org</button>' : '');
  window.archiveOpen = async (id) => {
    U.more = false; doc = id; said = ''; busy = ''; files = []; done = ''; step = 'choose'; [A, S, P] = [await import('./archive-org.mjs'), await import('./site-publish.mjs'), await import('./publish-site.mjs')];
    state = S.readState(await ENGINE.hostingSecret()); render(); draw();
  };
  const keys = () => (state.archive && state.archive.access ? state.archive : null);
  const STEPS = {
    choose: () => '<p>It becomes public, for good. Anyone can read it and you can\u2019t count on taking it back.</p>' + ((state.archived || {})[doc] || []).map((x) => '<div class="mrow"><span class="u-grow">Saved ' + esc(new Date(x.at).toLocaleDateString()) + '</span>' + out(x.url, 'Open') + '</div>').join('')
      + '<div class="mrow"><span class="u-grow"><b>Without an account</b><div class="note">This page only. Your computer shows it to archive.org for a minute.</div></span>' + btn('Save', "archiveGo('free')", true) + '</div>'
      + '<div class="mrow"><span class="u-grow"><b>With your archive.org account</b><div class="note">' + (keys() ? 'This page and files.' + (keys().email ? ' People may see ' + esc(keys().email) + '.' : '') : 'You can add files too. Takes a few minutes to set up.') + '</div></span>' + (keys() ? btn('Continue', "archiveStep('files')") : btn('Set up', "archiveStep('account')")) + '</div>',
    account: () => '<p><b>1 of 3.</b> You need a free archive.org account.</p><div class="alert">People may see the account\u2019s email on what you upload. Use one you don\u2019t mind sharing.</div>' + acts(btn('Back', "archiveStep('choose')"), out(A.SIGNUP, 'Get an account'), btn('I have one', "archiveStep('keys')", true)),
    keys: () => '<p><b>2 of 3.</b> Get your two keys.</p><ol class="so-steps"><li>Press <b>Open archive.org</b> and sign in if it asks.</li><li>If it shows no keys, press the button there that makes them.</li><li>Copy each one into its box here.</li></ol>'
      + '<form onsubmit="archiveKeys();return false"><label>Access key<input class="txt" id="ar-a" type="password" autocomplete="off" spellcheck="false"></label><label>Secret key<input class="txt" id="ar-s" type="password" autocomplete="off" spellcheck="false"></label><p class="note">They can upload to and change your archive.org items. They stay on this device.</p>'
      + acts(btn('Back', "archiveStep('account')"), out(A.KEYS, 'Open archive.org'), '<button class="b p"' + (busy ? ' disabled' : '') + '>Check them</button>') + '</form>',
    ready: () => '<p><b>3 of 3.</b> The keys work.</p>' + (keys().email ? '<div class="alert">People may see <b>' + esc(keys().email) + '</b> on what you upload.</div>' : '') + acts(btn('Use another account', 'archiveForget()'), btn('Continue', "archiveStep('files')", true)),
    files: () => '<p>This page' + (files.length ? ' and:' : '.') + '</p>' + files.map((f, i) => '<div class="mrow"><span class="u-grow">' + esc(f.name) + '</span>' + btn('Remove', 'archiveDrop(' + i + ')') + '</div>').join('') + '<label class="note">Add files<input type="file" multiple onchange="archiveAdd(this.files)"></label>'
      + acts(btn('Back', "archiveStep('choose')"), btn('Forget my keys', 'archiveForget()'), btn('Upload', "archiveGo('account')", true)),
    checker: () => '<p>First, the checker for personal details. Nothing goes up unchecked.</p><p class="note">It is Microsoft Presidio, free and open source, unchanged. It runs on this computer and sends nothing. About 560 MB to download. It needs Python 3.12 or newer.</p>' + acts(out('https://github.com/data-privacy-stack/presidio', 'See its code'), btn('Install it', 'archiveChecker()', true)),
    done: () => '<p>Saved. It can take a few minutes to show.</p><div class="fu-row"><input class="txt" readonly aria-label="Link" value="' + esc(done) + '">' + btn('Copy', 'archiveCopy()') + '</div>' + acts(out(done, 'Open it'), btn('Close', 'closeM()', true)),
  };
  function draw() { openSheet('<div id="archiveui" data-step="' + step + '"><div class="fh u-mb10"><h2>Save to archive.org</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' + (said ? '<div class="alert" role="alert">' + esc(said) + '</div>' : '') + STEPS[step]() + (busy ? '<div class="note" role="status">' + esc(busy) + '\u2026</div>' : '') + '</div>'); }
  const showing = () => !!document.getElementById('archiveui');
  async function work(words, run) { if (busy) return; busy = words; said = ''; draw(); try { await run(); } catch (e) { if (e.code === 'nochecker') step = 'checker'; else { said = e.message + (e.url ? ' See ' + e.url : ''); if (e.code === 'keys') step = 'keys'; } } busy = ''; if (showing()) draw(); else if (step === 'done') snack('Saved to archive.org', 'See', draw); else if (said) snack(said); }
  window.archiveStep = (s) => { step = s; said = ''; draw(); };
  window.archiveKeys = () => { const k = A.readKeys(document.getElementById('ar-a').value, document.getElementById('ar-s').value); if (k.error) { said = k.error; return draw(); }
    work('Checking', async () => { const r = await A.checkKeys(k); if (!r.ok) throw new Error(r.why === 'down' ? 'archive.org did not answer. Try again.' : 'archive.org did not accept those keys. Copy them again.'); state.archive = { ...k, email: r.email }; await save(); step = 'ready'; }); };
  window.archiveForget = () => work('Forgetting', async () => { delete state.archive; await save(); files = []; step = 'account'; });
  window.archiveAdd = async (list) => { for (const f of list) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); draw(); };
  window.archiveDrop = (i) => { files.splice(i, 1); draw(); };
  window.archiveChecker = () => work('Installing. This can take several minutes', async () => { const r = await host().checker(); if (r && r.error) throw new Error(r.error); step = 'choose'; });
  window.archiveCopy = async () => { try { await navigator.clipboard.writeText(done); snack('Link copied'); } catch (e) { snack('Select the link and copy it'); } };
  window.archiveGo = (way) => work('Checking for personal details', async () => {
    const page = P.checkedPage(DOC(doc)), say = (t) => { busy = t; if (showing()) draw(); }, account = way === 'account';
    const r = await liveRun((reader) => A.post({ state, scope: 'archive:' + doc, page, files: account ? files : [], keys: account ? keys() : null, wayback: (n, h) => host().wayback(n, h), reader, onStep: say }), state, save);
    if (!r) { draw(); return; }
    done = r.url; state.archived = { ...state.archived, [doc]: [{ url: r.url, at: Date.now() }, ...((state.archived || {})[doc] || [])].slice(0, 20) }; await save(); step = 'done';
  });
})();
