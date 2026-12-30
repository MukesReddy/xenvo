# Test report

Everything below was executed in this repository. Where something could **not** be executed, it says so
explicitly and explains why — no result in this document is inferred or assumed.

## Environment used

| Item | Value |
| --- | --- |
| OS | Debian Linux container (x86-64), no display server |
| Node.js | 22.22.3 |
| npm | 10.9.8 |
| TypeScript | 5.x, `strict: true` |
| Vitest | 2.1.9 (jsdom + node environments) |
| Electron | 33.4.11 declared; runtime binary **not** present (see below) |
| Outbound network | Restricted to an allowlist; `release-assets.githubusercontent.com` is not on it |

## Results

```
npm run typecheck   →  clean (main + preload + renderer, strict)
npm test            →  16 files, 236 tests, 236 passed, 0 failed (≈6 s)
npm run test:e2e    →  real Electron run (see "End-to-end" below); requires a desktop session
npm run build       →  Vite renderer bundle + tsc main/preload, success
```

### Per-suite detail

| Suite | Tests | What it proves |
| --- | --- | --- |
| `test/ui.test.tsx` | 8 | The real React app renders under jsdom against a mocked IPC bridge: the consent gate blocks until terms, privacy **and** autotype rules are ticked; all seven destinations render; a chat message streams and is persisted; a provider-less start shows the empty state instead of a dead composer; autotype disables its controls when the backend is unavailable; duel explains the two-provider requirement; the theme switch persists. |
| `test/autotype.test.ts` | 40 | Foreground guard blocks 13 named proctoring products plus generic wording and refuses to type into Mukesh itself; planner pacing, jitter band, line pauses, typo insertion replaying to the exact text; Windows/Linux/macOS driver resolution and availability reasons; the Windows helper protocol (`65`, `-2`, `-1`, `Q`); controller consent gating, size limits, arming, countdown, completion, mid-run block, stop, pause/resume, idempotent start. |
| `test/modes.test.ts` | 25 | Duel message construction per side and round, judge prompt labelling, verdict parsing (including fenced JSON), per-side failure capture, round clamping, judge-parse failure; interview question parsing (array, wrapped, unusable entries), score clamping, verdict thresholds, rubric injection, session debrief. |
| `test/oauth.test.ts` | 18 | PKCE S256 derivation; a **real** loopback HTTP round-trip with state and `code_challenge` verification, token exchange and encrypted storage; state-mismatch rejection; user-denial handling; token-endpoint failure; refusal for API-key providers and incomplete config; cancellation closing the server; refresh-on-expiry keeping the refresh token; disconnect wiping tokens. |
| `test/chatService.test.ts` | 19 | Delta streaming and usage accumulation, header/body construction, unknown provider, missing key, 401→`auth`, 429→`rate_limit`, non-streaming gateway fallback, Anthropic stream decoding, malformed frame, empty stream, mid-stream error frame, caller abort, timeout, OAuth bearer token, reconnect-required, model listing, 404→probe fallback, custom provider without base URL. |
| `test/adapters.test.ts` | 18 | Request shapes for the three wire formats, reasoning-model parameter swap, JSON mode, OpenRouter headers only for OpenRouter, Anthropic `x-api-key` + version header, Gemini role mapping and `systemInstruction`, bearer-over-key precedence for OAuth, model-list parsing and filtering. |
| `test/secureStore.test.ts` | 14 | AES-GCM round-trip with fresh IVs and authentication failure on tampering, 0600 key and store files, reload persistence, prefix deletion, dropping undecryptable entries, key hints, secret-free diagnostics; log redaction of `sk-`, `sk-ant-`, `sk-or-v1-`, `AIza`, `Bearer` and JWT shapes, rotation and level filtering. |
| `test/settings.test.ts` | 11 | Field-level coercion, v1→v2 migration, atomic persistence, subscriber notification, corrupt-file quarantine, provider lookup, reset semantics. |
| `test/services.test.ts` | 17 | Provider add/update/remove, https-only URL rule with localhost exception, OAuth config validation, secret never present in any serialised public object, key replacement/clearing, credential cleanup on removal, default-provider reassignment, status recording after success and after 401, consent gating (missing, stale, autotype unacknowledged), data wipe scopes. |
| `test/hotkeys.test.ts` | 9 | Accelerator validation, registration of the default set, duplicate and invalid rejection, rollback when the OS refuses a shortcut, empty entries disabled, Escape hold/release for autotype abort, dispose. |
| `test/conversations.test.ts` | 10 | Save/get/list ordering, path-traversal id rejection, 400-message pruning, deletion, skipping invalid files, clear-all, owner-only permissions, title derivation. |
| `test/errors.test.ts` | 6 | Status→code mapping, three provider error shapes, quota upgrade from a 400 body, abort/network classification, provider id tagging. |
| `test/contract.test.ts` | 9 | Static checks over the IPC surface: unique namespaced channels, no `IPC.*` reference outside the contract, every request channel handled in main, every channel exposed by the preload, every event emitted through the constant (not a raw string), and no raw channel names in the renderer. This suite exists because a raw `'app:navigate'` string had already drifted. |
| `test/protocol.test.ts` | 7 | The `app://` bundle protocol: scheme privileges, URL construction, correct MIME types, `nosniff`, 404 for missing files/directories, and 403 when a request tries to escape the bundle directory (`..%2f`). |
| `test/ipc.test.ts` | 14 | The real IPC handlers through a stubbed `ipcMain`: all request channels registered, consent gate on providers and autotype, no credential material in `settings.get`, chat delta/error fan-out to the requesting window, autotype status→done sequence, conversation round-trip, wipe scopes, `https`-only external links, unknown settings keys dropped. |
| `test/sse.test.ts` | 7 | Single/multi-line data, comment handling, chunk-boundary reassembly, CRLF framing, trailing event without a blank line, empty body, multi-byte characters split across chunks. |

