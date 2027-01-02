// sizes.mjs: the sizes Elinor is given out in (the owner, 2026-12-24: three; 2026-12-31: each holds a share of every source). One list, for the page that fetches her and for whoever installs her on a computer.
// The same program in all; they differ in how much she has to look in. Going up, or to a newer one, fetches only the pieces that are not here yet (install.mjs).
//   dictionary  the languages whose entries are kept (the dictionary's own codes), or null for all it has
//   reads       the languages she has a grammar for (the file names' codes), or null for all
//   wikipedia   the languages of the encyclopedia held
// TYPED GAP: which languages the middle size holds is chosen here by hand; a person cannot pick their own yet, and the small one answers in English only.
const TEN = { dictionary: ['en', 'mul', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'ar', 'zh', 'cmn', 'ja', 'hi'], reads: ['eng', 'spa', 'fra', 'deu', 'ita', 'por', 'rus', 'arb', 'cmn', 'jpn', 'hin'], wikipedia: ['en', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'ar', 'zh', 'ja', 'hi'] };
export const SIZES = {
  small: { name: 'Small', says: 'English', dictionary: ['en', 'mul'], reads: ['eng'], wikipedia: ['en'] },
  medium: { name: 'Medium', says: 'Eleven languages', ...TEN },
  full: { name: 'Full', says: 'Every language Elinor has', dictionary: null, reads: null, wikipedia: null },
};
const PARSER = /^data\/priors\/(?:ud-parser|ud-tagger|parser|unimorph|pos|morph-cues|tagger)-([a-z]{2,3})(?:-hans)?[-.]/, OVER = /^data\/overviews\/(?:seeds|taught)\/([a-z]{2,4})[.-]/, MADE = /^home\/\.khora\/compiled\/(?:ud-parser-|word-weights\.)([a-z]{3})[-.]/, TWO = { en: 'eng', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', ru: 'rus', ar: 'arb', zh: 'cmn', ja: 'jpn', hi: 'hin' };   // regex-ok: names of data files
/** whether a file of the install goes into this size; what is not one language's goes into every size */
export function inSize(size, file) {
  const S = SIZES[size]; if (!S) throw new Error(`no size called ${size}`);
  const w = OVER.exec(file); if (w) return !S.wikipedia || S.wikipedia.includes(w[1]);
  const r = PARSER.exec(file) ?? MADE.exec(file); return !r || !S.reads || S.reads.includes(r[1]) || S.reads.includes(TWO[r[1]]);
}
