'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('vault', { do: (what, value) => ipcRenderer.invoke('foldbase:vault', what, value), changed: (f) => { ipcRenderer.on('foldbase:vault:changed', (_e, s) => f(s)); } });
