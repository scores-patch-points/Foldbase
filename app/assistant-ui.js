// assistant-ui.js: "Connect an assistant" under Settings. It hands out a link made for assistants (view only unless asked), the text to paste into Claude
// or another MCP client, and the way to cut one off. What the text starts is app/connect/mcp.mjs. Uses the page's ENGINE, U, render(), ic() and esc().
(function () {
  const ARGS = ['-y', '-p', 'github:scores-patch-points/Foldbase', 'foldbase-mcp'];
  const A = { write: false, text: null, tab: 'apps', busy: false, problem: '', copied: false, space: null };

  /** what to paste: for apps that read a settings file, and for Claude Code */
  function setupText(link, write) {
    const env = { FOLDBASE_LINK: link, ...(write ? { FOLDBASE_WRITE: '1' } : {}) };
    return {
      apps: ['{', '  "mcpServers": {', '    "foldbase": {', '      "command": "npx",', '      "args": [' + ARGS.map((a) => JSON.stringify(a)).join(', ') + '],', '      "env": ' + JSON.stringify(env), '    }', '  }', '}'].join('\n'),
      code: 'claude mcp add foldbase ' + Object.entries(env).map(([k, v]) => '-e ' + k + '=' + v).join(' ') + ' -- npx ' + ARGS.join(' '),
    };
  }
  window.assistantSetupText = setupText;

  const relayHost = () => { const uri = DEFAULT_ROUTES[0] || ''; try { return new URL(uri.slice(uri.indexOf(':') + 1)).host; } catch (e) { return 'the relay'; } };
  const TABS = [['apps', 'Claude Desktop and other apps', 'In Claude Desktop: Settings, Developer, Edit Config. Paste this, save, and restart Claude. Other apps that speak MCP take the same lines.'], ['code', 'Claude Code', 'Run this in a terminal. Your shell history will keep it.']];

  window.vAssistant = function () {
    if (window.EODB_SHELL) return '';   // the Android app's links only reach a phone beside it
    if (A.space !== ENGINE.rootPub && !A.busy) Object.assign(A, { space: ENGINE.rootPub, text: null, problem: '', write: false });   // another space: nothing of the last one's
    let h = '<div class="gt">CONNECT AN ASSISTANT</div><div class="card" id="assistantcard">';
    if (ENGINE.mirror || ENGINE.role === 'guest') return h + '<div class="note">Only the device that made this space can connect an assistant to it.</div></div>';
    if (ENGINE.byHandOnly) return h + '<div class="note">This space only moves by file, so an assistant has no way to reach it. Share it by a link first.</div></div>';
    h += '<div class="note">Let Claude, or another app that speaks MCP, answer from this space: its databases, notes, documents, files and forms.</div>' +
      '<div class="note" style="margin-top:6px"><b>It can see everything in this space</b>, including any mail, calendar or contacts kept here. What it reads goes to that assistant\'s AI service as part of your conversation.' +
      (ENGINE.report().share ? '' : ' Making the text puts an encrypted copy of this space on ' + esc(relayHost()) + ', so that the assistant can reach it.') + '</div>';
    if (!A.text) {
      h += '<label class="mrow" style="margin-top:8px">' + ic('note-pencil') + '<span>Let it add and change things<div class="note">It can change or empty values in your tables, but it cannot delete rows, notes or files. The text will then hold a link that can edit this space, and whoever gets hold of that link can change or delete anything.</div></span><input type="checkbox" id="astwrite"' + (A.write ? ' checked' : '') + ' onchange="assistantWrite(this.checked)"></label>' +
        '<div style="margin-top:10px"><button class="b p" id="astmake" onclick="assistantMake()"' + (A.busy ? ' disabled' : '') + '>' + ic('plus') + (A.busy ? ' Making it…' : ' Show the setup text') + '</button></div>';
    } else {
      const tab = TABS.find((t) => t[0] === A.tab);
      h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' + TABS.map((t) => '<button class="b' + (t[0] === A.tab ? ' p' : '') + '" onclick="assistantTab(\'' + t[0] + '\')">' + t[1] + '</button>').join('') + '</div>' +
        '<div class="note" style="margin:8px 0">' + tab[2] + ' It needs Node and git on that computer. The first start takes longer, while it downloads.</div>' +
        '<textarea id="asttext" readonly spellcheck="false" aria-label="Setup text" rows="' + (A.tab === 'apps' ? 10 : 5) + '" style="width:100%;box-sizing:border-box;font:12px/1.45 ui-monospace,Menlo,monospace;color:var(--ink);background:var(--s2);border:1px solid var(--line2);border-radius:8px;padding:8px;' + (A.tab === 'apps' ? 'white-space:pre;overflow-wrap:normal' : 'word-break:break-all') + '" onclick="this.select()">' + esc(A.text[A.tab]) + '</textarea>' +
        '<div class="fh" style="margin-top:8px"><button class="b p" onclick="assistantCopy()">' + (A.copied ? 'Copied' : 'Copy') + '</button><button class="b" onclick="assistantHide()">Hide</button></div>' +
        '<div class="note" style="margin-top:6px">This text holds a key to your space (' + (A.write ? '<b>it can change things</b>' : 'view only') + '). Keep it as you would a password: do not post it or send it to anyone.</div>';
    }
    if (A.problem) h += '<div class="alert">' + ic('warning') + ' ' + esc(A.problem) + '</div>';
    const here = ENGINE.devices().filter((d) => d.assistant);
    if (U.removing) h += '<div class="note" style="margin-top:10px">Changing the keys…</div>';
    if (here.length) h += '<div class="gt" style="margin-top:14px">CONNECTED</div>' + here.map((d) => '<div class="mrow">' + ic(d.mirror ? 'eye' : 'note-pencil') + '<span><b>' + esc(personName(d)) + '</b><div class="note">' + (d.mirror ? 'View only' : 'Can add and change') + '</div></span><button class="b" onclick="assistantCutOff(\'' + esc(d.pub) + '\')">Cut off</button></div>').join('');
    else if (ENGINE.assistantOffered) h += '<div class="note" style="margin-top:10px">No assistant has connected yet. <button class="b g" onclick="assistantCutOff()">Cancel the setup text</button></div>';
    return h + '</div>';
  };

  window.assistantWrite = (on) => { A.write = on; };
  window.assistantTab = (tab) => { A.tab = tab; A.copied = false; render(); };
  window.assistantHide = () => { Object.assign(A, { text: null, problem: '' }); render(); };
  window.assistantMake = async function () {
    if (A.busy || !mailShareOk()) return;
    const write = A.write;
    Object.assign(A, { busy: true, problem: '', copied: false }); render();
    try {
      const link = await ENGINE.assistantLink({ routes: DEFAULT_ROUTES, write });
      await ENGINE.settle();
      Object.assign(A, { text: setupText(link, write), space: ENGINE.rootPub });   // saving for the first time swaps the engine under us
      const r = ENGINE.report().share;
      if (r && r.error) A.problem = 'The relay has not taken the space yet (' + r.error + '). The assistant cannot get in until it does.';
    } catch (e) { A.problem = 'Could not make it: ' + (e && e.message || e); }
    A.busy = false; refreshLog(); render(); storebar();
  };
  window.assistantCopy = async function () {
    try { await navigator.clipboard.writeText(A.text[A.tab]); A.copied = true; render(); }
    catch (e) { const box = document.getElementById('asttext'); if (box) { box.focus(); box.select(); } }
  };
  // cutting off changes the space's key: the only way something that holds the old one stops receiving
  window.assistantCutOff = async function (pub) {
    if (U.removing) return;
    const also = ENGINE.devices().filter((d) => !d.ready && d.pub !== pub);
    if (!confirm((pub ? 'Cut off this assistant? It gets nothing new and nothing it sends is accepted. It keeps what it already has.' : 'Cancel the setup text? Its link stops working.') +
      ' Other codes and links made before stop working too; your other linked devices stay.' + (also.length ? '\n\nAlso cut off, because they have not opened the updated app yet: ' + also.map(personName).join(', ') : '') + nearbyRemovalNote())) return;
    U.removing = true; render();
    try { await ENGINE.removeDevices(pub ? [pub] : []); Object.assign(A, { text: null, problem: '' }); U.shareLink = null; U.codeLink = null; U.qr = false; }
    catch (e) { A.problem = 'Could not cut it off: ' + (e && e.message || e); }
    U.removing = false; refreshLog(); D = fold(); render();
  };
})();
