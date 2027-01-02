// build.mjs: one file of page.mjs and its lists, and the heading the server sends with it.
//   node others/build.mjs <folder>      -> index.html and own.html, each with its heading (for nginx)
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { GATES, DNS } from './page.mjs';
const at = path.dirname(fileURLToPath(import.meta.url)), text = (n) => fs.readFileSync(path.join(at, n), 'utf8');
/** extra: for a check (app/e2e/others-page.mjs), other gateways or lists */
export async function build(extra = {}) {
  const o = { open: false, names: JSON.parse(text('names.json')), off: JSON.parse(text('off.json')), ...extra }, from = [...new Set([...(o.gates || GATES), DNS].map((u) => new URL(u).origin))];
  const code = text('page.mjs').split('\n').filter((l) => !l.startsWith('//')).join('\n') + `const want = read(location.search); if (want) await show(document, want, ${JSON.stringify(o).replaceAll('<', '\\u003c')}); else document.body.textContent = 'That is not an address of a page.';\n`; if (code.includes('</script')) throw new Error('the code would end its own tag');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A page</title></head><body><script type="module">${code}</script></body></html>\n`, hash = crypto.createHash('sha256').update(code).digest('base64');
  const policy = `sandbox allow-scripts allow-popups allow-top-navigation-to-custom-protocols; default-src 'none'; script-src 'sha256-${hash}'; connect-src ${from.join(' ')}; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  return { html, head: { 'Content-Security-Policy': policy, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' } };
}
/** hyphae.social/own-name (own.mjs). go: for a check, an expression that answers in place of public DNS */
export async function own({ open = false, go = '' } = {}) {
  const code = text('own.mjs').split('\n').filter((l) => !l.startsWith('//')).join('\n') + `draw(document, { open: ${open}${go && ', go: ' + go} });\n`; if (code.includes('</script')) throw new Error('the code would end its own tag'); const html = text('own.html').replace('<!--code-->', () => `<script type="module">${code}</script>`), hash = crypto.createHash('sha256').update(code).digest('base64');
  return { html, head: { 'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${hash}'; connect-src ${new URL(DNS).origin}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const to = process.argv[2]; if (!to) { console.error('say which folder'); process.exit(2); } fs.mkdirSync(to, { recursive: true }); for (const [n, h, { html, head }] of [['index.html', 'heading.conf', await build()], ['own.html', 'own-heading.conf', await own()]]) { fs.writeFileSync(path.join(to, n), html); fs.writeFileSync(path.join(to, h), Object.entries(head).map(([k, v]) => `add_header ${k} "${v}" always;\n`).join('')); } }
