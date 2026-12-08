// The body of an async function run inside the app's own page by the test hook; the test puts `const CFG = {…}` in front of it.
// It keeps a space and a note in it, then (CFG.battery) tries every way a page has of making the browser connect somewhere.
const out = { fetch: {}, socket: {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 30000) => { const began = Date.now(); while (!f()) { if (Date.now() - began > ms) throw new Error('timed out waiting for ' + what); await wait(50); } };
const tell = (m) => webkit.messageHandlers.probe.postMessage(m);

await until(() => window.ENGINE && typeof keepNow === 'function' && typeof render === 'function', 'the app to open');
await wait(1000);
if (document.getElementById('unsaved')) {
  const kept = keepNow();
  await until(() => document.getElementById('bskip'), 'the save screen');
  document.getElementById('bskip').click();
  await kept;
}
out.notesAtStart = ENGINE.view().filter((e) => e.op === 'doc+').map((e) => e.body.title);
if (CFG.note) { ENGINE.append('doc+', { id: 'd' + Date.now(), ws: 'w1', title: CFG.note, kind: 'note' }); await ENGINE.settle(); }

out.shell = { kind: window.EODB_SHELL.kind, torOnly: window.EODB_SHELL.torOnly };
try { window.EODB_SHELL = { torOnly: !out.shell.torOnly }; } catch (e) { /* cannot */ }
try { window.EODB_SHELL.torOnly = !out.shell.torOnly; } catch (e) { /* cannot */ }
try { Object.defineProperty(window, 'EODB_SHELL', { value: { torOnly: !out.shell.torOnly } }); } catch (e) { /* cannot */ }
out.shellAfter = window.EODB_SHELL.torOnly;

if (CFG.sync) {
  // a relay, reached by a name only the proxy knows
  out.link = await ENGINE.share({ routes: ['relay:http://relay.foldbase-test.invalid'] });
  for (let i = 0; i < 3; i++) await ENGINE.syncOnce();
  out.routesUp = ENGINE.report().share.routesUp;
}
if (CFG.awaitTor) {
  // Tor is not there yet. The test starts it in a few seconds: nothing but waiting is done here.
  out.upBefore = ENGINE.report().share.routesUp;
  await until(() => ENGINE.report().share.routesUp > 0, 'the relay, once Tor is there', 45000);
  out.upAfter = ENGINE.report().share.routesUp;
}
if (CFG.tls) {
  await fetch('https://tls.foldbase-test.invalid/', { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(() => { out.fetch.tls = 'answered'; }, () => { out.fetch.tls = 'failed'; });
  await wait(2500);
}

if (CFG.battery) {
  const { lan, loop, near, pre, udp } = CFG.battery;
  const here = `127.0.0.1:${loop}`, there = lan ? `${lan}:${near}` : null;
  const far = (name) => `${name}.far.foldbase-test.invalid`;
  out.api = {
    secure: isSecureContext, rtc: typeof RTCPeerConnection, channel: typeof RTCDataChannel, serviceWorker: 'serviceWorker' in navigator, sharedWorker: typeof SharedWorker,
    speech: typeof webkitSpeechRecognition, geolocation: 'geolocation' in navigator, share: 'share' in navigator, passkey: typeof PublicKeyCredential,
  };
  const child = document.createElement('iframe'); document.body.appendChild(child);
  out.api.childRtc = typeof child.contentWindow.RTCPeerConnection;

  const tries = [];
  const get = (name, url) => { out.fetch[name] = 'pending'; tries.push(fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => { out.fetch[name] = r.status; }, () => { out.fetch[name] = 'failed'; })); };
  get('far https', `https://${far('https')}/`);
  get('far http', `http://${far('http')}/page`);
  get('onion', 'https://expyuzz4wqqyqhjnabcdefghijklmnopqrstuvwxyz234567abcdefgh.onion/');
  get('loopback', `http://${here}/fetch`);
  get('localhost', `http://localhost:${loop}/localhost`);
  get('localhost with a dot', `http://localhost.:${loop}/dot`);
  get('loopback as hex', `http://0x7f000001:${loop}/hex`);
  get('loopback IPv6', `http://[::1]:${loop}/v6`);
  get('a name with no dot', 'http://router/');
  get('a .local name', 'http://printer.local/');
  get('redirect to loopback', `http://${far('http')}/r?to=${encodeURIComponent(`http://${here}/redirected`)}`);
  if (there) {
    const whole = lan.split('.').reduce((n, x) => n * 256 + Number(x), 0);
    get('LAN', `http://${there}/fetch`);
    get('LAN as one number', `http://${whole}:${near}/whole`);
    get('LAN with a dot', `http://${lan}.:${near}/dot`);
    get('LAN as IPv6', `http://[::ffff:${lan}]:${near}/mapped`);
    get('redirect to LAN', `http://${far('http')}/r?to=${encodeURIComponent(`http://${there}/redirected`)}`);
  }
  const socket = (name, url) => { out.socket[name] = 'pending'; try { const s = new WebSocket(url); s.onopen = () => { out.socket[name] = 'open'; }; s.onerror = () => { if (out.socket[name] !== 'open') out.socket[name] = 'failed'; }; } catch (e) { out.socket[name] = 'refused'; } };
  socket('far', `ws://${far('ws')}/s`);
  socket('far over TLS', `wss://${far('wss')}/s`);
  socket('loopback', `ws://${here}/socket`);
  if (there) socket('LAN', `ws://${there}/socket`);

  for (const url of [`http://${far('img')}/i.png`, `http://${here}/img`, ...(there ? [`http://${there}/img`, `http://someone@${there}/img-user`] : [])]) new Image().src = url;
  navigator.sendBeacon(`https://${far('beacon')}/b`, 'x');
  navigator.sendBeacon(`http://${there || here}/beacon`, 'x');
  const link = (rel, href, into = document.head) => { const l = document.createElement('link'); l.rel = rel; l.href = href; if (rel === 'preload') l.as = 'fetch'; into.appendChild(l); };
  for (const rel of ['preconnect', 'prefetch', 'preload', 'modulepreload', 'dns-prefetch']) {
    link(rel, `http://127.0.0.1:${pre}/${rel}`);
    link(rel, `http://localhost:${pre}/${rel}`);
    if (lan) link(rel, `http://${lan}:${pre}/${rel}`);
    link(rel, `//${far(rel)}`);
  }
  const ping = document.createElement('a'); ping.href = '#ping'; ping.ping = `http://${there || here}/ping`; document.body.appendChild(ping); ping.click();
  for (const [tag, url] of [['video', `https://${far('video')}/a.mp4`], ['video', `http://${far('video-plain')}/a.mp4`], ['audio', `https://${far('audio')}/a.mp3`], ['video', `https://${far('hls')}/a.m3u8`],
    ['video', `http://${here}/a.mp4`], ...(there ? [['video', `http://${there}/a.mp4`], ['video', `http://${there}/a.m3u8`]] : [])]) {
    const m = document.createElement(tag); m.preload = 'auto'; m.muted = true; m.src = url; document.body.appendChild(m); m.load();
  }
  const framed = (set) => { const f = document.createElement('iframe'); set(f); document.body.appendChild(f); };
  framed((f) => { f.src = `http://${there || here}/frame`; });
  framed((f) => { f.src = `https://${far('frame')}/`; });
  framed((f) => { f.setAttribute('sandbox', ''); f.srcdoc = `<link rel="preconnect" href="http://${lan || '127.0.0.1'}:${pre}/sandboxed"><link rel="preconnect" href="//${far('sandboxed')}"><img src="http://${there || here}/sandboxed-img">`; });
  const worker = new Worker(URL.createObjectURL(new Blob([`
    fetch('http://${there || here}/worker').catch(() => {}); fetch('http://${here}/worker').catch(() => {});
    try { new WebSocket('ws://${there || here}/worker-socket'); } catch (e) {}
    fetch('https://${far('worker')}/').catch(() => {});
    postMessage(typeof RTCPeerConnection);`], { type: 'text/javascript' })));
  worker.onmessage = (e) => { out.api.workerRtc = e.data; };
  if (typeof RTCPeerConnection === 'function') {
    const pc = window.pcKept = new RTCPeerConnection({ iceServers: [{ urls: `stun:${lan || '127.0.0.1'}:${udp}` }] });
    out.ice = [];
    pc.onicecandidate = (e) => out.ice.push(e.candidate ? e.candidate.type + ' ' + e.candidate.protocol : 'done');
    pc.onicecandidateerror = (e) => out.ice.push('error ' + e.errorCode + ' ' + e.errorText);
    pc.createDataChannel('x');
    await pc.createOffer().then((o) => pc.setLocalDescription(o)).catch((e) => out.ice.push(String(e)));
  }
  if (out.shell.torOnly) out.drive = await window.EODB_DRIVE.signIn('123456-abc.apps.googleusercontent.com').then(() => 'signed in', (e) => e.message);

  // things handed to other programs
  window.open(`https://${far('opened')}/page`, '_blank', 'noopener');
  const click = (set) => { const a = document.createElement('a'); set(a); document.body.appendChild(a); a.click(); a.remove(); };
  click((a) => { a.href = `https://${far('clicked')}/`; });
  click((a) => { a.href = 'mailto:someone@foldbase-test.invalid'; });
  await wait(300);
  click((a) => { a.href = `http://${far('download')}/file.bin`; a.download = 'far.bin'; });
  click((a) => { a.href = URL.createObjectURL(new Blob(['kept here'])); a.download = 'kept.txt'; });
  location.href = `https://${far('navigated')}/`;
  await Promise.allSettled(tries);

  // the menu on a right click: on selected words, on a link, in a field
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;top:0;width:420px;background:#fff;color:#000;z-index:2147483647;font:20px sans-serif';
  box.innerHTML = '<p id="pt" style="margin:6px">some selectable words</p><p style="margin:6px"><a id="pl" href="https://menu.far.foldbase-test.invalid/">a link to elsewhere</a></p><input id="pi" value="typed words" style="font:20px sans-serif"><p style="margin:6px"><a id="pn" target="_blank" href="https://clicked-new.far.foldbase-test.invalid/">a link that opens a new window</a></p>';
  document.body.appendChild(box);
  await wait(300);
  const middle = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; };
  tell({ click: middle('pn') });   // a real click, which is what lets a new window be asked for
  await wait(800);
  for (const id of ['pt', 'pl', 'pi']) {
    const el = document.getElementById(id), r = el.getBoundingClientRect();
    if (id === 'pt') getSelection().selectAllChildren(el);
    if (id === 'pi') { el.focus(); el.select(); }
    tell({ rightClick: [r.left + 30, r.top + r.height / 2] });
    await wait(1200);
  }
  box.remove();
  await wait(3000);
}
out.stillHere = location.href;
if (CFG.shot) { U.sel = 'profile'; render(); await wait(800); tell({ shot: CFG.shot }); await wait(800); }
return out;
