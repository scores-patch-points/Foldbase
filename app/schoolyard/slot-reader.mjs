// slot-reader.mjs: which date slot does a request mean? The READER's parse gives the marks (never a pattern on the words),
// PENELOPE's judge gives the verdict over the ladder in date-field.eot, and nothing here calls a model.
// Needs, outside this repo: Zenodotus (the reader), its English grammar pack, and Penelope. A missing one is a typed gap.
// Known gap: no giver of lexical relations is read, so no slot is ever ruled "is-not" above takes-a-day, and words that
// mean the same without being the same lemma ("visit", "appointment") stay unsaid.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const HOME = os.homedir();
export const PATHS = {
  zenodotus: process.env.ZENODOTUS_HOME || path.join(HOME, 'Downloads/workspace/Zenodotus'),
  priors: process.env.KHORA_PRIORS_DIR || path.join(HOME, 'nexus/priors-data/janus'),
  penelope: process.env.PENELOPE_HOME || path.join(HOME, 'Documents/khora-cast/penelope'),
};

export async function openReader() {
  for (const [name, at] of Object.entries(PATHS)) if (!fs.existsSync(at)) return { gap: `${name}_absent`, looked: at };
  process.env.KHORA_PRIORS_DIR = PATHS.priors;
  const { rowsOfFor } = await import(path.join(PATHS.zenodotus, 'native/reading.js'));
  const parser = await rowsOfFor('eng');
  if (parser.gap) return { gap: 'no_codec', detail: parser.gap };
  const penelope = await import(path.join(PATHS.penelope, 'organs/equivalence.mjs'));
  const ladder = penelope.declareLadder({
    rungs: ['takes-a-day', 'time-of-an-act', 'time-of-this-act', 'page-answers'],
    by: 'claude (draft, unratified)',
    why: 'each rung asks one more whole of the slot',
  });
  const marks = (text) => (text ? [parser.rowsOf(text)].flat(3).filter(Boolean) : []);
  return { judgeForm: (request, form) => judgeForm({ request, form, marks, penelope, ladder }) };
}

const CONTENT = new Set(['NOUN', 'PROPN', 'VERB', 'ADJ']);
const NOMINAL = new Set(['NOUN', 'PROPN', 'VERB']);
const lemmas = (rows, keep) => rows.filter((r) => keep.has(r.upos)).map((r) => String(r.lemma).toLocaleLowerCase('en'));

// THE DMD BOUND: the nearest whole that names anything settles what this slot can be matched on. A farther whole is read
// only when the nearer one names nothing, so "Date of birth" never inherits the window's "appointment".
// The one word dropped is the input's own type name (the platform's identifier for the kind of value, not its bearer).
function nearest(slot, form, marks, type) {
  for (const [whole, text] of [['label', slot.label], ['section', slot.section]]) {
    const named = lemmas(marks(text), CONTENT).filter((l) => l !== type);
    if (named.length) return { whole, named, all: true };
  }
  return { whole: 'window', named: [...lemmas(marks(form.window), NOMINAL), ...lemmas(marks(form.button), NOMINAL)], all: false };
}

function judgeForm({ request, form, marks, penelope, ladder }) {
  const asked = new Set(lemmas(marks(request), CONTENT));
  const said = (value) => (value ? { verdict4: { value } } : { verdict4: { unsaid: true } });
  const slots = form.slots.map((slot, i) => {
    const near = nearest(slot, form, marks, 'date');
    const shared = near.named.filter((l) => asked.has(l));
    const stops = {
      'takes-a-day': said('is'), // the input's declared type
      'time-of-an-act': said(shared.length ? 'is' : null),
      // a label or section must be wholly accounted for by the request: "Policy expiry date" is not "expiry" alone
      'time-of-this-act': said(shared.length && (!near.all || shared.length === near.named.length) ? 'is' : null),
      'page-answers': said(null),
    };
    const judgement = penelope.judge({ pid: `request|slot ${i}`, ladder, stops });
    return { i, label: slot.label, whole: near.whole, shared, sameUpTo: judgement.sameUpTo, differentFrom: judgement.differentFrom };
  });
  const mine = slots.filter((s) => s.sameUpTo === 'time-of-this-act');
  const rivals = slots.filter((s) => !mine.includes(s));
  return {
    slots,
    oneConfirmed: mine.length === 1 ? mine[0].i : 'ask',
    strict: mine.length === 1 && rivals.every((s) => s.differentFrom) ? mine[0].i : 'ask',
  };
}
