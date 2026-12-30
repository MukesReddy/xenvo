# Verification status

This page separates what has been **executed and observed** from what still needs a machine with a desktop
session. Nothing here is inferred from "it compiles".

Last updated: 2026-12-30.

## Where things were verified

| Environment | What it is | What it can verify |
| --- | --- | --- |
| Debian Linux container, no display, no GTK/NSS, no Wine | the development sandbox for this work | typecheck, all unit/integration/UI tests, production build, packaging configuration, renderer pixels via a real Chromium build |
| GitHub Actions `windows-latest` (Windows Server 2022) | a real Windows host, triggered by `.github/workflows/windows.yml` | dependency install, typecheck, tests, `npm run build`, `test:e2e` against the built app, NSIS installer + portable exe packaging |
| A normal Windows 10/11 desktop | the target user's machine | everything, including tray, global hotkeys, real provider calls, OAuth and typing into other applications |

## Feature-by-feature

Legend: **Verified** = executed and observed here · **Covered by tests** = logic exercised with fixtures, not
against the live service · **Needs Windows desktop** = cannot be executed in either available environment.

| Area | Status | Evidence |
| --- | --- | --- |
| TypeScript type safety (main, preload, renderer) | Verified | `npm run typecheck` clean, strict |
| 236 automated tests | Verified | `npm test` → 16 files, 236 passing |
| Packaged file set coherence | Verified | `npm run verify:bundle` → entry points, every relative `require`, self-contained preloads, HTML assets, `package.json main` and `extraResources` inputs resolve |
| Production build | Verified | `npm run build` → renderer bundle + main + self-contained preloads |
| Renderer layout, dark and light theme, all 7 views | Verified | 18 real Chromium screenshots in `docs/screenshots/`; scripted audit at 940/1280/1920 px found no overflow, no clipped text, no unnamed buttons and no unlabelled inputs |
| Consent gate enforced before the shell | Verified | jsdom test + IPC test (handlers reject before consent) + E2E step (blocks navigation until accepted) |
| Settings persistence, atomic writes, corrupt-file quarantine | Verified | unit tests + E2E restart check |
| Credential encryption at rest | Verified (cipher) / Windows DPAPI needs Windows | AES-GCM round-trip, tamper rejection and 0600 tests; DPAPI path is exercised only where `safeStorage` exists |
| Credentials never reach the renderer | Verified | unit test asserts no secret in any serialised public object; E2E re-checks with a real stored key |
| Log redaction | Verified | unit tests over `sk-`, `sk-ant-`, `sk-or-v1-`, `AIza`, `Bearer`, JWT shapes |
| Provider request construction (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, custom) | Covered by tests | adapter tests assert URLs, headers and bodies byte-for-byte |
| Live provider calls (success path) | Needs a real API key | not executed anywhere; no key exists in this environment and none is committed |
| Error handling for bad keys, 429, 5xx, timeouts, network failure | Verified | mocked HTTP in tests; E2E sends a deliberately invalid key and observes the error surface |
| OAuth 2.0 authorisation code + PKCE + loopback + refresh + disconnect | Covered by tests | full round-trip against a local HTTP server, incl. state mismatch, denial, refresh, cancel |
| OAuth against Google's real consent screen | Needs user's own Cloud client | not executed |
| Chat streaming | Covered by tests | SSE deltas, usage, abort, mid-stream errors, non-streaming gateway fallback |
| Duel mode | Covered by tests | round assembly, per-side failure capture, judge verdict parsing |
| Interview mode | Covered by tests | question parsing, rubric scoring, verdicts, debrief |
| Autotype state machine + guard | Verified (logic) | 40 tests incl. 13 named proctoring products, mid-run block, pause/resume/stop |
| Autotype typing into a real Windows application | Needs Windows desktop | PowerShell SendInput driver is exercised only through a fake process |
| Autotype indicator window visible during a run | Windows CI attempt | E2E asserts a second window exists while running; see the run log |
| Global hotkeys registration | Windows CI attempt | E2E reads `runtime.hotkeysRegistered` from diagnostics |
| Tray icon and menu | Windows CI attempt | E2E reads `runtime.trayCreated`; a desktop session is required |
| Installer (.exe) and portable exe | Windows CI | produced by `electron-builder` on `windows-latest` |
| Installer runs and installs the app | Needs Windows desktop | an unsigned installer cannot be executed by the CI runner's service session |

