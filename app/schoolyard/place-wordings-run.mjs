// place-wordings-run.mjs (place-PREREG.md, test 1): both readings of the place, on sentences neither was built from.
import fs from 'node:fs';
import { readRequest } from './read-request.mjs';
const S = JSON.parse(fs.readFileSync(new URL('./place-wordings.json', import.meta.url), 'utf8'));
const out = { old: { right: 0, invented: 0 }, new: { right: 0, invented: 0 } };
for (const { said, place } of S) {
  const got = { old: readRequest(said).place, new: readRequest(said, { weighed: true }).place };
  for (const k of ['old', 'new']) { out[k].right += got[k] === place; out[k].invented += !place && !!got[k]; }
  if (got.new !== place) console.log(`new missed  want ${JSON.stringify(place)}  got ${JSON.stringify(got.new)}  (old ${JSON.stringify(got.old)})  | ${said}`);
}
const n = S.filter((x) => !x.place).length;
for (const k of ['old', 'new']) console.log(`${k}: right on ${out[k].right} of ${S.length}; invented a place on ${out[k].invented} of ${n} sentences with none`);
