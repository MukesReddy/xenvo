import { contextBridge, ipcRenderer } from 'electron';
import type { AutotypeStatus } from '../shared/types';

contextBridge.exposeInMainWorld('mukeshIndicator', {
  onStatus: (handler: (status: AutotypeStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: AutotypeStatus) => handler(status);
    ipcRenderer.on('indicator:status', listener);
    return () => ipcRenderer.removeListener('indicator:status', listener);
  },
});
