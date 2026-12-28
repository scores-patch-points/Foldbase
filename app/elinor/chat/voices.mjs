// voices.mjs — THE VOICES SHE CAN ANSWER IN (owner, 2026-12-27: three for now, casual, scientific and poetic, named Khora, Janus and Penelope), each set on one cell of the cube's
// stance face (mode × grain; the names are Panini reader/kernel/cube.js's). A voice changes HOW an answer is said and nothing else: the verdict, what it rests on and every
// caveat are the same in all three (voices.test.mjs holds that). The frames are TYPED IN, IN ENGLISH, like ask.mjs's, and so the same gap: no model writes a voice.
// Which cell each voice takes is DECLARED here, one per mode and one per grain: it is a choice, not something measured.
const q = (t) => `“${String(t).trim()}”`, and = (L) => (L.length < 2 ? L.join("") : `${L.slice(0, -1).join(", ")}, and ${L.at(-1)}`), up = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const bare = (t) => { let s = String(t).trim(); while (s && ".!?".includes(s.at(-1))) s = s.slice(0, -1); return s; };
const end = (t) => { const s = String(t).trim(); return ".!?”".includes(s.at(-1)) ? s : `${s}.`; };

export const VOICES = {
  khora: {
    label: "Khora, casual", mode: "Relate", grain: "Ground", stance: "Tending",
    told: (c) => `Got it: ${end(c.said)}`,
    verdict: (c) => (c.follows ? "Yep" : "Nope") + (c.asRule ? ", as a rule." : "."),
    value: (c) => end(up(c.value)),
    cantTell: (c) => (c.unknown ? "Dunno." : "Can’t tell."),
    open: (c) => (c.who ? "Can’t say that of anyone you’ve named." : "Can’t say either way from what you’ve told me."),
    define: (c) => `Here’s what the dictionary’s got:\n${c.text}`,
    yours: "Just going off what you told me.", held: "I’m good with what that stands on.", contested: "Heads up: something that stands on is disputed.", senses: "If you meant one of those words some other way, scratch that.", others: "Not the others you named, far as I can tell.",
    because: (told, dict) => `That’s because ${and([...(told.length ? [`you told me ${and(told)}`] : []), ...(dict.length ? [`the dictionary has ${and(dict)}`] : [])])}.`,
    from: (by) => `Got that from ${by}.`,
  },
  janus: {
    label: "Janus, scientific", mode: "Differentiate", grain: "Figure", stance: "Dissecting",
    told: (c) => `Recorded: ${end(c.said)}`,
    verdict: (c) => `Result: ${c.follows ? "follows" : "the denial follows"}${c.asRule ? ", as a general rule" : ""}.`,
    value: (c) => `Result: ${end(c.value)}`,
    cantTell: (c) => (c.unknown ? "Result: unknown." : "Result: undetermined."),
    open: (c) => (c.who ? "Result: undetermined for every one you named." : "Result: undetermined. Neither the statement nor its denial follows."),
    define: (c) => `Definition:\n${c.text}`,
    yours: "Basis: your testimony, not independently checked.", held: "Basis: premises I hold.", contested: "Basis: contested. A premise is told against.", senses: "Condition: valid only for the word senses shown.", others: "Of the others you named, it does not follow.",
    because: (told, dict) => `Premises: ${[...told.map((t) => `from you, ${t}`), ...dict.map((d) => `from Wiktionary, ${d}`)].join("; ")}.`,
    from: (by) => `Source: ${by}.`,
  },
  penelope: {
    label: "Penelope, poetic", mode: "Generate", grain: "Pattern", stance: "Composing",
    told: (c) => `I take up the thread: ${end(c.said)}`,
    verdict: (c) => (c.follows ? (c.asRule ? "Yes, as such things go." : "Yes, it holds.") : c.asRule ? "No, not as such things go." : "No, the thread runs the other way."),
    value: (c) => end(up(c.value)),
    cantTell: (c) => (c.unknown ? "That I do not know." : "That I cannot make out."),
    open: (c) => (c.who ? "No thread leads to anyone you have named." : "The thread stops short: I can say neither yes nor no."),
    define: (c) => `The dictionary tells it so:\n${c.text}`,
    yours: "It is woven from your word alone.", held: "What it hangs from, I hold.", contested: "Yet a thread it hangs by is pulled the other way.", senses: "Let one of these words mean something else, and it comes undone.", others: "To the others you named, no thread leads.",
    because: (told, dict) => `For ${and([...(told.length ? [`you told me ${and(told)}`] : []), ...(dict.length ? [`Wiktionary holds ${and(dict)}`] : [])])}.`,
    from: (by) => `I found it in ${by}.`,
  },
};

const CAVEATS = ["others", "yours", "held", "contested", "senses"];
/** voiced(core, sources, name) → { text, tail, said }. core: { kind, caveats: [name], ... }; said: the same with what it rests on told in sentences */
export function voiced(core, sources, name) {
  const V = VOICES[name], text = core.kind === "recall" ? q(core.text) : V[core.kind](core), tail = CAVEATS.filter((c) => core.caveats?.includes(c)).map((c) => V[c]);
  const told = sources.filter((s) => s.by === "you").map((s) => q(bare(s.quote))), dict = sources.filter((s) => s.by === "dictionary").map((s) => `${s.from} as a kind of ${s.to} (${q(s.quote)})`);
  const why = core.kind === "told" ? [] : told.length || dict.length ? [V.because(told, dict)] : sources.filter((s) => s.by === "work").map((s) => V.from(s.label));
  return { text, tail, said: [text, ...why, ...tail].join(" ") };
}
/** every voice's saying of one answer, so the page can change voice on what was already said */
export const block = (core, sources = [], steps = []) => ({ sources, steps, v: Object.fromEntries(Object.keys(VOICES).map((n) => [n, voiced(core, sources, n)])) });
