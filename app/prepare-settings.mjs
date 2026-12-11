// prepare-settings.mjs: what the owner chose about preparing videos on THIS device: whether it runs at all, where Slate's helpers are, and which videos are left out.
// One small file, <home>/prepare-settings.json, written whole and renamed into place (a reader never sees half of it), and a line for each change in prepare-settings.log (when, and what was set), so a choice is
// revised by a newer line and never erased. Kept on this device only: never a row in the log, never synced.
//   ingest   true unless the owner turned it off. Off stops new videos being prepared; what is already prepared stays until it is removed.
//   tools    a folder with ffmpeg, ffprobe and Slate's two helpers, used when no environment variable names them
//   skipped  videos left out: by sha256 once the video has been received, or by name|size|mtime before it has. { key: when }
// A file that cannot be read is NOT taken as "on": preparing stays off and says why, and the damaged file is moved aside (never overwritten) when the next choice is saved.
import fs from 'node:fs'; import path from 'node:path'; import { randomBytes } from 'node:crypto';

export const settingsFile = (home) => path.join(home, 'prepare-settings.json');
export const fileKey = (name, size, mtime) => `${name}|${size}|${mtime}`;
const defaults = () => ({ ingest: true, tools: null, skipped: {} });

export function readSettings(home) {
  let text; try { text = fs.readFileSync(settingsFile(home), 'utf8'); } catch (e) { return e.code === 'ENOENT' ? defaults() : { ...defaults(), ingest: false, damaged: `cannot be read (${e.code || e.message})` }; }
  try {
    const j = JSON.parse(text); if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object');
    return { ingest: j.ingest !== false, tools: typeof j.tools === 'string' && j.tools ? j.tools : null, skipped: j.skipped && typeof j.skipped === 'object' && !Array.isArray(j.skipped) ? j.skipped : {} };
  } catch (e) { return { ...defaults(), ingest: false, damaged: `is not readable (${e.message})` }; }
}

/** save a change: { ingest?, tools?, skipped? } over what is there; returns the settings now in force */
export function writeSettings(home, patch, why = 'settings') {
  const file = settingsFile(home), cur = readSettings(home), base = cur.damaged ? defaults() : cur;
  fs.mkdirSync(home, { recursive: true }); if (cur.damaged) { try { fs.renameSync(file, `${file}.damaged-${Date.now()}`); } catch { /* gone already */ } }
  const next = { ingest: patch.ingest ?? base.ingest, tools: 'tools' in patch ? patch.tools : base.tools, skipped: patch.skipped ?? base.skipped };
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`; fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 }); fs.renameSync(tmp, file);
  const { skipped, ...rest } = patch; try { fs.appendFileSync(path.join(home, 'prepare-settings.log'), JSON.stringify({ at: new Date().toISOString(), why, ...rest, ...(skipped ? { skippedCount: Object.keys(skipped).length } : {}) }) + '\n'); } catch { /* the line is a courtesy: the choice is saved */ }
  return next;
}

/** leave videos out (on = true) or take them back in; each key is a sha256 or a name|size|mtime */
export function setSkipped(home, keys, on) {
  const s = readSettings(home), skipped = { ...s.skipped }, at = new Date().toISOString();
  for (const k of keys) { if (on) skipped[k] = skipped[k] || at; else delete skipped[k]; }
  return writeSettings(home, { skipped }, on ? `left out ${keys.length}` : `taken back in ${keys.length}`);
}
export const isSkipped = (s, { sha256, key } = {}) => !!((sha256 && s.skipped[sha256]) || (key && s.skipped[key]));
