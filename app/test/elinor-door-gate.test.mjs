// gate.test.mjs — janus's mark that a question is about the asker settles nothing: the library is asked before she says she has no way to know.
// The records are shaped as ask.mjs gives them; the same sayings were run through the whole chat by hand when this was written (2026-12-25).
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import { settles, beyond } from "../elinor/chat/gate.mjs";
const q = (more) => ({ said: [{ act: "question", text: "", asksWho: false, alone: true, unanswered: { verdict: "open", gaps: [{ gap: "nothing_told" }] }, ...more }] });
test("a question marked as about the asker is not settled by the mark", () => { for (const about of ["asker", "here_and_now"]) { const r = q({ about }); assert.equal(settles(r), false); assert.equal(beyond(r), true); } });
test("an unmarked open question is neither settled nor beyond her", () => { const r = q({}); assert.equal(settles(r), false); assert.equal(beyond(r), false); });
test("what is answered from what was told is settled, marked or not", () => { for (const about of [undefined, "asker"]) assert.equal(settles({ said: [{ act: "question", about, answer: { follows: true } }] }), true); });
test("a clash the question rests on is settled, and is not said to be beyond her", () => { const r = q({ about: "asker", unanswered: { verdict: "clash", gaps: [], clash: [] } }); assert.equal(settles(r), true); assert.equal(beyond(r), false); });
test("the chat asks the library before it says she has no way to know", () => { const order = fs.readFileSync(new URL("../elinor/chat/chat.mjs", import.meta.url), "utf8").split("const CAN = [")[1].split("]")[0].split(",").map((x) => x.trim()); assert.ok(order.indexOf("fromFiles") === 0 && order.indexOf("settled") === 1 && order.indexOf("fromLibrary") > 0 && order.indexOf("noWay") > order.indexOf("fromLibrary") && order.indexOf("noWay") > order.indexOf("meaning.say") && order.indexOf("noWay") > order.indexOf("telling.say")); });
test("\"Why?\" asks what her last answer rests on: that is hers to give, and the library is not asked", () => { const r = q({ again: { act: "question", answer: { follows: true, rests: ["a.", "b."] } } }); assert.equal(settles(r), true); });
test("in any language, what the talk itself gives is said before anything is looked up, and a look-up begun early does not speak over a talk that holds an earlier saying", () => {
  const src = fs.readFileSync(new URL("../elinor/chat/chat.mjs", import.meta.url), "utf8"), other = src.split("const english = heard.language === \"eng\"; if (!english) {")[1].split("if (!done) for (const can of english")[0];
  assert.ok(other.indexOf("given(heard)") > 0 && other.indexOf("given(heard)") < other.indexOf("early && await early") && other.indexOf("given(heard)") > other.indexOf("ownFirst(talk, text, out, heard)"), "a person's own texts, then what the talk gives, then the look-up");
  assert.ok(src.includes("const kept = ownFirst || nth > 1 ? [] : null;"), "from the second saying of a talk on, what is looked up early is held back until the hearing is done");
});

