'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('foldbaseMove', { ask: (...a) => ipcRenderer.invoke('foldbase:move', ...a) });
