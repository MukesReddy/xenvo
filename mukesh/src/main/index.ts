import { app, BrowserWindow, globalShortcut, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { appPaths, ensureDir } from './paths';
import { Logger } from './logger';
import { AesCipher } from './aesCipher';
import type { Cipher } from './secureStore';
import { createServices, type Services } from './services';
import { createMainWindow, getMainWindow, hideMainWindow, toggleMainWindow } from './window';
import { HotkeyManager, type HotkeyAction } from './hotkeys';
import { AppTray } from './tray';
import { AutotypeIndicator } from './indicator';
import { registerAppProtocol, registerAppSchemePrivileges, rendererUrl } from './appProtocol';
import { broadcastEvent, diagnosticsPayload, registerIpc } from './ipc';
import { IPC } from '../shared/ipc';
import type { AppInfo } from '../shared/types';

const isDev = Boolean(process.env.MUKESH_DEV_SERVER);
let isQuitting = false;
let tray: AppTray | null = null;
let indicator: AutotypeIndicator | null = null;
let services: Services | null = null;
let hotkeys: HotkeyManager | null = null;
let logger: Logger | null = null;

app.setAppUserModelId('com.mukesh.assistant');

// Privileged schemes must be declared before the app becomes ready, and only
// when the packaged bundle (not the Vite dev server) is being loaded.
if (!isDev) registerAppSchemePrivileges();

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = getMainWindow();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });

  void app.whenReady().then(bootstrap).catch((error: unknown) => {
    // Nothing is available to report to yet; write to stderr as a last resort.
    console.error('Mukesh failed to start:', error);
    app.quit();
  });
}

function resolveCipher(root: string): { cipher: Cipher; osBacked: boolean; backend: string } {
  const fallbackPath = path.join(root, 'storage.key');
  const useOs = (() => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  })();
  if (useOs) {
    const backendName =
      process.platform === 'win32'
        ? 'Windows DPAPI (safeStorage)'
        : process.platform === 'darwin'
          ? 'macOS Keychain (safeStorage)'
          : 'libsecret / kwallet (safeStorage)';
    return {
      osBacked: true,
      backend: backendName,
      cipher: {
        backend: backendName,
        osBacked: true,
        encrypt: (plaintext: string) => `os.${safeStorage.encryptString(plaintext).toString('base64')}`,
        decrypt: (payload: string) => {
          if (!payload.startsWith('os.')) throw new Error('Not an OS-backed payload');
          return safeStorage.decryptString(Buffer.from(payload.slice(3), 'base64'));
        },
      },
    };
  }
  const aes = new AesCipher(fallbackPath);
  return {
    osBacked: false,
    backend: aes.backend,
    cipher: {
      backend: aes.backend,
      osBacked: false,
      encrypt: (plaintext: string) => aes.encrypt(plaintext),
      decrypt: (payload: string) => aes.decrypt(payload),
    },
  };
}

