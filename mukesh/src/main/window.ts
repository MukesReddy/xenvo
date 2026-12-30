import { BrowserWindow, shell } from 'electron';
import path from 'node:path';

export interface MainWindowOptions {
  preloadPath: string;
  rendererIndex: string;
  devServerUrl?: string;
  showOnCreate: boolean;
  onCloseRequested: (event: Electron.Event) => void;
}

let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/**
 * The main window. Renderer is fully sandboxed: no Node integration, context
 * isolation on, and every navigation or popup that is not our own UI is denied
 * (external links are handed to the system browser instead).
 */
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 940,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b0d12',
    title: 'Mukesh',
    icon: undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      devTools: !process.env.MUKESH_DISABLE_DEVTOOLS,
    },
  });

  window.once('ready-to-show', () => {
    if (options.showOnCreate) window.show();
  });

  window.on('close', options.onCloseRequested);

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    const target = options.devServerUrl ?? `file://${path.resolve(options.rendererIndex)}`;
    const allowed = options.devServerUrl ? url.startsWith(options.devServerUrl) : url.startsWith('file://');
    if (!allowed || (options.devServerUrl && !url.startsWith(options.devServerUrl)) || (!options.devServerUrl && !url.startsWith(target))) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  if (options.devServerUrl) {
    void window.loadURL(options.devServerUrl);
  } else {
    void window.loadFile(options.rendererIndex);
  }

  mainWindow = window;
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  return window;
}

export function showMainWindow(): void {
  const window = getMainWindow();
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export function hideMainWindow(): void {
  getMainWindow()?.hide();
}

export function toggleMainWindow(): void {
  const window = getMainWindow();
  if (!window) return;
  if (window.isVisible() && !window.isMinimized()) window.hide();
  else showMainWindow();
}
