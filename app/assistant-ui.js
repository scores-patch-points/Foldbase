// assistant-ui.js: Settings, AI. Every way an AI can be connected, drawn: what stands between it and this Foldbase, what it would see of the person's own rows, what is connected now,
// and the steps to connect one. An AI gets a pass and what the gate lets out as EOT that Gary has read (hyphae/ai-eot.mjs), never a link: a link opens everything.
// Uses the page's ENGINE, U, render(), ic(), esc() and Heimdall's HEIM, heimAsk, heimHere (heimdall-ui.js).
(function () {
  const ARGS = ['-y', '-p', 'github:scores-patch-points/Foldbase', 'foldbase-mcp'], CLI = 'npx -y -p github:scores-patch-points/Foldbase foldbase ';
  const A = { way: '', hours: 2, pass: null, said: '', copied: '', problem: '', busy: false, table: '', seen: null, key: '' };
  // the ways in. `paste`: where its text goes
  const WAYS = [['apps', 'Claude Desktop', 'chat-text', 'Settings, Developer, Edit Config'], ['code', 'Claude Code', 'code', 'in a terminal'], ['other', 'Other MCP app', 'link-simple', 'its MCP settings'], ['http', 'HTTP API', 'globe', 'in your program'], ['model', 'Model by key', 'key', '']];
  const nameOf = (w) => WAYS.find((x) => x[0] === w)[1];

  /** what to type at the terminal, and what to paste into the AI's own settings. `LEASE` stands where the pass goes. */
  function setupText(lease, agent = 'Claude', hours = 2) {
    const token = lease || 'LEASE', env = { FOLDBASE_LEASE_TOKEN: token };
    const apps = ['{', '  "mcpServers": {', '    "foldbase": {', '      "command": "npx",', '      "args": [' + ARGS.map((a) => JSON.stringify(a)).join(', ') + '],', '      "env": ' + JSON.stringify(env), '    }', '  }', '}'].join('\n');
    return {
      open: [CLI + 'join', CLI + 'unlock'].join('\n'), pass: CLI + 'lease --agent "' + agent + '" --for ' + hours + 'h',
      person: [CLI + 'join', CLI + 'unlock', CLI + 'lease --agent "' + agent + '" --for ' + hours + 'h'].join('\n'),
      apps, other: apps,
      code: 'claude mcp add foldbase ' + Object.entries(env).map(([k, v]) => '-e ' + k + '=' + v).join(' ') + ' -- npx ' + ARGS.join(' '),
      http: CLI + 'serve\ncurl -H "Authorization: Bearer ' + token + '" http://127.0.0.1:8852/api/overview',
    };
  }
  window.assistantSetupText = setupText;
  const box = (id, text) => '<div class="aibox"><pre id="' + id + '" tabindex="0">' + esc(text) + '</pre><button class="b" onclick="assistantCopy(\'' + id + '\')">' + (A.copied === id ? 'Copied' : 'Copy') + '</button></div>';
  const step = (n, title, body) => '<li class="aistep"><span class="ain">' + n + '</span><div><b>' + title + '</b>' + body + '</div></li>';

  /* ---- the road: no arrow goes round the middle two ---- */
  const road = () => '<ol class="airoad" aria-label="What stands between an AI and this Foldbase">' + [['archive', 'Foldbase', 'Your words'], ['lock-simple', 'EOT', 'Names off'], ['shield-check', 'Elinor', 'Reads it all'], ['sparkle', 'AI', 'Stand-ins']]
    .map(([i, t, d]) => '<li>' + ic(i) + '<b>' + t + '</b><small>' + d + '</small></li>').join('') + '</ol>';

  /* ---- what it sees: the person's own rows, through the same functions every door uses. Worked out in this page and sent nowhere ---- */
  const tablesHere = () => { try { return window.Relational.materialize(ENGINE.view()).tables.filter((t) => t.rows.length); } catch (e) { return []; } };
  async function look(t) {
    const G = window.EODB_AI_GATE, gate = G.makeGate({ id: 'preview', agent: 'preview', mode: 'gated' }, { wall: G.makeWall({ key: crypto.getRandomValues(new Uint8Array(32)) }) });
    return G.handOver(await G.rowLines(gate, t, t.rows.slice(0, 2)), { kind: 'preview' });
  }
  function sees() {
    const all = window.EODB_AI_GATE ? tablesHere() : []; if (!all.length) return '';
    const t = all.find((x) => x.id === A.table) || all[0], key = t.id + ':' + JSON.stringify(t.rows.slice(0, 2)) + t.columns.length;
    if (A.key !== key) { A.key = key; A.seen = null; look(t).then((s) => { if (A.key === key) A.seen = s; }, (e) => { if (A.key === key) A.seen = 'Nothing: ' + (e && e.message || e); }).then(() => { if (U.sel === 'profile') render(); }); }
    const mine = t.rows.slice(0, 2).map((r) => t.columns.filter((c) => r.v[c.id] != null && r.v[c.id] !== '').map((c) => c.name + ': ' + (typeof r.v[c.id] === 'object' ? JSON.stringify(r.v[c.id]) : r.v[c.id])).join('\n')).join('\n\n');
    return '<div class="gt">WHAT IT SEES</div><div class="card">' + (all.length > 1 ? '<select class="txt" aria-label="Table" onchange="assistantTable(this.value)">' + all.map((x) => '<option value="' + esc(x.id) + '"' + (x === t ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '')
      + '<div class="aisees"><div><b>You</b><pre tabindex="0">' + esc(mine) + '</pre></div><div><b>The AI</b><pre id="aisees" tabindex="0">' + esc(A.seen === null ? '\u2026' : A.seen) + '</pre></div></div></div>';
  }

  /* ---- what is connected now ---- */
  function connected() {
    const far = typeof HEIM !== 'undefined' && HEIM.far, passes = far && typeof HM !== 'undefined' && HM ? HM.openPasses(far.leases) : [], models = window.EODB_OWN ? EODB_OWN.entries() : [];
    const row = (icon, name, sub, button) => '<div class="mrow">' + ic(icon) + '<span><b>' + esc(name) + '</b><div class="note">' + esc(sub) + '</div></span>' + button + '</div>';
    const host = (u) => { try { return new URL(u).host; } catch (e) { return ''; } };
    return '<div class="gt">CONNECTED</div><div class="card">' + passes.map((p) => row('sparkle', p.agent, 'Until ' + heimEnds(p.until), '<button class="b" data-lease="' + esc(p.id) + '" onclick="heimEnd(this.dataset.lease)">End</button>')).join('')
      + models.map((m) => row('key', m.label, host(m.url), '<button class="b" data-model="' + esc(m.id) + '" onclick="assistantForget(this.dataset.model)">Remove</button>')).join('')
      + (passes.length || models.length ? '' : '<div class="note">' + (far ? 'None.' : 'None in this app.') + '</div>')
      + '<button class="srow" onclick="goSection(\'heimdall\')">' + ic('eye') + '<span>' + (far ? 'Every look' : 'Passes and every look') + '</span></button></div>';
  }

  /* ---- connecting one ---- */
  function passStep(agent) {
    const hours = '<select id="aihours" class="txt" aria-label="How long" onchange="assistantHours(this.value)">' + [[2, '2 hours'], [24, '1 day'], [168, '7 days']].map(([h, t]) => '<option value="' + h + '"' + (A.hours === h ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>';
    if (A.pass) return '<div class="note">' + ic('check') + ' Made. Shown once.</div>';
    if (!heimHere()) return '<div class="hmwords">' + hours + '</div>' + box('aipass', setupText('', agent, A.hours).pass);
    return '<form class="hmwords" onsubmit="assistantPass(event)"><input id="aiwords" type="password" autocomplete="off" aria-label="Your words" placeholder="Your words">' + hours + '<button class="b p"' + (A.busy ? ' disabled' : '') + '>Make a pass</button></form>' + (A.said ? '<div class="alert" role="alert">' + esc(A.said) + '</div>' : '');
  }
  function steps() {
    const agent = nameOf(A.way), text = setupText(A.pass, agent, A.hours), where = WAYS.find((x) => x[0] === A.way)[3];
    return '<ol class="aisteps">' + step(1, 'Open the door', '<div class="note">In a terminal. It asks for a link: make it here. Give the link to no AI.</div>' + box('aiopen', text.open)
      + (A.link ? box('ailink', A.link) + '<div class="note">Ten minutes, one computer, view only.</div>' : '<button class="b u-mt8" onclick="assistantLink()">Make the link</button>'))
      + step(2, 'Make a pass', passStep(agent)) + step(3, 'Paste it: ' + where, (A.pass ? '' : '<div class="note">The pass goes where it says LEASE.</div>') + box('aitext', text[A.way])) + '</ol>';
  }
  const connect = () => '<div class="gt">CONNECT</div><div class="aiways" role="group" aria-label="Connect">' + WAYS.filter((w) => !window.EODB_SHELL || w[0] === 'model').map(([k, t, i]) => '<button aria-pressed="' + (A.way === k) + '"' + (A.way === k ? ' class="on"' : '') + ' onclick="assistantWay(\'' + k + '\')">' + ic(i) + '<span>' + t + '</span></button>').join('') + '</div>' + (A.way && A.way !== 'model' ? '<div class="card">' + steps() + '</div>' : '');

  window.vAssistant = function () {
    let h = '<div id="assistantcard">' + road();
    if (ENGINE.mirror || ENGINE.role === 'guest') return h + '<div class="note">Only the device that made this Foldbase can connect an AI to it.</div></div>';
    h += old() + connected() + connect() + sees();
    if (A.problem) h += '<div class="alert">' + ic('warning') + ' ' + esc(A.problem) + '</div>';
    return h + '<p class="note">Coding agents are apart: they see the code you give them, with secrets and addresses hidden.</p></div>';
  };
  /** what was connected before passes: it holds a key to everything */
  function old() {
    const here = ENGINE.devices().filter((d) => d.assistant);
    let h = U.removing ? '<div class="note u-mt10">Changing the keys\u2026</div>' : '';
    if (here.length) h += '<div class="gt">CONNECTED THE OLD WAY</div><div class="card"><div class="note">These hold a key to everything here. Cut them off.</div>' + here.map((d) => '<div class="mrow">' + ic(d.mirror ? 'eye' : 'note-pencil') + '<span><b>' + esc(personName(d)) + '</b><div class="note">' + (d.mirror ? 'View only' : 'Can add and change') + '</div></span><button class="b" onclick="assistantCutOff(\'' + esc(d.pub) + '\')">Cut off</button></div>').join('') + '</div>';
    else if (ENGINE.assistantOffered) h += '<div class="alert">An old setup text still opens everything here. <button class="b g" onclick="assistantCutOff()">Cancel it</button></div>';
    return h;
  }

  /** above the person's name in the sidebar for as long as something from before leases can still open everything */
  window.assistantOldWay = function () {
    let n = 0, link = false; try { if (ENGINE.mirror || ENGINE.role === 'guest') return ''; n = ENGINE.devices().filter((d) => d.assistant).length; link = ENGINE.assistantOffered; } catch (e) { return ''; }
    return n || link ? '<button class="alert" role="status" style="text-align:left;width:100%" onclick="U.setsec=\'ai\';goSection(\'profile\')">' + ic('warning') + ' ' + (n ? 'An assistant connected the old way can read everything. Cut it off.' : 'An old assistant link still opens everything. Cancel it.') + '</button>' : '';
  };
  // the terminal is a computer of the person's own, and takes a link, not a code: one that only views, for one computer, for ten minutes
  window.assistantLink = async function () {
    try { const l = await makeSignInLink(true, 'Terminal'); if (l) A.link = joinUrl(l); A.problem = ''; } catch (e) { A.problem = String(e && e.message || e); }
    render();
  };
  window.assistantWay = (w) => { if (w === 'model') { A.way = ''; externalAddSheet(); return; } Object.assign(A, { way: A.way === w ? '' : w, pass: null, said: '', copied: '' }); render(); };
  window.assistantHours = (h) => { A.hours = Number(h) || 2; render(); };
  window.assistantTable = (id) => { A.table = id; render(); };
  window.assistantForget = (id) => { EODB_OWN.remove(id); render(); };
  // the words go to this computer's own server, which hands them to the unlocked Foldbase. The pass is kept in this page's memory until another way is picked
  window.assistantPass = async function (ev) {
    ev.preventDefault(); const el = document.getElementById('aiwords'), words = el.value; if (!words || A.busy) return; el.value = ''; A.busy = true; A.said = '';
    const way = A.way;
    try { const r = await heimAsk('lease', { words, agent: nameOf(way), hours: A.hours }); if (A.way === way) A.pass = r.lease; } catch (e) { A.said = String(e && e.message || e); }
    A.busy = false; render();
  };
  window.assistantCopy = async function (id) {
    const el = document.getElementById(id); if (!el) return;
    try { await navigator.clipboard.writeText(el.textContent); A.copied = id; render(); }
    catch (e) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  };
  // cutting off changes the space's key: the only way something that holds the old one stops receiving
  window.assistantCutOff = async function (pub) {
    if (U.removing) return;
    const also = ENGINE.devices().filter((d) => !d.ready && d.pub !== pub);
    if (!confirm((pub ? 'Cut off this assistant? It gets nothing new and nothing it sends is accepted. It keeps what it already has.' : 'Cancel the old setup text? Its link stops working.') +
      ' Other codes and links made before stop working too; your other linked devices stay.' + (also.length ? '\n\nAlso cut off, because they have not opened the updated app yet: ' + also.map(personName).join(', ') : '') + nearbyRemovalNote())) return;
    U.removing = true; render();
    try { await ENGINE.removeDevices(pub ? [pub] : []); A.problem = ''; U.shareLink = null; U.codeLink = null; U.qr = false; }
    catch (e) { A.problem = 'Could not cut it off: ' + (e && e.message || e); }
    U.removing = false; refreshLog(); D = fold(); render();
  };
})();
