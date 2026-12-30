/* preload.js: the one doorway between the screens and main.js. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  files: (name, ...args) => ipcRenderer.invoke('files', name, ...args),
  onUpdate: callback => { ipcRenderer.on('update', (event, update) => callback(update)); },
});
