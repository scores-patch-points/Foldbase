// A stand-in for the two GitHub addresses the local app's updater uses, so its tests need no network and can serve any archive, including hostile ones:
//   GET /repos/<owner>/<repo>/commits/<branch>   -> the commit id main is "at" (plain text)
//   GET /<owner>/<repo>/tar.gz/<sha>             -> the archive registered for that commit
// plus a tiny tar writer (ustar), because the real `tar` will not make an archive with a `..` name or a symlink in it.
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const pad = (buf, n) => Buffer.concat([buf, Buffer.alloc((n - (buf.length % n)) % n)]);
function header({ name, size = 0, type = '0', link = '' }) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8'); h.write((type === '5' ? '0000755' : '0000644') + '\0', 100, 8, 'ascii'); h.write('0000000\0', 108, 8, 'ascii'); h.write('0000000\0', 116, 8, 'ascii');
  h.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii'); h.write('00000000000\0', 136, 12, 'ascii'); h.write('        ', 148, 8, 'ascii'); h.write(type, 156, 1, 'ascii');
  h.write(link, 157, 100, 'utf8'); h.write('ustar\0', 257, 6, 'ascii'); h.write('00', 263, 2, 'ascii');
  let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return h;
}
/** entries: [{ name, data? (string or Buffer), type? '0' file | '5' folder | '2' symlink, link? }] */
export function tarGz(entries) {
  const parts = [];
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    parts.push(header({ name: e.name, size: e.type === '5' || e.type === '2' ? 0 : data.length, type: e.type || '0', link: e.link || '' }));
    if ((e.type || '0') === '0') parts.push(pad(data, 512));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts));
}

export const fakeSha = (label) => crypto.createHash('sha1').update(String(label)).digest('hex');

/** the files a working copy needs, with `version` in them so a test can tell one from another */
export function tree(version, extra = {}) {
  return {
    'app/engine.mjs': `export const VERSION = ${JSON.stringify(version)};\n`,
    'app/serve.mjs': `import http from 'node:http';\nconst port = Number(process.argv[2]);\nhttp.createServer((q, r) => r.end(${JSON.stringify(`foldbase ${version}`)})).listen(port, '127.0.0.1');\n`,
    'app/index.html': `<!doctype html><title>${version}</title>\n`,
    'app/local/update.mjs': fs.readFileSync(new URL('../local/update.mjs', import.meta.url), 'utf8'),   // the real updater, so a copied-in one still works
    'extension/package.mjs': 'export {};\n',
    ...extra,
  };
}

/** the archive GitHub would send for `sha`: everything under one folder named <repo>-<sha>, plus files outside app/ and extension/ that must not be unpacked */
export function archiveOf(repoName, sha, files, { outside = true } = {}) {
  const top = `${repoName}-${sha}`, entries = [{ name: `${top}/`, type: '5' }];
  const all = { ...files, ...(outside ? { 'README.md': 'not part of the app\n', 'desktop-notes/x.txt': 'nor this\n' } : {}) };
  for (const [name, data] of Object.entries(all)) entries.push({ name: `${top}/${name}`, data });
  return tarGz(entries);
}

export async function startGithub({ repo = 'owner/Foldbase', branch = 'main' } = {}) {
  const state = { head: null, archives: new Map(), asks: 0, downloads: 0, mode: 'ok' };
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (state.mode === 'hang') return;   // never answers
    if (state.mode === 'down') { r.writeHead(503); return r.end('down'); }
    if (u.pathname === `/repos/${repo}/commits/${branch}`) { state.asks++; r.writeHead(200, { 'content-type': 'text/plain' }); return r.end(state.head || ''); }
    const m = new RegExp(`^/${repo.replace('/', '\\/')}/tar\\.gz/([0-9a-f]{40})$`).exec(u.pathname);   // regex-ok: a URL path, not language
    if (m && state.archives.has(m[1])) { state.downloads++; const body = state.archives.get(m[1]); r.writeHead(200, { 'content-type': 'application/gzip', 'content-length': body.length }); return r.end(body); }
    r.writeHead(404); r.end('not found');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  const repoName = repo.split('/')[1];
  return {
    url, repo, branch, state, repoName,
    source: { repo, branch, api: url, codeload: url },
    env: { FOLDBASE_UPDATE_API: url, FOLDBASE_UPDATE_CODELOAD: url, FOLDBASE_UPDATE_REPO: repo, FOLDBASE_UPDATE_BRANCH: branch },
    /** make main move to a new commit holding these files; returns its id */
    publish(label, files, opts) { const sha = fakeSha(label); state.archives.set(sha, archiveOf(repoName, sha, files, opts)); state.head = sha; return sha; },
    publishRaw(label, archive) { const sha = fakeSha(label); state.archives.set(sha, archive); state.head = sha; return sha; },
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }),
  };
}
