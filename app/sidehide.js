// sidehide.js: hide the left panel and have the whole window for what is open (a page of the Browser, a document, a table). On a computer only: a phone already puts its menu behind a button.
//
// It is hidden with the « button at the top of the panel or Ctrl+\ (Cmd+\ on a Mac), and brought back with the button that stays at the top left, the same keys, or by moving the pointer to the left edge, which
// slides the panel over the page for as long as the pointer is on it (the way a browser's sidebar peeks) without moving anything. The choice is kept on this device. While the panel is hidden the Browser
// can still be opened from the button beside the one that brings the panel back, and the search bar stays (a pill that opens the same search, which also takes a web address or a search of the web).
//
// The choice (hidden or not, what a key does, when a peek ends) is plain functions and is tested without a page; the glue reads the page's own names when called.
'use strict';

const SIDE_KEY = 'eodb-side';
const SIDE_PEEK_MS = 280;   // typed gap: a hand-set pause before a peeking panel slides away, so a pointer that strays off it for a moment does not lose it
let SIDE_MEM = false;       // when this browser will not keep a setting, the choice lasts as long as the page

const sideStored = () => { try { return localStorage.getItem(SIDE_KEY) === 'hidden'; } catch (e) { return SIDE_MEM; } };
/** whether the key pressed is the one that shows and hides the panel: Ctrl+\ or Cmd+\, with nothing else held */
const sideKey = (e) => !!e && e.key === '\\' && !!(e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
/** the panel is hidden only where it can be: on a phone the menu button does this and the panel is never left out of the page */
const sideHides = (stored, wide) => !!stored && !!wide;

function setSideHidden(hide) {
  SIDE_MEM = !!hide;
  try { if (hide) localStorage.setItem(SIDE_KEY, 'hidden'); else localStorage.removeItem(SIDE_KEY); } catch (e) { /* kept for this page only */ }
  applySide();
}
const toggleSide = () => setSideHidden(!sideStored());
const sideWide = () => typeof matchMedia === 'function' && matchMedia('(min-width:801px) and (min-height:501px),(min-width:801px) and (pointer:fine),(min-width:801px) and (pointer:none)').matches;

let SIDE_TIMER = null;
const sidePeek = (on) => { clearTimeout(SIDE_TIMER); SIDE_TIMER = null; document.body.classList.toggle('sidepeek', !!on); };
const sidePeekSoon = () => { clearTimeout(SIDE_TIMER); SIDE_TIMER = setTimeout(() => sidePeek(false), SIDE_PEEK_MS); };

/** put the page as the choice says: the class on the body, and the two small things that are there only while the panel is hidden */
function applySide() {
  if (typeof document === 'undefined' || !document.body || typeof ic !== 'function') return;   // a resize can come before the page's own script has run; render calls it once it has
  const hide = sideHides(sideStored(), sideWide()); document.body.classList.toggle('sidehide', hide);
  if (!hide) sidePeek(false);
  let bar = document.getElementById('sidebtns');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'sidebtns';
    bar.innerHTML = '<button type="button" id="sidebtn" aria-label="Show the sidebar" title="Show the sidebar (Ctrl+\\)" onclick="setSideHidden(false)">' + ic('list') + '</button>'
      + '<button type="button" id="sidesearch" aria-label="Search or enter an address" title="Search or enter an address" onclick="openJump()">' + ic('magnifying-glass') + '<span>Search or enter address</span></button>'
      + '<button type="button" id="sidebz" aria-label="Open the Browser" title="Open the Browser" onclick="openBrowser()">' + ic('globe') + '</button>';
    document.body.appendChild(bar);
    const edge = document.createElement('div'); edge.id = 'sideedge'; edge.setAttribute('aria-hidden', 'true'); edge.addEventListener('mouseenter', () => sidePeek(true)); document.body.appendChild(edge);
  }
  const bz = document.getElementById('sidebz'); if (bz) bz.hidden = !(typeof shows === 'function' && shows('browser'));   // only where the Browser is on
  if (typeof browserPlace === 'function') browserPlace();   // the Browser takes the room the panel leaves, or gives it back
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', (e) => { if (!sideKey(e)) return; e.preventDefault(); toggleSide(); });
  // a peeking panel stays while the pointer is on it and goes shortly after the pointer leaves, or as soon as something in it is chosen
  document.addEventListener('mouseover', (e) => {
    if (!document.body.classList.contains('sidepeek')) return;
    if (e.target.closest && e.target.closest('aside#side')) { clearTimeout(SIDE_TIMER); SIDE_TIMER = null; } else if (e.target.id !== 'sideedge') sidePeekSoon();
  });
  document.addEventListener('click', (e) => { if (document.body.classList.contains('sidepeek') && e.target.closest && e.target.closest('aside#side .it, aside#side .link, aside#side .mi')) sidePeekSoon(); }, true);
  addEventListener('resize', applySide);
}
