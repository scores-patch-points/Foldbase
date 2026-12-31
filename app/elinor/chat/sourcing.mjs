// sourcing.mjs — WHAT AN ANSWER RESTS ON, laid out for the chat to show as its reader chooses (owner, 2026-12-27): as superscripts, in her own words, or listed under it, in one of her voices.
// cite(x) takes a line the chat is about to send and adds `cited`: [{ sources, steps, v: { voice: { text, tail, said } } }]. Nothing is worked out here: the answer and what it rests
// on are what the parts put on the log. An answer this does not know how to lay out keeps its own words.
import { block } from "./voices.mjs";
const yours = (rests) => (rests ?? []).filter(Boolean).map((t) => ({ by: "you", label: "You told me", quote: t }));
const defined = (d) => ({ by: "dictionary", label: `Wiktionary: ${d.from} is a kind of ${d.to}`, quote: d.gloss, from: d.from, to: d.to });
// the proof's steps are kept when something was drawn from what was told (not when the answer is one thing told, said back)
const stepsOf = (proof) => (proof?.some((p) => p.by !== "premise") ? proof.map((p) => `${"  ".repeat(p.depth)}${p.says}   [${p.by}${p.from.length ? " " + p.from.map((x) => (Array.isArray(x) ? x.join("-") : x)).join(", ") : ""}]`) : []);
const standing = (s) => (s.standing === "follows_from_held" ? "held" : s.standing === "undermined" ? "contested" : null);
const toldBack = (s) => `You told me: ${s.text} I have only your word for it.`;

/** what she answered from what was told (penelope.said, as ask.mjs hands it on) → blocks, or null when any part of the reply is one this does not lay out. note: the reply's plain words */
export function fromMemory(r, note) {
  if (r?.language !== undefined && r.language !== "eng") return null;
  const said = r?.said ?? [], blocks = [];
  // what was just told, said back: only when the plain reply is exactly that and nothing else
  if (said.length && said.every((s) => s.act === "statement" && s.asserted) && note === said.map(toldBack).join("\n")) return said.map((s) => block({ kind: "told", said: s.text, caveats: ["yours"] }));
  for (const s of said) {
    const a = s.answer, u = s.unanswered;
    if (s.whom?.length || s.took?.length || s.again || s.herself || ["unread", "contested"].includes(s.intent?.state)) return null;
    if (a && a.value === undefined && a.method !== "default" && !a.computed?.length && !a.setAside?.length && !a.overridden?.length) {
      if (s.toldAgainst?.length) return null;
      blocks.push(block({ kind: "verdict", follows: a.follows, asRule: a.asRule, caveats: [standing(s) ?? (a.dictionary ? null : "yours"), a.dictionary ? "senses" : null].filter(Boolean) }, [...yours(a.rests), ...(a.dictionary ?? []).map(defined)], a.dictionary ? [] : stepsOf(a.proof)));
    } else if (s.count && !s.count.reading) blocks.push(block({ kind: "value", value: String(s.count.value), caveats: ["yours"] }, yours(s.count.rests)));
    else if (s.filled && (s.place === "said" || s.place === "hetu")) blocks.push(block({ kind: "value", value: s.filled.map((f) => f.words ?? f.who).join("; "), caveats: ["yours"] }, yours([...new Set(s.filled.flatMap((f) => f.rests))])));
    else if (s.filled && !s.place) blocks.push(block({ kind: "value", value: s.filled.every((f) => f.said) ? s.filled.map((f) => f.said.text).join(" ") : s.filled.map((f) => f.who).join(" and "), caveats: [...((s.tried?.length ?? 0) > s.filled.length ? ["others"] : []), "yours"] }, yours([...new Set(s.filled.flatMap((f) => f.rests))])));
    else if (u?.because?.length && !u.supposed) blocks.push(block({ kind: "cantTell", unknown: u.gaps?.[0]?.gap === "other_causes_not_told", caveats: [] }, yours(u.because)));
    else if (s.act === "question" && u?.verdict === "open" && !u.because?.length && !u.gaps?.length && !u.supposed && !s.about) blocks.push(block({ kind: "open", who: !!s.asksWho, caveats: [] }));
    else return null;
  }
  return blocks.length ? blocks : null;
}

/** cite(line) → the line, with `cited` where this lays it out */
export function cite(x) {
  if (x.from) { const cited = fromMemory(x.from, x.note); return cited ? { ...x, cited } : x; }
  if (x.answer?.text && x.answer.from) return { ...x, cited: [block({ kind: "define", text: x.answer.text }, [{ by: "work", label: x.answer.from, ...(/^“(.+?)” in Wiktionary/.test(x.answer.from) /* regex-ok: this code's own label */ ? { url: `https://en.wiktionary.org/wiki/${encodeURIComponent(/^“(.+?)”/.exec(x.answer.from)[1].replace(/ /g, "_"))}` } : {}) }])] };
  if (x.recall) return { ...x, cited: [block({ kind: "recall", text: x.recall.text }, [{ by: "work", label: `${x.recall.yours ? "you" : x.recall.source}, ${x.recall.at}` }])] };
  return x;
}