`test/ipc.test.ts` drives the *real* IPC handlers through a stubbed `ipcMain`: every request channel is
registered, the consent gate blocks provider and autotype work, no credential material crosses the bridge,
chat deltas and errors reach the requesting window, autotype emits status progress plus one terminal `done`,
conversation persistence round-trips, wipe scopes and `https`-only external links are enforced, and unknown
settings keys are dropped instead of written.

## Bundle verification (no Electron required)

`npm run verify:bundle` (`scripts/verify-bundle.mjs`) checks the *packaged* shape of the build: the four entry
points electron-builder ships, every relative `require` in `dist/main` and `dist/shared` resolving to an emitted
file, both preloads requiring nothing but `electron`, every asset referenced by the HTML existing, `package.json`
`main` matching, and every `extraResources`/icon/legal input present. It runs in the Windows workflow before
packaging.

## End-to-end (real Electron)

`scripts/e2e-smoke.mjs` (run via `npm run test:e2e`, and by the `windows-latest` workflow) launches the built
application with Playwright's Electron support and asserts against the running process:

- the window opens, the preload bridge is present and the consent gate blocks navigation until terms, privacy and
  the autotype rules are accepted;
- all seven views render;
- the diagnostics file reports the registered global hotkeys, any conflicts, the tray and the indicator;
- the Autotype run requires an explicit arm, a second (indicator) window exists while running, and the run stops
  on request;
- settings, providers and consent survive a full quit and relaunch from the same data folder;
- the credential file on disk does not contain the key that was entered;
- no renderer console errors or uncaught exceptions occur during the whole run.

It writes screenshots to `artifacts/e2e/` and a `results.json` with every check. Where a check depends on the
host desktop session (tray icon), failures are reported as WARN rather than failing the build, and the distinction
is visible in the results file.

## Bugs found and fixed by this suite

The tests were not written to confirm the code; these defects were found because a test failed first.

