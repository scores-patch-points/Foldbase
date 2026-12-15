// page.mjs: the page as a browser gets it: index.html with each stylesheet it links put back where the link is, in order. Each file is squeezed onto one line,
// the way a rule is quoted in a test, so a test asks what the page says and not how the file is laid out.
import fs from 'node:fs';

const app = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, app), 'utf8');

export const squeeze = (css) => css
  .replace(/\/\*[\s\S]*?\*\//g, '')   // regex-ok: CSS comments
  .replace(/\s*\n\s*/g, '')   // regex-ok: line layout
  .replace(/\s*\{\s*/g, '{').replace(/;?\s*\}/g, '}').replace(/;\s+/g, ';').replace(/([\w-]): /g, '$1:');   // regex-ok: CSS punctuation

export const page = () => read('index.html').replace(/<link rel="stylesheet" href="\.\/(styles\/[\w-]+\.css)">\n?/g, (_, f) => `<style>${squeeze(read(f))}</style>\n`);   // regex-ok: a path

/** the rules whose selector matches `has`, each inside the @media it sits in: what the styles say about one thing, whichever file says it */
export function rulesFor(has) {
  const css = [...page().matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('');   // regex-ok: the tags written just above
  const out = [];
  const walk = (s, wrap) => {
    for (let i = 0; i < s.length;) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      let depth = 1, j = open + 1;
      while (j < s.length && depth) { depth += s[j] === '{' ? 1 : s[j] === '}' ? -1 : 0; j++; }
      const sel = s.slice(i, open).trim(), body = s.slice(open + 1, j - 1);
      if (sel.startsWith('@media')) walk(body, [...wrap, sel]);
      else if (has.test(sel)) out.push(wrap.reduceRight((inner, head) => `${head}{${inner}}`, `${sel}{${body}}`));
      i = j;
    }
  };
  walk(css, []);
  return out.join('');
}
