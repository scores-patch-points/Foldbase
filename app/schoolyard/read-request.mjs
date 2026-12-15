// read-request.mjs: the parts of a request for an event, taken from the Pāṇini reader's marks (no pattern on the words):
// the place is the adhikaraṇa, the two times the apādāna and sampradāna ("from … to …"), the repeating word the time
// adverb, the name what stands between quotation marks. A guest's address is a file format, not language.
import { home } from './env.mjs';
import os from 'node:os';

process.env.KHORA_PRIORS_DIR ||= `${os.homedir()}/nexus/priors-data/janus`;
const { rowsOfWithPaniniRoles } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/reading.js`);
const parser = await rowsOfWithPaniniRoles('eng', { wiktionary: false });

export function readRequest(text) {
  const rows = [parser.rowsOf(text)].flat(3).filter(Boolean);
  const span = (ts) => (ts.length ? text.slice(Math.min(...ts.map((t) => t.start)), Math.max(...ts.map((t) => t.end))) : '');
  const under = (head, rels) => rows.filter((r) => r.head === head.id && rels.includes(r.deprel) && !r.form.includes('@'));
  const time = (role) => {
    const at = rows.find((r) => r.karaka === role && r.upos === 'NUM');
    if (!at) return '';
    const half = rows.find((r) => r.head === at.id && r.start >= at.end && r.start <= at.end + 1);
    return half ? `${at.form} ${half.form.toUpperCase()}` : at.form;
  };
  const places = rows.filter((r) => r.karaka === 'adhikaraṇa' && !r.form.includes('@'));
  const place = places.length ? span([places[0], ...under(places[0], ['compound', 'nmod', 'flat'])]) : '';
  const quotes = rows.filter((r) => r.upos === 'PUNCT' && ['“', '”', '"'].includes(r.form));
  return {
    title: quotes.length >= 2 ? text.slice(quotes[0].end, quotes[1].start).trim() : '',
    start: time('apādāna'),
    end: time('sampradāna'),
    place,
    guest: rows.map((r) => r.form).find((f) => f.includes('@') && f.includes('.')) || '',
    repeat: (rows.find((r) => r.upos === 'ADV' && r.karaka === 'kāla')?.form || '').toLowerCase(),
  };
}
