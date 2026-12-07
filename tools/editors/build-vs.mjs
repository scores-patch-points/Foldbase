// the VS Code editor and its language workers, built into app/vendor/editors
import * as esbuild from 'esbuild';
const out = '../../app/vendor/editors';
const common = { bundle: true, format: 'esm', minify: true, target: ['es2022'], legalComments: 'linked', loader: { '.ttf': 'dataurl' }, logLevel: 'warning' };
await esbuild.build({ ...common, entryPoints: { 'code-vs': 'code-vs.js' }, outdir: out });
const w = 'node_modules/monaco-editor/esm/vs';
await esbuild.build({ ...common, outdir: out, entryPoints: {
  'vs-editor.worker': `${w}/editor/editor.worker.js`, 'vs-html.worker': `${w}/language/html/html.worker.js`, 'vs-css.worker': `${w}/language/css/css.worker.js`,
  'vs-json.worker': `${w}/language/json/json.worker.js`, 'vs-ts.worker': `${w}/language/typescript/ts.worker.js` } });
