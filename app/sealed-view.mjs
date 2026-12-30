// sealed-view.mjs: the open app with the person's data shown as ciphertext. What is drawn is this Foldbase's own stored bytes, read without its key.
// The page's text is not changed: it is made clear (styles/11-overlays.css) and the bytes are painted where it stands, so nothing can be saved scrambled and every button still works.
// The app's own words stay: a text found whole in the app's own files, and not in the data. Whatever is not known to be the app's is taken for data.
// It is a way of looking, not a lock: the key is still in memory.
const ENOUGH = 192 * 1024;   // typed gap: how many stored bytes are kept to paint with
const b64 = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };

/** the first bytes held in these stores, as text; '' when nothing is stored */
export async function storedBytes(backends, enough = ENOUGH) {
  let out = '', left = enough;
  for (const b of backends) for (const stream of await b.streams()) for (const { record } of await b.chunks(stream)) for (const part of [record.iv, record.ct]) {
    if (left <= 0) return out;
    const take = new Uint8Array(part).subarray(0, left - left % 3 || left), whole = take.subarray(0, take.length - take.length % 3);   // in threes, so the pieces join with no padding between
    out += b64(whole); left -= take.length;
  }
  return out;
}

/** which stretch of the bytes stands for this text: always the same one */
export function sliceFor(pool, text, from, n) {
  let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let at = ((h >>> 0) + from) % pool.length, out = ''; while (out.length < n) { out += pool.slice(at, at + n - out.length); at = 0; } return out;
}

