// forms-ui.js: the table's Form screen: questions, look, publish, and the raw definition, with a live preview. The logic is in forms.mjs.
(function () {
  let F = null, M = null, I = null, S = null, G = null, W = null, L = null, gToken = null, storageForm = { kind: '', verifier: '' }, lib = null, mod = null, FU = null, previewTimer = null, saving = Promise.resolve(), collecting = false;
  const NOT_HERE = 'A form is published from the device that made this Foldbase, or one marked there as yours.';
  const load = async () => { if (!F) { [F, M, I, S, G, W, L] = await (mod || (mod = Promise.all([import('./forms.mjs'), import('./forms-matrix.mjs'), import('./inbox/client.mjs'), import('./inbox-storage.mjs'), import('./forms-google.mjs'), import('./gmail-read.mjs'), import('./mini/links.mjs')]))); } return F; };
  const HS = () => window.EODB_MATRIX || 'https://hyphae.social';
  // a person who has connected their own cloud means to use it
  // only an always-on server receives: Matrix stays for forms already published that way, and is not offered for new ones
  const viaOf = (c) => c.via || 'inbox';
  const published = (c) => (viaOf(c) === 'matrix' ? !!(c.matrix && c.matrix.room) : viaOf(c) === 'google' ? !!(c.google && c.google.formId) : !!c.server);
  // Google Forms: answers wait in the owner's own Google, signed in with their own app (the one Mail's setup makes). A browser tab only.
  const googleHere = () => !window.EODB_SHELL && !window.foldbaseHost;
  const googleClient = () => String(window.EODB_GOOGLE_CLIENT_ID || localStorage.getItem('eodb-gmail-client') || '').trim();
  // the person's own mini site, if they have one: short links, on their domain
  const siteTyped = () => localStorage.getItem('eodb-mini-site') || '';
  const googleScope = () => G.SCOPE + (siteTyped() && L.siteOf(siteTyped()) ? ' ' + L.SCOPE : '');
  const googleHeld = () => (gToken && gToken.until > Date.now() && gToken.scope.includes(googleScope()) ? gToken.token : '');
  // called straight from a tap: the browser only opens Google's window then, so nothing is awaited before it
  function googleSignIn() {
    if (googleHeld()) return Promise.resolve(gToken.token);
    const scope = googleScope(), go = W.signInWeb({ clientId: googleClient(), scope, ask: { denied: 'Nothing was allowed.', missing: 'Tick the Google Drive box and try again.' } });
    return go.done.then((t) => { gToken = { ...t, scope }; return t.token; });
  }
  const takenKey = (formId) => 'eodb-google-taken:' + formId;
  function googleFrom(conf, token) {
    const key = takenKey(conf.google.formId), taken = new Set(JSON.parse(localStorage.getItem(key) || '[]'));
    return G.googleSource({ formId: conf.google.formId, token, taken, keepTaken: async () => localStorage.setItem(key, JSON.stringify([...taken])) });
  }
  const googleForm = (c, id) => ({ id, def: c.def, look: { ...c.look, css: '' }, pub: c.key.pub, action: c.google.action, entry: c.google.entry });
  const googleLink = async (c, id) => c.google.link || G.linkFor(new URL('./form.html', location.href).href, googleForm(c, id));
  async function publishGoogle(signing) {
    const token = await signing, why = G.refusal(F.questions(FU.conf.def));
    if (why) throw new Error(why);
    if (!FU.conf.google) FU.conf.google = await G.makeForm({ token, title: TB(FU.tb).name });
    else await G.setOpen({ token, formId: FU.conf.google.formId, open: true });
    delete FU.conf.google.link;
    const site = L.siteOf(siteTyped());
    if (site) {
      await save();   // the key the page seals to, before it is put up
      const short = (FU.conf.google.short ||= L.newShort());   // kept, so a link already sent stays good
      FU.conf.google.link = await L.publishShort({ token, site, project: await L.projectOf(site), short, form: googleForm(FU.conf, FU.id) });
    }
  }
  /* ---- the mini site: set up and given a domain by pasting one command in Cloud Shell ---- */
  const REPO = 'git -C fb pull -q 2>/dev/null || git clone -q --depth 1 https://github.com/scores-patch-points/Foldbase fb; ';
  const miniProject = () => googleClient().split('-')[0];
  function cloudShell(command) {
    navigator.clipboard.writeText(command).catch(() => status('Copy this: ' + command));
    window.open('https://shell.cloud.google.com/?show=terminal', '_blank', 'noopener');
    status('Copied. Paste it in Cloud Shell and press Enter.');
  }
  async function miniAction(what) {
    if (what === 'mini-setup') return cloudShell(REPO + 'bash fb/app/mini/deploy.sh ' + miniProject());
    const site = L.siteOf(siteTyped());
    if (!site) return status('Type your site or domain first.');
    if (what === 'mini-domain') {
      if (site.endsWith('.web.app')) return status('Type your own domain first, such as forms.example.com.');
      return cloudShell(REPO + 'bash fb/app/mini/domain.sh ' + miniProject() + ' ' + new URL(site).host);
    }
    status('Checking…');
    try { await L.projectOf(site); status('Your site is working. Publish to get a short link.'); } catch (e) { status('No mini site answers there yet.'); }
  }
  const miniBox = () => '<div class="gt">YOUR SITE</div>' + '<p class="note">For short links, and forms that open offline.</p>' +
    '<input class="txt" data-mini value="' + esc(siteTyped()) + '" placeholder="name.web.app or your domain" autocomplete="off">' +
    '<div class="fu-acts"><button class="b" data-do="mini-setup">Set up in Cloud Shell</button><button class="b" data-do="mini-domain">Add my domain</button><button class="b" data-do="mini-check">Check</button></div>';
  // a client id begins with its project's number, so a project made before Forms was added is fixed by one command
  const formsCommand = () => 'gcloud services enable forms.googleapis.com --project=' + googleClient().split('-')[0];
  function formsShell() {
    navigator.clipboard.writeText(formsCommand()).catch(() => status('Copy this: ' + formsCommand()));
    window.open('https://shell.cloud.google.com/?show=terminal', '_blank', 'noopener');
  }
  function googlePanel(c) {
    const up = published(c);
    if (!googleHere()) return '<p class="note">Google Forms works from Foldbase in a browser tab.</p>';
    if (!ENGINE.owner().here) return '<p class="note">' + esc(NOT_HERE) + '</p>';
    const back = '<div class="fu-acts"><button class="b g" data-do="use-server">Use my server instead</button></div>';
    if (!W.isClientId(googleClient())) return '<p class="note">Set up your Google app first: Mail, then Gmail.</p>' + back;
    const off = FU.formsOff ? '<p class="note">Paste in Cloud Shell, press Enter, then Publish again.</p><p class="note mono">' + esc(formsCommand()) + '</p><div class="fu-acts"><button class="b p" data-do="forms-shell">Copy and open Cloud Shell</button></div>' : '';
    return off + '<p class="note">No server. Answers wait, locked, in your Google Drive. Google sees when and from where, not what.</p>' +
      '<div class="fu-acts"><button class="b p" data-do="publish">' + (up ? 'Update the form' : 'Publish') + '</button></div>' +
      (up ? '<div class="gt">LINK</div><div class="fu-row"><input class="txt" readonly id="fu-link" placeholder="Making the link"><button class="b" data-do="copy">Copy</button></div>' +
        '<div class="fu-acts"><button class="b" data-do="collect">Get answers</button><button class="b g" data-do="unpublish">Close the form</button></div>' +
        '<p class="note">' + (c.google.link ? 'This link stays the same when you update.' : 'After changing questions, send the new link.') + '</p>' : '') + miniBox() + (up ? '' : back);
  }
  // one receiving account for the space, kept with the forms so that any of your devices can collect
  const inboxAccount = async (hs) => {
    for (const x of (D.forms || [])) { const c = parse(x); if (c && c.matrix && c.matrix.inbox && c.matrix.inbox.hs === hs) return c.matrix.inbox; }
    return M.register(hs, { label: 'Foldbase form inbox' });
  };
  const library = async () => lib || (lib = await Promise.all(['survey.core.min.js', 'survey-js-ui.min.js', 'survey-core.min.css', 'kem.min.js'].map(async (n) => { const r = await fetch('./vendor/forms/' + n); if (!r.ok) throw new Error('the form library did not load'); return r.text(); })).then(([core, ui, css, kem]) => ({ core, ui, css, kem })));

  const parse = (x) => { try { const c = JSON.parse(x.json); return c && c.def && c.look ? c : null; } catch { return null; } };
  // a table's form as the space's owner has it (forms.mjs foldForms): what is published, and what answers are opened and filed with
  const heldFor = (tb) => F.formFor(ENGINE.view(), tb, ENGINE.owner());

  // the space's private inboxes are kept in the space, so every device (and a screenless one at home) can collect from them. Where they are is only
  // taken from the maker's word or this device's own (inbox/client.mjs): a form is never shown, collected or sent anywhere else.
  const inboxes = () => ENGINE.inboxAccounts().use;
  const inboxFor = (server) => inboxes().find((a) => a.server === server);
  const servers = () => inboxes().filter((a) => EODB_ALWAYS_ON.registered(a, location.hostname));
  // the one this form would go to: its own, else the one last used, else the first registered
  const chosen = () => { const l = servers(), want = (document.querySelector('#formui [data-k="server"]') || {}).value || (FU && FU.conf.server) || localStorage.getItem('eodb-inbox-server'); return l.find((a) => a.server === want) || l[0] || null; };

  /* ---- saving: an entry the first time something changes, a new value after that ---- */
  function save() {
    const at = FU, json = JSON.stringify(at.conf);
    saving = saving.then(async () => {
      if (at.json === json) return;
      if (!at.conf.key) at.conf.key = await F.newInboxKey();
      const next = JSON.stringify(at.conf);
      await appendQ(at.created ? 'form=' : 'form+', { id: at.id, tb: at.tb, json: next });
      at.created = true; at.json = next; D = fold();
    }).catch((e) => status('Could not save the form: ' + (e && e.message || e)));
    return saving;
  }
  const changed = (redraw) => { save(); if (redraw) draw(); preview(); };

  /* ---- the screen ---- */
  window.openForm = async function (tb) {
    await load(); D = fold(); const t = TB(tb); if (!t || ENGINE.mirror) return;
    // on the owner's devices what is edited and published is the owner's own definition, and anybody else's is offered beside it; elsewhere it is the newest, to suggest changes to
    const here = ENGINE.owner().here, have = heldFor(tb), base = !have ? null : !here ? have.theirs || have : have.owned ? have : null;
    const conf = base && parse(base), theirs = here && have ? (have.owned ? have.theirs && have.theirs.conf : have.conf) : null;
    FU = { tb, id: have ? have.id : F.randomHex(16), conf: conf || F.defaultForm(t), theirs, created: !!have, json: conf ? base.json : null, tab: conf && published(conf) ? 'publish' : 'questions', open: null };
    if (!Array.isArray(FU.conf.def.pages)) FU.conf.def.pages = [{ name: 'page1', elements: FU.conf.def.elements || [] }], delete FU.conf.def.elements;
    let el = document.getElementById('formui');
    if (!el) {
      el = document.createElement('div'); el.id = 'formui'; document.body.appendChild(el);
      el.addEventListener('click', onClick); el.addEventListener('change', onChange);
    }
    el.innerHTML = '<header><b>Form for ' + esc(t.name) + '</b><span class="fu-grow"></span><button class="b" data-do="close">Done</button></header><div class="fu-body"><section class="fu-side"><nav></nav><div class="fu-panel"></div><div class="fu-status" role="status"></div></section><iframe class="fu-preview" title="Preview of the form" sandbox="allow-scripts"></iframe></div>';
    draw(); preview(0);
    if (conf && published(conf)) refreshStatus();
  };
  const status = (text) => { const s = document.querySelector('#formui .fu-status'); if (s) s.textContent = text || ''; };

  function preview(wait = 500) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const frame = document.querySelector('#formui .fu-preview'); if (!frame || !FU) return;
      try { frame.srcdoc = F.buildPage({ id: FU.id, conf: FU.conf, lib: await library() }); } catch (e) { status('No preview: ' + (e && e.message || e)); }
    }, wait);
  }

  /* ---- questions ---- */
  const pages = () => FU.conf.def.pages;
  const flat = () => pages().flatMap((p, pi) => (p.elements || (p.elements = [])).map((el, ei) => ({ el, pi, ei })));
  const text = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.default || '' : '');
  const opt = (v, label, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
  const field = (label, input) => '<label class="fu-f"><span>' + label + '</span>' + input + '</label>';
  const input = (k, value, extra = '') => '<input class="txt" data-k="' + k + '" value="' + esc(value) + '" ' + extra + '>';
  const check = (k, on, label) => '<label class="fu-c"><input type="checkbox" data-k="' + k + '"' + (on ? ' checked' : '') + '> ' + label + '</label>';

  // "show only when": the simple shape {name} = 'value' is edited with two boxes; anything else is left as the expression it is
  const SIMPLE = /^\{([\w.\-]+)\} (=|contains) (?:'([^']*)'|(true|false))$/;   // regex-ok: form expression
  function conditionEditor(el, all) {
    const raw = el.visibleIf || '', m = raw.match(SIMPLE);
    if (raw && !m) return field('Show only when (expression)', input('visibleIf', raw));
    const others = all.filter((x) => x.el !== el && x.el.type !== 'panel' && x.el.name);
    return field('Show only when', '<select data-k="ifq">' + opt('', 'Always shown', m ? m[1] : '') + others.map((x) => opt(x.el.name, text(x.el.title) || x.el.name, m ? m[1] : '')).join('') + '</select>') +
      (m ? field('…is', input('ifv', m[3] !== undefined ? m[3] : m[4], 'placeholder="the answer"')) : '');
  }
  function questionsPanel() {
    const t = TB(FU.tb), all = flat(), used = new Set(F.questions(FU.conf.def).map((q) => q.name));
    let h = '';
    all.forEach(({ el, pi, ei }, i) => {
      if (ei === 0 && pi > 0) h += '<div class="gt">PAGE ' + (pi + 1) + '</div>';
      const open = FU.open === i, panel = el.type === 'panel';
      h += '<div class="fu-q" data-i="' + i + '"><div class="fu-row"><button class="fu-name" data-do="toggle">' + esc(panel ? 'Group: ' + (text(el.title) || el.name) : text(el.title) || el.name || el.type) + (el.isRequired ? ' *' : '') + (el.visibleIf ? ' <small>conditional</small>' : '') + '</button><button class="b g" data-do="up" aria-label="Move up">↑</button><button class="b g" data-do="down" aria-label="Move down">↓</button><button class="b g" data-do="remove" aria-label="Remove question">×</button></div>';
      if (open && panel) h += '<div class="note">Edit groups in the Definition tab.</div>';
      else if (open) {
        const type = F.typeOf(el), known = F.QUESTION_TYPES.some(([v]) => v === type);
        h += field('Question', input('title', text(el.title))) +
          field('Answer', '<select data-k="type">' + (known ? '' : opt(type, type, type)) + F.QUESTION_TYPES.map(([v, l]) => opt(v, l, type)).join('') + '</select>') +
          (F.HAS_CHOICES.has(el.type) ? field('Choices, one per line', '<textarea class="txt" rows="4" data-k="choices">' + esc((el.choices || []).map((c) => (typeof c === 'object' ? c.value : c)).join('\n')) + '</textarea>') + (el.type === 'ranking' ? '' : check('other', el.showOtherItem, 'Offer "Other"')) : '') +
          field('Help text', input('description', text(el.description))) + conditionEditor(el, all) + check('required', el.isRequired, 'Required') + (i > 0 ? check('break', ei === 0, 'Start a new page here') : '');
      }
      h += '</div>';
    });
    const unused = t.f.filter((f) => F.askable(f) && !used.has(f.id) && !Object.values(FU.conf.map || {}).includes(f.id));
    return h + field('Add', '<select data-k="add">' + opt('', 'Choose…', '') + opt('+new', 'A new question', '') + unused.map((f) => opt(f.id, 'Field: ' + f.n, '')).join('') + '</select>');
  }

  /* ---- look ---- */
  const FONTS = [['system-ui, sans-serif', 'System'], ['Georgia, "Times New Roman", serif', 'Serif'], ['ui-monospace, Menlo, monospace', 'Monospace'], ['"Trebuchet MS", Verdana, sans-serif', 'Rounded sans']];
  function lookPanel() {
    const l = FU.conf.look, d = FU.conf.def;
    const color = (k, label) => field(label, '<input type="color" data-k="look.' + k + '" value="' + esc(l[k]) + '">');
    return field('Title', input('def.title', text(d.title))) + field('Introduction', '<textarea class="txt" rows="3" data-k="def.description">' + esc(text(d.description)) + '</textarea>') +
      '<div class="fu-colors">' + color('accent', 'Accent') + color('background', 'Page') + color('card', 'Cards') + color('text', 'Text') + '</div>' +
      field('Font', '<select data-k="look.font">' + (FONTS.some((f) => f[0] === l.font) ? '' : opt(l.font, l.font, l.font)) + FONTS.map(([v, n]) => opt(v, n, l.font)).join('') + '</select>') +
      field('Corner rounding', '<input type="range" min="0" max="24" data-k="look.radius" value="' + esc(l.radius) + '">') +
      field('Logo (web address of an image)', input('def.logo', d.logo || '', 'placeholder="https://…"')) +
      field('Button text', input('def.completeText', text(d.completeText))) + field('After sending (HTML allowed)', '<textarea class="txt" rows="2" data-k="def.completedHtml">' + esc(text(d.completedHtml)) + '</textarea>') +
      check('onePer', d.questionsOnPageMode === 'questionPerPage', 'One question at a time') + check('progress', !!d.showProgressBar, 'Progress bar') + check('numbers', d.showQuestionNumbers !== false, 'Number the questions') +
      field('Your own CSS', '<textarea class="txt mono" rows="6" data-k="look.css" placeholder=".sd-title { text-align: center }">' + esc(l.css) + '</textarea>');
  }

  /* ---- publish ---- */
  const matrixLink = (c) => M.linkFor(new URL('./form.html', location.href).href, { hs: c.matrix.inbox.hs, room: c.matrix.room, key: c.matrix.key });
  function publishPanel() {
    const c = FU.conf, matrix = viaOf(c) === 'matrix', up = published(c), account = chosen(), elsewhere = up && !matrix && !inboxFor(c.server), link = !up || elsewhere ? '' : matrix ? matrixLink(c) : c.server + '/f/' + FU.id;
    let h;
    if (viaOf(c) === 'google') return googlePanel(c);
    const useGoogle = !up && googleHere() && ENGINE.owner().here ? '<div class="fu-acts"><button class="b" data-do="use-google">Use Google Forms (no server)</button></div>' : '';
    if (matrix && up) h = '<p class="note">This form was published through Matrix. Answers wait there, not on a server of yours. New forms need an always-on server.</p>' + (ENGINE.owner().here ? '<div class="fu-acts"><button class="b p" data-do="move">Move it to my always-on server</button></div>' : '');
    else if (!ENGINE.owner().here) h = '<p class="note">' + esc(NOT_HERE) + '</p>';
    else if (!account) h = '<p class="note"><b>A form needs an always-on server to receive answers.</b> A phone or computer that sleeps cannot take them. Register one under My cloud: your own free Cloudflare is the easy one.</p><div class="fu-acts"><button class="b p" data-do="mycloud">Open My cloud</button></div>' + useGoogle;
    else {
      const list = servers();
      h = '<p class="note">Anyone with the link can answer, with no account. Answers are encrypted in the visitor\'s browser, and removed from your server once saved here. <a href="' + esc(account.server) + '/about-inbox" target="_blank" rel="noopener">What the server can see</a></p>' +
        (list.length > 1 ? field('Receives at', '<select data-k="server">' + list.map((x) => opt(x.server, x.server, account.server)).join('') + '</select>') : '<p class="note">Receives at <b>' + esc(account.server) + '</b></p>') +
        '<div class="fu-acts"><button class="b p" data-do="publish">' + (up ? 'Update the form' : 'Publish') + '</button></div>' +
        (up ? '<div class="gt">AUTOMATION</div><div id="fu-auto"><p class="note">Checking…</p></div>' : '') +
        '<div class="gt">EXTRA STORAGE</div><div id="fu-storage"><p class="note">Checking…</p></div>' + useGoogle;
    }
    if (elsewhere) h += '<p class="note" style="color:var(--bad)">This form was published at <b>' + esc(c.server) + '</b>, which this device does not use, so its link is not shown. If that server is yours, add it under My cloud.</p>';
    else if (up && !matrix && !account) h += '<p class="note" style="color:var(--bad)">This form was published, but its server is no longer registered.</p>';
    return h + (link ? '<div class="gt">LINK</div><div class="fu-row"><input class="txt" readonly id="fu-link" value="' + esc(link) + '"><button class="b" data-do="copy">Copy</button></div>' +
      '<div class="fu-acts"><button class="b" data-do="collect">Get answers</button>' + (matrix ? '' : '<button class="b" data-do="download">Download the page</button>') + '<button class="b g" data-do="unpublish">Close the form</button></div>' +
      '<p class="note">Answers also arrive by themselves about once a minute while Foldbase is open.</p>' : '');
  }
  function definitionPanel() {
    return '<p class="note">The whole <a href="https://surveyjs.io/form-library/documentation/design-survey/create-a-simple-survey" target="_blank" rel="noopener">SurveyJS definition</a>: matrices, repeating groups, validators, calculated values, languages, anything the library does. A question whose name is not a field gets a new field when you publish.</p>' +
      '<textarea class="txt mono" rows="22" id="fu-json" spellcheck="false">' + esc(JSON.stringify(FU.conf.def, null, 2)) + '</textarea><div class="fu-acts"><button class="b p" data-do="apply">Apply</button><button class="b g" data-do="reset">Start over from the table</button></div>';
  }
  function draw() {
    const el = document.getElementById('formui'); if (!el || !FU) return;
    el.querySelector('nav').innerHTML = [['questions', 'Questions'], ['look', 'Look'], ['publish', 'Publish'], ['definition', 'Definition']].map(([k, n]) => '<button data-tab="' + k + '"' + (FU.tab === k ? ' class="on"' : '') + '>' + n + '</button>').join('');
    const panel = el.querySelector('.fu-panel'), top = panel.scrollTop;
    panel.innerHTML = (FU.theirs ? '<p class="note">This form was also written on a device that is not marked as yours. What that says is not used.</p><div class="fu-acts"><button class="b" data-do="theirs">Use its questions and look</button></div>' : '') +
      (FU.tab === 'questions' ? questionsPanel() : FU.tab === 'look' ? lookPanel() : FU.tab === 'publish' ? publishPanel() : definitionPanel());
    panel.scrollTop = top;
    if (FU.tab === 'publish' && document.getElementById('fu-storage')) showStorage();
    if (FU.tab === 'publish' && document.getElementById('fu-auto')) showAuto();
    const at = FU, link = document.getElementById('fu-link');
    if (link && viaOf(at.conf) === 'google' && at.conf.key) googleLink(at.conf, at.id).then((l) => { if (FU === at && link.isConnected) link.value = l; });
  }

  /* ---- automations on answers: a machine of the owner's own first; their Cloudflare only if they say so, and then only while no machine is on ---- */
  // only automations the owner wrote are offered: choosing one here hands it every answer, and on Cloudflare the form's key too
  const saved = () => { const byName = new Map(), who = ENGINE.owner(); for (const e of ENGINE.view()) if (e.op === 'auto+' && e.body && e.body.name && who.wrote(e)) byName.set(e.body.name, e.body); return [...byName.values()]; };
  const answerTriggers = () => window.AutoWorker.liveTriggers(ENGINE).filter((t) => t.body.path === F.answerPath(FU.id));
  let autoPick = '';
  function drawAutoPanel(s) {
    const el = document.getElementById('fu-auto'); if (!el) return;
    el.dataset.status = JSON.stringify(s);
    const mine = FU.conf.automation === 'mine';
    const ran = s.runs ? 'Cloudflare ran it ' + s.runs + ' time' + (s.runs === 1 ? '' : 's') + '. ' + (s.ok ? 'The last run worked.' : '<span style="color:var(--bad)">The last run failed: ' + esc(s.error) + '</span>') : 'Cloudflare has not run it.';
    el.innerHTML = (mine ? '<p class="note"><b>On, on your own machine only.</b> Cloudflare has no key for this form. It runs on a computer of yours that you leave on, with Foldbase running headless (--collect --worker).</p><div class="fu-acts"><button class="b" data-do="auto-off">Switch off</button></div>'
      : s.on ? '<p class="note"><b>On.</b> ' + (s.machine ? 'A machine of yours is on, so it does the work.' : 'No machine of yours has been by lately, so your Cloudflare does the work.') + ' ' + ran + '<br>Your Cloudflare can read this form’s answers.</p><div class="fu-acts"><button class="b" data-do="auto-refresh">Refresh</button><button class="b" data-do="auto-off">Switch off</button></div>'
      : '<p class="note">Off. Answers stay sealed: your ' + (s.noCloud ? 'server' : 'Cloudflare') + ' holds them and cannot read them.</p>') +
      field(mine || s.on ? 'Replace it with' : 'When an answer arrives', '<select data-k="auto-kind">' + opt('', 'Choose…', autoPick) + opt('@send', 'Send it to a web address', autoPick) + saved().map((a) => opt('=' + a.name, 'Run “' + a.name + '”', autoPick)).join('') + '</select>') +
      (autoPick === '@send' ? field('Web address', '<input class="txt" data-a="url" placeholder="https://hooks.example.com/…">') : '') +
      (autoPick ? '<p class="note"><b>Most private:</b> a computer of yours does it and Cloudflare gets no key.</p><div class="fu-acts"><button class="b p" data-do="auto-mine">Run on my own machine</button></div>' +
        (s.noCloud ? '' : '<p class="note">' + EODB_ALWAYS_ON.CLOUDFLARE_NOTE + '</p><p class="note">To act on an answer, Cloudflare has to read it. This gives your Cloudflare the form’s opening key, and it keeps it even while your own machine is doing the work.</p><div class="fu-acts"><button class="b" data-do="auto-cloud">Also use Cloudflare when my machine is off</button></div>') : '');
  }
  async function showAuto() {
    const account = inboxHere(); if (!account) return;
    try { drawAutoPanel(await I.inboxClient(account).automation(FU.id)); }
    catch (e) { if (e.status === 404) return drawAutoPanel({ on: false, noCloud: true }); const el = document.getElementById('fu-auto'); if (el) el.innerHTML = '<p class="note">' + esc(e.message) + '</p>'; }
  }
  async function autoAction(what) {
    const el = document.getElementById('fu-auto'); if (!el || !inboxHere()) return;
    if ((what === 'auto-mine' || what === 'auto-cloud') && !ENGINE.owner().here) return status(NOT_HERE);
    const at = await I.publisherFor(ENGINE, { address: FU.id, server: inboxHere().server, accounts: servers() });
    const c = I.inboxClient(at ? at.account : inboxHere(), undefined, { ownerKey: at && at.ownerKey }), was = JSON.parse(el.dataset.status || '{"on":false}');
    // the key is taken back from Cloudflare before anything else changes: if that fails, nothing else does
    const takeBack = async () => (was.noCloud ? was : c.removeAutomation(FU.id));
    const unwatch = () => { for (const t of answerTriggers()) ENGINE.append('retract', { of: t.id }); };
    try {
      if (what === 'auto-refresh') return drawAutoPanel(await c.automation(FU.id));
      if (what === 'auto-off') {
        const s = await takeBack(); unwatch(); delete FU.conf.automation; await save(); drawAutoPanel(s);
        return status(was.on ? 'Switched off. The key was removed from your Cloudflare.' : 'Switched off.');
      }
      let graph, name;
      if (autoPick === '@send') {
        const url = (el.querySelector('[data-a=url]') || {}).value.trim(); let u; try { u = new URL(url); } catch { return status('Enter a web address.'); }
        if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return status('Use an https address.');
        name = 'Send ' + TB(FU.tb).name + ' answers to ' + u.host;
        graph = { nodes: [{ id: 'w', type: 'webhook', fields: {} }, { id: 'h', type: 'http', fields: { method: 'POST', url: u.href, headers: 'content-type: application/json' } }], edges: [{ from: 'w', fromPort: 'data', to: 'h', toPort: 'body' }] };
      } else { const a = saved().find((x) => '=' + x.name === autoPick); if (!a) return; name = a.name; graph = { nodes: a.nodes, edges: a.edges }; }
      const where = what === 'auto-cloud' ? 'cloud' : 'mine';
      let s = where === 'mine' ? await takeBack() : was;
      // the space keeps the automation too, so a machine of yours can run it
      if (autoPick === '@send') ENGINE.append('auto+', { name, nodes: graph.nodes, edges: graph.edges });
      unwatch(); ENGINE.registerTrigger({ auto: name, type: 'webhook', path: F.answerPath(FU.id) });
      FU.conf.automation = where; await save();
      if (where === 'cloud') s = await c.setAutomation(FU.id, { name, label: TB(FU.tb).name, graph, key: FU.conf.key.priv, titles: F.titlesOf(FU.conf.def), home: true });
      autoPick = ''; drawAutoPanel(s); status('Switched on.');
    } catch (e) { status(e.message); }
  }

  /* ---- extra storage: the owner's own, used by their inbox for what is waiting ---- */
  const KINDS = [['webdav', 'Koofr, Nextcloud and others (service password)'], ['s3', 'Backblaze B2 and other S3 storage (key)'], ['dropbox', 'Dropbox (your own Dropbox app)']];
  const inboxHere = () => chosen();
  const box = (k, label, placeholder, type) => field(label, '<input class="txt" data-s="' + k + '" placeholder="' + esc(placeholder || '') + '"' + (type ? ' type="password" autocomplete="off"' : '') + '>');
  const storageFields = (kind) => (kind === 'webdav' ? box('url', 'WebDAV address', 'https://app.koofr.net/dav/Koofr') + box('user', 'User name', 'your email') + box('password', 'Service password (not your main password)', '', true)
    : kind === 's3' ? box('endpoint', 'Endpoint', 'https://s3.us-west-004.backblazeb2.com') + box('bucket', 'Bucket name') + box('accessKey', 'Key ID') + box('secretKey', 'Application key', '', true)
      : kind === 'dropbox' ? '<p class="note">In Dropbox’s <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener">App Console</a>, make an app with “App folder” access, turn on files.metadata.read, files.content.write and files.content.read, and copy its App key.</p>' + box('appKey', 'App key') + '<div class="fu-acts"><button class="b" data-do="dropbox">Open Dropbox to approve</button></div>' + box('code', 'Code Dropbox shows you') : '');
  window.EODB_STORAGE = { KINDS, fields: storageFields };   // the same choices are offered on the My cloud page
  function drawStorage(s, note) {
    const el = document.getElementById('fu-storage'); if (!el) return;
    const name = (KINDS.find((k) => k[0] === s.kind) || [])[1];
    el.innerHTML = (s.kind ? '<p class="note"><b>' + esc(name) + '</b><br>' + (s.ok ? 'Working.' : '<span style="color:var(--bad)">Not working: ' + esc(s.error) + '</span>') + ' Checked ' + esc(new Date(s.checked).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '.' + (s.holding ? ' Holding ' + s.holding + ' waiting.' : '') + '</p><div class="fu-acts"><button class="b" data-do="storage-check">Check now</button><button class="b g" data-do="storage-remove">Stop using it</button></div>'
      : '<p class="note">None yet. Without it, what is waiting is kept in the inbox’s own small database.</p>') +
      field(s.kind ? 'Change it, or enter a new password' : 'Add storage', '<select data-k="storage-kind">' + opt('', 'Choose…', storageForm.kind) + KINDS.map(([v, l]) => opt(v, l, storageForm.kind)).join('') + '</select>') +
      storageFields(storageForm.kind) + (storageForm.kind ? '<p class="note">The password or key is kept in your own Cloudflare account, so it can save there while you are away. Use a folder or bucket just for Foldbase.</p><div class="fu-acts"><button class="b p" data-do="storage-save">Connect</button></div>' : '') +
      (note ? '<p class="note" role="status">' + esc(note) + '</p>' : '');
    el.dataset.status = JSON.stringify(s);
  }
  async function showStorage() {
    const account = inboxHere(); if (!account) return;
    try { drawStorage(await I.inboxClient(account).storage()); } catch (e) { const el = document.getElementById('fu-storage'); if (el) el.innerHTML = '<p class="note">' + esc(e.message) + '</p>'; }
  }
  async function storageAction(what) {
    const el = document.getElementById('fu-storage'), account = inboxHere(); if (!el || !account) return;
    const c = I.inboxClient(account, undefined, { ownerKey: await I.heldOwnerKey(ENGINE, account.id) }), was = JSON.parse(el.dataset.status || '{"kind":null}');
    const values = Object.fromEntries([...el.querySelectorAll('[data-s]')].map((i) => [i.dataset.s, i.value.trim()]));
    try {
      if (what === 'dropbox') {
        if (!values.appKey) return status('Enter the App key first.');
        const d = await S.dropboxStart(values.appKey); storageForm.verifier = d.verifier; window.open(d.url, '_blank', 'noopener'); return status('Approve in Dropbox, then paste the code here.');
      }
      status(what === 'storage-remove' ? 'Removing…' : 'Checking…');
      const s = what === 'storage-check' ? await c.checkStorage() : what === 'storage-remove' ? await c.removeStorage() : await c.setStorage({ kind: storageForm.kind, ...values, verifier: storageForm.verifier });
      if (what === 'storage-save') storageForm = { kind: '', verifier: '' };
      drawStorage(s); status(!s.kind ? 'Storage removed.' : s.ok ? 'Storage is working.' : 'Storage is not working.'); warnStorage(s.kind && !s.ok ? s.error : '');
    } catch (e) { drawStorage(was, ''); status(e.message); }
  }
  // a password that stopped working is said out loud, wherever the person is in the app
  function warnStorage(problem) {
    let bar = document.getElementById('fu-warn');
    if (!problem) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'fu-warn'; bar.setAttribute('role', 'alert'); bar.onclick = () => bar.remove(); document.body.appendChild(bar); }
    bar.textContent = 'Your inbox’s extra storage is not working: ' + problem + ' Open a form’s Publish tab to fix it.';
  }

  /* ---- events ---- */
  function move(i, by) {
    const all = flat(), a = all[i], b = all[i + by]; if (!b) return;
    pages()[a.pi].elements[a.ei] = b.el; pages()[b.pi].elements[b.ei] = a.el;
    if (FU.open === i) FU.open = i + by;
  }
  const tidy = () => { FU.conf.def.pages = pages().filter((p, i) => (p.elements || []).length || i === 0); pages().forEach((p, i) => { p.name = p.name || 'page' + (i + 1); }); };
  function pageBreak(i, on) {
    const { pi, ei } = flat()[i], ps = pages();
    if (on && ei > 0) ps.splice(pi + 1, 0, { name: 'page-' + F.randomHex(3), elements: ps[pi].elements.splice(ei) });
    else if (!on && ei === 0 && pi > 0) { ps[pi - 1].elements.push(...ps[pi].elements); ps.splice(pi, 1); }
  }

  function onChange(ev) {
    if (ev.target.dataset && ev.target.dataset.mini !== undefined) { localStorage.setItem('eodb-mini-site', ev.target.value.trim()); return; }
    const t = ev.target, k = t.dataset.k; if (!k || !FU) return;
    const v = t.type === 'checkbox' ? t.checked : t.value, d = FU.conf.def;
    if (k === 'server') { storageForm = { kind: '', verifier: '' }; return draw(); }
    if (k === 'via') { FU.conf.via = v; status(''); return changed(true); }
    if (k === 'auto-kind') { autoPick = v; const el = document.getElementById('fu-auto'); return drawAutoPanel(JSON.parse(el.dataset.status || '{"on":false}')); }
    if (k === 'storage-kind') { storageForm.kind = v; const el = document.getElementById('fu-storage'); return drawStorage(JSON.parse(el.dataset.status || '{"kind":null}')); }
    if (k === 'add') {
      if (!v) return;
      const table = TB(FU.tb), f = table.f.find((x) => x.id === v);
      pages().at(-1).elements.push(f ? F.questionFor(f, table.r) : { type: 'text', name: 'q_' + F.randomHex(4), title: 'New question' });
      FU.open = flat().length - 1; return changed(true);
    }
    if (k.startsWith('look.')) { FU.conf.look[k.slice(5)] = k === 'look.radius' ? Number(v) : v; return changed(false); }
    if (k.startsWith('def.')) { const key = k.slice(4); if (v) d[key] = v; else delete d[key]; return changed(false); }
    if (k === 'onePer') { if (v) d.questionsOnPageMode = 'questionPerPage'; else delete d.questionsOnPageMode; return changed(false); }
    if (k === 'progress') { if (v) d.showProgressBar = true; else delete d.showProgressBar; return changed(false); }
    if (k === 'numbers') { if (v) delete d.showQuestionNumbers; else d.showQuestionNumbers = false; return changed(false); }

    const box = t.closest('.fu-q'); if (!box) return;
    const i = Number(box.dataset.i), el = flat()[i].el;
    const m = (el.visibleIf || '').match(SIMPLE);
    const condition = (name, value) => {
      const q = F.questions(d).find((x) => x.name === name);
      if (!q) return delete el.visibleIf;
      const several = q.type === 'checkbox' || q.type === 'tagbox';
      el.visibleIf = '{' + name + '} ' + (several ? 'contains' : '=') + ' ' + (q.type === 'boolean' ? String(value !== 'false') : "'" + String(value).replace(/'/g, '') + "'");
    };
    if (k === 'type') F.setType(el, v);
    else if (k === 'choices') el.choices = v.split('\n').map((s) => s.trim()).filter(Boolean);
    else if (k === 'other') el.showOtherItem = v;
    else if (k === 'required') el.isRequired = v;
    else if (k === 'break') pageBreak(i, v);
    else if (k === 'ifq') condition(v, '');
    else if (k === 'ifv') condition(m[1], v);
    else if (v) el[k] = v; else delete el[k];
    changed(true);
  }

  async function onClick(ev) {
    const b = ev.target.closest('button'); if (!b || !FU) return;
    if (b.dataset.tab) { FU.tab = b.dataset.tab; status(''); draw(); if (FU.tab === 'publish' && published(FU.conf)) refreshStatus(); return; }
    const what = b.dataset.do; if (!what) return;
    const i = b.closest('.fu-q') ? Number(b.closest('.fu-q').dataset.i) : -1;
    if (what === 'close') { await saving; document.getElementById('formui').remove(); FU = null; render(); return; }
    if (what === 'toggle') { FU.open = FU.open === i ? null : i; return draw(); }
    if (what === 'up' || what === 'down') { move(i, what === 'up' ? -1 : 1); return changed(true); }
    if (what === 'remove') { const { pi, ei } = flat()[i]; pages()[pi].elements.splice(ei, 1); tidy(); FU.open = null; return changed(true); }
    if (what === 'apply') {
      let def; try { def = JSON.parse(document.getElementById('fu-json').value); } catch (e) { return status('That is not valid JSON: ' + e.message); }
      if (!def || typeof def !== 'object' || Array.isArray(def)) return status('The definition must be an object.');
      if (!Array.isArray(def.pages)) { def.pages = [{ name: 'page1', elements: def.elements || [] }]; delete def.elements; }
      FU.conf.def = def; FU.open = null; changed(true); return status('Applied.');
    }
    if (what === 'reset') { if (!confirm('Replace the questions with one per field of the table?')) return; FU.conf.def = F.defaultForm(TB(FU.tb)).def; FU.conf.map = {}; return changed(true); }
    if (what === 'copy') { const e = document.getElementById('fu-link'); e.select(); try { await navigator.clipboard.writeText(e.value); status('Copied.'); } catch { status('Select the link and copy it.'); } return; }
    if (what === 'publish') return publish(b);
    if (what === 'forms-shell') return formsShell();
    if (what.startsWith('mini-')) return miniAction(what);
    if (what === 'use-google') { FU.conf.via = 'google'; save(); return draw(); }
    if (what === 'use-server') { delete FU.conf.via; save(); return draw(); }
    if (what === 'theirs') {
      // the questions and the look only: the key answers are sealed to, the server and what is switched on stay the owner's
      const t = FU.theirs; FU.theirs = null; if (!t) return draw();
      FU.conf.def = JSON.parse(JSON.stringify(t.def)); FU.conf.look = { ...t.look };
      if (!Array.isArray(FU.conf.def.pages)) FU.conf.def.pages = [{ name: 'page1', elements: FU.conf.def.elements || [] }], delete FU.conf.def.elements;
      FU.open = null; changed(true); return status('Read the preview before you publish.');
    }
    if (what === 'move') { FU.conf.via = 'inbox'; delete FU.conf.server; status('Press Publish. The old link stops being read once you do.'); return draw(); }
    if (what === 'mycloud') { await saving; document.getElementById('formui').remove(); FU = null; U.sel = 'cloud'; return render(); }
    if (what === 'dropbox' || what.startsWith('storage-')) return storageAction(what);
    if (what.startsWith('auto-')) return autoAction(what);
    if (what === 'collect') return getAnswers(true);
    if (what === 'download') return download();
    if (what === 'unpublish') {
      if (!confirm('Close the form? The link stops working. Answers already waiting stay on the server until collected.')) return;
      try { if (viaOf(FU.conf) === 'google') await G.setOpen({ token: await googleSignIn(), formId: FU.conf.google.formId, open: false }); else if (viaOf(FU.conf) === 'matrix') await M.close({ inbox: FU.conf.matrix.inbox, room: FU.conf.matrix.room }); else await I.inboxClient(inboxFor(FU.conf.server)).off(FU.id); status('The form is closed. Publish again to reopen it at the same link.'); } catch (e) { status(e.message); }
    }
  }

  /* ---- publishing ---- */
  const pageFor = async (server) => F.buildPage({ id: FU.id, conf: FU.conf, pub: FU.conf.key.pub, submit: server + '/in/' + FU.id, lib: await library() });   // '' = the address the page came from
  async function publishInbox() {
    const near = chosen();
    if (!near) throw new Error('A form needs an always-on server. Register one under My cloud.');
    // a page is put up with the owner's key for the inbox, so it goes through one this device holds that key for
    await I.shareOwnerKeys(ENGINE);
    const at = await I.publisherFor(ENGINE, { address: FU.id, server: near.server, accounts: servers() });
    if (!at) throw new Error(I.NOT_THE_OWNERS);
    const account = at.account, box = I.inboxClient(account, undefined, { ownerKey: at.ownerKey });
    try { await box.items(); } catch (e) { throw new Error('Your server is not answering, so it cannot receive. Check it under My cloud.'); }
    // an address stays with the inbox that opened it, so a form that was published through another one gets a new link
    try { await box.on(FU.id); } catch (e) {
      if (e.status !== 409) throw e;
      FU.id = F.randomHex(16); FU.created = false; FU.json = null; await save();
      await box.on(FU.id);
    }
    account.addresses[FU.id] = { label: TB(FU.tb).name };
    await appendQ('inbox=', { id: account.id, json: JSON.stringify(account) }); D = fold(); await ENGINE.settle();   // kept before anything is served
    await box.page(FU.id, await pageFor(''));   // relative: the page posts to whatever address it was opened at
    FU.conf.server = account.server; localStorage.setItem('eodb-inbox-server', account.server);
  }
  async function publish(button) {
    if (!ENGINE.owner().here) return status(NOT_HERE);
    button.disabled = true; status('Publishing…');
    try {
      const via = viaOf(FU.conf), signing = via === 'google' ? googleSignIn() : null;   // from the tap, before any await
      if (!F.questions(FU.conf.def).length) throw new Error('Add at least one question first.');
      const { add, map } = F.missingFields(TB(FU.tb), FU.conf, () => uid('f'));
      for (const f of add) await appendQ('fld+', { tb: FU.tb, ...f });
      FU.conf.map = map; D = fold(); await save();
      if (via === 'google') await publishGoogle(signing);
      else if (via !== 'inbox') throw new Error('Move this form to your always-on server first.');
      else await publishInbox();
      FU.formsOff = false; FU.conf.via = via; await save(); await ENGINE.settle();
      draw(); status('Published.');
    } catch (e) { if (e && e.code === 'off') { FU.formsOff = true; draw(); } status(e && e.message || String(e)); button.disabled = false; }
  }
  // where a published form's answers are waiting
  function source(formId, conf) {
    if (viaOf(conf) === 'google') return googleHeld() ? googleFrom(conf, gToken.token) : null;
    if (viaOf(conf) === 'matrix') return M.inboxOf({ inbox: conf.matrix.inbox, room: conf.matrix.room, formId });
    const account = inboxFor(conf.server) || inboxes().find((a) => a.addresses && a.addresses[formId]);   // moved by a linked device: still collected where this one knows it
    return account ? I.addressSource(account, formId) : null;
  }
  async function download() {
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await pageFor(FU.conf.server)], { type: 'text/html' }));
      a.download = 'form.html'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { status(e.message); }
  }
  async function refreshStatus() {
    const at = FU, from = source(at.id, at.conf); if (!from) return;
    try { const s = await from.status(at.id); if (FU === at) status((s.open ? 'The form is open.' : 'The form is closed.') + (s.inbox.length ? ' ' + s.inbox.length + ' answer' + (s.inbox.length === 1 ? '' : 's') + ' waiting.' : '')); } catch (e) { if (FU === at) status(e.message); }
  }

  /* ---- answers into rows ---- */
  async function collectInto(server, formId, tb, conf) {
    D = fold(); const table = TB(tb); if (!table) return { added: 0, unreadable: 0 };
    return F.collect({ server, id: formId, privateKey: conf.key.priv, table, conf, keep: async (row, item, reply) => {
      for (const f of row.files) { const hash = await putBlob(f.bytes, f.type); await appendQ('file+', { ws: table.ws, hash, name: f.name, size: f.bytes.length, type: f.type, at: 'Today' }); }
      const event = F.answerEvent(formId, conf, item, reply); if (event) await appendQ('auto-event+', event);
      await appendQ('row+', { tb, id: row.id, v: row.v });
    }, saved: () => ENGINE.settle() });   // kept on this device before it is removed from the server
  }
  async function getAnswers() {
    if (collecting) return;
    const signing = viaOf(FU.conf) === 'google' ? googleSignIn() : null;   // from the tap, before any await
    collecting = true; status('Getting answers…');
    try {
      await signing; await saving;
      const have = heldFor(FU.tb), conf = have && have.id === FU.id ? have.conf : FU.conf;
      const r = await collectInto(source(FU.id, conf), FU.id, FU.tb, conf);
      D = fold(); render();
      status((r.added ? r.added + ' new answer' + (r.added === 1 ? '' : 's') + ' added to the table.' : 'No new answers.') + (r.unreadable ? ' ' + r.unreadable + ' could not be opened and were left on the server.' : ''));
    } catch (e) { status(e.message); } finally { collecting = false; }
  }
  // answers are checked for while the app is open, for every published form
  async function collectAll() {
    if (collecting || !window.ENGINE_READY || document.hidden) return;
    const forms = new Set(((D && D.forms) || []).map((x) => x.tb));
    if (inboxes().length) try { await load(); await I.shareOwnerKeys(ENGINE); } catch (e) { /* tried again in a minute */ }
    if (!forms.size) return;
    collecting = true;
    try {   // asking also makes the inbox test the storage again when its last answer is old
      await load(); let problem = '';
      for (const a of inboxes()) { const s = await I.inboxClient(a).storage().catch(() => null); if (s && s.kind && !s.ok) problem = s.error; }
      warnStorage(problem);
    } catch (e) { /* offline: nothing to say */ }
    try {
      await load(); let added = 0;
      for (const tb of forms) {
        const x = heldFor(tb); if (!x || !x.conf.key || x.conf.key.priv?.$owners || !published(x.conf)) continue;
        const from = source(x.id, x.conf); if (!from) continue;
        try { added += (await collectInto(from, x.id, tb, x.conf)).added; } catch (e) { /* offline or refused: the Publish tab says why when asked */ }
      }
      if (added) { D = fold(); render(); }
    } finally { collecting = false; }
  }
  window.ENGINE_READY = false;
  const ready = setInterval(() => { if (typeof ENGINE !== 'undefined' && ENGINE && D) { clearInterval(ready); if (!ENGINE.mirror) { window.ENGINE_READY = true; setTimeout(collectAll, 3000); setInterval(collectAll, 60000); } } }, 500);

  const style = document.createElement('style');
  style.textContent = '#fu-warn{position:fixed;left:12px;right:12px;bottom:12px;z-index:95;background:#f0b429;color:#141416;padding:10px 14px;border-radius:10px;font:600 13px system-ui;cursor:pointer}#formui{position:fixed;inset:0;z-index:90;background:var(--bg);color:var(--ink);display:flex;flex-direction:column;padding-top:env(safe-area-inset-top)}#formui header{display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line)}.fu-grow{flex:1}.fu-body{flex:1;display:flex;min-height:0}.fu-side{width:400px;max-width:100%;display:flex;flex-direction:column;border-right:1px solid var(--line);min-height:0}.fu-side nav{display:flex;gap:2px;padding:8px 10px;border-bottom:1px solid var(--line)}.fu-side nav button{background:none;border:0;color:var(--mut);padding:6px 10px;border-radius:8px;font:inherit;cursor:pointer}.fu-side nav button.on{background:var(--sel);color:var(--ink)}.fu-panel{flex:1;overflow:auto;padding:12px 14px}.fu-status{padding:8px 14px;border-top:1px solid var(--line);color:var(--mut);min-height:20px}.fu-preview{flex:1;border:0;min-width:0;background:#fff}.fu-q{border:1px solid var(--line);border-radius:10px;padding:6px 8px;margin-bottom:8px}.fu-row{display:flex;gap:6px;align-items:center}.fu-name{flex:1;text-align:left;background:none;border:0;color:var(--ink);font:inherit;cursor:pointer;padding:6px 2px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fu-name small{color:var(--mut)}.fu-f{display:block;margin:10px 0}.fu-f>span{display:block;font-size:12px;color:var(--mut);margin-bottom:4px}.fu-f select{width:100%;font:inherit;padding:7px 10px;border-radius:8px;border:1px solid var(--line2);background:var(--s2);color:var(--ink)}.fu-f textarea{width:100%;box-sizing:border-box;font:inherit;color:var(--ink);background:var(--s2);border:1px solid var(--line2);border-radius:8px;padding:8px 12px}#formui textarea.mono,#formui #fu-json{font-family:ui-monospace,Menlo,monospace;font-size:12px}#fu-json{width:100%;box-sizing:border-box;color:var(--ink);background:var(--s2);border:1px solid var(--line2);border-radius:8px;padding:8px}.fu-c{display:flex;gap:8px;align-items:center;margin:8px 0}.fu-colors{display:flex;gap:14px}.fu-acts{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}@media (max-width:800px),(max-height:500px) and (pointer:coarse){.fu-body{flex-direction:column}.fu-side{width:100%;flex:1.4;border-right:0;border-bottom:1px solid var(--line)}.fu-preview{flex:1}}';
  document.head.appendChild(style);
})();
