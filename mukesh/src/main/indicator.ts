import { BrowserWindow, screen } from 'electron';
import type { AutotypeStatus } from '../shared/types';

/**
 * The always-visible autotype indicator. It is deliberately:
 *  - never focusable and click-through, so it cannot steal input from the app
 *    being typed into;
 *  - always on top, so an active run can never be hidden from the user;
 *  - free of interactive controls: Esc and the stop shortcut do the work.
 */
export class AutotypeIndicator {
  private window: BrowserWindow | null = null;
  private readonly htmlPath: string;
  private readonly preloadPath: string;

  constructor(options: { htmlPath: string; preloadPath: string }) {
    this.htmlPath = options.htmlPath;
    this.preloadPath = options.preloadPath;
  }

  private create(): BrowserWindow {
    const display = screen.getPrimaryDisplay();
    const { width, height } = display.workAreaSize;
    const window = new BrowserWindow({
      width: 380,
      height: 96,
      x: Math.max(0, width - 404),
      y: Math.max(0, height - 132),
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      hasShadow: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setIgnoreMouseEvents(true);
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    void window.loadFile(this.htmlPath);
    return window;
  }

  show(status: AutotypeStatus): void {
    if (!this.window || this.window.isDestroyed()) this.window = this.create();
    this.window.showInactive();
    this.update(status);
  }

  update(status: AutotypeStatus): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send('indicator:status', status);
  }

  hide(): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.hide();
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }
}
