// Everything a sealed drive does in a folder, done in one live .phr file (app/phr-file.mjs): the same tests, with another name for where it is kept.
process.env.DRIVE_FORM = 'out.phr';
await import('./drive-write.test.mjs'); await import('./drive-shrink.test.mjs'); await import('./drive-lines.test.mjs');
