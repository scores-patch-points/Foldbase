// site-publish-ui.js: publishing, on the Website page. One button, a line per place the website is, and the DNS records for a domain.
// What is signed and where it goes is decided in site-publish.mjs; this shows it. site-ui.js draws the rest of the page and calls sitePublishView().
(function () {
  let M = null, st = null, loading = null, loadedFor = null, form = null, busy = false, said = '', errors = {};
  let status = {}, checking = '', timer = null, tries = 0;

  const save = (state) => ENGINE.keepHostingSecret(JSON.stringify(state));
  const ipfsHost = () => { const p = window.foldbaseHost && window.foldbaseHost.places; return p && p.site ? p : null; };   // the desktop app runs it
  const onPage = () => U.sel === 'site' || U.sel.startsWith('site:');
  function load() {
    if (loading === ENGINE) return;
    loading = ENGINE;
    const space = ENGINE;
    Promise.all([import('./site-publish.mjs'), space.hostingSecret()]).then(([m, text]) => {
      if (space !== ENGINE) return;
      M = m; st = m.readState(text); loadedFor = space;
      if (onPage()) render();
    }, () => { loading = null; });
  }

  const WORDS = { live: 'Live', older: 'Updating', gone: 'Taken down', altered: 'Altered', other: 'Showing something else', off: 'Not reachable' };
  const chip = (address) => (status[address] ? ' <span class="chip">' + WORDS[status[address]] + '</span>' : '');
  const out = (href, words, extra) => '<a' + (extra || '') + ' href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(words) + '</a>';
  const bare = (address) => address.slice(address.indexOf('//') + 2, -1);
  const table = (records) => '<table class="sp-dns"><tbody>' + records.map((r) => '<tr><td>' + esc(r.type) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.value) + '</td></tr>').join('') + '</tbody></table>';

  /* ask each address what it is serving, and keep asking while one is still catching up: a host takes a minute or two */
  function watch(where) {
    if (!st.last || busy) return;
    const key = st.last.seq + ' ' + where.each.map((p) => p.address).join(' ');
    if (key === checking) return;
    checking = key; status = {}; tries = 0;
    ask();
  }
  async function ask() {
    clearTimeout(timer);
    if (!onPage() || loadedFor !== ENGINE || !st.last) { checking = ''; return; }
    const key = checking, where = M.places(st, M.domainOf(LOG, ENGINE.owner()));
    const got = await Promise.all(where.each.filter((p) => p.kind !== 'ipfs').map((p) => M.liveAt(p.address, st).then((s) => [p.address, s], () => [p.address, 'off'])));
    if (key !== checking) return;
    status = Object.fromEntries(got);
    if (onPage()) render();
    if (got.some(([, s]) => s !== 'live' && s !== 'gone') && ++tries < 30) timer = setTimeout(ask, 10000);   // typed gap: how often, and for how long
  }

  /** where this app is published: here, or for a copy on this computer the address its links use */
  const appHome = () => new URL(phoneBase() || location.href).origin;
  /** a server of the person's own: its address, and the one line to paste on it, which has the website's public key in it */
  function ownView() {
    const at = M.parseServer(form.repo), line = form.pub && (form.cloud || !at.error) ? M.serverLine(form.pub, form.cloud ? 'cloudflare' : at.host, appHome()) : '';
    return '<form class="sp-form" onsubmit="siteConnectSave();return false"><b>' + M.HOSTS.own.name + '</b>' +
      '<label class="su-field"><span>Address</span><input class="txt" id="sp-own" value="' + esc(form.repo) + '" placeholder="garden.example.org" autocomplete="off" autocapitalize="off" spellcheck="false" oninput="sitePublishForm(\'repo\',this.value)" onchange="siteOwnLine()"></label>' +
      '<label class="note"><input type="checkbox"' + (form.cloud ? ' checked' : '') + ' onchange="siteOwnLine(this.checked)"> Cloudflare in front. Best against floods; needs a free account. ' + out('https://github.com/scores-patch-points/Foldbase/blob/main/app/deploy/site/README.md', 'How') + '</label>' +
      (line ? '<div class="sp-step">Paste this on the server, once:</div><div class="fu-row"><input class="txt mono" readonly aria-label="Line for the server" value="' + esc(line) + '"><button class="b" type="button" onclick="siteOwnCopy()">Copy</button></div>' + (form.cloud ? '' : '<div class="sp-step">Point ' + esc(at.host) + ' at the server: an A record with its address.</div>') : '') +
      (form.error ? '<div class="alert">' + esc(form.error) + '</div>' : '') +
      '<div class="su-acts"><button class="b p"' + (form.busy ? ' disabled' : '') + '>Connect</button><button class="b" type="button" onclick="siteConnect(\'\')">Cancel</button></div></form>';
  }
  window.siteOwnLine = (cloud) => { if (!form) return; if (cloud !== undefined) form.cloud = cloud; render(); };
  window.siteOwnCopy = async () => { const at = M.parseServer(form.repo); try { await navigator.clipboard.writeText(M.serverLine(form.pub, form.cloud ? 'cloudflare' : at.host, appHome())); snack('Copied'); } catch (e) { snack('Select the line and copy it'); } };

  function connectView(kind) {
    if (kind === 'own') return ownView();
    const host = M.HOSTS[kind], l = M.links[kind];
    const field = (label, key, type, hint, link) => '<label class="su-field"><span>' + label + '</span><input class="txt" type="' + type + '" value="' + esc(form[key]) + '" placeholder="' + hint + '" autocomplete="off" autocapitalize="off" spellcheck="false" oninput="sitePublishForm(\'' + key + '\',this.value)">' + out(link, 'New', ' class="b g"') + '</label>';
    return '<form class="sp-form" onsubmit="siteConnectSave();return false"><b>' + host.name + '</b>' +
      field('Repository', 'repo', 'text', 'yourname/website', l.repo) +
      field('Token', 'token', 'password', 'for that repository only', l.token) +
      (form.error ? '<div class="alert">' + esc(form.error) + '</div>' : '') +
      '<div class="su-acts"><button class="b p"' + (form.busy ? ' disabled' : '') + '>Connect</button><button class="b" type="button" onclick="siteConnect(\'\')">Cancel</button></div></form>';
  }

  function placeView(kind, where) {
    if (form && form.kind === kind) return connectView(kind);
    if (kind === 'ipfs' && !st.hosts.ipfs && (!ipfsHost() || guard('private'))) return '';
    const host = M.HOSTS[kind], conf = st.hosts[kind], place = where.each.find((p) => p.kind === kind);
    if (!place) return '<div class="su-row"><span class="sp-name">' + host.name + '</span><button class="b" onclick="siteConnect(\'' + kind + '\')">Connect</button></div>';
    let h = '<div class="su-row"><span class="sp-name">' + host.name + '</span>' + (st.last && kind === 'ipfs' ? '<span class="note">ipns://' + esc(conf.name) + '</span>' : st.last ? out(place.address, bare(place.address)) + chip(place.address) : '<span class="note">' + esc(kind === 'ipfs' || kind === 'own' ? 'Connected' : conf.owner + '/' + conf.repo) + '</span>') + '</div>';
    if (kind === 'ipfs' && st.last) h += '<div class="sp-step">An IPFS URL. It opens in Brave and other browsers with IPFS, while this computer is on.</div>';
    const e = errors[kind];
    if (e && e.code === 'token' && conf.auto && window.siteOnline) h += '<div class="su-acts"><button class="b p" onclick="siteOnline.again()">Let Foldbase in again</button></div>';
    else if (e) h += '<div class="alert">' + esc(e.error) + (e.code === 'other-key' ? ' <button class="b" onclick="siteReplace(\'' + kind + '\')">Replace it</button>' : '') + '</div>';
    // the one step each host wants done by hand, the first time, shown only while its address is not answering
    if (st.last && status[place.address] === 'off' && !(e && !e.ok)) {
      if (kind === 'github' && !conf.auto) h += '<div class="sp-step">' + out(M.links.github.pages(conf), 'Turn on Pages') + ' for the gh-pages branch</div>';   // one set up by site-online-ui.js was switched on there
      if (kind === 'codeberg') for (const url of st.hooks) h += '<div class="sp-step">' + out(M.links.codeberg.hooks(conf), 'Add a git-pages webhook') + ' for ' + esc(url) + ', branch pages, then Publish again</div>';
    }
    return h;
  }

  function domainView(domain, kinds) {
    const on = M.domainOn(st), now = M.dnsRecords(on, domain, st.hosts[on]), spare = kinds.find((k) => k !== on && k !== 'ipfs' && k !== 'own');
    let h = '<details class="sp-domain"><summary>DNS records</summary>' + table(now.records);
    if (now.whole) h += '<details><summary>If ' + esc(domain) + ' is the whole domain</summary>' + table(now.whole) + '</details>';
    if (on === 'github') h += '<div class="sp-step">' + out(M.links.github.prove, 'Verify the domain with GitHub') + ' so nobody else can claim it</div>';
    if (spare) {
      const host = M.HOSTS[on].name, to = M.HOSTS[spare].name;
      h += '<details><summary>If ' + host + ' is down</summary>' +
        '<p>People who have visited before still see the website. Anyone else gets an error until the domain points at ' + to + ': change the records to these, then press the button. It takes minutes, sometimes an hour.</p>' +
        table(M.dnsRecords(spare, domain, st.hosts[spare]).records) +
        '<div class="su-acts"><button class="b" onclick="sitePointAt(\'' + spare + '\')"' + (busy ? ' disabled' : '') + '>Point at ' + to + '</button></div></details>';
    }
    return h + '</details>';
  }

  /** the publishing part of the Website page. `download` is site-ui.js's Download button: the main way out until a place is connected, a rare one after. */
  window.sitePublishView = function (site, built, download) {
    if (ENGINE.mirror) return download;
    if (loadedFor !== ENGINE) { load(); return download; }
    const kinds = M.connected(st);
    if (!site.pages.length && !kinds.length) return download;
    const domain = M.domainOf(LOG, ENGINE.owner()), where = M.places(st, domain), draft = ENGINE.branch && ENGINE.branch.open !== 'main';
    watch(where);
    let h = '';
    if (kinds.length && built.files.length) h += '<div class="su-acts"><button class="b p" onclick="sitePublishNow()"' + (busy || draft ? ' disabled' : '') + (draft ? ' title="Switch to main to publish"' : '') + '>' + (busy ? 'Publishing…' : 'Publish') + '</button></div>';
    if (said) h += '<div class="alert">' + esc(said) + '</div>';
    for (const kind of M.KINDS) h += placeView(kind, where);
    if (!kinds.length) return window.siteOnline && !form ? '<details class="setmore"><summary>More</summary>' + h + download + '</details>' : h + download;   // with "Put it online" above, connecting by hand is the rare way
    if (domain && M.domainOn(st)) h += domainView(domain, kinds);
    if (domain && st.hosts.ipfs) h += '<details class="sp-domain"><summary>DNS record for the IPFS copy</summary>' + table([{ type: 'TXT', name: '_dnslink.' + domain, value: 'dnslink=/ipns/' + st.hosts.ipfs.name }]) + '<div class="sp-step">Then ipns://' + esc(domain) + ' opens it too.</div></details>';
    h += '<details class="setmore"><summary>More</summary><div class="su-acts">';
    if (st.last && !st.last.gone) h += '<button class="b" onclick="siteTakeDown()"' + (busy ? ' disabled' : '') + '>Take down</button>';
    for (const kind of kinds) h += '<button class="b" onclick="siteDisconnect(\'' + kind + '\')"' + (busy ? ' disabled' : '') + '>Disconnect ' + M.HOSTS[kind].name + '</button>';
    return h + '</div>' + download + '</details>';
  };
  /** for site-online-ui.js: what is connected and, for a website it put online, where that is (null while what is kept is still being read); and reading it again after it has connected something */
  window.sitePublishHere = () => {
    if (loadedFor !== ENGINE) { load(); return null; }
    const place = st.hosts.github && st.hosts.github.auto && st.last && M.places(st, M.domainOf(LOG, ENGINE.owner())).each.find((p) => p.kind === 'github');
    return { kinds: M.connected(st), address: place ? place.address : '' };
  };
  window.sitePublishReload = () => {
    const space = ENGINE;
    if (loadedFor !== space) return load();
    space.hostingSecret().then((text) => { if (space !== ENGINE || loadedFor !== space) return; st = M.readState(text); checking = ''; errors = {}; if (onPage()) render(); });
  };
  /** is the website published to `kind` from here? site-ui.js then has no files to tell the person to delete there by hand */
  window.sitePublishHas = (kind) => loadedFor === ENGINE && !!st.hosts[kind];

  async function press(more) {
    if (busy) return;
    busy = true; said = ''; errors = {}; checking = ''; status = {}; render();
    try {
      const done = await liveRun((judge) => M.publishSite(st, LOG, { save, judge, ipfs: ipfsHost(), who: ENGINE.owner(), ...more }), st, save);
      if (!done) { busy = false; return render(); }
      for (const [kind, r] of Object.entries(done.results)) if (!r.ok) errors[kind] = r;
      if (done.ok) snack(more.gone ? 'Taken down' : 'Published');
    } catch (e) { said = e.message; }
    busy = false; render();
  }
  window.sitePublishNow = () => press({});
  window.siteReplace = (kind) => {
    if (confirm('Replace the website that is on ' + M.HOSTS[kind].name + ' now with this one?')) press({ replace: [kind] });
  };
  window.siteTakeDown = () => {
    if (confirm('Take the website down? Every place it is published will say it was taken down, and the pages go. Copies that people kept, and older versions in Codeberg’s history, are not removed.')) press({ gone: true });
  };
  window.sitePointAt = async (kind) => { st.on = kind; await save(st); press({}); };
  const PUBLIC = 'Anyone can read it, and copies can\u2019t be recalled. Your internet address shows. It stays up while this computer is on.';
  async function ipfsConnect() {
    if (busy || !confirm('Put the website on IPFS? ' + PUBLIC)) return;
    busy = true; delete errors.ipfs; said = ''; render();
    try { await M.connectIpfs(st, { save, ipfs: ipfsHost() }); checking = ''; } catch (e) { said = e.message; }
    busy = false; render();
  }
  window.siteConnect = (kind) => { if (kind === 'ipfs') return ipfsConnect(); const f = form = kind ? { kind, repo: '', token: '', error: '', busy: false } : null; render(); if (kind === 'own') M.siteKey(st, { save }).then((pub) => { f.pub = pub; if (form === f) render(); }, (e) => { f.error = e.message; render(); }); };
  window.sitePublishForm = (key, value) => { if (form) form[key] = value; };
  window.siteConnectSave = async () => {
    const f = form;
    if (!f || f.busy) return;
    f.busy = true; f.error = ''; render();
    try {
      if (f.kind === 'own') await M.connectOwn(st, f.repo, { save }); else await M.connect(st, f.kind, { repo: f.repo, token: f.token }, { save });
      if (form === f) form = null;
      delete errors[f.kind]; checking = '';
    } catch (e) { f.error = e.message; f.busy = false; }
    render();
  };
  window.siteDisconnect = async (kind) => {
    if (!confirm(kind === 'ipfs' ? 'Disconnect IPFS? This computer stops offering the website. Copies others kept stay.' : kind === 'own' ? 'Disconnect your server? The website stays there as it is.' : 'Disconnect ' + M.HOSTS[kind].name + '? Its token is removed from this device. The website stays there as it is.')) return;
    try { await M.disconnect(st, kind, { save, ipfs: ipfsHost() }); } catch (e) { errors[kind] = { ok: false, error: e.message, code: '' }; return render(); }
    delete errors[kind]; checking = '';
    render();
  };
})();
