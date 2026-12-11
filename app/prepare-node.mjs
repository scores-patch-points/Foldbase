#!/usr/bin/env node
// prepare-node.mjs: run this beside serve.mjs on the machine that holds your videos. It prepares every video that arrives in the folders you name (FOLDBASE_VIDEO_DIRS or --dirs), one at a time,
// in the background, at the lowest priority, and never delays playing the original. Running it IS the opt-in for watching folders; the owner's off switch in Settings (prepare-settings.mjs) still stops it, and so does a video left out.
//   node app/prepare-node.mjs [--dirs /a:/b] [--once]        --once: prepare what is there now and exit
// Pause: create <home>/prepare.pause (default ~/.foldbase/prepare.pause); remove it to go on. Tools: see app/prepare.mjs (FOLDBASE_PREPARE_TOOLS points at a Slate bin folder built with slate doctor --build).
import path from 'node:path'; import { PrepareQueue, canPrepare, pauseFile, videoDirs } from './prepare-queue.mjs'; import { PREPARE_VERSION } from './prepare.mjs';
const args = process.argv.slice(2), at = args.indexOf('--dirs'), once = args.includes('--once'); if (at >= 0) process.env.FOLDBASE_VIDEO_DIRS = args[at + 1] || '';
const c = canPrepare(process.env); if (!c.ok) { console.error('prepare-node: not starting: ' + c.why); process.exit(3); }
const q = new PrepareQueue({ onEvent: (e) => { if (e.type === 'start') console.log(`preparing ${path.basename(e.file)} (${PREPARE_VERSION})`); else if (e.type === 'segment') console.log(`  ${path.basename(e.file)}: segment ${e.segment + 1}/${e.of}`); else if (e.type === 'paused' || e.type === 'resumed') console.log(`  ${e.type}`); else if (e.type === 'result') console.log(`${e.state}: ${path.basename(e.file)}${e.why ? ' (' + e.why + ')' : ''}${e.error ? ' ' + e.error : ''}`); } });
const r = q.start(); console.log(`watching ${videoDirs().join(', ')}; pause with: touch ${pauseFile()}`);
if (once) { await q.idle(); await new Promise((res) => setTimeout(res, 100)); await q.idle(); q.stop(); console.log(JSON.stringify(q.summary())); process.exit(q.results.some((x) => x.state === 'failed') ? 1 : 0); }
process.on('SIGINT', () => { q.stop(); process.exit(0); });
