// the layout of Home and the sidebar: one left edge and one right edge, one toolbar (what to show on the left, how to show it on the right), the folder path only inside a folder, an empty state as wide as everything else, and the three places pinned
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { page as wholePage, rulesFor } from './page.mjs';
const page = wholePage();
const home = page.slice(page.indexOf('function vHome(){'), page.indexOf('const homeShown=()=>HS;'));

test('Home has one layout button, always at the top, that moves through list, icons and widgets; there is no filter', () => {
  assert.ok(!home.includes('class="chips"') && !home.includes('<select') && !page.includes('U.hf'), 'no filter: the sidebar has a place for each kind');
  assert.ok(home.includes('listOf(rows)') && home.includes('folderRow(g,') && home.includes('itemRow(x,i,'), 'rows for items and folders');
  assert.ok(page.includes('<div class="hlist">') && page.includes('data-menu="item"') && page.includes('data-menu="folder"'), 'with their menus');
  assert.ok(page.includes("const HOME_LAYOUTS=[['list','List'],['icons','Icons'],['widgets','Widgets']];") && page.includes('function homeNext()'), 'three layouts, one after the other');
  assert.ok(page.includes("(U.sel==='home'?homeLayoutBtn('chgbtn homelay-top'):'')") && page.includes("+(U.sel==='home'?homeLayoutBtn('topbtn'):'')"), 'first on the page on a computer, in the header on a phone');
  assert.ok(!page.includes('hmenu'), 'the menu it replaces is gone');
  assert.ok(page.includes("homeLayout()!=='widgets')return '';") && page.includes("!U.view&&homeLayout()==='widgets'"), 'no second search box unless the widgets are shown');
  assert.ok(page.includes('body[data-at=home] .topwrap{border-bottom:0}'), 'and no line under it on a phone');
  for (const k of ['list', 'scribble', 'voice', 'folder']) assert.ok(page.includes(`mi('${k}',`), `${k} can be made from New`);
});

test('in the installed app the search is a bar at the very top, above the space bar, and the card is not drawn with it', () => {
  assert.ok(page.includes('function pwaBarSync()') && page.includes('app.insertBefore(b,app.firstChild)'), 'the bar goes first in the app, above the space bar');
  assert.ok(page.includes("pwaBar()&&U.sel==='home'&&!U.view") && page.includes('b.innerHTML=pwaTopbarHtml()'), 'exactly where the card would have been, built once so typing is never interrupted');
  assert.ok(page.includes('render0();narrowNav();markStandalone();pwaBarSync();'), 'every draw keeps it');
  assert.ok(page.includes('function homeTopHtml()') && page.includes("pwaBar()?'':homeWidgetsHtml()"), 'Home draws the card in a browser tab, nothing in its place installed');
  assert.ok(page.includes("(U.sel==='home'?homeTopHtml():'')+topCrumb()"), 'still first in Home, above the path');
  assert.ok(page.includes('<div class="pwa-topbar" role="search"><button type="button" class="pwa-home" aria-label="Home" onclick="goSection(\\\'home\\\')">') && page.includes('<form onsubmit="event.preventDefault();webGo(this.q.value)'), 'home beside the field, then the field, asked the way the card asks it');
  assert.ok(page.includes("document.body.classList.toggle('standalone',pwaStandalone())"), 'the page knows the installed state');
  assert.ok(page.includes("matchMedia('(display-mode: standalone)')") && page.includes('navigator.standalone===true'), 'both ways an installed app says so');
  assert.ok(page.includes("'change',()=>{markStandalone();pwaRerender();}") && page.includes("addEventListener('resize',()=>{pwaRerender();});"), 'installed or rotated while open: the bar or the card, whichever this is now');
  for (const rule of ['body.standalone .pwa-topbar{display:flex', '#pwabar{position:sticky;top:0;z-index:35}', '.pwa-topbar input{', '.pwa-home{flex:none;width:48px;height:48px;']) assert.ok(page.includes(rule), rule);
  assert.ok(page.includes('.pwa-topbar input{flex:1;min-width:0;font:inherit;font-size:16px;') && page.includes('outline:none;height:48px'), 'a finger-sized field that does not zoom the page');
});

