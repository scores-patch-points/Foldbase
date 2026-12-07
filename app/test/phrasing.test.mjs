// Ask over many wordings: the table-counting step in the page and then the chat's reading of the notes, as ask() runs them.
// Only wordings that share a word with a note, and questions the notes do not answer. Wordings that share none are a known gap (not asserted here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Chat from '../vendor/chat/index.mjs';

const NOTES = [["pet", "the name of my pet", "Harold"], ["locker", "my locker code", "Zanzibar-4471"], ["rent", "Rent", "I pay 1450 dollars to Marcy on the first of each month."], ["dentist", "Dentist", "Dr. Okafor, 12 Elm Street. Next cleaning is March 3."], ["wifi", "wifi", "Network Bluebird, password correct-horse-9."], ["car", "Car", "The Subaru is due for an oil change at 60,000 miles."]];
const ASKED = [["pet", "Harold", "what's the name of my pet?"], ["pet", "Harold", "my pet's name?"], ["pet", "Harold", "what is my pet called"], ["pet", "Harold", "remind me what I named my pet"], ["pet", "Harold", "Pet name please"], ["locker", "Zanzibar", "what is my locker code?"], ["locker", "Zanzibar", "code for the locker?"], ["locker", "Zanzibar", "how do I open my locker"], ["rent", "1450", "how much is rent?"], ["rent", "1450", "what do I pay for rent"], ["rent", "1450", "when is rent due"], ["rent", "Marcy", "who do I pay?"], ["dentist", "Okafor", "who is my dentist?"], ["dentist", "Okafor", "where is the dentist"], ["dentist", "March 3", "when is my next cleaning?"], ["wifi", "correct-horse", "what's the wifi password?"], ["wifi", "correct-horse", "how do I get on the wifi"], ["car", "60,000", "when is the oil change due?"], ["car", "60,000", "how many miles until the oil change"], ["", "", "what is my blood type?"], ["", "", "how much is my mortgage?"], ["", "", "who is my landscaper?"], ["pet", "Harold", "do you know my pet's name?"], ["pet", "Harold", "name of the pet"], ["pet", "Harold", "whats my pet named?"], ["locker", "Zanzibar", "locker combination?"], ["locker", "Zanzibar", "can you tell me the code to my locker"], ["locker", "Zanzibar", "I forgot my locker code"], ["rent", "1450", "how many dollars do I pay each month?"], ["rent", "1450", "what's the monthly rent"], ["rent", "1450", "rent amount"], ["dentist", "Okafor", "which doctor is the dentist"], ["dentist", "Okafor", "give me my dentist's name"], ["dentist", "Elm", "what's the dentist's address?"], ["wifi", "Bluebird", "which network is the wifi"], ["wifi", "Bluebird", "wifi name?"], ["car", "60,000", "what mileage is the Subaru's oil change"], ["car", "60,000", "how soon does my car need oil"], ["", "", "what is my passport number?"], ["", "", "when is my flight?"], ["", "", "how many cats do I have?"]];
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)));
const docs = NOTES.map(([id, title, text]) => ({ id, title, kind: 'note', blocks: [{ x: text }] }));
const mech = new Function('wsTables', 'wsDocs', 'D', 'U', 'READS', 'blkText', 'W', 'srcOf', 'fmtSize',
  cut('const ASK_STOP=', 'const curChat=') + cut('function defVoid(', 'function mechCross(') + 'return (q)=>{const r=evaAgainst(defVoid(q),[]);return r.filled?r.answer:null;};')(
  () => [], () => docs, { files: [], docs }, { ws: 'w' }, () => [], (d) => d.blocks.map((b) => b.x).join(' '), () => ({ name: 'w' }), () => null, String);
const view = { docs: docs.map((d) => ({ id: d.id, title: d.title, kind: 'note', paras: [d.blocks[0].x] })), tables: [], files: [] };
const values = ['Harold', 'Zanzibar', '1450', 'Okafor', 'correct-horse', '60,000'];

for (const [note, want, q] of ASKED) test((note ? 'answers: ' : 'refuses: ') + q, async () => {
  assert.equal(mech(q), null, 'the counting step must leave this to the notes');
  const r = await Chat.ask({ q, view });
  if (!note) return assert.ok(!values.some((v) => r.answer.includes(v)), r.answer);
  assert.ok(r.answer.includes(want), r.answer); assert.ok(r.cites.includes('doc:' + note), r.answer);
});