const flat = (t) => t.replace(/\s+/g, ' ').trim();   // regex-ok: white space
/** every text written in the app's own files, whole: what stands between two quotes or two tags */
export function appWords(sources) {
  const out = new Set(), box = { amp: '&', nbsp: ' ', middot: '\u00b7', hellip: '\u2026', rarr: '\u2192', times: '\u00d7' };
  for (const src of sources) for (const part of src.replace(/\\'/g, '\u0001').split(/['"`<>]/)) {   // regex-ok: source code, not language
    if (part.length > 400) continue;
    const t = flat(part.replace(/\u0001/g, "'").replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\\/g, '\\').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(\w+);/g, (m, n) => box[n] || m));   // regex-ok: escapes
    if (t) out.add(t);
  }
  return out;
}
/** every text in the data, but for the names the app gives its own kinds and ids */
export function dataWords(x, out = new Set()) {
  if (typeof x === 'string') { if (!/^[a-z0-9:_.-]*$/.test(x)) out.add(flat(x)); }   // regex-ok: identifiers
  else if (x && typeof x === 'object') for (const v of Object.values(x)) dataWords(v, out);
  return out;
}
let read = null;
/** the app's own files, as they were given to this page */
const ownFiles = () => (read ||= (async () => {
  const get = async (u) => { try { const a = await fetch(u); return a.ok ? await a.text() : ''; } catch (e) { return ''; } }, page = await get('./');
  const names = [...new Set([...page.matchAll(/['"](\.\/[\w-]+(?:\/[\w-]+)*\.m?js)['"]/g)].map((m) => m[1]))].filter((n) => !n.startsWith('./vendor/'));   // regex-ok: paths
  return appWords([page, ...await Promise.all(names.map(get))]);
})());

const MEDIA = 'img,video,canvas:not(#sealedpaint),iframe,embed,object', FIELDS = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]):not([type=color]),textarea,select';
const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
let on = null;
export const sealedOn = () => !!on;

/** show it or, when it is showing, stop. The colours turn over at once, before anything is read, so the press is seen to have worked. backends(): the stores to read. data: what the person has, and `stamp` of it, which changes when it does. Resolves to whether it is showing. */
export async function toggleSealed(backends, data, stamp) {
  if (on) { on(); return false; }
  const root = document.documentElement, bar = document.createElement('div'); let gone = false;
  bar.id = 'sealedbar'; bar.setAttribute('role', 'status'); bar.innerHTML = '<span>Reading what is stored\u2026</span><button class="b">Decrypt</button>'; bar.querySelector('button').onclick = () => toggleSealed();
  const flip = () => { gone = true; on = null; bar.remove(); root.classList.remove('xray'); }; on = flip;
  root.classList.add('xray'); document.body.append(bar);
  let pool, app; try { [pool, app] = await Promise.all([backends().then(storedBytes), ownFiles()]); } catch (e) { if (!gone) flip(); throw e; }
  if (gone) return false;
  if (!pool) { bar.querySelector('span').textContent = 'Nothing is stored yet.'; return true; }
  const paint = document.createElement('canvas'), g = paint.getContext('2d');
  paint.id = 'sealedpaint'; paint.setAttribute('aria-hidden', 'true');
  bar.querySelector('span').textContent = 'This is what anyone sees outside this app, your storage provider included.';
  root.classList.add('sealedview'); document.body.append(paint);

  let theirs = dataWords(data()), at = stamp();
  const ours = (text) => { const t = flat(text); return !t || (app.has(t) && !theirs.has(t)); };
  const mark = (el, yes) => { if (el.hasAttribute('data-plain') !== yes) el.toggleAttribute('data-plain', yes); };
  let title = document.title, dirty = true, frame = 0; const tips = new Map();
  const draw = () => {
    dirty = false; const W = innerWidth, H = innerHeight, r = devicePixelRatio || 1;
    if (stamp() !== at) { at = stamp(); theirs = dataWords(data()); }
    if (document.title !== 'Foldbase') { title = document.title; document.title = 'Foldbase'; }
    if (paint.width !== Math.round(W * r) || paint.height !== Math.round(H * r)) { paint.width = Math.round(W * r); paint.height = Math.round(H * r); }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = 'middle';
    const clips = new Map(), styles = new Map(), styleOf = (el) => { let s = styles.get(el); if (!s) styles.set(el, s = getComputedStyle(el)); return s; };
    const clipOf = (el) => {   // the part of the window in which this element's contents can show
      if (!el || el === document.body || el === root) return { left: 0, top: 0, right: W, bottom: H };
      let c = clips.get(el); if (c) return c; const s = styleOf(el);
      c = s.position === 'fixed' ? { left: 0, top: 0, right: W, bottom: H } : clipOf(el.parentElement);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') c = cut(c, el.getBoundingClientRect()); clips.set(el, c); return c;
    };
    const uncovered = (el, b) => [b.top + 2, b.bottom - 2].every((y) => { const hit = document.elementFromPoint(Math.min(b.left + 2, (b.left + b.right) / 2), y); return !!hit && (hit === el || hit.contains(el) || el.contains(hit)); });
    const line = (el, box, text, from) => {
      const b = cut(box, clipOf(el)); if (b.right - b.left < 2 || b.bottom - b.top < 4 || !uncovered(el, b)) return 0;
      const s = styleOf(el); g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; g.fillStyle = s.color;
      const n = Math.ceil((box.right - box.left) / (parseFloat(s.fontSize) * 0.4)) + 1;
      g.save(); g.beginPath(); g.rect(b.left, b.top, b.right - b.left, b.bottom - b.top); g.clip();
      let said = sliceFor(pool, text, from, n); while (said.length > 1 && g.measureText(said).width > box.right - box.left + 1) said = said.slice(0, -1);   // whole letters
      g.fillText(said, box.left, (box.top + box.bottom) / 2); g.restore(); return said.length;
    };
    const shows = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange(), known = new Map();
    // an element's own text is the app's only if all of it is, and none of it can be typed in
    const plain = (el) => { let y = known.get(el); if (y === undefined) { y = !el.isContentEditable && !el.closest('svg') && [...el.childNodes].every((n) => n.nodeType !== 3 || ours(n.data)); known.set(el, y); mark(el, y); } return y; };
    for (let t; (t = walk.nextNode());) {
      const el = t.parentElement; if (!t.data.trim() || !el || el.closest('script,style,option,textarea,#sealedbar') || plain(el)) continue;
      range.selectNodeContents(t); const all = range.getBoundingClientRect(); if (!all.width || all.bottom < 0 || all.top > H || all.right < 0 || all.left > W || !shows(el)) continue;
      let from = 0; for (const box of range.getClientRects()) from += line(el, box, t.data, from);
    }
    for (const el of document.querySelectorAll(FIELDS)) {
      const list = el.tagName === 'SELECT', own = list ? [...el.options].every((o) => ours(o.text)) : !el.value && ours(el.placeholder || ''); mark(el, own);
      const text = list ? el.selectedOptions[0]?.text : el.value || el.placeholder; if (own || !text || !shows(el)) continue;
      const b = el.getBoundingClientRect(), s = styleOf(el), px = parseFloat, high = px(s.lineHeight) || px(s.fontSize) * 1.4, left = b.left + px(s.paddingLeft) + px(s.borderLeftWidth), right = b.right - px(s.paddingRight);
      if (el.tagName !== 'TEXTAREA') { g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; line(el, { left, right: Math.min(right, left + g.measureText(text).width), top: b.top, bottom: b.bottom }, text, 0); continue; }
      const c = cut(b, { left: 0, top: 0, right: W, bottom: H }); let from = 0, y = b.top + px(s.paddingTop) - el.scrollTop;
      for (const part of text.split('\n')) { g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; let w = g.measureText(part).width; do { if (y >= c.top && y + high <= c.bottom) from += line(el, { left, right: Math.min(right, left + w), top: y, bottom: y + high }, text, from); y += high; w -= right - left; } while (w > 0 && y < c.bottom); }
    }
    for (const el of document.querySelectorAll(MEDIA)) {
      if (el.tagName === 'IMG') { const own = /^\.?\/?[\w./-]+\.(png|svg)$/.test(el.getAttribute('src') || ''); mark(el, own); if (own) continue; }   // regex-ok: the app's own pictures, by path
      const box = el.getBoundingClientRect(), b = cut(box, clipOf(el.parentElement)); if (b.right - b.left < 8 || b.bottom - b.top < 8 || !shows(el.parentElement) || !uncovered(el, b)) continue;
      const s = styleOf(el.parentElement), key = el.currentSrc || el.src || el.id || el.tagName, n = Math.ceil((box.right - box.left) / 5) + 1; let from = 0;
      g.save(); g.beginPath(); g.rect(b.left, b.top, b.right - b.left, b.bottom - b.top); g.clip(); g.font = `10px ${s.getPropertyValue('--mono') || 'monospace'}`; g.fillStyle = s.color;
      for (let y = box.top + 7; y < b.bottom + 7; y += 13) { if (y > b.top - 7) g.fillText(sliceFor(pool, key, from, n), box.left, y); from += n; } g.restore();
    }
  };
  const again = () => { dirty = true; }, tick = () => { if (dirty) draw(); frame = requestAnimationFrame(tick); };
  // a tooltip is drawn by the browser, over everything: held back until this ends
  const noTip = (e) => { for (let x = e.target; x && x.getAttribute; x = x.parentElement) if (x.getAttribute('title') && !ours(x.getAttribute('title'))) { tips.set(x, x.getAttribute('title')); x.removeAttribute('title'); } };
  const seen = new MutationObserver((l) => {
    for (const m of l) {
      if (m.target === paint || m.attributeName === 'data-plain') continue; again();
      if (m.type !== 'attributes') (m.target.nodeType === 3 ? m.target.parentElement : m.target)?.removeAttribute('data-plain');   // new text is clear until it has been looked at
    }
  });
  seen.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  const slow = setInterval(again, 250);   // what moves with no event: an animation, a picture that arrives
  document.addEventListener('scroll', again, { capture: true, passive: true }); document.addEventListener('input', again, true); document.addEventListener('pointerover', noTip, true); addEventListener('resize', again);
  on = () => {
    on = null; cancelAnimationFrame(frame); clearInterval(slow); seen.disconnect();
    document.removeEventListener('scroll', again, { capture: true }); document.removeEventListener('input', again, true); document.removeEventListener('pointerover', noTip, true); removeEventListener('resize', again);
    for (const [x, t] of tips) if (!x.hasAttribute('title')) x.setAttribute('title', t);
    for (const x of document.querySelectorAll('[data-plain]')) x.removeAttribute('data-plain');
    paint.remove(); root.classList.remove('sealedview'); flip(); document.title = title;
  };
  tick(); return true;
}