## What the Windows CI run records

The workflow uploads three artifacts:

- `mukesh-windows-installers` — `Mukesh-1.0.0-x64.exe` (NSIS) and `Mukesh-1.0.0-x64-portable.exe`, plus SHA-256
  hashes printed in the “List and hash artifacts” step.
- `mukesh-windows-unpacked` — the raw `win-unpacked` folder for smoke testing without installing.
- `mukesh-e2e-windows` — screenshots of the real Electron window (`01-first-run.png` … `15-about.png`),
  `results.json` with every check and its outcome, and `diagnostics.json`.

`npm run test:e2e` is the same script that runs in the workflow, so the results can be reproduced locally on any
Windows machine.

## Security review performed

| Check | Method | Result |
| --- | --- | --- |
| API keys or tokens in source | `grep` for key patterns across `src/`, `test/`, `docs/`, plus a scan of every commit's patch | none (the only matches are dummy fixtures in redaction tests) |
| Credentials in the original history | `git log --all` walk, `git ls-tree` on the base commit | **found**: the original commit `7ed0b49` contains `oauth_mukeshreddy.json` with a live access/refresh token. It is not referenced by Mukesh; it was deleted from the branch tip in a separate commit. History still contains it — see “Outstanding” below |
| Secrets in logs | log-redaction unit tests + E2E assertion over the real log file | none |
| Unintended network requests | `<meta http-equiv="Content-Security-Policy">` with `connect-src 'self'`; renderer has no network API; every request goes through IPC | only the configured provider base URL, the OAuth token/authorise URLs the user supplies, and `127.0.0.1` loopback for the OAuth redirect |
| Hidden process behaviour | source review of every `spawn`/`exec` call | one: the Autotype typing driver (`powershell.exe`, `xdotool`, `osascript`). No hooks, no DLL injection, no screenshot capture, no key logging, no registry writes, no services or scheduled tasks |
| Proctoring interception or bypass | source review | none. The app refuses to type while assessment software is detected; it does not hide itself from capture, hook other processes or bypass anything |
| Unauthorised background typing | controller tests | typing requires consent + arm + explicit start; Escape aborts; no timers, queues or IPC path can start a run |
| Elevation | `win.requestedExecutionLevel: asInvoker` | the app never requests administrator rights |

## Outstanding (owner action)

1. **Revoke the tokens** that were committed in `oauth_mukeshreddy.json` (base commit `7ed0b49`). Deleting the
   file from the branch does not remove it from history, and the tokens were public.
2. Optional history purge, after revoking:
   `git filter-repo --path oauth_mukeshreddy.json --invert-paths --force` then force-push all branches. This
   rewrites every commit, so it is deliberately left to the repository owner.
3. Run the installer on a Windows 10 and a Windows 11 desktop and complete the checklist in
   [windows-build.md](windows-build.md#verifying-a-build-on-the-target-machine).
4. Re-test one live provider per vendor and one real OAuth connection with your own credentials.
5. **Kick the Windows workflow once a runner is available.** During the build session both workflows were
   committed and triggered, but GitHub left every job `queued` without allocating a runner (Ubuntu included), so no
   `.exe` and no Windows end-to-end results exist yet. Trigger it with
   `gh workflow run windows.yml --ref <branch>` (or *Actions → Windows build and verification → Run workflow*).
   The job uploads the installers, the unpacked app, the E2E screenshots and a `results.json`; it fails if the
   end-to-end run fails, and reports tray/hotkey checks as `WARN` when the runner has no interactive desktop.
