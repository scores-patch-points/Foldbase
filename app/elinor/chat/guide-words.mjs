// guide-words.mjs: THE WORDS OF AN ANSWER, for the guide beside the talk (the owner, 2026-12-31: a page for every thing spoken of). Each line the chat sends is one of a few kinds; this gives what was said in it, as it was said, and nothing for what is only a sign of work.
// answerWords(line) → { kind, t } or null. A kind that is sent again as it grows (`short`) stands for itself: the last one is the answer.
const flat = (x) => x.filter(Boolean).join("\n") || null;
export function answerWords(x) {
  const t = x.short ? flat(x.short.passages?.length ? [x.short.passages.map((p) => p.t).join(" ")] : [x.short.goingOn ? null : x.short.answer]) : x.tongue ? flat([[x.tongue.thing?.t, x.tongue.what?.t ?? x.tongue.says?.map((s) => s.value).join(", ")].filter(Boolean).join(": ")])
    : x.cited ? flat(x.cited.map((b) => b.text)) : x.found ? (x.found.short ? answerWords({ short: x.found.short })?.t ?? null : flat((x.found.groups ?? []).flatMap((g) => g.lines.map((l) => l.t)))) : x.answer?.text ?? x.recall?.text ?? (typeof x.note === "string" ? x.note : null) ?? (typeof x.text === "string" ? x.text : null);
  return t ? { kind: x.short || x.found?.short ? "short" : x.tongue ? "tongue" : "said", t } : null; }
/** sourcesOf(line) → [{ t, url, title }]: each sentence the answer was built from, as it stands in its source, and where that is. What was imagined has none, and neither has a mere pointer */
export function sourcesOf(x) { const S = x.short ?? x.found?.short, web = (r) => /^(?:https?|file):/.test(r?.url ?? "") && r.t; // regex-ok: a web address, or a file of the person's own by its hash
  if (S) return [...(S.passages ?? []).filter((p) => !p.invented).flatMap((p) => (p.refs ?? [p]).map((r) => ({ t: r.from ?? p.t, url: r.url, title: r.title }))), ...(S.by ? [{ t: S.by.quote, url: S.by.url, title: S.by.title }] : [])].filter(web);
  if (x.tongue) return [{ t: x.tongue.what?.t, url: x.tongue.url, title: "Wikipedia" }].filter(web); /* a value alone (`says`) is no sentence of a page */
  if (x.found) return (x.found.groups ?? []).flatMap((g) => g.lines.map((l) => { const r = x.found.refs?.[l.ref - 1]; return { t: String(l.t).replace(/^[“"]|[”"]$/g, ""), url: r?.url, title: r?.title, pointer: r?.author === "Wikidata" }; })).filter((r) => web(r) && !r.pointer).map(({ pointer, ...r }) => r); // regex-ok: quotation marks for show
  return (x.cited ?? []).flatMap((b) => b.sources.map((s) => ({ t: s.quote, url: s.url, title: s.label }))).filter(web); }
/** gathered() → { add(line), all(), sources() }: one answer out of the lines it came in, and what it rests on */
export function gathered() { const M = new Map(); let n = 0; return { add(x) { const w = answerWords(x); if (w) M.set(w.kind === "said" ? `said${n++}` : w.kind, { t: w.t, from: sourcesOf(x) }); }, all: () => [...M.values()].map((w) => w.t).join("\n"), sources: () => { const by = new Map(); for (const w of M.values()) for (const r of w.from) by.set(r.url + "\n" + r.t, r); return [...by.values()]; } }; }
