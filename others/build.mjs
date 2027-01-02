// build.mjs: the pages of hyphae.social/?…, /make and /own-name, each one file with nothing beside it, and the heading the server sends with each.
//   node others/build.mjs <folder>      -> index.html, make.html, own.html, and a .conf for each (for nginx)
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { DNS } from './page.mjs'; import { GATES, OPEN, PINATA } from '../app/one-page.mjs';
const at = path.dirname(fileURLToPath(import.meta.url)), text = (n) => fs.readFileSync(path.join(at, n), 'utf8');
/** modules as one, each after those it needs, without its first notes and its imports. They are all ours, and share no name */
const joined = (...names) => names.map((n) => text(n).split('\n').filter((l) => !l.startsWith('//') && !l.startsWith('import ')).join('\n')).join('\n');
function file(html, code, policy, more = {}) {
  if (code.includes('</script')) throw new Error('the code would end its own tag'); const hash = crypto.createHash('sha256').update(code).digest('base64');
  return { html: html.replace(/<!--code-->.*/, () => `<script type="module">${code}</script>`).replace(/<!--(policy|app)-->.*\n/g, ''), head: { 'Content-Security-Policy': `${policy.sandbox ? `sandbox ${policy.sandbox}; ` : ''}default-src 'none'; script-src 'sha256-${hash}'; connect-src ${[...new Set(policy.to.map((u) => new URL(u).origin))].join(' ')}; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...more } };   // regex-ok: our own marks in our own files
}
const words = (o) => JSON.stringify(o).replaceAll('<', '\\u003c');
// each takes, for a check (app/e2e/others-*.mjs), other gateways, lists, or an expression that answers in place of the network (go)
/** somebody else's page */
export const build = async (extra = {}) => { const o = { open: OPEN, names: JSON.parse(text('names.json')), off: JSON.parse(text('off.json')), ...extra }; return file('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A page</title></head><body><!--code-->\n</body></html>\n', joined('../app/one-page.mjs', 'page.mjs') + `const want = read(location.search); if (want) await show(document, want, ${words(o)}); else document.body.textContent = 'That is not an address of a page.';\n`, { sandbox: 'allow-scripts allow-popups allow-top-navigation-to-custom-protocols', to: [...(o.gates || GATES), DNS] }, { 'X-Robots-Tag': 'noindex, nofollow' }); };
/** make a page (app/make-page.mjs) */
export const make = async ({ open = OPEN, go = '', waitMs = 5000 } = {}) => file(text('../app/make.html'), joined('../app/one-page.mjs', '../app/make-page.mjs') + `draw(document, { open: ${open}, waitMs: ${waitMs}${go && ', go: ' + go} });\n`, { to: [...GATES, PINATA.at] });
/** a domain of one's own (own.mjs) */
export const own = async ({ open = OPEN, go = '' } = {}) => file(text('own.html'), joined('own.mjs') + `draw(document, { open: ${open}${go && ', go: ' + go} });\n`, { to: [DNS] });
if (process.argv[1] === fileURLToPath(import.meta.url)) { const to = process.argv[2]; if (!to) { console.error('say which folder'); process.exit(2); } fs.mkdirSync(to, { recursive: true }); for (const [n, f] of [['index', build], ['make', make], ['own', own]]) { const { html, head } = await f(); fs.writeFileSync(path.join(to, n + '.html'), html); fs.writeFileSync(path.join(to, n + '.conf'), Object.entries(head).map(([k, v]) => `add_header ${k} "${v}" always;\n`).join('')); } }
