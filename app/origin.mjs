// origin.mjs: which site a file came from, read from marks a saved page or a browser print leaves in it. Shapes of addresses only, no words of any language.
// A saved web page names itself (canonical link, og:url, "saved from url"); a page printed to PDF repeats its address on header or footer lines; mail names its sender's domain.
// Nothing here fetches anything.

const hostOf = (u) => { try { const h = new URL(u).hostname.toLowerCase(); return h.includes('.') && !/^[\d.]+$/.test(h) ? h.replace(/^www\./, '') : ''; } catch (e) { return ''; } };   // regex-ok: address shapes
const MARKED = [/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)/i, /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)/i, /<!--\s*saved from url=\(\d+\)([^\s>]+)/i];   // regex-ok: HTML marks

/** html: the file's raw markup if it is a web page; text: its words. Returns a domain ('nashville.gov') or ''. */
export function originOf({ html = '', text = '' } = {}) {
  for (const m of MARKED) { const x = String(html).slice(0, 200000).match(m); const h = x && hostOf(x[1]); if (h) return h; }
  const lines = String(text).slice(0, 200000).split('\n').map((l) => l.trim()).filter(Boolean);
  // a browser print repeats the page's address at the start of a header or footer line: the host that does so most
  const count = new Map();
  for (const l of lines) { if (!l.startsWith('http://') && !l.startsWith('https://')) continue; const h = hostOf(l.split(' ')[0]); if (h) count.set(h, (count.get(h) || 0) + 1); }
  let best = '', n = 0; for (const [h, c] of count) if (c > n) { best = h; n = c; }
  if (n > 1) return best;
  // mail: the domain of the first address near the top
  const mail = lines.slice(0, 30).join('\n').match(/<[\w.+-]+@([\w-]+(?:\.[\w-]+)+)>/);   // regex-ok: address shape
  if (mail) return mail[1].toLowerCase();
  return best;
}

/** a letter and a steady colour for a domain, used when no picture of the site is shown */
export function monogram(domain) {
  const parts = String(domain).split('.'), name = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  let h = 0; for (const c of String(domain)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { letter: (name[0] || '?').toUpperCase(), hue: h };
}
