// instance-log.mjs: this instance of Foldbase has one log of what its helpers on this computer do, and the log is a pharos. (What is IN a space is already in that
// space's own pharos; this is the other half: the mail that was sent, the page that was read, the voice that spoke.)
//   FOLDBASE_HOME  the instance's folder (default ~/.foldbase). Its log is log/ inside it.
//   PHAROS         the log's folder, when something above hands one down.
//   PHAROS_HOME    a checkout of pharos to write through, when one is handed in. Left out: the copy bundled with the app (app/vendor/pharos).
// WHAT IS WRITTEN: that a helper was used, how it ended and how long it took. Never what was in it: no addresses, subjects, text, questions, file names or keys.
// A request refused at the door is not written, so a stranger cannot fill the log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const WRITER = 'foldbase';
export const logDir = (env = process.env) => path.resolve(env.PHAROS || path.join(env.FOLDBASE_HOME || path.join(os.homedir(), '.foldbase'), 'log'));

/** what this app needs its pharos to hold: each kind at its cell, with what it means */
export const KINDS = Object.freeze({
  'foldbase.mail.sent': ['INS·Figure', 'a message was sent, or tried, through this computer\'s mail account'],
  'foldbase.mail.fetched': ['SIG·Figure', 'mail was looked for'],
  'foldbase.opencode': ['INS·Figure', 'something was asked of OpenCode'],
  'foldbase.read': ['DEF·Figure', 'a text was given to the reader'],
  'foldbase.scan': ['DEF·Figure', 'a scanned page was given to be read'],
  'foldbase.spoke': ['REC·Figure', 'text was given to a voice to say aloud'],
  'foldbase.search': ['SIG·Figure', 'the web was searched'],
  'foldbase.canon': ['SIG·Figure', 'the canonical documents were searched'],
  'foldbase.video': ['SYN·Figure', 'a video was handed over, prepared, linked or unlinked'],
  'foldbase.player': ['CON·Figure', 'VLC on this computer was told to do something'],
});

const changes = (m) => m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS';
/** the kind of act a request to a helper is, or null when it is not one (a page asking whether a helper is there, a stream it is listening to) */
export function kindOf(method, pathname) {
  if (pathname === '/mail/fetch') return 'foldbase.mail.fetched';
  if (pathname.startsWith('/search/') && !pathname.endsWith('/state')) return 'foldbase.search';
  if (pathname.startsWith('/canon/') && !pathname.endsWith('/state')) return 'foldbase.canon';
  if (!changes(method)) return null;
  if (pathname === '/mail/send') return 'foldbase.mail.sent';
  if (pathname.startsWith('/oc/')) return 'foldbase.opencode';
  if (pathname === '/panini/read') return 'foldbase.read';
  if (pathname.startsWith('/scan/')) return 'foldbase.scan';
  if (pathname === '/tts/speak') return 'foldbase.spoke';
  if (pathname.startsWith('/prepare/')) return 'foldbase.video';
  if (pathname.startsWith('/vlc/')) return 'foldbase.player';
  return null;
}

/** make the folder. It may hold what was told to the chat, so only its owner can read it */
export function makeLogDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; }

// the bundled pharos is portable and is handed its storage; this is a folder
function folderStore(dir, ext) {
  const at = (name) => path.join(dir, name);
  return {
    id: 'folder:' + dir, dir,
    ensure() { makeLogDir(dir); },
    list: () => fs.readdirSync(dir).filter((f) => f.endsWith(ext)).sort(),
    stat(name) { const s = fs.statSync(at(name)); return { size: s.size, gen: s.ino, stamp: s.mtimeMs }; },
    read: (name, from, to) => new Uint8Array(fs.readFileSync(at(name)).subarray(from, to)),
    append(name, bytes) { fs.appendFileSync(at(name), bytes, { mode: 0o600 }); },
  };
}

async function library(env) {
  if (env.PHAROS_HOME) {
    const P = await import(pathToFileURL(path.resolve(env.PHAROS_HOME, 'lib', 'pharos.mjs')).href);
    return { P, open: (dir) => P.open(WRITER, { dir: makeLogDir(dir), writer: WRITER }) };
  }
  const P = await import('./vendor/pharos/core.mjs');
  P.configure({ cells: JSON.parse(fs.readFileSync(new URL('./vendor/pharos/cells.json', import.meta.url), 'utf8')) });
  return { P, open: (dir) => P.open(WRITER, { writer: WRITER, store: folderStore(dir, '.phr') }) };
}

/** open this instance's pharos, declaring what this app writes and what it is. -> { dir, record(kind, body) } */
export async function openInstanceLog(env = process.env) {
  const dir = logDir(env), { P, open } = await library(env), h = open(dir);
  const have = new Set(P.entries(h).filter((e) => e.kind === 'kind').map((e) => e.body?.name));
  for (const [name, [cell, why]] of Object.entries(KINDS)) if (!have.has(name)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:' + name, body: { name, cell, why } });
  const at = (grain) => Object.keys(KINDS).filter((k) => KINDS[k][0].endsWith('·' + grain));
  P.weave(h, { cell: 'DEF·Pattern', kind: 'holon', addr: 'holon:' + WRITER, body: { name: WRITER, ground: at('Ground'), figure: at('Figure'), pattern: at('Pattern'), out: Object.keys(KINDS) } });
  return { dir, record: (kind, body) => P.weave(h, { cell: KINDS[kind][0], kind, addr: kind + ':' + randomUUID(), body }) };
}

let opened = null;
const theLog = () => (opened ||= openInstanceLog().catch((e) => { opened = null; throw e; }));
/** open the log now, so an instance has its pharos from the moment it starts */
export const ready = () => theLog();

/** called by serve.mjs for a request that was let through to a helper: writes the act once it has been answered */
export function watchAct(method, pathname, status, ms) {
  const kind = kindOf(method, pathname);
  if (!kind) return Promise.resolve();
  return theLog().then((log) => { log.record(kind, { status, ms }); }).catch((e) => { console.error(`this was not written to the instance's log: ${e.message}`); });
}
