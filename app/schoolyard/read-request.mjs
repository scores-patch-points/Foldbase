// read-request.mjs: the parts of a request for an event, taken from the Pāṇini reader's marks (no pattern on the words):
// the place is the adhikaraṇa, the two times the apādāna and sampradāna ("from … to …"), the repeating word the time
// adverb, the name what stands between quotation marks. A guest's address is a file format, not language.
import { home } from './env.mjs';
import os from 'node:os';

process.env.KHORA_PRIORS_DIR ||= `${os.homedir()}/nexus/priors-data/janus`;
const { rowsOfWithPaniniRoles } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/reading.js`);
const parser = await rowsOfWithPaniniRoles('eng', { wiktionary: false });

/** which phrase is the place (place-PREREG.md). Low: every phrase a preposition introduces could be, whole. High: the
 *  sentence decides: not a time or a date, not a phrase the reader gives another part to, and a marked one before an unmarked. */
export function placeOf(rows, text) {
  const quotes = rows.filter((r) => r.upos === 'PUNCT' && ['“', '”', '"'].includes(r.form));
  const inName = (r) => quotes.length >= 2 && r.start >= quotes[0].start && r.start < quotes[1].end;
  const could = [];
  rows.forEach((r, i) => {
    if (r.upos !== 'ADP' || r.deprel !== 'case' || inName(r)) return;
    const phrase = [];
    for (const t of rows.slice(i + 1)) {
      if (['PUNCT', 'ADP', 'VERB', 'ADV'].includes(t.upos) || t.form.includes('@') || inName(t)) break;
      if (!(t.upos === 'DET' && !phrase.length)) phrase.push(t);
    }
    if (phrase.length) could.push(phrase);
  });
  const TAKEN = ['kāla', 'apādāna', 'sampradāna', 'karaṇa', 'sahārtha', 'karman'];
  const dated = (t) => rows.some((o) => o.head === t.id && o.deprel === 'appos' && o.upos === 'NUM');
  const left = could.filter((ph) => ph[0].upos !== 'NUM' && !ph.some((t) => t.form.includes(':') || TAKEN.includes(t.karaka) || dated(t)));   // regex-ok: a colon is the shape of a clock time
  const marked = left.filter((ph) => ph.some((t) => t.karaka === 'adhikaraṇa'));
  const best = (marked.length ? marked : left).at(-1);
  return best ? text.slice(best[0].start, best.at(-1).end) : '';
}

export function readRequest(text, { weighed = false } = {}) {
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
    place: weighed ? placeOf(rows, text) : place,
    guest: rows.map((r) => r.form).find((f) => f.includes('@') && f.includes('.')) || '',
    repeat: (rows.find((r) => r.upos === 'ADV' && r.karaka === 'kāla')?.form || '').toLowerCase(),
  };
}
