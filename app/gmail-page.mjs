// gmail-page.mjs: a message's own HTML made ready to be shown as the page it is. Mail is markup from anyone, so it is kept in three ways at once:
//   the frame it is shown in is sandboxed: no script runs, no form is sent, and it is a page of nobody's (gmail-ui.js gmailMount);
//   its own policy lets nothing load but the pictures it carries, and pictures from the web only when the person asks, since a sender sees that a picture was fetched;
//   and what could act or lead away is taken out here, by the browser's own parser and never by a pattern.
const GONE = 'script,base,link,meta[http-equiv],iframe,frame,frameset,object,embed,applet,portal,audio,video,source,template';
const LEADS = ['http:', 'https:', 'mailto:', 'tel:'];
const PLAIN = 'body{margin:16px;font:15px/1.55 system-ui,sans-serif;color:#1b1b1f;background:#fff;overflow-wrap:break-word}img{max-width:100%}pre{white-space:pre-wrap}';
const overWeb = (v) => { const s = String(v || '').trim().toLowerCase(); return s.startsWith('http:') || s.startsWith('https:') || s.startsWith('//'); };
const sealedWeb = (v) => { const s = String(v).trim(), low = s.toLowerCase(); return low.startsWith('//') ? `https:${s}` : low.startsWith('http:') ? `https:${s.slice(5)}` : s; };   // asked for over https only

/** -> { html, remote }: `remote` says it asks for pictures from the web, so the screen can offer them */
export function mailPage(html, { pictures = false } = {}) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); let remote = false;
  for (const e of doc.querySelectorAll(GONE)) e.remove();
  for (const e of doc.querySelectorAll('*')) {
    for (const a of [...e.attributes]) if (a.name.startsWith('on') || a.name === 'srcset' || a.name === 'ping' || a.name === 'srcdoc') e.removeAttribute(a.name);
    for (const k of ['src', 'background']) if (overWeb(e.getAttribute(k))) { remote = true; e.setAttribute(k, sealedWeb(e.getAttribute(k))); }
    const css = `${e.getAttribute('style') || ''}${e.localName === 'style' ? e.textContent : ''}`.toLowerCase(); if (css.includes('url(') && (css.includes('http') || css.includes('//'))) remote = true;
    if (e.localName === 'img' && Number(e.getAttribute('width')) === 1 && Number(e.getAttribute('height')) === 1) { e.remove(); continue; }   // a dot nobody sees: it is there to tell the sender it was opened
    for (const k of ['href', 'xlink:href']) {
      if (!e.hasAttribute(k)) continue;
      const to = e.getAttribute(k).trim(); if (to.startsWith('#')) continue;
      let u = null; try { u = new URL(to); } catch { /* leads nowhere */ }
      if (!u || !LEADS.includes(u.protocol)) { e.removeAttribute(k); continue; }
      e.setAttribute('target', '_blank'); e.setAttribute('rel', 'noopener noreferrer');
    }
  }
  const rule = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${pictures ? ' https:' : ''}; form-action 'none'; upgrade-insecure-requests`;
  // the last of these: a browser looks up the names in links ahead of time, and a name made for one reader tells the sender that the letter was opened
  doc.head.insertAdjacentHTML('afterbegin', `<meta http-equiv="Content-Security-Policy" content="${rule}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><style>${PLAIN}</style>`);
  return { html: (doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '') + doc.documentElement.outerHTML, remote };   // its own doctype: old letters are laid out by old rules
}
