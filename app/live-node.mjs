#!/usr/bin/env node
// live-node.mjs: a live stream that is sealed before it leaves this computer, so that whatever carries it (a relay, a tunnel, a server you do not run) cannot see it, and a viewer needs the password.
//   node app/live-node.mjs relay [--port 8896] [--host 127.0.0.1]         a blind relay (live-relay.mjs) on its own; or `node app/watch-node.mjs --live` to carry live streams and watch links on one address
//   FB_LIVE_PASSWORD=... node app/live-node.mjs publish --relay https://relay.example --input /path/to/video.mp4 [--loop] [--kbps 1500]
//   node app/live-node.mjs publish --relay ... --input "0:0" --format avfoundation --generate     a camera and microphone on a Mac, with a password made for you (printed once)
// The password comes from FB_LIVE_PASSWORD, --password-file, or --generate (100 bits, printed once). It is never taken from the command line, where other programs on this computer could read it.
import fs from 'node:fs'; import http from 'node:http'; import { randomBytes } from 'node:crypto'; import { pathToFileURL } from 'node:url';
import { makeLiveRelay } from './live-relay.mjs'; import { publish } from './live-publish.mjs'; import { toolPaths } from './prepare.mjs';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';      // 32 symbols: 20 of them are 100 bits
export const generatePassword = () => { const b = randomBytes(20); let s = ''; for (let i = 0; i < 20; i++) s += ALPHABET[b[i] & 31]; return s.match(/.{5}/g).join('-'); };   // regex-ok: grouping a password, not language
export function makeLiveOnlyServer() {
  const relay = makeLiveRelay(); const server = http.createServer((req, res) => { let u; try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); } relay.handle(req, res, u).then((done) => { if (!done) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); } }, () => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
  server.on('close', () => relay.close()); return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...args] = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  if (cmd === 'relay') { const port = Number(opt('--port', 8896)), host = opt('--host', '127.0.0.1'), s = makeLiveOnlyServer(); s.listen(port, host, () => console.log(`blind relay on http://${host}:${s.address().port}: sealed bytes only, in memory`)); process.on('SIGINT', () => { s.close(); process.exit(0); }); }
  else if (cmd === 'publish') {
    const relay = opt('--relay'), input = opt('--input'), ffmpeg = toolPaths(process.env).ffmpeg; if (!relay || !input) { console.error('live-node publish: --relay and --input are needed'); process.exit(2); } if (!ffmpeg) { console.error('live-node publish: ffmpeg is not here (set FOLDBASE_FFMPEG or put it on the PATH)'); process.exit(2); }
    let password = process.env.FB_LIVE_PASSWORD || (opt('--password-file') ? fs.readFileSync(opt('--password-file'), 'utf8').trim() : ''), generated = false; if (!password && args.includes('--generate')) { password = generatePassword(); generated = true; }
    if (!password) { console.error('live-node publish: a password is required: set FB_LIVE_PASSWORD, give --password-file, or say --generate'); process.exit(2); }
    const s = await publish({ relay, password, input, ffmpeg, format: opt('--format'), loop: args.includes('--loop'), kbps: opt('--kbps') ? Number(opt('--kbps')) : undefined, onEvent: (e) => { if (e.type === 'dropped') console.error(`chunk ${e.index} dropped: ${e.why}`); } });
    console.log(`live: ${String(relay).replace(/\/+$/, '')}/live/${s.id}`); if (generated) console.log(`password (shown once, told to viewers some other way than this link): ${password}`); else console.log('password: the one you set');   // regex-ok: a trailing slash
    process.on('SIGINT', () => s.stop()); s.done.then((r) => { console.log(`ended after ${r.chunks} chunks`); process.exit(0); }, (e) => { console.error(`live-node publish: ${e.message}`); process.exit(1); });
  } else { console.error('usage: live-node.mjs relay | publish   (see the top of this file)'); process.exit(2); }
}
