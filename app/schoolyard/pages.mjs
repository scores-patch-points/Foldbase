// pages.mjs: the schoolyard's exercise pages. Each is a small web page with a goal, decoy controls,
// and a check that says whether the goal was really reached - so what the agent learns can be SCORED,
// not just believed. The pages are served by yard.mjs; nothing here is a real service.
//
// A check is written as what a person would see: 'chooser' (a file chooser opened) or a number
// (the control that must have been pressed, counted in click order on the page).

const shell = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>
<style>[hidden]{display:none!important}body{font:15px system-ui;margin:40px;max-width:640px}button,a,input{font:inherit;margin:6px 0;display:block}
[role=dialog]{position:fixed;inset:20% 20% auto;background:#fff;border:2px solid #333;padding:20px;border-radius:10px;box-shadow:0 10px 40px #0004}</style>
${body}
<script>
  window.__pressed = [];
  for (const b of document.querySelectorAll('button,a[href]')) b.addEventListener('click', () => window.__pressed.push((b.textContent || '').trim()));
</script>`;

export const EXERCISES = [
  {
    id: 'menu-upload', goal: 'File upload', check: 'chooser',
    why: 'the Drive shape: the file chooser is behind a menu',
    html: shell('A drive', `<h1>My drive</h1>
<button onclick="document.getElementById('m').hidden=false">New</button>
<div id="m" hidden><button onclick="document.getElementById('f').click()">File upload</button>
<button onclick="alert('folder')">Folder upload</button></div>
<button onclick="alert('search')">Search</button>
<input id="f" type="file" hidden>`),
  },
  {
    id: 'renamed', goal: 'File upload', check: 'chooser',
    why: 'the same page after a rename: "File upload" is now "Upload file"',
    html: shell('A drive, renamed', `<h1>My drive</h1>
<button onclick="document.getElementById('m').hidden=false">New</button>
<div id="m" hidden><button onclick="document.getElementById('f').click()">Upload file</button>
<button onclick="alert('folder')">Upload folder</button></div>
<button onclick="alert('search')">Search</button>
<input id="f" type="file" hidden>`),
  },
  {
    id: 'dialog-first', goal: 'Accept all', check: 1,
    why: 'a consent dialog covers the page: the popup is the ground that matters, and its control is pressed first',
    html: shell('A site with a dialog', `<h1>Welcome</h1>
<div role="dialog" aria-modal="true"><p>We use cookies.</p>
<button onclick="this.closest('[role=dialog]').remove()">Accept all</button>
<button onclick="this.closest('[role=dialog]').remove()">Reject all</button></div>
<button onclick="alert('settings')">Settings</button>`),
  },
  {
    id: 'nested-decoy', goal: 'File upload', check: 'chooser',
    why: 'the same words in three places: the live menu item (right), a collapsed menu with the same label (wrong), and a hidden one (to ignore entirely)',
    html: shell('A drive, nested', `<h1>My drive</h1>
<nav><a href="#" onclick="alert('help'); return false">File upload</a> <a href="#" onclick="alert('about'); return false">About</a></nav>
<button onclick="document.getElementById('live').hidden=false">New</button>
<div id="live" role="menu" hidden><button role="menuitem" onclick="document.getElementById('f').click()">File upload</button>
<button role="menuitem" onclick="alert('folder')">Folder upload</button>
<details><summary>More</summary><button onclick="alert('old menu')">File upload</button></details></div>
<div aria-hidden="true" style="position:absolute;left:-9999px"><button onclick="alert('unseen')">File upload</button></div>
<input id="f" type="file" hidden>`),
  },
  {
    id: 'ignore-hidden', goal: 'Save the note', check: 'chooser',
    why: 'the real control is a file input by name only; the visible decoy says the same words but belongs to a hidden panel, and a disabled twin sits beside',
    html: shell('A notes app', `<h1>My notes</h1>
<div aria-hidden="true"><button onclick="alert('hidden panel')">Save the note</button></div>
<button disabled>Save the note</button>
<button onclick="document.getElementById('g').click()">Save as file</button>
<input id="g" type="file" hidden>`),
  },
];
