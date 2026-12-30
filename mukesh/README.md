# Mukesh

A Windows-first desktop assistant for the AI providers you connect yourself. Chat, Duel, Interview and a
deliberately visible Autotype mode live in one Electron window, with no backend, no telemetry and no bundled
credentials.

> This is an independent, source-based application. It does not contain, wrap, bundle or modify any compiled
> third-party binary. Provider names and model identifiers belong to their respective owners.

---

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Requirements](#requirements)
- [Install, run, build](#install-run-build)
- [Windows installer](#windows-installer)
- [First run](#first-run)
- [Where your data lives](#where-your-data-lives)
- [Security model](#security-model)
- [Modes](#modes)
- [Architecture](#architecture)
- [Documentation](#documentation)
- [Testing](#testing)
- [Known limitations](#known-limitations)

---

## Features

**Providers**
- API keys for OpenAI, Anthropic Claude, Google Gemini, OpenRouter, DeepSeek and any OpenAI-compatible endpoint
  (Azure OpenAI, LiteLLM, vLLM, Ollama, LM Studio, your own gateway).
- OAuth 2.0 authorisation-code with PKCE and a loopback redirect, for providers that actually publish such a flow:
  Gemini (via your own Google Cloud client) and any OpenAI-compatible gateway with your own IdP.
- Add, edit, remove, set a default, switch without restarting, test the connection, load the model list.
- Per-provider model, temperature, max tokens and system prompt.
- Live connection status, and precise, human-readable error messages for invalid keys, rate limits, quotas,
  timeouts and provider outages.

**Modes**
- **Chat** — streaming replies, saved conversations, per-message copy, retry, stop.
- **Duel** — two providers answer the same question; side-by-side comparison, up to four refinement rounds, and an
  optional third model that judges the final round. Results are never invented: if no judge is configured, no
  verdict is shown.
- **Interview** — generated questions by category and seniority, rubric-based scoring, written feedback, a model
  answer, a likely follow-up, and a session debrief. Sessions survive a restart.
- **Autotype** — user-initiated, previewed, visible text insertion with adjustable speed, jitter, line pauses and
  optional corrected typos. Refuses to run while proctoring or assessment software is in the foreground.

**Desktop**
- Configurable global hotkeys, tray icon with minimise/close-to-tray, dark and light themes, three accents,
  interface scale, persistent settings, versioned terms/privacy consent, diagnostics export.

## Screenshots

Eighteen captures of the real renderer: [docs/screenshots](docs/screenshots/README.md).

[![Chat, dark theme](docs/screenshots/03-chat-dark.png)](docs/screenshots/README.md)

[![Duel comparison](docs/screenshots/05-duel-result.png)](docs/screenshots/README.md)

## Requirements

- **Windows 10/11 (x64)** for the packaged build. macOS and Linux work from source.
- Node.js **20+** and npm to build from source.
- An API key (or OAuth client) for at least one provider. Mukesh does not include or proxy any AI service.

## Install, run, build

```bash
cd mukesh
npm install

npm run dev        # Vite dev server + Electron with hot reload
npm test           # 222 unit, integration and UI tests
npm run test:e2e   # drives the built app and saves screenshots (needs a desktop session)
npm run typecheck  # strict TypeScript across main, preload and renderer
npm run build      # build renderer (Vite) and main/preload (tsc) into dist/
npm run verify:bundle  # check the packaged file set without Electron or Windows
npm start          # build, then launch Electron
```

Packaging:

```bash
npm run icon           # regenerate build/icon.png + build/icon.ico (no dependencies)
npm run dist:win       # NSIS installer + portable exe in release/
npm run dist:win:dir   # unpacked Windows app folder (fastest to smoke-test)
npm run dist:linux     # AppImage
```

`dist:win` produces `release/Mukesh-1.0.0-x64.exe` (installer) and a portable build. Run it on Windows; the
installer is per-user by default and allows choosing the install directory.

## Windows installer

Two ways to get a real installer, both documented in [docs/windows-build.md](docs/windows-build.md):

- **On Windows:** `npm run dist:win` → `release/Mukesh-1.0.0-x64.exe` (NSIS installer) and
  `release/Mukesh-1.0.0-x64-portable.exe` (portable, single file).
- **Without Windows:** push a branch or open a pull request — `.github/workflows/windows.yml` builds both files on
  `windows-latest`, runs the full suite and the end-to-end test, and uploads them as artifacts.

The build is unsigned, so SmartScreen shows “Unknown publisher” on first launch (More info → Run anyway). Signing
needs your own certificate — no certificate is bundled.

## First run

1. Read and accept the **terms**, the **privacy policy** and the **autotype safety rules**. Consent is versioned,
   so a change to either document asks again.
2. Add a provider in **Providers → Add provider**. Paste an API key (stored encrypted immediately) or fill in your
   OAuth client details and press **Connect account**.
3. Press **Test connection** to confirm the key and load the model list, then pick a model.
4. Go to **Chat** and send a message.

## Where your data lives

| What | Location |
| --- | --- |
| Settings | `%APPDATA%\Mukesh\settings.json` |
| Encrypted credentials | `%APPDATA%\Mukesh\credentials.enc.json` |
| Conversations | `%APPDATA%\Mukesh\conversations\*.json` |
| Interview session | renderer `localStorage` in the app's own profile |
| Logs | `%APPDATA%\Mukesh\logs\mukesh.log` |

On macOS this is `~/Library/Application Support/Mukesh`, on Linux `~/.config/Mukesh`. Everything can be deleted
from **Settings → Data and privacy**. Uninstalling does not delete the data folder.

## Security model

- The renderer is sandboxed: no Node integration, context isolation on, a strict Content-Security-Policy with
  `connect-src 'self'`, and no direct network access at all — every request goes through IPC to the main process.
- API keys, OAuth client secrets, access tokens and refresh tokens are encrypted with the OS keystore
  (Windows DPAPI via Chromium's `safeStorage`, Keychain on macOS, libsecret/kwallet on Linux). Where no keystore
  exists, Mukesh falls back to AES-256-GCM with a 0600 key file and **says so** in Settings and About.
- The renderer never receives a secret. It gets booleans (`hasApiKey`, `oauthConnected`) and a masked hint
  (`sk-…4f2a`) only.
- Credential files are written atomically with owner-only permissions. Logs are redacted with patterns for
  `sk-…`, `sk-ant-…`, `sk-or-v1-…`, `AIza…` keys, `Bearer` tokens and JWT-shaped strings.
- OAuth uses PKCE (S256) with a `state` check and a `127.0.0.1` loopback redirect (RFC 8252); tokens are refreshed
  only when within 60 seconds of expiry.
- External links open in the system browser; navigation and popups inside the window are denied.

## Modes

| Mode | What it does | Notes |
| --- | --- | --- |
| Chat | Streaming conversation with the selected provider | Conversations saved locally, deletable |
| Duel | Two models answer the same question, optional judge | Rounds 1–4; per-side error reporting |
| Interview | Mock interviews with rubric scoring and debrief | Questions generated per category/seniority |
| Autotype | Types previewed text into the focused window | Armed manually, visible indicator, foreground guard |

Autotype deserves its own document: see [docs/autotype.md](docs/autotype.md).

## Architecture

```
src/
  shared/     Types, IPC contract, provider catalogue, legal copy, settings defaults, keystroke planner
  main/       Electron main process
    llm/        Provider adapters, SSE reader, error normalisation, chat service
    modes/      Duel and Interview services (prompting + parsing)
    autotype/   Foreground guard, typing drivers, controller state machine
    oauth.ts    PKCE + loopback callback + refresh
    secureStore.ts, settings.ts, conversations.ts, hotkeys.ts, tray.ts, window.ts, indicator.ts, ipc.ts
  preload/    contextBridge API (index.ts) and the indicator bridge
  renderer/   React 18 UI: App shell, seven views, design tokens, Markdown renderer
```

Main-process modules that touch the network, disk or OS are constructed with injectable dependencies (fetch,
clock, sleep, spawn), which is what makes the test suite able to exercise them without a display or a network.
Details in [docs/architecture.md](docs/architecture.md).

## Documentation

- [docs/architecture.md](docs/architecture.md) — modules, data flow, dependency choices.
- [docs/windows-build.md](docs/windows-build.md) — building, packaging and validating Windows installers.
- [docs/verification.md](docs/verification.md) — what is verified, how, and what still needs a Windows desktop.
- [docs/screenshots/](docs/screenshots/README.md) — captures of every screen.
- [docs/providers.md](docs/providers.md) — every provider, auth method, model ids and error handling.
- [docs/autotype.md](docs/autotype.md) — guardrails, blocked software, platform backends, limitations.
- [docs/testing.md](docs/testing.md) — what was executed, the results, and what could not be executed here.
- [docs/legal/terms.md](docs/legal/terms.md) — terms and conditions.
- [docs/legal/privacy.md](docs/legal/privacy.md) — privacy policy.

## Testing

```
npm test          → 15 files, 222 tests passing
npm run typecheck → clean (strict mode, main + preload + renderer)
npm run build     → renderer bundle + compiled main/preload
npm run verify:bundle → every packaged entry point, require and asset resolves
npm run test:e2e  → real Electron run: consent gate, all views, hotkeys, tray,
                    autotype arming, persistence across a restart (+ screenshots)
```

See [docs/testing.md](docs/testing.md) for the test breakdown and
[docs/verification.md](docs/verification.md) for the feature-by-feature verification status — including exactly
which checks need a Windows desktop and why.

## Known limitations

- **Autotype cannot see inside a browser tab.** The guard inspects foreground process names and window titles, so
  web-based proctoring in a normal browser is invisible to it. It is a safety net, not an alibi — using autotype in
  an exam is prohibited by the terms.
- **OAuth is only offered where it genuinely exists.** OpenAI, Anthropic, OpenRouter and DeepSeek have no
  third-party OAuth flow for API access, so no OAuth button is shown for them.
- **Duel and Interview do not stream.** Each step waits for the complete reply; only Chat streams token by token.
- **Model ids are defaults.** Providers rename models often; use “Load models” to fetch the live list.
- **No auto-updater.** Updates are re-installs; the app never phones home.
- **The installer is unsigned,** so Windows shows an “Unknown publisher” prompt until you sign it with your own
  certificate.
- **Windows-specific checks (tray, global hotkeys, typing into other apps) are automated in CI** and can be
  reproduced with `npm run test:e2e`; they cannot be executed in a Linux container without a display.
- **Packaging is executed on GitHub Actions** (`windows-latest`), not in the Linux development container, where
  the Electron runtime download is blocked by TLS interception. `npm run dist:win` is the same
  `electron-builder` path locally on Windows.