test('Home is a widget mosaic over an icon grid, with Suggested and a day-grouped Recent inside it', () => {
  assert.ok(page.includes('function homeSuggested()') && page.includes("[...P,...R].slice(0,12)"), 'suggested shows everything, still capped so the card stays a card');
  assert.ok(!page.includes('U.sugMore') && !page.includes('class="sg more"'), 'no overflow pill, no expand state');
  assert.ok(page.includes("for(const d of D.docs)if(d.pinned&&!d.archived)pinned.push(d.id)"), 'pinned things come first');
  assert.ok(page.includes("when=t=>t>=d0?'Today':t>=d0-864e5?'Yesterday':t>=d0-7*864e5?'Previous 7 days':'Older'"), 'recent is grouped the way Drive groups it');
  assert.ok(page.includes("'<h1>Home</h1>'+todayCard()"), 'today comes first');
  const wid = page.slice(page.indexOf('function homeWid(){'), page.indexOf('/* putting the icons where they go'));
  assert.ok(wid.includes('homeRecent()') && wid.includes('homeSuggested()'), 'the widget mosaic holds Recent and Suggested');
  assert.ok(page.includes('<b>Everything</b>') && page.includes('newFolder(sec);return;}') && page.includes("mi('folder','folder-plus','Folder')"), 'the items header owns the path; a new folder is made from New');
  assert.ok(page.includes('card wid wid-') && page.includes('wash[x.id]') && page.includes('data-wid=') && page.includes("esc(WTITLES[x.id])"), 'both are widget cards, not bare lists under the toolbar');
});

test('one item dropped on another makes a folder, the way a phone home screen does', () => {
  assert.ok(page.includes("const it=e.closest&&e.closest('.dk[data-k=item]');if(it&&it!==self)return{el:it,item:it.dataset.ref.slice(5)};"), 'an item is a drop target for another item');
  assert.ok(page.includes("if(o&&o.item!==undefined){") && page.includes("await appendQ('folder+',{id:fid,sec:'home',name,parent})"), 'a folder is made to hold both');
  assert.ok(page.includes("const e1=await act('in=',{ref,sec:'home',folder:fid});") && page.includes("const e2=await act('in=',{ref:other,sec:'home',folder:fid});"), 'both go inside');
  assert.ok(page.includes("goFolder('home',fid);") && page.includes("'Undo',async()=>{await act('retract',{of:e2.id});"), 'it opens the new folder, and one Undo puts it all back');
});

test('the widgets are a person\'s to arrange: moved, widened, hidden and put back, kept on this device', () => {
  assert.ok(page.includes("const WTITLES={recent:'Recent',suggested:'Suggested',todo:'To do',calendar:'Calendar',weather:'Weather',space:'This space'}") && page.includes("WKEY='eodb-home-widgets'"), 'a named arrangement, kept per device');
  for (const fn of ['widgetMove', 'widgetSpan', 'widgetHide', 'widgetShow', 'widgetEdit']) assert.ok(page.includes('function ' + fn + '('), fn + ' exists');
  assert.ok(page.includes("const hold=makeHold()") && page.includes("closest('.widgrid .wid')"), 'press and hold one to arrange, with the hold the menus use');
  assert.ok(page.includes('class="widdone"') && page.includes('<button class="sronly" onclick="widgetEdit()">Edit widgets</button>'), 'Done to finish, and a way in for a keyboard or screen reader');
  assert.ok(page.includes('function widgetSheet()') && page.includes('function widgetAdd(id)') && page.includes("{id:'weather',span:2,hidden:true}"), 'a few start on Home, the rest are added when wanted, and one taken off can be added again');
  assert.ok(page.includes("closeM();widgetSheet()\">'+ic('square')+' Widget</button>") && page.includes("!!t.closest('#main')"), 'added from the + button, or by holding empty space on Home');
  assert.ok(page.includes(".modal.center.on{align-items:center") && page.includes('openCenter('), 'the pop-up sits in the middle of the screen');
  assert.ok(page.includes('data-wid="') && page.includes('document.elementFromPoint(ev.clientX,ev.clientY)'), 'a widget is dragged by its header, by pointer, so a phone works');
});

