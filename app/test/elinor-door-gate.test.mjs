// gate.test.mjs — janus's mark that a question is about the asker settles nothing: the library is asked before she says she has no way to know.
// The records are shaped as ask.mjs gives them; the same sayings were run through the whole chat by hand when this was written (2026-12-25).
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import { settles, beyond, firstAsked, alongside } from "../elinor/chat/gate.mjs";
const q = (more) => ({ said: [{ act: "question", text: "", asksWho: false, alone: true, unanswered: { verdict: "open", gaps: [{ gap: "nothing_told" }] }, ...more }] });
test("a question marked as about the asker is not settled by the mark", () => { for (const about of ["asker", "here_and_now"]) { const r = q({ about }); assert.equal(settles(r), false); assert.equal(beyond(r), true); } });
test("an unmarked open question is neither settled nor beyond her", () => { const r = q({}); assert.equal(settles(r), false); assert.equal(beyond(r), false); });
test("what is answered from what was told is settled, marked or not", () => { for (const about of [undefined, "asker"]) assert.equal(settles({ said: [{ act: "question", about, answer: { follows: true } }] }), true); });
test("a clash the question rests on is settled, and is not said to be beyond her", () => { const r = q({ about: "asker", unanswered: { verdict: "clash", gaps: [], clash: [] } }); assert.equal(settles(r), true); assert.equal(beyond(r), false); });
test("the chat asks the library before it says she has no way to know", () => { const order = fs.readFileSync(new URL("../elinor/chat/chat.mjs", import.meta.url), "utf8").split("const CAN = [")[1].split("]")[0].split(",").map((x) => x.trim()); assert.ok(order.indexOf("fromFiles") === 0 && order.indexOf("settled") === 1 && order.indexOf("fromLibrary") > 0 && order.indexOf("noWay") > order.indexOf("fromLibrary") && order.indexOf("noWay") > order.indexOf("meaning.say") && order.indexOf("noWay") > order.indexOf("telling.say")); });
test("\"Why?\" asks what her last answer rests on: that is hers to give, and the library is not asked", () => { const r = q({ again: { act: "question", answer: { follows: true, rests: ["a.", "b."] } } }); assert.equal(settles(r), true); });
test("in another language too, what she was told answers before what is looked up, and lets nothing of the look-up out", async () => {
  const did = [], by = (own, has, look) => firstAsked({ own: async () => (did.push("own"), own), has, open: () => did.push("open"), look: async () => (did.push("look"), look) });
  assert.equal(await by(false, true, true), "told"); assert.deepEqual(did.splice(0), ["own"]);
  assert.equal(await by(true, true, true), "own"); assert.deepEqual(did.splice(0), ["own"]);
  assert.equal(await by(false, false, true), "found"); assert.deepEqual(did.splice(0), ["own", "open", "look"]);
  assert.equal(await by(false, false, false), null);
});
test("what was told in the talk answers, and no encyclopedia is asked beside it; beside another answer it is", () => { assert.equal(alongside({ said: [{ answer: {} }] }), false); assert.equal(alongside({ said: [{ count: {} }] }), false); assert.equal(alongside({ said: [{ act: "question" }] }), true); assert.equal(alongside({ said: [], started: {} }), false); assert.equal(alongside({ said: [], supposed: {} }), false); });
