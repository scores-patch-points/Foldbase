// assistant-ui.js: "Connect an assistant" under Settings. An assistant gets a lease and what the gate lets out (app/connect/keeper.mjs), never a link: a link opens
// everything. So this page gives the three things to type on the computer the assistant runs on, and the way to cut off assistants connected the old way.
// Uses the page's ENGINE, U, render(), ic() and esc().
(function () {
  const ARGS = ['-y', '-p', 'github:scores-patch-points/Foldbase', 'foldbase-mcp'], CLI = 'npx -y -p github:scores-patch-points/Foldbase foldbase ';
  const A = { tab: 'apps', copied: false, problem: '' };

  /** what to type at the terminal, and what to paste into the assistant's own settings. `LEASE` stands where the lease goes. */
  function setupText(lease) {
    const env = { FOLDBASE_LEASE_TOKEN: lease || 'LEASE' };
    return {
      person: [CLI + 'join', CLI + 'unlock', CLI + 'lease --agent Claude --for 2h'].join('\n'),
      apps: ['{', '  "mcpServers": {', '    "foldbase": {', '      "command": "npx",', '      "args": [' + ARGS.map((a) => JSON.stringify(a)).join(', ') + '],', '      "env": ' + JSON.stringify(env), '    }', '  }', '}'].join('\n'),
      code: 'claude mcp add foldbase ' + Object.entries(env).map(([k, v]) => '-e ' + k + '=' + v).join(' ') + ' -- npx ' + ARGS.join(' '),
    };
  }
  window.assistantSetupText = setupText;
  const TABS = [['apps', 'Claude Desktop and other apps', 'Settings, Developer, Edit Config.'], ['code', 'Claude Code', 'In a terminal.']];
  const box = (id, text, rows) => '<textarea id="' + id + '" readonly spellcheck="false" aria-label="Setup text" rows="' + rows + '" style="width:100%;box-sizing:border-box;font:12px/1.45 ui-monospace,Menlo,monospace;color:var(--ink);background:var(--s2);border:1px solid var(--line2);border-radius:8px;padding:8px;word-break:break-all" onclick="this.select()">' + esc(text) + '</textarea>';

  window.vAssistant = function () {
    if (window.EODB_SHELL) return '';   // the Android app has no terminal
    let h = '<div class="gt">CONNECT AN ASSISTANT</div><div class="card" id="assistantcard">';
    if (ENGINE.mirror || ENGINE.role === 'guest') return h + '<div class="note">Only the device that made this Foldbase can connect an assistant to it.</div></div>';
    const text = setupText(), tab = TABS.find((t) => t[0] === A.tab);
    h += '<div class="note">An assistant sees numbers and dates. Names, words and addresses reach it as stand-ins, secrets not at all. Every look is written down: <b>foldbase audit</b>.</div>' +
      '<div class="note u-mt8"><b>1.</b> In a terminal. The first line asks for a link: make it here. Give it to no assistant.</div>' + box('astperson', text.person, 4) +
      (A.link ? box('astlink', A.link, 3) + '<div class="note">Ten minutes, one computer, view only.</div>' : '<button class="b u-mt8" onclick="assistantLink()">Add a device I control</button>') +
      '<div class="note u-mt8"><b>2.</b> Put the lease it prints where it says LEASE.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">' + TABS.map((t) => '<button class="b' + (t[0] === A.tab ? ' p' : '') + '" onclick="assistantTab(\'' + t[0] + '\')">' + t[1] + '</button>').join('') + '</div>' +
      '<div class="note u-my8">' + tab[2] + '</div>' + box('asttext', text[A.tab], A.tab === 'apps' ? 10 : 4) +
      '<div class="fh u-mt8"><button class="b p" onclick="assistantCopy()">' + (A.copied ? 'Copied' : 'Copy') + '</button></div>';
    if (A.problem) h += '<div class="alert">' + ic('warning') + ' ' + esc(A.problem) + '</div>';
    const here = ENGINE.devices().filter((d) => d.assistant);
    if (U.removing) h += '<div class="note u-mt10">Changing the keys…</div>';
    if (here.length) h += '<div class="gt">CONNECTED THE OLD WAY</div><div class="note">These hold a key to everything here. Cut them off.</div>' + here.map((d) => '<div class="mrow">' + ic(d.mirror ? 'eye' : 'note-pencil') + '<span><b>' + esc(personName(d)) + '</b><div class="note">' + (d.mirror ? 'View only' : 'Can add and change') + '</div></span><button class="b" onclick="assistantCutOff(\'' + esc(d.pub) + '\')">Cut off</button></div>').join('');
    else if (ENGINE.assistantOffered) h += '<div class="note u-mt10">An old setup text still opens everything here. <button class="b g" onclick="assistantCutOff()">Cancel it</button></div>';
    return h + '</div>';
  };

  /** above the person's name in the sidebar for as long as something from before leases can still open everything */
  window.assistantOldWay = function () {
    let n = 0, link = false; try { if (ENGINE.mirror || ENGINE.role === 'guest') return ''; n = ENGINE.devices().filter((d) => d.assistant).length; link = ENGINE.assistantOffered; } catch (e) { return ''; }
    return n || link ? '<button class="alert" role="status" style="text-align:left;width:100%" onclick="U.setsec=\'more\';goSection(\'profile\')">' + ic('warning') + ' ' + (n ? 'An assistant connected the old way can read everything. Cut it off.' : 'An old assistant link still opens everything. Cancel it.') + '</button>' : '';
  };
  // the terminal is a computer of the person's own, and takes a link, not a code: one that only views, for one computer, for ten minutes
  window.assistantLink = async function () {
    try { const l = await makeSignInLink(true, 'Terminal'); if (l) A.link = joinUrl(l); A.problem = ''; } catch (e) { A.problem = String(e && e.message || e); }
    render();
  };
  window.assistantTab = (tab) => { A.tab = tab; A.copied = false; render(); };
  window.assistantCopy = async function () {
    try { await navigator.clipboard.writeText(setupText()[A.tab]); A.copied = true; render(); }
    catch (e) { const b = document.getElementById('asttext'); if (b) { b.focus(); b.select(); } }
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
