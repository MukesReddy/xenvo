# Architecture

Mukesh is a single-process Electron application with a strict split between a sandboxed renderer and a privileged
main process. There is no server component and no database.

```
┌──────────────────────── renderer (sandboxed, no network) ────────────────────────┐
│ React 18 views ── AppProvider (settings, providers, toasts, navigation)          │
│        │ window.mukesh (contextBridge, typed in src/shared/ipc.ts)               │
└────────┼─────────────────────────────────────────────────────────────────────────┘
         │ IPC (invoke + events)
┌────────▼──────────────────────── main (privileged) ──────────────────────────────┐
│ ipc.ts ── Services ── ChatService ── adapters (OpenAI / Anthropic / Gemini)      │
│            │            └── SecureStore (DPAPI | Keychain | AES-GCM fallback)    │
│            ├── OAuthManager (PKCE, loopback, refresh)                            │
│            ├── DuelService / InterviewService (prompting + strict JSON parsing)  │
│            ├── AutotypeController ── TypeDriver + ForegroundProbe + guard        │
│            ├── SettingsStore / ConversationStore (atomic JSON)                   │
│            └── Logger (redacting, rotating)                                      │
│ HotkeyManager · AppTray · AutotypeIndicator · main window                        │
└──────────────────────────────────────────────────────────────────────────────────┘
```

## Why these choices

**Electron.** The app needs a real desktop window, a tray icon, global shortcuts, OS-backed credential
encryption and per-platform text injection. Electron supplies all five with a single language and no native
build step, which keeps `npm install` reliable on Windows — important because the target user is installing a
desktop app, not building a toolchain.

**No native modules.** Typing is done through `powershell.exe` (Windows), `xdotool` (Linux) or `osascript`
(macOS) rather than a native addon, so there is nothing to compile or codesign per Electron version.

**Zod at the boundaries.** Every document read from disk (settings, conversations) and every JSON payload parsed
from a model is validated. Bad data degrades to a default or a readable error; it never crashes the app.

**Injected dependencies in the main process.** `ChatService`, `OAuthManager` and `AutotypeController` take their
`fetch`, clock, sleep and `spawn` as constructor dependencies. That is why the test suite can drive real OAuth
round-trips and real SSE parsing with a fake provider, and can step the autotype state machine deterministically.

## Module map

| Path | Responsibility |
| --- | --- |
| `src/shared/types.ts` | Domain types shared by all three processes. No Node or Electron imports. |
| `src/shared/ipc.ts` | Channel names, the `MukeshBridge` contract, `Result<T>` and error serialisation. |
| `src/shared/providers.ts` | Provider catalogue: labels, default base URLs, model hints, OAuth capability. |
| `src/shared/settings.ts` | Defaults plus accelerator validation used by UI and main alike. |
| `src/shared/autotypePlan.ts` | Keystroke pacing planner, shared so the UI's estimate matches reality. |
| `src/shared/legal.ts` | Versioned terms/privacy copy. Bumping a version forces re-consent. |
| `src/main/llm/adapters.ts` | Request building and stream decoding per API shape. |
| `src/main/llm/service.ts` | Credential resolution, cancellation, timeouts, error mapping, model listing. |
| `src/main/llm/sse.ts` | Incremental Server-Sent Events reader (chunk-safe, CRLF-safe). |
| `src/main/llm/errors.ts` | `ProviderError`, status→code mapping, message extraction. |
| `src/main/modes/duel.ts` | Round construction, fair message assembly, judge prompting, verdict parsing. |
| `src/main/modes/interview.ts` | Question generation, rubric evaluation, debrief prompting. |
| `src/main/autotype/guard.ts` | Foreground rule table and verdict logic (pure). |
| `src/main/autotype/drivers.ts` | Windows/Linux/macOS typing backends with availability reporting. |
| `src/main/autotype/foreground.ts` | Which window owns focus, per platform. |
| `src/main/autotype/controller.ts` | Idle→armed→running→paused→done/blocked state machine. |
| `src/main/oauth.ts` | Authorisation code + PKCE, loopback server, exchange, refresh, disconnect. |
| `src/main/secureStore.ts` | Encrypted key/value store; never read by the renderer. |
| `src/main/settings.ts` | Schema, field-level coercion, migration, atomic writes, quarantine. |
| `src/main/conversations.ts` | Per-conversation JSON files with id validation and pruning. |
| `src/main/hotkeys.ts` | Transactional global shortcut registration with rollback. |
| `src/main/ipc.ts` | Every handler, the consent gate, validation and event fan-out. |
| `src/main/index.ts` | Bootstrap: cipher selection, services, window, tray, indicator, shutdown. |
| `src/preload/index.ts` | The only bridge between renderer and main. |

## Data flow of one chat message

1. `ChatView` appends the user message locally and calls `window.mukesh.chat.send({ requestId, ... })`.
2. `ipc.ts` checks consent, registers an `AbortController`, and returns immediately.
3. `ChatService.streamChat` resolves the provider record and credentials (API key from `SecureStore`, or a fresh
   OAuth access token via `OAuthManager.ensureAccessToken`).
4. The adapter builds the provider-specific request; `readSse` decodes frames; deltas are emitted to the calling
   window only.
5. On completion the renderer appends the assistant message and persists the conversation through
   `conversations.save`. Errors are normalised into `{ code, message, retryable }` and rendered as an inline card
   with a retry action.

## Settings and consent

`SettingsStore` validates on load and on every write. Unknown keys are dropped, out-of-range values are repaired
field by field, and an unparseable file is renamed to `settings.json.corrupt-<timestamp>` rather than overwritten,
so a support case can inspect what broke.

Consent is a record of the accepted document versions plus an explicit autotype acknowledgement. `requireConsent()`
guards every privileged action in the IPC layer, so no view can bypass it by calling the bridge directly.

## Threat model notes

- A compromised renderer cannot read secrets: they never cross the bridge, and `connect-src 'self'` blocks
  exfiltration by the page itself.
- The AES fallback (used only when no OS keystore exists) protects against casual file inspection, not against an
  attacker who can read the user's files. The UI states which backend is active instead of implying DPAPI.
- The autotype guard is a best-effort detector of local proctoring software. It cannot inspect browser tabs, and the
  documentation says so in three places.
