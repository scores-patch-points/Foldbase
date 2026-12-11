// canon-bridge.mjs: where else a name appears in the canonical repositories' documents. The explore panel asks it for the name you picked, and it answers with the repository, the commit that was read, the file, the section and a sentence.
//
// WHAT IT READS. The folders named by CANON_DIRS (by NAME, the folders of the clones separated as a PATH is: ':' on a Mac), which are working copies of the repositories on GitHub (GitHub is canon: `app/canon-sync.mjs` makes them from
// the default branch of each one, and each answer says which commit its repository was read at). Their markdown files only, cut into sections at their headings. Nothing is read that is not named, nothing is sent anywhere, and the
// index is kept in memory and made again when the server starts.
//
// HOW A NAME IS MATCHED. Not by searching for the letters. Each section is read by the same reader the page uses (vendor/khora-text.js: sentences, then the names in them), and what is indexed is the reader's own marks, normalised the way
// the reader normalises them (`diaNorm`). A name the page picked is looked up by that same normal form, so "Panini" and "panini" are one name and a word that merely contains it is not. What the reader does not mark is not found, which is
// said on the page. The sentence shown beside a hit is chosen only to show the place; it decides nothing.
//
// It makes no choice of its own about which repositories are canonical: the person names them. Not set up is an answer (`/canon/state`), with what to set.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import * as K from './vendor/khora-text.js';

const MAX_FILE = 400_000;     // typed gap: a hand-set size, in bytes, above which a markdown file is left out (a generated dump is not a document)
const MAX_DOCS = 3000;        // typed gap: a hand-set number of markdown files read from one repository
const DEPTH = 6;              // typed gap: how deep in a repository's folders its documents are looked for
const MAX_SECTION = 4000;     // typed gap: a hand-set number of characters of a section that are read and kept
const MAX_HITS = 12;          // typed gap: a hand-set number of documents an answer lists
const MAX_NAME = 200;         // typed gap: a hand-set length of a name that can be asked for
const SKIP = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', '.cache']);   // folders that hold what other people wrote or what a build made, not the repository's own documents

const gitSha = (dir) => new Promise((resolve) => { try { execFile('git', ['-C', dir, 'rev-parse', 'HEAD'], { timeout: 4000 }, (e, out) => resolve(e ? '' : String(out).trim())); } catch (e) { resolve(''); } });
const norm = (reader, s) => String(reader.diaNorm ? reader.diaNorm(s) : s).toLowerCase();
const yieldNow = () => new Promise((r) => setImmediate(r));

/** a markdown file as sections: [{ heading, text }], cut at its headings; what is inside a code fence is not prose and is left out. The headings and fences are the FORMAT (markdown), not language. */
export function sectionsOf(md) {
  const out = []; let cur = { heading: '', text: '' }, fence = false;
  for (const line of String(md).split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }   // regex-ok: a markdown code fence
    if (fence) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(line);   // regex-ok: a markdown heading
    if (h) { if (cur.text.trim() || cur.heading) out.push(cur); cur = { heading: h[1].trim(), text: '' }; continue; }
    if (cur.text.length < MAX_SECTION) cur.text += line + '\n';
  }
  if (cur.text.trim() || cur.heading) out.push(cur);
  return out.map((s) => ({ heading: s.heading, text: s.text.slice(0, MAX_SECTION) }));
}

function* walk(dir, depth = 0, fsx = fs) {
  let entries; try { entries = fsx.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory()) { if (!SKIP.has(e.name) && depth < DEPTH) yield* walk(path.join(dir, e.name), depth + 1, fsx); }
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) yield path.join(dir, e.name);
  }
}