test('a pop-up menu opens downward and right-aligned on a phone too: upward from a top toolbar leaves the window, left-aligned from a right-end button leaves its side', () => {
  assert.ok(page.includes('.expmenu{position:absolute;right:0;top:calc(100% + 4px);'), 'downward, right-aligned');
  assert.ok(!page.includes('bottom:calc(100% + 4px)'), 'no upward flip left behind');
  assert.ok(rulesFor(/\.expmenu button/).includes('@media (max-width:800px){.expmenu button{min-height:44px}}'), 'fingers still get their target');   // regex-ok: selectors
});

test('the menu foot hides behind a More affordance: one row on a phone until asked for, and on a computer that row beside the ones that must stay in view', () => {
  assert.ok(page.includes("h+='<div class=\"side-foot\">'+footMore()+"), 'the affordance leads the foot');
  assert.ok(page.includes('function toggleFoot()') && page.includes("classList.toggle('showfoot'"), 'one tap shows them');
  assert.ok(page.indexOf('\nfunction toggleFoot()') > 0 && page.indexOf('\nfunction toggleFoot()') < page.indexOf('\nfunction side(){'), 'declared outside side(), or the tap cannot reach it');
  assert.ok(page.includes('body:not(.showfoot) #side.nav .side-foot .it:not(.footmore):not(.keep):not(.on){display:none!important}'), 'a computer keeps the marked rows and the open page');
  for (const row of [`'<span class="stat warn">Save</span>','keep')`, `ENGINE.branch.open==='main'?'':'keep')`, `'Settings','',netDot(),'keep')`]) assert.ok(page.includes(row), row);
  assert.ok(page.includes('body:not(.showfoot) #side .side-foot .it:not(.footmore){display:none}'), 'collapsed hides the rows on a phone');
});

test('the empty state is as wide as the search box and the toolbar, not a box that stops short', () => {
  const rule = /\.empty\{border:1px dashed[^}]*\}/.exec(page); assert.ok(rule);   // regex-ok: our own CSS
  assert.match(rule[0], /max-width:none/); assert.match(rule[0], /width:100%/); assert.match(rule[0], /box-sizing:border-box/); assert.ok(!/max-width:560px/.test(rule[0])); assert.ok(page.includes('.empty .acts{display:flex;justify-content:center;gap:8px}'));   // regex-ok: our own CSS
});

test('Home, Chat, Devices and Browse are pinned above the part of the menu that scrolls, so they cannot be scrolled out of sight, and they are hidden and shown with it on a phone', () => {
  const i = page.indexOf('<div class="navpin">'), j = page.indexOf('</div><div class="navscroll">'); assert.ok(i > 0 && j > i);
  const pinned = page.slice(i, j); for (const label of ["'house','Home'", "'chat-circle-text','Chat'", "'broadcast','Devices'", "'globe','Browse'"]) assert.ok(pinned.includes(label), label);
  assert.ok(!pinned.includes("'envelope','Mail'") && !pinned.includes("'note-pencil','Notes'"), 'only the four places');
  for (const rule of ['#side .navpin{flex:none;', '#side .navscroll .it,#side .navpin .it{min-height:32px', 'html body:not(.navopen) #side.nav>.navpin']) assert.ok(page.includes(rule), rule);
});

test('a phone does not zoom the page by itself: not on tapping into a field, and not on a double tap', () => {
  assert.ok(page.includes(':not([type=radio]):not(.dtitle),textarea,select{font-size:16px!important}'), 'a field cannot be styled under 16px on a phone');
  assert.ok(page.includes('html{touch-action:manipulation}'), 'a double tap is two taps');
  assert.ok(page.includes("CSS.supports('-webkit-touch-callout','none'))document.querySelector('meta[name=viewport]').content+=',maximum-scale=1'"), 'on an iPhone, no zoom into a tapped field');
  assert.ok(!page.includes('user-scalable=no'), 'pinch is not taken away');
});

