// sourcing.mjs — WHAT AN ANSWER RESTS ON, laid out for the chat to show as its reader chooses (owner, 2026-12-27): as superscripts, in the answer, or listed under it.
// cite(x) takes a line the chat is about to send and adds `cited`: [{ text, sources, steps, said }]. text is HER OWN reply and nothing is typed round it (owner, 2026-12-29: "take out the pre written things"; until then three voices of
// typed lines, voices.mjs, stood here in place of what she had written). said: the same with what it rests on given after it, in marks. Nothing is worked out here: the answer and what it rests
// on are what the parts put on the log. An answer this does not know how to lay out keeps its own words.
const quoted = (t) => `«${String(t).trim()}»`, block = (text, sources = [], steps = []) => ({ text, sources, steps, said: [text, ...sources.filter((s) => s.quote).map((s) => quoted(s.quote))].join(" ") });
const yours = (rests) => (rests ?? []).filter(Boolean).map((t) => ({ by: "you", label: "You told me", quote: t }));
const defined = (d) => ({ by: "dictionary", label: `Wiktionary: ${d.from} is a kind of ${d.to}`, quote: d.gloss, from: d.from, to: d.to });
// the proof's steps are kept when something was drawn from what was told (not when the answer is one thing told, said back)
const stepsOf = (proof) => (proof?.some((p) => p.by !== "premise") ? proof.map((p) => `${"  ".repeat(p.depth)}${p.says}   [${p.by}${p.from.length ? " " + p.from.map((x) => (Array.isArray(x) ? x.join("-") : x)).join(", ") : ""}]`) : []);

/** what she answered from what was told (penelope.said, as ask.mjs hands it on) → [block], or null when nothing it rests on is there to lay out. note: her reply. Its own lines are kept as they stand, the marks for
 *  what is contested or guessed among them; only a line that gives a reason is taken out of the text, because it is laid out as a source */
export function fromMemory(r, note) {
  const items = (r?.said ?? []).map((s) => s.again ?? s), told = new Set(), dict = [], steps = []; if (!note) return null;
  for (const s of items) { const a = s.answer; for (const t of [a?.rests, s.count?.rests, ...(s.filled ?? []).map((f) => f.rests), s.unanswered?.because].flat()) if (t) told.add(t); dict.push(...(a?.dictionary ?? [])); if (a && !a.dictionary) steps.push(...stepsOf(a.proof)); }
  const sources = [...yours([...told]), ...dict.map(defined)]; if (!sources.length) return null;
  const text = note.split("\n").filter((l) => !(l.startsWith("  - ") && sources.some((x) => l.includes(x.quote)))).join("\n"); return text ? [block(text, sources, steps)] : null;
}

/** cite(line) → the line, with `cited` where this lays it out */
export function cite(x) {
  if (x.from) { const cited = fromMemory(x.from, x.note); return cited ? { ...x, cited } : x; }
  if (x.answer?.text && x.answer.from) return { ...x, cited: [block(x.answer.text, [{ by: "work", label: x.answer.from, ...(/^“(.+?)” in Wiktionary/.test(x.answer.from) /* regex-ok: this code's own label */ ? { url: `https://en.wiktionary.org/wiki/${encodeURIComponent(/^“(.+?)”/.exec(x.answer.from)[1].replace(/ /g, "_"))}` } : {}) }])] };
  if (x.recall) return { ...x, cited: [block(quoted(x.recall.text), [{ by: "work", label: `${x.recall.yours ? "you" : x.recall.source}, ${x.recall.at}` }])] };
  return x;
}
