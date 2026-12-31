// guide-words.mjs: THE WORDS OF AN ANSWER, for the guide beside the talk (the owner, 2026-12-31: a page for every thing spoken of). Each line the chat sends is one of a few kinds; this gives what was said in it, as it was said, and nothing for what is only a sign of work.
// answerWords(line) → { kind, t } or null. A kind that is sent again as it grows (`short`) stands for itself: the last one is the answer.
const flat = (x) => x.filter(Boolean).join("\n") || null;
export function answerWords(x) {
  const t = x.short ? flat(x.short.passages?.length ? [x.short.passages.map((p) => p.t).join(" ")] : [x.short.goingOn ? null : x.short.answer]) : x.tongue ? flat([[x.tongue.thing?.t, x.tongue.what?.t ?? x.tongue.says?.map((s) => s.value).join(", ")].filter(Boolean).join(": ")])
    : x.cited ? flat(x.cited.map((b) => b.text)) : x.found ? (x.found.short ? answerWords({ short: x.found.short })?.t ?? null : flat((x.found.groups ?? []).flatMap((g) => g.lines.map((l) => l.t)))) : x.answer?.text ?? x.recall?.text ?? (typeof x.note === "string" ? x.note : null) ?? (typeof x.text === "string" ? x.text : null);
  return t ? { kind: x.short || x.found?.short ? "short" : x.tongue ? "tongue" : "said", t } : null; }
/** gathered() → { add(line), all() }: one answer out of the lines it came in */
export function gathered() { const M = new Map(); let n = 0; return { add(x) { const w = answerWords(x); if (w) M.set(w.kind === "said" ? `said${n++}` : w.kind, w.t); }, all: () => [...M.values()].join("\n") }; }