test('Settings is a list of sections, not a row that scrolls sideways; a narrow window opens one at a time with a way back', () => {
  assert.ok(page.includes('<nav class="setlist" aria-label="Settings sections">') && !page.includes('class="setnav"'), 'a list, and no strip of tabs');
  assert.ok(page.includes('.setlist{display:flex;flex-direction:column}'), 'top to bottom');
  assert.ok(page.includes('.setwrap.open .setlist,.setwrap:not(.open) .setpane{display:none}'), 'narrow: the list or the section, never both');
  assert.ok(page.includes('onclick="setBack()"') && page.includes('function setBack(){const f=history.state&&history.state.from;'), 'the arrow and the back gesture both return to the list');
});


test('Chat keeps the conversations in a column of its own, the sidebar stays itself, and the sidebar can be collapsed from its top', () => {
  assert.ok(page.includes('<nav class="clist" aria-label="Conversations">') && !page.includes('class="navscroll nested"><div class="corg">'), 'the list is beside the thread, not in the sidebar');
  assert.ok(page.includes('body:not(.sidehide) .cwrap:not(.listing) .clist,body:not(.sidehide) .cwrap.listing>:not(.clist){display:none}'), 'narrow: the list or the thread, never both');
  assert.ok(page.includes('html body #side .sw .sidehidebtn{display:inline-flex;'), 'the button that hides the sidebar shows on a computer');
  assert.ok(page.includes('html body #side .sw .sidehidebtn{display:none}'), 'and not on a phone, where it does nothing');
  assert.ok(page.includes('<span class="copts">') && page.includes('.copts{display:none}'), 'on a phone the chat switches are one menu');
});

test('Connections keeps the forms for other services under Advanced, out of the way of most people', () => {
  const from = page.indexOf('function vConnections(){'), i = page.indexOf('>Advanced</summary>', from), j = page.indexOf('</details>', i);
  assert.ok(i > 0 && !page.includes('Log in somewhere new'), 'one fold, called Advanced');
  assert.ok(page.slice(i, j).includes("serviceById('custom')") && page.slice(i, j).includes('Another OpenCode server'), 'both forms are inside it');
});

test('an account on another service is called a login; "account" is left for Foldbase\'s own', () => {
  const people = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8');
  assert.ok(page.includes("'users-three','Logins');"), 'the sidebar says Logins');
  for (const said of ['ADD A LOGIN', 'YOUR LOGINS', 'Calendar login (CalDAV)']) assert.ok(people.includes(said), said);
  assert.ok(!people.includes('ADD AN ACCOUNT') && !people.includes('No account connected yet.'));
});

test('Logins is a page where you sign in on the service itself; the password-and-helper way is folded under Advanced', () => {
  const people = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8');
  assert.ok(page.includes("U.sel==='logins'?vLogins():"), 'drawn in the page, not in a sheet');
  assert.ok(!people.includes("bottomSheet('Logins'") && !people.includes("bottomSheet('Connect '"), 'no pop-up for it');
  assert.ok(people.includes('render(); openPageInBrowser(url);'), 'a tap opens the service\'s own page');
  assert.ok(people.includes('Advanced: keep a copy of your mail in this space'), 'the older way is still there');
});

test('projects: a space\'s things gathered, with folders inside; anything can be moved, cloned or entangled between them', () => {
  assert.ok(page.includes('function vProject()') && page.includes("U.sel==='project'?vProject():"), 'a project has its own page');
  assert.ok(page.includes("SEC_DEFAULT=['projects','drive'"), 'and they lead the sidebar');
  assert.ok(page.includes('body=projectStamp(op,body);') && page.includes('body.projectId===undefined'), 'what is made while in one belongs to it');
  assert.ok(page.includes("['move','Move',") && page.includes("['clone','Clone','A separate copy.") && page.includes("['entangle','Entangle','The same thing in both."), 'the three ways across, each said plainly');
  assert.ok(page.includes("const setEnt=(key,pid,on)=>act('in=',{ref:key,sec:'ent:'+pid,folder:on?pid:''});"), 'an entanglement is the same thing listed twice, not a copy');
  assert.ok(page.includes('async function carryPlace(from,to)'), 'a saved file keeps where it was');
});

