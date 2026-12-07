import * as esbuild from 'esbuild';
const out = '../../app/vendor/editors';
await esbuild.build({ entryPoints: { docs: 'docs.jsx', sheets: 'sheets.js', view: 'view.js', edit: 'edit.js', 'edit-docx': 'edit-docx.jsx', 'edit-pdf': 'edit-pdf.js', 'pdf-text': 'pdf-text.js', crypto: 'crypto.js', calendar: 'calendar.js' }, outdir: out, bundle: true, format: 'esm', minify: true, target: ['es2020'], legalComments: 'linked',
  define: { 'process.env.NODE_ENV': '"production"' }, jsx: 'automatic', loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl' }, logLevel: 'warning' });
import fs from 'node:fs';
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', `${out}/pdf.worker.js`);
fs.copyFileSync('node_modules/pdfjs-dist/web/pdf_viewer.css', `${out}/pdf-viewer.css`);
fs.cpSync('node_modules/pdfjs-dist/web/images', `${out}/pdfimages`, { recursive: true });
fs.copyFileSync('node_modules/cropperjs/dist/cropper.min.css', `${out}/cropper.css`);
await import('./build-vs.mjs');
