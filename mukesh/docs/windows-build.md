# Building Mukesh for Windows

Two supported paths: build on a Windows machine, or let GitHub Actions build it (no Windows machine
needed).

## Option A — GitHub Actions (no Windows machine required)

The repository contains `.github/workflows/windows.yml`. It runs on `windows-latest` and:

1. `npm ci`, `npm run typecheck`, `npm test`
2. `npm run build`
3. `npm run test:e2e` — launches the real Electron app and writes screenshots
4. `npx electron-builder --win --config electron-builder.yml --publish never`
5. Runs `npm run verify:bundle` to prove every packaged entry point, require and asset resolves
6. Uploads `mukesh-windows-installers`, `mukesh-windows-unpacked` and `mukesh-e2e-windows` artifacts

Trigger it by pushing to a branch, opening a pull request, or by hand:

```bash
gh workflow run windows.yml --ref arena/354fc49d-xenvo
gh run watch
gh run download --name mukesh-windows-installers
```

The installer is unsigned. Windows SmartScreen therefore shows “Unknown publisher” on first run: choose
**More info → Run anyway**. Signing is a deployment decision and needs your own code-signing certificate; set
`CSC_LINK` and `CSC_KEY_PASSWORD` (a base64 `.pfx` and its password) as repository secrets and remove
`CSC_IDENTITY_AUTO_DISCOVERY: false` from the workflow to enable it. No certificate is bundled or invented here.

## Option B — on a Windows 10/11 machine

Prerequisites: Windows 10 1809 or newer (x64), [Node.js 20 LTS](https://nodejs.org), and Git.

```powershell
git clone https://github.com/MukesReddy/xenxo.git
cd xeno\mukesh            # (spelling: the folder is "xenvo")
npm ci
npm run typecheck         # strict TypeScript, must be clean
npm test                  # 222 unit/integration/UI tests
npm run test:e2e          # optional: drives the real app, writes artifacts\e2e\*.png
npm run dist:win          # installer + portable exe in release\
```

`npm run dist:win` performs a production build and then packages with `electron-builder`:

| Output | Path |
| --- | --- |
| NSIS installer | `release\Mukesh-1.0.0-x64.exe` |
| Portable executable | `release\Mukesh-1.0.0-x64-portable.exe` |
| Unpacked app (for smoke tests) | `release\win-unpacked\Mukesh.exe` |

`npm run dist:win:dir` skips NSIS and only produces `win-unpacked`, which is the fastest way to check a build.

## What the packaging configuration does

| Setting | Value | Why |
| --- | --- | --- |
| `appId` | `com.mukesh.assistant` | Stable identity for shortcuts and the taskbar |
| `productName` | `Mukesh` | Window title, shortcut names, installer text |
| `asar` | `true` | Keeps thousands of small files in one archive; faster cold start |
| `files` | `dist/**/*`, `package.json`, no source maps | Only the compiled app ships |
| `extraResources` | `docs/legal` → `legal`, `build/icon.png` → `icon.png` | The tray icon is loaded from `resources\icon.png` at runtime; the legal text ships with the app |
| `win.icon` | `build/icon.ico` (16, 24, 32, 48, 64, 128, 256 px) | Explorer, taskbar, Alt-Tab and the installer each pick a size |
| `win.requestedExecutionLevel` | `asInvoker` | No UAC prompt, no elevation |
| `nsis` | `oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true` | Normal per-user install with a directory choice |
| `nsis.deleteAppDataOnUninstall` | `false` | Uninstalling must not silently delete conversations |
| `portable` | separate artifact name | Single-file build for USB sticks / quick trials |

Icons are generated from code (`npm run icon`), so no binary artwork is committed without a source.

## Installer behaviour

- Installs per user by default (`%LOCALAPPDATA%\Programs\Mukesh`); a per-machine install is possible if the
  installer is run by an administrator, but no elevation is requested by the app itself.
- Creates Start Menu and optional desktop shortcuts.
- Does **not** delete `%APPDATA%\Mukesh` on uninstall. The user removes that from **Settings → Data and
  privacy** or with Explorer.
- Leaves no services, scheduled tasks, drivers or shell extensions behind: Mukesh is a plain user-mode app.

## Verifying a build on the target machine

```powershell
# 1. Window opens, no console errors
.\release\win-unpacked\Mukesh.exe

# 2. Persistence: change theme, quit from the tray, relaunch — the theme is kept
# 3. Encryption backend: Settings → About shows "Windows DPAPI (safeStorage)"
# 4. Hotkeys: Settings → Global hotkeys shows registered combinations
# 5. Tray: right-click the tray icon → New chat / Providers / Stop typing
# 6. Diagnostics: About → Export diagnostics writes diagnostics-<ts>.json into
#    %APPDATA%\Mukesh with runtime.hotkeysRegistered, runtime.trayCreated, etc.
```

The `test:e2e` script automates steps 1–6 and saves screenshots; run it before shipping a build.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `electron.exe` download fails during `npm ci` | Corporate proxy/TLS inspection | Set `ELECTRON_GET_USE_PROXY=1`, `GLOBAL_AGENT_HTTPS_PROXY`, or install from a mirror with `ELECTRON_MIRROR` |
| `Cannot find module ... app-builder-bin` during packaging | Incomplete install | Delete `node_modules` and rerun `npm ci` |
| SmartScreen blocks the installer | Unsigned binary | More info → Run anyway, or sign the build |
| Tray icon missing | `resources\icon.png` absent (custom packaging) | Keep the `extraResources` entry |
| Global hotkeys unavailable | Another app owns the combination | Settings → Global hotkeys reports the conflict; pick another |
| Autotype reports “unavailable” | Not Windows/macOS, no `xdotool`, or no session | Check About → Autotype backend for the exact reason |