test('Devices says little and folds the rest; storage has its own page: how much, what it is, where it is kept, and what each device can do', () => {
  assert.ok(page.includes("return top+(h?'<details class=\"lgadv\"><summary class=\"note\">Advanced</summary>'+h+'</details>':'');"), 'rules, recovery and connection detail wait under Advanced');
  assert.ok(page.includes('function vStorage()') && page.includes("U.sel==='storage'?vStorage():"), 'a page of its own');
  for (const head of ['WHAT IT IS', 'WHERE IT IS KEPT', 'WHAT EACH DEVICE LENDS']) assert.ok(page.includes(head), head);
});

// what Home opens as before anyone has chosen: run the page's own functions with a stand-in for the device's storage and for the window's width
import vm from 'node:vm';
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, from + ' is in the page'); return page.slice(a, b + to.length); };
const layoutCode = between('const HOME_LAYOUTS=', "return HOME_LAYOUTS.some(l=>l[0]===v)?v:'list';}");
const widgetCode = between('const WDEF=()=>', 'return out;}');
const device = ({ phone = false, kept = {} } = {}) => {
  const store = { ...kept };
  const sandbox = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, matchMedia: (q) => ({ matches: phone && q === '(max-width:800px)' }), WKEY: 'eodb-home-widgets' };
  vm.runInNewContext(layoutCode + ';' + widgetCode + ';this.homeLayout=homeLayout;this.widgetsRead=widgetsRead;', sandbox);
  return sandbox;
};

test('before anyone has chosen, a window wider than a phone opens Home on its widgets and a phone on the list; a choice, once made, always wins', () => {
  assert.equal(device().homeLayout(), 'widgets', 'a computer or a tablet');
  assert.equal(device({ phone: true }).homeLayout(), 'list', 'a phone');
  for (const chosen of ['list', 'icons', 'widgets']) {
    assert.equal(device({ kept: { 'eodb-home-layout': chosen } }).homeLayout(), chosen, chosen + ' chosen, on a computer');
    assert.equal(device({ phone: true, kept: { 'eodb-home-layout': chosen } }).homeLayout(), chosen, chosen + ' chosen, on a phone');
  }
  assert.equal(device({ kept: { 'eodb-home-icons': '1' } }).homeLayout(), 'icons', 'the old icons switch is still a choice');
  assert.equal(device({ phone: true, kept: { 'eodb-home-widgets-on': '1' } }).homeLayout(), 'widgets', 'so is the old widgets switch');
  assert.equal(device({ kept: { 'eodb-home-layout': 'nonsense' } }).homeLayout(), 'list', 'a value nobody wrote falls to the list, not to a guess');
});

test('the widgets a person who has arranged none sees: Recent, Suggested, Calendar and This space; nothing that asks for a town stays on, and an arrangement made earlier is kept as it was', () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));   // what the page's own functions return was made in another realm, which deepEqual tells apart
  const shown = (d) => plain(d.widgetsRead().filter((w) => !w.hidden).map((w) => w.id));
  assert.deepEqual(shown(device()), ['recent', 'suggested', 'calendar', 'space']);
  const all = plain(device().widgetsRead().map((w) => w.id));
  assert.deepEqual(all, ['recent', 'suggested', 'todo', 'calendar', 'weather', 'space'], 'all six exist, in their order, the others one add away');
  const hiddenAll = JSON.stringify(all.map((id) => ({ id, span: 2, hidden: true })));
  assert.deepEqual(shown(device({ kept: { 'eodb-home-widgets': hiddenAll } })), [], 'one who hid every widget still has none');
  const onlyTodo = JSON.stringify([{ id: 'todo', span: 1, hidden: false }]);
  const mine = plain(device({ kept: { 'eodb-home-widgets': onlyTodo } }).widgetsRead());
  assert.deepEqual(mine[0], { id: 'todo', span: 1, hidden: false }, 'what was stored comes first and as it was');
  assert.ok(mine.some((w) => w.id === 'weather' && w.hidden), 'weather never comes on by itself');
});
