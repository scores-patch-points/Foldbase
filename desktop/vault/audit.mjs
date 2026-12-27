// audit.mjs: who opened what, and who was refused. Lines are only added. It holds no names and no content: a piece is its keyed hash.
// The same refusal again and again is one line with a count, so a program that keeps asking cannot fill the disk. At 20 MB a new file is begun; the old ones stay.
import fs from 'node:fs';
import path from 'node:path';

export function openAudit(dir, { now = () => Date.now(), most = 20 * 1024 * 1024, quiet = 60_000 } = {}) {
  const file = path.join(dir, 'audit.log'), held = new Map(); let fd, size;
  const begin = () => {
    fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o600); size = fs.fstatSync(fd).size;
    if (size) { const last = Buffer.alloc(1); fs.readSync(fd, last, 0, 1, size - 1); if (last[0] !== 10) fs.writeSync(fd, '\n'); }   // stopped half way through a line
  };
  begin();
  const line = (row) => {
    const text = `${JSON.stringify({ at: new Date(now()).toISOString(), ...row })}\n`;
    if (size + text.length > most) { fs.closeSync(fd); let n = 1; while (fs.existsSync(path.join(dir, `audit.${n}.log`))) n++; fs.renameSync(file, path.join(dir, `audit.${n}.log`)); begin(); }
    fs.writeSync(fd, text); size += Buffer.byteLength(text);
  };
  const flush = (all) => { for (const [k, h] of held) if (all || now() - h.from >= quiet) { held.delete(k); if (h.n) line({ ...h.row, again: h.n }); } };
  return {
    /** throws if it cannot be written: then the thing it would have recorded is not done */
    note: line,
    refused(row) { flush(); const k = JSON.stringify(row), h = held.get(k); if (h) h.n++; else { if (held.size < 1000) held.set(k, { from: now(), n: 0, row: { what: 'refused', ...row } }); line({ what: 'refused', ...row }); } },
    flush,
    last(n) { flush(true); const text = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-n); return text.map((l) => { try { return JSON.parse(l); } catch { return { what: 'damaged line' }; } }); },
    close() { flush(true); fs.closeSync(fd); },
  };
}