/** the bridge, over `env` (by NAME), a `reader` and a `git` that says the commit of a folder; the real ones unless a test hands in others */
export function makeCanon({ env = process.env, reader = K, fsx = fs, git = gitSha } = {}) {
  const dirs = () => String(env.CANON_DIRS || '').split(path.delimiter).map((x) => x.trim()).filter(Boolean);
  let building = null, built = null;   // built: { repos: [{ repo, sha, docs, sections, error? }], docs: [{ repo, sha, file, sections: [{ heading, text }] }], index: Map(key -> Map(doc -> [section]) ) }
  async function build() {
    const repos = [], docs = [], index = new Map();
    for (const dir of dirs()) {
      const repo = path.basename(dir), r = { repo, sha: '', docs: 0, sections: 0 };
      if (!path.isAbsolute(dir)) { r.error = 'the folder is not given as a full path'; repos.push(r); continue; }
      if (!fsx.existsSync(dir)) { r.error = 'the folder is not there'; repos.push(r); continue; }
      r.sha = await git(dir);
      let n = 0;
      for (const file of walk(dir, 0, fsx)) {
        if (n >= MAX_DOCS) { r.error = `only the first ${MAX_DOCS} documents were read`; break; }
        let st; try { st = fsx.statSync(file); } catch (e) { continue; }
        if (st.size > MAX_FILE) continue;
        let md; try { md = fsx.readFileSync(file, 'utf8'); } catch (e) { continue; }
        const secs = sectionsOf(md), docId = docs.length; docs.push({ repo, sha: r.sha, file: path.relative(dir, file), sections: secs }); n++; r.docs++;
        secs.forEach((sec, si) => {
          r.sections++;
          let names = []; try { names = reader.extractSurfaces(reader.splitSentences(sec.heading + '. ' + sec.text)).map((x) => norm(reader, x.surface)); } catch (e) { /* a section the reader cannot read has no names */ }
          for (const k of new Set(names)) { if (!index.has(k)) index.set(k, new Map()); const m = index.get(k); if (!m.has(docId)) m.set(docId, []); m.get(docId).push(si); }
        });
        if (n % 20 === 0) await yieldNow();   // a big repository does not hold the server
      }
      repos.push(r);
    }
    built = { repos, docs, index }; return built;
  }
  const ready = () => (built ? Promise.resolve(built) : (building ||= build().finally(() => { building = null; })));
  const show = (sec, surface, reader2 = reader) => {
    let sents = []; try { sents = reader2.splitSentences(sec.text).map((x) => x.text); } catch (e) { /* none */ }
    return String(sents.find((s) => s.includes(surface)) || sents[0] || sec.heading || '').replace(/\s+/g, ' ').trim().slice(0, 220);   // regex-ok: white space in a sentence shown, not read
  };
  return {
    /** what is set and what was read; never a path, only the repository's name and the commit */
    async status() {
      if (!dirs().length) return { configured: false, built: false, needs: 'CANON_DIRS', repos: [] };
      if (!built) return { configured: true, built: false, repos: dirs().map((d) => ({ repo: path.basename(d) })) };
      return { configured: true, built: true, repos: built.repos.map(({ repo, sha, docs, sections, error }) => ({ repo, sha, docs, sections, ...(error ? { error } : {}) })) };
    },
    async find(name) {
      const text = String(name || '').trim();
      if (!text) throw Object.assign(new Error('no name to look for'), { code: 'EMPTY' });
      if (text.length > MAX_NAME) throw Object.assign(new Error('too long to look for'), { code: 'TOO_LONG' });
      if (!dirs().length) throw Object.assign(new Error('no repositories are named: set CANON_DIRS to the folders of the clones'), { code: 'NOT_SET_UP', missing: ['CANON_DIRS'] });
      const b = await ready(), key = norm(reader, text), by = b.index.get(key) || new Map();
      const hits = [...by].map(([docId, secs]) => ({ doc: b.docs[docId], secs })).sort((a, c) => c.secs.length - a.secs.length || a.doc.repo.localeCompare(c.doc.repo) || a.doc.file.localeCompare(c.doc.file)).slice(0, MAX_HITS)
        .map(({ doc, secs }) => { const sec = doc.sections[secs[0]]; return { repo: doc.repo, sha: doc.sha, file: doc.file, heading: sec.heading, snippet: show(sec, text), sections: secs.length }; });
      return { name: text, key, hits, total: by.size, repos: b.repos.map(({ repo, sha, error }) => ({ repo, sha, ...(error ? { error } : {}) })) };
    },
  };
}

/** /canon/state and /canon/find?name=: `say(res, code, body)` is the server's own JSON writer. True when the address was this bridge's. */
export async function canonRoute(req, res, u, canon, say) {
  if (u.pathname === '/canon/state' && req.method === 'GET') { say(res, 200, await canon.status()); return true; }
  if (u.pathname !== '/canon/find') return false;
  if (req.method !== 'GET') { say(res, 405, { error: 'method' }); return true; }
  try { say(res, 200, await canon.find(u.searchParams.get('name'))); }
  catch (e) { say(res, { NOT_SET_UP: 501, EMPTY: 400, TOO_LONG: 413 }[e.code] || 500, { error: String(e.message), ...(e.missing ? { missing: e.missing } : {}) }); }
  return true;
}
