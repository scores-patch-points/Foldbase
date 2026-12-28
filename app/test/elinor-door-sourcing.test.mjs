import test from "node:test";
import assert from "node:assert/strict";
import { cite, fromMemory } from "../elinor/chat/sourcing.mjs";
import { VOICES } from "../elinor/chat/voices.mjs";

const yes = { language: "eng", said: [{ act: "question", text: "Is Juniper a mammal?", answer: { follows: true, rests: ["Juniper is a goat.", null], dictionary: [{ from: "goat", to: "ruminant", gloss: "Any ruminant of the genus." }] } }] };

test("an answer from what was told and the dictionary: its sources, and the same said in sentences in each voice", () => {
  const [b] = fromMemory(yes);
  assert.deepEqual(b.sources.map((s) => s.by), ["you", "dictionary"]);
  assert.equal(b.v.khora.text, "Yep."); assert.equal(b.v.janus.text, "Result: follows."); assert.equal(b.v.penelope.text, "Yes, it holds.");
  assert.equal(b.v.khora.said, "Yep. That’s because you told me “Juniper is a goat”, and the dictionary has goat as a kind of ruminant (“Any ruminant of the genus.”). If you meant one of those words some other way, scratch that.");
  for (const n of Object.keys(VOICES)) { assert.match(b.v[n].said, /Juniper is a goat/); assert.match(b.v[n].said, /Any ruminant of the genus/); }
});

test("a voice never drops a caveat or turns a verdict", () => {
  const no = fromMemory({ said: [{ act: "question", standing: "undermined", answer: { follows: false, rests: ["Milo is a fish."] } }] })[0];
  assert.deepEqual(Object.values(no.v).map((v) => v.tail.length), [1, 1, 1]);
  assert.match(no.v.khora.text, /^Nope/); assert.match(no.v.janus.text, /denial follows/); assert.match(no.v.penelope.text, /^No,/);
  for (const [n, v] of Object.entries(no.v)) assert.equal(v.tail[0], VOICES[n].contested);
});

test("three voices, one for each mode and one for each grain", () => {
  const V = Object.values(VOICES);
  assert.equal(new Set(V.map((v) => v.mode)).size, 3); assert.equal(new Set(V.map((v) => v.grain)).size, 3);
});

test("a deduction keeps its steps; one thing told and asked back has none", () => {
  const one = [{ by: "premise", depth: 0, from: [], says: "tired @ pip" }], two = [...one, { by: "impE", depth: 0, from: [2, 1], says: "asleep @ pip" }];
  const ask = (proof) => fromMemory({ said: [{ act: "question", standing: "rests_on_waiting", answer: { follows: true, rests: ["Pip is tired."], proof } }] })[0];
  assert.deepEqual(ask(one).steps, []); assert.equal(ask(two).steps.length, 2); assert.deepEqual(ask(one).v.khora.tail, [VOICES.khora.yours]);
});

test("what was just told is said back in the voice, only when the plain reply is exactly that", () => {
  const r = { said: [{ act: "statement", asserted: true, text: "Pip is tired." }] };
  assert.equal(fromMemory(r, "You told me: Pip is tired. I have only your word for it.")[0].v.janus.text, "Recorded: Pip is tired.");
  assert.equal(fromMemory(r, "You told me: Pip is tired. That contradicts what you said."), null);
});

test("\"not the others\" is said only when others were tried", () => {
  const ask = (tried) => fromMemory({ said: [{ act: "question", filled: [{ who: "pip", words: null, rests: ["Pip is an otter."], said: null }], tried }] })[0].v.khora.tail;
  assert.deepEqual(ask(["pip"]), [VOICES.khora.yours]); assert.deepEqual(ask(["pip", "milo"]), [VOICES.khora.others, VOICES.khora.yours]);
});

test("what this does not lay out keeps its own words", () => {
  assert.equal(fromMemory({ said: [{ act: "question", unanswered: { verdict: "clash", gaps: [] } }] }), null);
  assert.equal(fromMemory({ language: "fra", said: yes.said }), null);
  assert.deepEqual(cite({ note: "hello" }), { note: "hello" });
});

test("a dictionary meaning and a recall carry where they are from, their own words untouched", () => {
  const [d] = cite({ answer: { text: "A goat: any ruminant.", from: "Wiktionary" } }).cited;
  assert.equal(d.sources[0].label, "Wiktionary"); for (const v of Object.values(d.v)) assert.match(v.text, /A goat: any ruminant\./);
  assert.match(cite({ recall: { text: "Pip is tired.", at: "2026-12-27", yours: true } }).cited[0].v.khora.said, /“Pip is tired\.”/);
});
