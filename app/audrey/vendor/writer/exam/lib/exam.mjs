// Where the exam's files are, and how the sealed part is read.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const HOME = path.join(import.meta.dirname, '..');
export const at = (...p) => path.join(HOME, ...p);
export const readJson = (f) => JSON.parse(f.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(f)).toString() : fs.readFileSync(f, 'utf8'));
export const hashOf = (x) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex');
export const OPENED = at('.work', 'held-tasks.json'), RECORD = at('sealed', 'OPENED.json');
export const tasksOf = (split) => {
  if (split === 'TRAIN' || split === 'DEV') return readJson(at('tasks', `${split}.json`));
  if (split !== 'HELD') throw new Error('the split is TRAIN, DEV or HELD');
  if (!fs.existsSync(OPENED)) throw new Error('HELD is sealed. The final examiner opens it once: node open-held.mjs "<who>"');
  return readJson(OPENED);
};
/** The hidden checks: { id: { function name: cases } }. */
export const checksOf = (split) => (split === 'HELD' ? readJson(at('sealed', 'HELD.json.gz')).checks : readJson(at('checks', `${split}.json.gz`)));
