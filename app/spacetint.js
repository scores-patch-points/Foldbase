// spacetint.js: which space you are in, said by colour, the way a browser with spaces tints its sidebar for each one. Every space gets a tint of its own, chosen from its name so that nobody has to choose, and the
// person can change it: a colour from the row, or any colour on the slider, and how strong it is. It shows in the sidebar, a thin line along the top of the window, the phone's bottom bar and the colour of
// the browser's own bar, and as a dot beside the space in every list of spaces. It is meant to be seen in the corner of the eye: "Subtle" is the default.
//
// WHERE IT IS KEPT. On this device only, by the space's own name: it is a way of looking, like the choice between objects and a table, not something to share with the others in a space (a shared space
// must not have its colour changed by whoever last touched it). Because the automatic colour comes from the name alone, every device of yours shows the same one until you change it on one.
//
// The choosing (name to colour, a saved choice to a look, the mix for the browser's bar) is plain functions of what they are given and is tested without a page; the glue below reads the page's own names when called.
'use strict';

const ST_KEY = 'eodb-space-look';
/** THE ORIGINAL LOOK is no tint at all: the plain near-black page (#17171a, white in the light theme) Foldbase had before spaces could be coloured, with purple only in the logo. It is the colour of the space you start with
 *  (the first this device knows) and of any space where it was chosen. The colours below are for telling other spaces apart, and are chosen from the name when nobody chose: one from each family of colour, at least 45 degrees from each other and
 *  from the brand's purple (#a78bfa, hue 255, first in the row), so that two spaces are told apart at a glance and the colours sit well on a light page and a dark one. */
const ST_HUES = [255, 335, 30, 135, 180];   // typed gap: a hand-picked palette (the owner asked for the original purple and contrasts to it, 11 Dec 2026)
const ST_HUE_NAMES = ['Purple', 'Rose', 'Orange', 'Green', 'Teal'];
/** how much of the tint is mixed into the page, as a share of it */
const ST_STRENGTH = { subtle: 0.07, medium: 0.14, bold: 0.24 };   // typed gap: hand-set strengths, to be looked at on real screens
const ST_STRENGTH_NAMES = { subtle: 'Subtle', medium: 'Medium', bold: 'Bold' };

/** FNV-1a over the name's characters: the same name gives the same number on every device, with nothing to agree on */
function stHash(name) { let h = 0x811c9dc5; for (const c of String(name)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
/** the colour a space gets when nobody chose: the original look (no tint, null) for the space you start with (`first`, the first on this device), and for any other one of the colours, by its name, so no two names have to agree on anything */
const stAuto = (space, first = '') => (space === first ? null : ST_HUES[stHash(space) % ST_HUES.length]);   // null: the original look
/** a saved choice, read strictly: a hue is a whole number of degrees, a strength is one of the three */
function stClean(x) {
  const out = {};
  if (x && x.h === 'none') out.h = 'none';   // the original look, chosen
  else if (x && Number.isFinite(x.h) && x.h >= 0 && x.h < 360) out.h = Math.round(x.h);
  if (x && typeof x.s === 'string' && Object.prototype.hasOwnProperty.call(ST_STRENGTH, x.s)) out.s = x.s;
  return out;
}
/** what a space looks like: { hue, strength (name), amount (0..1), auto: whether the colour is the automatic one } */
function stLook(space, saved, first = '') {
  const mine = stClean(saved && saved[space]), strength = mine.s || 'subtle';
  const hue = mine.h === 'none' ? null : mine.h !== undefined ? mine.h : stAuto(space, first);
  return { hue, none: hue === null, strength, amount: hue === null ? 0 : ST_STRENGTH[strength], auto: mine.h === undefined };
}
const stHsl = (h, s, l) => { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)); };
/** the browser's own bar: the page's background with the tint mixed in at the same strength the page shows it, as #rrggbb */
function stBarColour(hue, amount, dark) {
  const base = dark ? [0x17, 0x17, 0x1a] : [0xff, 0xff, 0xff], t = stHsl(hue, 68, 52);
  return '#' + base.map((v, i) => Math.round(v * (1 - amount) + t[i] * amount).toString(16).padStart(2, '0')).join('');
}

