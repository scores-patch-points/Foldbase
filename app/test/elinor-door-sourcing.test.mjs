// elinor-door-sourcing.test.mjs — the page shows HER reply, with what it rests on laid out beside it; no line is typed round it.
import test from "node:test";
import assert from "node:assert/strict";
import { cite, fromMemory } from "../elinor/chat/sourcing.mjs";

const ask = (more, a = {}) => ({ language: "eng", said: [{ act: "question", text: "q", answer: { follows: true, rests: ["Juniper is a goat.", null], ...a }, ...more }] });
const goat = { dictionary: [{ from: "goat", to: "ruminant", gloss: "Any ruminant of the genus." }] };

test("her own sentence is what is shown, and its reasons are its sources", () => {
  const note = "Juniper is a mammal.\n  - Juniper is a goat.\n  - goat → ruminant: «Any ruminant of the genus.» (Wiktionary)", [b] = fromMemory(ask({}, goat), note);
  assert.equal(b.text, "Juniper is a mammal."); assert.deepEqual(b.sources.map((s) => s.by), ["you", "dictionary"]);
  assert.equal(b.said, "Juniper is a mammal. «Juniper is a goat.» «Any ruminant of the genus.»");
});
test("any language is laid out the same way", () => { const [b] = fromMemory({ ...ask({}), language: "spa" }, "Rex no es verde."); assert.equal(b.text, "Rex no es verde."); assert.equal(b.sources.length, 1); });
test("\"Why?\" lays out the answer it goes back to", () => { const [b] = fromMemory({ said: [{ act: "question", text: "Why?", again: ask({}).said[0] }] }, "Juniper is a mammal.\n  - Juniper is a goat."); assert.equal(b.text, "Juniper is a mammal."); assert.equal(b.sources[0].quote, "Juniper is a goat."); });
test("what is contested or guessed stays in her text, and so does a reason that is no source here", () => {
  const [b] = fromMemory(ask({ standing: "undermined", toldAgainst: ["ada"] }), "he = Milo ?\nMilo is a fish.\n  - Juniper is a goat.\n  - A reason of another kind.\n  ≠ ada");
  assert.equal(b.text, "he = Milo ?\nMilo is a fish.\n  - A reason of another kind.\n  ≠ ada");
});
test("a deduction keeps its steps; one thing told and asked back has none", () => {
  const one = [{ by: "premise", depth: 0, from: [], says: "tired @ pip" }], two = [...one, { by: "impE", depth: 0, from: [2, 1], says: "asleep @ pip" }];
  assert.deepEqual(fromMemory(ask({}, { proof: one }), "Pip is tired.")[0].steps, []); assert.equal(fromMemory(ask({}, { proof: two }), "Pip is asleep.")[0].steps.length, 2);
});
test("with nothing it rests on, her reply stands as it is", () => {
  assert.equal(fromMemory({ said: [{ act: "statement", asserted: true, text: "t" }] }, "I didn't know."), null); assert.equal(fromMemory({ said: [{ act: "question", unanswered: { verdict: "open", gaps: [] } }] }, "I don't know."), null);
  assert.deepEqual(cite({ note: "hello" }), { note: "hello" });
});
test("a dictionary meaning and a recall carry where they are from, their own words untouched", () => {
  const [d] = cite({ answer: { text: "A goat: any ruminant.", from: "Wiktionary" } }).cited; assert.equal(d.text, "A goat: any ruminant."); assert.equal(d.sources[0].label, "Wiktionary");
  assert.equal(cite({ recall: { text: "Pip is tired.", at: "2026-12-27", yours: true } }).cited[0].text, "«Pip is tired.»");
});
