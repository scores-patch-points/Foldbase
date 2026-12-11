'use strict';
// What Foldbase's Browser screen is given to show pages with, in this app: the Chromium inside it, one native view per tab. Each call is a message to the main
// process (browser-host.cjs); what happens to a page comes back as events through `subscribe`. The page finds this as window.foldbaseHost.browser, exactly where
// it looks for it (app/index.html: openBrowser), so Browse is a real browser here and a framed one anywhere else.
const { contextBridge, ipcRenderer } = require('electron');
const CH = 'foldbase:browser:';
const call = (name, ...args) => ipcRenderer.invoke(CH + name, ...args);
const chromium = (navigator.userAgent.split('Chrome/')[1] || '').split(' ')[0];

const browser = {
  features: ['tabs', 'private', 'find', 'zoom', 'downloads', 'permissions', 'print', 'bookmarks', 'clear', 'send'],
  surface: true,
  about: [
    `Pages are drawn by Chromium${chromium ? ' ' + chromium : ''}, the engine this app is built on: one sandboxed view for each tab.`,
    'Camera, microphone, location, notifications and the like are asked for, site by site, and refused when you say no. Nothing else a page might reach for (USB, serial, HID) is offered to it.',
    'Private tabs keep nothing: their cookies and storage live in memory and are cleared when the tab closes.',
    'Not done here: blocking third-party cookies.',
  ],
  open: (tab) => call('open', tab),
  close: (id) => call('close', id),
  show: (id) => call('show', id || ''),
  bounds: (box) => call('bounds', box),
  navigate: (id, url) => call('navigate', id, url),
  action: (id, action) => call('action', id, action),
  find: (id, text, options) => call('find', id, text, !!(options && options.forward), !!(options && options.next)),
  findStop: (id) => call('action', id, 'findStop'),
  zoom: (id, _direction, factor) => call('zoom', id, factor),
  print: (id) => call('action', id, 'print'),
  answer: (request, allow) => call('answer', request, !!allow),
  download: (id, action) => call('download', id, action),
  clear: (what) => call('clear', !!(what && what.cookies), !!(what && what.cache)),
  configure: (settings) => call('configure', !!(settings && settings.keep)),
  subscribe(listener) { const f = (_event, ev) => listener(ev); ipcRenderer.on(CH + 'event', f); return () => ipcRenderer.removeListener(CH + 'event', f); },
  dispose: () => call('dispose'),
};
contextBridge.exposeInMainWorld('foldbaseHost', { browser });
