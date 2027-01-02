// use-frame.mjs: writes app/use-frame.html, the frame an app made in Foldbase runs in, from apprun.mjs. test/maker.test.mjs fails when it is out of date.
//   node tools/use-frame.mjs
import fs from 'node:fs';
import { framePage } from '../app/apprun.mjs';
fs.writeFileSync(new URL('../app/use-frame.html', import.meta.url), framePage() + '\n');
