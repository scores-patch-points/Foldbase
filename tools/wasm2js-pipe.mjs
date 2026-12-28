// wasm2js-pipe.mjs: app/vendor/pipe/libcurl.asm.mjs from libcurl.wasm, for a web view that runs no WebAssembly (no-wasm.mjs). Run again whenever libcurl.wasm changes.
//   node tools/wasm2js-pipe.mjs <folder of an unpacked binaryen npm package>        (binaryen 134, Apache-2.0; not part of this repo)
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const pipe = fileURLToPath(new URL('../app/vendor/pipe/', import.meta.url)), wasm = `${pipe}libcurl.wasm`;
const made = execFileSync(process.execPath, [`${process.argv[2]}/bin/wasm2js`, '--all-features', '-O2', wasm], { encoding: 'utf8', maxBuffer: 64 << 20 });
const end = made.indexOf('var retasmFunc = asmFunc({');
if (end < 0) throw new Error('wasm2js wrote something else than expected');
const body = made.slice(0, end).split('\n').filter((l) => !l.startsWith('import * as ')).join('\n');
fs.writeFileSync(`${pipe}libcurl.asm.mjs`, `// libcurl.wasm as plain JavaScript (tools/wasm2js-pipe.mjs, binaryen wasm2js -O2), for a web view that runs no WebAssembly. LICENSE as beside it.
// from libcurl.wasm sha256 ${createHash('sha256').update(fs.readFileSync(wasm)).digest('hex')}
${body}export default (imports) => asmFunc(imports);
`);
