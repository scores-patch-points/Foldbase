// elinor-door-figures.test.mjs: every figure can be pressed, so every one must be found, whole (figures.js). That each opens its source is looked at in a browser
import test from "node:test"; import assert from "node:assert/strict"; await import("../elinor/chat/figures.js"); const of = (t) => globalThis.figuresIn(t).map((f) => f.t);
test("a day is one figure, a span of years is one, and so is a share", () => { assert.deepEqual(of("He was born on 14 December 1546 and died on October 24, 1601."), ["14 December 1546", "October 24, 1601"]); assert.deepEqual(of("479 of 489 (98%), in 1889–1907"), ["479", "489", "98%", "1889–1907"]); });
test("big numbers stay whole, however they are parted", () => assert.deepEqual(of("1,504 rows, 3.5 m, 12 000 people"), ["1,504", "3.5", "12 000"]));
test("other ways of writing a day", () => assert.deepEqual([of("né le 7 novembre 1867 à Varsovie"), of("1867年11月7日に生まれ")], [["7 novembre 1867"], ["1867年11月7日"]]));
test("a figure that is a part of a name is none, and where each stands is told", () => { assert.deepEqual(of("H2O and CO2 and B12x"), []); const [f] = globalThis.figuresIn("It has 86 protons."); assert.deepEqual(f, { at: 7, t: "86" }); });
