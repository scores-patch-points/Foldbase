'use strict';
// passkey-door.cjs: opens foldbase.org/passkey.html in the person's own browser and waits for the answer on this computer (app/passkey-door.mjs says why). A port is open on 127.0.0.1 only while waiting.
// What comes back is sealed to the page of the app, so this process passes on what it cannot read.
const http = require('node:http');

const CHANNEL = 'foldbase:passkey', WAIT_MS = 3 * 60 * 1000;   // typed gap: hand-set
const PAGE = (say) => `<!doctype html><meta charset="utf-8"><title>Foldbase</title><p style="font:16px system-ui;margin:24px">${say}</p>`;   // fixed words only
const HEAD = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" };

function createPasskeyDoor({ openExternal, page = 'https://foldbase.org/passkey.html', wait = WAIT_MS, back = () => {} }) {
  let stop = null;
  const cancel = () => { if (stop) stop(); };
  async function ask(asked) {
    cancel(); const { askText, readAsk } = await import('../app/passkey-door.mjs');
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const at = `127.0.0.1:${server.address() ? server.address().port : 0}`, u = new URL(req.url, `http://${at}`), sealed = u.searchParams.get('sealed') || '';
        if (req.method !== 'GET' || req.headers.host !== at || u.pathname !== '/passkey-back' || u.searchParams.get('state') !== asked.state || !sealed || sealed.length > 12000) { res.writeHead(404, HEAD); return res.end(PAGE('Nothing is waiting here.')); }
        res.writeHead(200, { ...HEAD, connection: 'close' }); res.end(PAGE('Go back to Foldbase. You can close this tab.'), () => end(sealed));
      });
      const timer = setTimeout(() => end(null), wait), mine = () => end(null);
      const end = (v, err) => { clearTimeout(timer); if (stop === mine) stop = null; server.close(); server.closeAllConnections(); if (err) reject(err); else { if (v) back(); resolve(v); } };
      stop = mine; server.on('error', (e) => end(null, e));
      server.listen(0, '127.0.0.1', () => {
        const text = askText({ ...asked, port: server.address().port }); if (!readAsk(text)) return end(null, new Error('That is not a passkey ask.'));
        Promise.resolve(openExternal(`${page}#${text}`)).catch((e) => end(null, e));
      });
    });
  }
  return {
    ask, cancel,
    register(ipcMain, { from, own }) {
      ipcMain.handle(CHANNEL, async (event, what, asked) => {
        const window = from(event); if (!window || window.webContents !== event.sender || !own(event.senderFrame?.url || '')) return null;
        if (what === 'cancel') { cancel(); return null; }
        try { return what === 'ask' && asked && typeof asked === 'object' ? await ask(asked) : null; } catch (e) { return { error: String((e && e.message) || e) }; }
      });
    },
  };
}
module.exports = { createPasskeyDoor, CHANNEL };
