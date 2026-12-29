const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('voiceCompanion', {
  bootstrap: () => ipcRenderer.invoke('voice-control:bootstrap'),
  setConsent: (accepted) => ipcRenderer.invoke('voice-control:set-consent', accepted === true),
  transcribe: (payload) => ipcRenderer.invoke('voice-control:transcribe', payload || {}),
  startTask: (payload) => ipcRenderer.invoke('voice-control:start', payload || {}),
  stopTask: (payload) => ipcRenderer.invoke('voice-control:stop', payload || {}),
  status: () => ipcRenderer.invoke('voice-control:status'),
  confirm: (payload) => ipcRenderer.invoke('voice-control:confirm', payload || {}),
  saveDraft: (payload) => ipcRenderer.invoke('voice-control:save-draft', payload || {}),
  setHeight: (height) => ipcRenderer.invoke('voice-control:set-height', height),
  hide: () => ipcRenderer.invoke('voice-control:hide'),
  ready: () => ipcRenderer.send('voice-control:ready'),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('voice:event', listener);
    return () => ipcRenderer.removeListener('voice:event', listener);
  },
});
