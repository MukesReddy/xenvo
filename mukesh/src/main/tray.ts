import { Menu, Tray, nativeImage, type NativeImage } from 'electron';
import fs from 'node:fs';

export interface TrayDeps {
  iconPath: string;
  onToggle: () => void;
  onNewChat: () => void;
  onStopAutotype: () => void;
  onOpenProviders: () => void;
  onQuit: () => void;
}

export function loadTrayIcon(iconPath: string): NativeImage {
  if (fs.existsSync(iconPath)) {
    const image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) return image.resize({ width: 16, height: 16 });
  }
  // Fallback: a 1x1 transparent image keeps the tray functional even if the
  // packaged resources are damaged.
  return nativeImage.createEmpty();
}

export class AppTray {
  private readonly tray: Tray;
  private readonly deps: TrayDeps;
  private autotypeRunning = false;

  constructor(deps: TrayDeps) {
    this.deps = deps;
    this.tray = new Tray(loadTrayIcon(deps.iconPath));
    this.tray.setToolTip('Mukesh');
    this.tray.on('click', () => this.deps.onToggle());
    this.tray.on('double-click', () => this.deps.onToggle());
    this.render();
  }

  setAutotypeRunning(running: boolean): void {
    if (this.autotypeRunning === running) return;
    this.autotypeRunning = running;
    this.tray.setToolTip(running ? 'Mukesh — typing in progress' : 'Mukesh');
    this.render();
  }

  setVisibleWindow(visible: boolean): void {
    this.render(visible);
  }

  private render(windowVisible = false): void {
    const menu = Menu.buildFromTemplate([
      {
        label: windowVisible ? 'Hide Mukesh' : 'Show Mukesh',
        click: () => this.deps.onToggle(),
      },
      { type: 'separator' },
      { label: 'New chat', click: () => this.deps.onNewChat() },
      { label: 'Providers…', click: () => this.deps.onOpenProviders() },
      {
        label: this.autotypeRunning ? 'Stop typing' : 'Stop typing (idle)',
        enabled: this.autotypeRunning,
        click: () => this.deps.onStopAutotype(),
      },
      { type: 'separator' },
      { label: 'Quit Mukesh', click: () => this.deps.onQuit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    this.tray.destroy();
  }
}
