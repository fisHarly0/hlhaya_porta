const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'porta',
  Object.freeze({
    status: () => ipcRenderer.invoke('porta:status'),
    saveCredential: (ref, value) => ipcRenderer.invoke('porta:save', ref, value),
    createSession: (title) => ipcRenderer.invoke('porta:create', title),
    turn: (sessionId, text, clientTurnId) => ipcRenderer.invoke('porta:turn', sessionId, text, clientTurnId),
    run: (id) => ipcRenderer.invoke('porta:run', id),
    cancel: (id) => ipcRenderer.invoke('porta:cancel', id),
  }),
);
