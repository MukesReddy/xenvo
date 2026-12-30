import { BrowserWindow, shell } from 'electron';

export interface MainWindowOptions {
  preloadPath: string;
  /** `app://bundle/index.html` in production, or the Vite URL in development. */
  rendererUrl: string;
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

  const origin = new URL(options.rendererUrl).origin;

  window.webContents.on('will-navigate', (event, url) => {
    // Only the application's own origin may navigate the window. Anything else
    // is opened in the system browser (links) or simply dropped.
    if (new URL(url).origin !== origin) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  void window.loadURL(options.rendererUrl);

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