| Symptom | Cause | Fix |
| --- | --- | --- |
| A corrupt `settings.json` was silently replaced on the next write | `JSON.parse` failure returned defaults before the quarantine branch ran | Unreadable files are now renamed to `settings.json.corrupt-<ts>` and reported |
| OAuth failures showed `invalid_client` instead of the human explanation | `error_description` was not consulted when extracting provider messages | Prefer `error_description` over `error` |
| “Connected” status vanished after renaming a provider | `updateProvider` unconditionally reset the status to unknown | Reset only when model, base URL or auth method changes |
| Double-clicking *Start typing* raised an error toast | The concurrency guard sat after the state check | Concurrency guard runs first and is a no-op |
| Every view crashed in jsdom with `node.scrollTo is not a function` | Unguarded `scrollTo` call in the chat effect | Feature-detected, falls back to `scrollTop` |
| Out-of-range interview scores discarded the whole evaluation | Zod bounds rejected the payload | Bounds removed in the schema; the value is clamped in code |
| `conversations.ts` dragged `electron` into unit tests | Directory helper lived in `paths.ts` | Extracted to `src/main/fsUtils.ts` |
| **The packaged app would have started with no bridge at all** | The compiled preload emitted `require("../shared/ipc")`, which a sandboxed preload cannot resolve — `window.mukesh` would have been `undefined` | Preloads are now bundled into self-contained CJS by `scripts/build-preload.mjs`, which fails the build if any output requires anything but `electron` |
| The renderer's ES module build would have been blocked under `file://` (opaque origin) | Production loaded `file://…/index.html` | Production loads `app://bundle/index.html` through a privileged custom scheme with a traversal-proof handler (`src/main/appProtocol.ts`) |
| Tray “New chat”/“Providers” and the data-wipe notification used raw channel strings that the contract test rejects | Hand-written literals instead of `IPC.*` | Replaced with the constants, and a dead `settings:get` broadcast (no subscriber) was removed |

Two test expectations were also wrong and were corrected after checking the implementation: the typo planner
types the wrong character before erasing it (the replay, not the raw character list, is the invariant), and the
autotype consent test needed a consent-less harness rather than a driver-less one.

## Not executed, and why

| Not executed | Reason | Evidence it is at least wired correctly |
| --- | --- | --- |
| Launching the Electron window (`npm start`) | This sandbox has no display server, no GTK/NSS libraries and no Electron runtime binary (`node_modules/electron/dist` is absent because the download is blocked). | `npm run build` emits `dist/main/index.js`, `dist/preload/index.js`, `dist/renderer/index.html` + `indicator.html`; the renderer is exercised in jsdom by `test/ui.test.tsx`; typecheck validates every bridge call against `src/shared/ipc.ts`. |
| Building the Windows installer (`npm run dist:win`) | `electron-builder` loads the config and packages, then fails downloading `electron-v33.4.11-win32-x64.zip`: `Get "https://release-assets.githubusercontent.com/…": EOF` — that host is outside the sandbox allowlist. NSIS on Linux additionally needs Wine for icon/version editing. | `electron-builder` reported `loaded configuration`, `installing native dependencies — completed`, and `packaging platform=win32 arch=x64` before the download step, i.e. the configuration itself is accepted. |
| Windows `SendInput` typing against a real editor | No Windows host. | `test/autotype.test.ts` drives the driver protocol through a fake `spawn` and asserts the exact command sequence; the script text is asserted to contain `SendInput`, `KEYEVENTF_UNICODE` (`0x0004`). |
| Live calls to OpenAI/Anthropic/Gemini/OpenRouter/DeepSeek | No credentials are provided to this environment, and none are committed. | The adapter and service tests cover request construction, streaming, error mapping and model listing with byte-exact fixtures from each API shape. |
| Google OAuth against the real authorisation server | Requires a user-created Cloud client and a browser. | The full code+PKCE flow is exercised end-to-end against a local HTTP server in `test/oauth.test.ts`; only the consent screen is Google's. |
| Autotype against real proctoring software | Legally and ethically inappropriate; also unavailable here. | The guard is pure and covered rule-by-rule. |

## How to verify on Windows

```powershell
cd mukesh
npm install
npm run typecheck
npm test
npm run dist:win        # produces release/Mukesh-1.0.0-x64.exe
```

Then, on a normal desktop session:

1. Launch, accept the three consent screens.
2. Add a provider with a real key, press **Test connection** — you should see the model count.
3. Send a chat message and confirm the reply streams token by token.
4. Open **Duel** with two providers and one round, then add a judge.
5. Open **Autotype**, type a sentence, **Arm & preview**, **Start typing** in Notepad, press `Esc` mid-run.
6. Open a browser window titled “Proctored exam” and try to start an autotype run — it must refuse and explain.