async function bootstrap(): Promise<void> {
  // E2E runs and portable installs can redirect all state with one env var.
  const paths = appPaths(process.env.MUKESH_USER_DATA || undefined);
  logger = new Logger({ directory: ensureDir(paths.logs), level: 'info' });
  logger.info('starting Mukesh', {
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    packaged: app.isPackaged,
  });

  process.on('uncaughtException', (error) => logger?.error('uncaught exception', { message: error.message }));
  process.on('unhandledRejection', (reason) =>
    logger?.error('unhandled rejection', { reason: String(reason) }),
  );

  const { cipher, osBacked, backend } = resolveCipher(paths.root);
  const preloadPath = path.join(__dirname, '../preload/index.js');
  const indicatorPreload = path.join(__dirname, '../preload/indicator.js');
  const rendererDirectory = path.join(__dirname, '../renderer');

  services = createServices(
    {
      openExternal: (url: string) => shell.openExternal(url),
      onAutotypeEvent: (event) => {
        broadcastEvent(IPC.autotypeEvent, event);
        if (event.type === 'status' || event.type === 'done' || event.type === 'blocked') {
          indicator?.update(event.status);
        }
      },
      onAutotypeRunState: (running) => {
        tray?.setAutotypeRunning(running);
        if (running) {
          indicator?.show(services?.autotypeStatus() ?? {
            state: 'running',
            progress: 0,
            total: 0,
            backend: 'unknown',
          });
          hotkeys?.holdAbort(() => services?.autotype.stop());
        } else {
          hotkeys?.releaseAbort();
          setTimeout(() => indicator?.hide(), 1200);
        }
      },
      onOAuthState: (state) => {
        broadcastEvent(IPC.oauthEvent, state);
      },
    },
    paths,
    logger,
  );

  try {
    indicator = new AutotypeIndicator({
      pageUrl: rendererUrl('indicator.html'),
      preloadPath: indicatorPreload,
    });
  } catch (error) {
    logger?.warn('autotype indicator unavailable', { message: (error as Error).message });
    indicator = null;
  }

  const options = services.settings.get();
  const devServerUrl = process.env.MUKESH_DEV_SERVER;
  if (!devServerUrl) registerAppProtocol(rendererDirectory);

  const window = createMainWindow({
    preloadPath,
    rendererUrl: devServerUrl ?? rendererUrl('index.html'),
    showOnCreate: !options.launchMinimized,
    onCloseRequested: (event) => {
      const settings = services?.settings.get();
      if (!isQuitting && settings?.closeToTray) {
        event.preventDefault();
        hideMainWindow();
        tray?.setVisibleWindow(false);
      }
    },
  });

  window.on('minimize', () => {
    // Electron cannot cancel a minimise, so the window is hidden right after it
    // happens, which is what "minimise to tray" means to the user.
    if (services?.settings.get().minimizeToTray) {
      hideMainWindow();
      tray?.setVisibleWindow(false);
    }
  });
  window.on('show', () => tray?.setVisibleWindow(true));
  window.on('hide', () => tray?.setVisibleWindow(false));

  hotkeys = new HotkeyManager({
    globalShortcut,
    logger,
    onAction: (action: HotkeyAction) => handleHotkey(action),
  });
  const registration = hotkeys.apply(services.settings.get().hotkeys);
  if (registration.conflicts.length > 0) {
    logger.warn('some hotkeys were not registered', { conflicts: registration.conflicts });
  }

  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '../../build/icon.png');
  const trayOptions = {
    iconPath,
    onToggle: () => toggleMainWindow(),
    onNewChat: () => {
      showMainWindowSafely();
      broadcastEvent(IPC.appNavigate, { view: 'chat', newChat: true });
    },
    onStopAutotype: () => services?.autotype.stop(),
    onOpenProviders: () => {
      showMainWindowSafely();
      broadcastEvent(IPC.appNavigate, { view: 'providers' });
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  };

  try {
    tray = new AppTray(trayOptions);
  } catch (error) {
    // A locked-down desktop session may refuse to create a tray icon. The app
    // still works; the window behaviour simply degrades to normal taskbar use.
    logger?.warn('tray icon unavailable', { message: (error as Error).message });
    tray = null;
  }

  registerIpc({
    services,
    hotkeys,
    appInfo: () =>
      buildAppInfo(services as Services, { osBacked, backend, logPath: logger?.filePath ?? paths.logs }),
    quit: () => {
      isQuitting = true;
      app.quit();
    },
    openLogsFolder: async () => {
      await shell.openPath(paths.logs);
    },
    writeDiagnostics: async () => {
      const target = path.join(paths.root, `diagnostics-${Date.now()}.json`);
      const payload = diagnosticsPayload(
        services as Services,
        buildAppInfo(services as Services, {
          osBacked,
          backend,
          logPath: logger?.filePath ?? paths.logs,
        }),
        {
          hotkeysRegistered: hotkeys?.activeAccelerators() ?? [],
          hotkeyConflicts: hotkeys?.conflictCount ?? 0,
          trayCreated: Boolean(tray),
          indicatorCreated: Boolean(indicator),
          windows: BrowserWindow.getAllWindows().length,
        },
      );
      fs.writeFileSync(target, payload, { mode: 0o600 });
      shell.showItemInFolder(target);
      return target;
    },
    onDataWiped: (scope) => {
      // The renderer re-reads settings and providers in response to this event.
      broadcastEvent(IPC.appDataWiped, { scope });
    },
  });

  services.settings.subscribe((settings) => {
    logger?.setLevel(settings.logLevel);
  });

  app.on('activate', () => showMainWindowSafely());
  app.on('before-quit', () => {
    isQuitting = true;
    services?.shutdown();
    hotkeys?.dispose();
    indicator?.destroy();
    tray?.destroy();
    logger?.info('Mukesh exiting');
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !services?.settings.get().closeToTray) app.quit();
  });

  logger.info('Mukesh ready', { encryption: backend, osBacked, dev: isDev });
}

function showMainWindowSafely(): void {
  const window = getMainWindow();
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function handleHotkey(action: HotkeyAction): void {
  switch (action) {
    case 'toggleWindow':
      toggleMainWindow();
      break;
    case 'newChat':
      showMainWindowSafely();
      broadcastEvent(IPC.appNavigate, { view: 'chat', newChat: true });
      break;
    case 'autotypePause':
      if (services?.autotypeStatus().state === 'paused') services?.autotype.resume();
      else services?.autotype.pause();
      break;
    case 'autotypeStop':
      services?.autotype.stop();
      hotkeys?.releaseAbort();
      break;
    default:
      break;
  }
}

function buildAppInfo(
  serviceContainer: Services,
  extra: { osBacked: boolean; backend: string; logPath: string },
): AppInfo {
  const driver = serviceContainer.driverInfo;
  return {
    name: 'Mukesh',
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    isPackaged: app.isPackaged,
    userDataPath: serviceContainer.paths.root,
    logPath: extra.logPath,
    encryption: { osBacked: extra.osBacked, backend: extra.backend },
    autotype: { available: driver.available, backend: driver.backend, detail: driver.detail },
  };
}
