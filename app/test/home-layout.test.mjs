// the layout of Home and the sidebar: one left edge and one right edge, one toolbar (what to show on the left, how to show it on the right), the folder path only inside a folder, an empty state as wide as everything else, and the three places pinned
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const home = page.slice(page.indexOf('function vHome(){'), page.indexOf('const homeShown=()=>HS;'));

test('Home is a dashboard, not a table: chips filter, the desktop header keeps the path and New folder, and no list view is offered', () => {
  assert.ok(home.includes('<div class="chips" style="margin-top:10px">') && home.includes("newFolder(\\'home\\')"), 'filters above, New folder with the desktop');
  assert.ok(!home.includes("viewToggle('home')") && !home.includes("viewMode('home')"), 'Home draws icons and cards only: the table is for the data sections');
  assert.ok(home.indexOf('class="dbar dtools"') < home.indexOf("class=\"itools\""), 'the controls are inside it'); assert.ok(!home.includes("'<b>Home</b>'"), 'at the top there is no second "Home"');
  assert.ok(home.includes("(cur?'<nav class=\"dtrail\" aria-label=\"Folders\">'+crumb('','Everything')"), 'the path is drawn only when there is a folder');
  for (const rule of ['.dtrail{margin:0 0 4px -6px', '.dtools{justify-content:space-between', '.dtools .chips{flex:1;min-width:0']) assert.ok(page.includes(rule), rule);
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
  assert.ok(page.includes('<b>Everything</b>') && page.includes('newFolder(\\\'home\\\')'), 'the items header owns the path and New folder');
  assert.ok(page.includes('card wid wid-') && page.includes('wash[x.id]') && page.includes('data-wid=') && page.includes("esc(WTITLES[x.id])"), 'both are widget cards, not bare lists under the toolbar');
});

test('one item dropped on another makes a folder, the way a phone home screen does', () => {
  assert.ok(page.includes("const it=e.closest&&e.closest('.dk[data-k=item]');if(it&&it!==self)return{el:it,item:it.dataset.ref.slice(5)};"), 'an item is a drop target for another item');
  assert.ok(page.includes("if(o&&o.item!==undefined){") && page.includes("await appendQ('folder+',{id:fid,sec:'home',name,parent})"), 'a folder is made to hold both');
  assert.ok(page.includes("const e1=await act('in=',{ref,sec:'home',folder:fid});") && page.includes("const e2=await act('in=',{ref:other,sec:'home',folder:fid});"), 'both go inside');
  assert.ok(page.includes("goFolder('home',fid);") && page.includes("'Undo',async()=>{await act('retract',{of:e2.id});"), 'it opens the new folder, and one Undo puts it all back');
});

test('the widgets are a person\'s to arrange: moved, widened, hidden and put back, kept on this device', () => {
  assert.ok(page.includes("const WTITLES={recent:'Recent',suggested:'Suggested',quick:'Quick add',space:'This space'}") && page.includes("WKEY='eodb-home-widgets'"), 'a named arrangement, kept per device');
  for (const fn of ['widgetMove', 'widgetSpan', 'widgetHide', 'widgetShow', 'widgetEdit']) assert.ok(page.includes('function ' + fn + '('), fn + ' exists');
  assert.ok(page.includes("onclick=\"widgetEdit()\">'+(WEDIT?'Done':'Edit widgets')"), 'an Edit widgets switch');
  assert.ok(page.includes('Hidden: ') && page.includes("onclick=\"widgetShow("), 'what is hidden can be put back');
  assert.ok(page.includes('data-wid="') && page.includes('document.elementFromPoint(ev.clientX,ev.clientY)'), 'a widget is dragged by its header, by pointer, so a phone works');
});

test('a pop-up menu opens downward and right-aligned on a phone too: upward from a top toolbar leaves the window, left-aligned from a right-end button leaves its side', () => {
  assert.ok(page.includes('.expmenu{position:absolute;right:0;top:calc(100% + 4px);'), 'downward, right-aligned');
  assert.ok(!page.includes('bottom:calc(100% + 4px)'), 'no upward flip left behind');
  assert.ok(page.includes('@media (max-width:800px){.expmenu button{min-height:44px}}'), 'fingers still get their target');
});

test('the menu foot hides behind a More affordance on a phone: five utility rows are one row until asked for', () => {
  assert.ok(page.includes("h+='<div class=\"side-foot\">'+footMore()+"), 'the affordance leads the foot');
  assert.ok(page.includes('function toggleFoot()') && page.includes("classList.toggle('showfoot'"), 'one tap shows them');
  assert.ok(page.includes('.footmore{display:none}'), 'a computer keeps the foot as it was');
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