/* ---- kept on this device ---- */
let ST_MEM = {};   // when this browser will not keep a setting, the choice lasts as long as the page
function stRead() { try { const v = JSON.parse(localStorage.getItem(ST_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return ST_MEM; } }
function stWrite(v) { ST_MEM = v; try { localStorage.setItem(ST_KEY, JSON.stringify(v)); } catch (e) { /* kept for this page only */ } }
/** the space this device starts with: the first it knows (the page's own order), else the app's default name */
const stFirst = () => { try { return (typeof listSpaces === 'function' && listSpaces()[0]) || 'Work'; } catch (e) { return 'Work'; } };
const spaceLook = (space) => stLook(space, stRead(), stFirst());
/** a change to one space's look: { h } and / or { s }; null for h or s puts that part back to automatic */
function setSpaceLook(space, patch) {
  const all = Object.assign({}, stRead()), mine = stClean(all[space]);
  if ('h' in patch) { if (patch.h === null) delete mine.h; else Object.assign(mine, stClean({ h: patch.h })); }
  if ('s' in patch) { if (patch.s === null) delete mine.s; else Object.assign(mine, stClean({ s: patch.s })); }
  if (Object.keys(mine).length) all[space] = mine; else delete all[space];
  stWrite(all); applySpaceTint(); return spaceLook(space);
}

/* ---- the page ---- */
/** put the current space's tint on the page: two numbers the style sheet reads, and the colour of the browser's own bar */
function applySpaceTint() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const space = currentSpace(), L = spaceLook(space), root = document.documentElement;
  root.style.setProperty('--th', String(L.none ? 255 : L.hue)); root.style.setProperty('--ts', String(L.amount));
  if (L.none) root.setAttribute('data-tint', 'none'); else if (root.removeAttribute) root.removeAttribute('data-tint');   // the style sheet leaves the page exactly as it was when there is no tint
  const meta = document.querySelector('meta[name="theme-color"]') || Object.assign(document.head.appendChild(document.createElement('meta')), { name: 'theme-color' });
  meta.setAttribute('content', stBarColour(L.none ? 255 : L.hue, L.amount * 1.6, root.getAttribute('data-theme') !== 'light'));
}
/** a small dot in a space's own colour, for lists of spaces */
const spaceDot = (space) => { const L = spaceLook(space); return L.none ? '<i class="sdot none" aria-hidden="true"></i>' : '<i class="sdot" aria-hidden="true" style="--th:' + L.hue + '"></i>'; };

/** the sheet where the look of a space is changed */
/** the colour of a space in words: the palette's name, "Custom" for any other hue, and whether it is the automatic one */
function spaceLookName(space) { const L = spaceLook(space), i = ST_HUES.indexOf(L.hue); return L.none ? 'Original' : (i >= 0 ? ST_HUE_NAMES[i] : 'Custom') + (L.auto ? ' (automatic)' : ''); }
/** the Settings > Appearance card: this space's colour, and the way to change it (the same sheet as the space's own menu) */
function spaceLookCard() {
  const space = currentSpace();
  return '<div class="gt">THIS SPACE\u2019S COLOUR</div><div class="card"><div class="mrow">' + spaceDot(space) + '<span><b>' + esc(spaceLookName(space)) + '</b><div class="note">Original is the plain look. A colour tints the sidebar and the top line so you can tell spaces apart. It is kept on this device only.</div></span><button class="b" onclick="spaceLookSheet(currentSpace())">Change</button></div></div>';
}
function spaceLookSheet(space) {
  space = space || currentSpace();   // a space joined from a link is named by whoever made the link: its name is read from the button, never written into its handler
  const L = spaceLook(space), orig = '<button type="button" class="swatch none' + (L.none ? ' on' : '') + '" title="Original" aria-label="Original" aria-pressed="' + L.none + '" data-space="' + esc(space) + '" onclick="setSpaceLook(this.dataset.space,{h:\'none\'});spaceLookSheet(this.dataset.space)"></button>', sw = orig + ST_HUES.map((h, i) => '<button type="button" class="swatch' + (!L.auto && L.hue === h ? ' on' : '') + '" style="--th:' + h + '" aria-label="' + ST_HUE_NAMES[i] + '" aria-pressed="' + (!L.auto && L.hue === h) + '" data-space="' + esc(space) + '" onclick="setSpaceLook(this.dataset.space,{h:' + h + '});spaceLookSheet(this.dataset.space)"></button>').join('');
  const st = Object.keys(ST_STRENGTH).map((k) => '<button type="button" class="chipb' + (L.strength === k ? ' on' : '') + '" aria-pressed="' + (L.strength === k) + '" data-space="' + esc(space) + '" onclick="setSpaceLook(this.dataset.space,{s:\'' + k + '\'});spaceLookSheet(this.dataset.space)">' + ST_STRENGTH_NAMES[k] + '</button>').join('');
  bottomSheet('Look of ' + spaceLabel(space),
    '<div class="gt">COLOR</div><div class="swatches">' + sw + '</div>'
    + '<label class="hue"><span class="note">Any color</span><input type="range" min="0" max="359" step="1" value="' + (L.none ? 255 : L.hue) + '" aria-label="Hue" data-space="' + esc(space) + '" oninput="setSpaceLook(this.dataset.space,{h:+this.value})" style="--th:' + (L.none ? 255 : L.hue) + '"></label>'
    + (L.none ? '' : '<div class="gt">STRENGTH</div><div class="chips">' + st + '</div>')
    + (L.auto ? (L.none ? '<p class="note">This is the original look. Choose a color to tell this Foldbase apart from the others.</p>' : '<p class="note">This color was chosen from the name of this Foldbase. Choose another to change it.</p>') : '<button type="button" class="b wide" data-space="' + esc(space) + '" onclick="setSpaceLook(this.dataset.space,{h:null});spaceLookSheet(this.dataset.space)">Use the automatic color</button>')
    + '<p class="note">Kept on this device only. Others in this Foldbase, and your other devices, are not changed.</p>');
}
