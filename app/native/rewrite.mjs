// rewrite.mjs: a part's own file, with only the names a browser cannot follow changed: node's modules, import.meta.url and a computed import. The file it was is kept beside, for what reads it.
const NODE = { 'dns/promises': 'dns', fs: 'rfs', 'fs/promises': 'fsp', worker_threads: 'worker_threads', util: 'util', perf_hooks: 'perf_hooks', net: 'net', path: 'path', url: 'url', os: 'os', crypto: 'crypto', zlib: 'rzlib', child_process: 'rchild', readline: 'readline', http: 'http', module: 'module', events: 'events' };
export const IS_CODE = /\.[cm]?js$/;
/** src of the file at `p` (/inst/…), for a site whose native folder is at `base` (a path ending in /) */
export const rewrite = (src, p, base) => src.replace(/^#![^\n]*/, '')
  .replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(?:node:)?(dns\/promises|fs\/promises|fs|path|url|os|crypto|zlib|child_process|readline|http|module|events|worker_threads|util|perf_hooks|net)\2/g, (_, a, q, m) => `${a}${q}${base}node/${NODE[m]}.mjs${q}`)
  .replace(/\bimport\.meta\.url\b/g, JSON.stringify('file://' + p))
  .replace(/\bimport\.meta\.(dirname|filename)\b/g, (_, k) => JSON.stringify(k === 'dirname' ? p.slice(0, p.lastIndexOf('/')) : p))
  .replace(/(?<![.\w])import\s*\(/g, '__import(') + `\nfunction __import(x) { return import(String(x).replace(/^(file:\\/\\/)?\\/inst\\//, ${JSON.stringify(base + 'inst/')})); }\n`;
