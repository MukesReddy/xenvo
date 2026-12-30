# Screenshots

These images are captures of the **real built renderer bundle** (`dist/renderer`, the same files the Electron window
loads) rendered at 1440×900 in Chromium, with the IPC bridge replaced by a stub that returns representative data.

They are honest about what they are:

- **What is real:** every component, style, layout rule, icon, state machine and copy string in the application,
  plus the dark/light themes and the responsive breakpoints.
- **What is stubbed:** the data. No provider was contacted and no credential was used to produce these images. The
  provider names, models, messages, scores and file paths are illustrative.
- **What is not shown:** the OS window chrome, the tray menu and the always-on-top autotype indicator, because those
  are drawn by Windows, not by the renderer.

Screenshots of the app running inside a real Electron window on Windows are produced by `npm run test:e2e` (and by
the `windows-latest` CI job) into `artifacts/e2e/`; they are not committed because they depend on the host's
Windows theme and DPI.

| File | Screen |
| --- | --- |
| `01-onboarding-welcome.png` | First run, welcome step |
| `02-terms.png` | Terms step with the acceptance gate |
| `03-chat-dark.png` | Chat with a saved conversation, Markdown and a code block |
| `04-chat-streaming.png` | A reply mid-stream with the caret |
| `05-duel-result.png` | Duel comparison, per-side answers and the judge verdict |
| `06-interview-question.png` | Interview question with the answer editor |
| `07-interview-feedback.png` | Scored feedback: rubric result, gaps, model answer |
| `08-autotype-armed.png` | Autotype preview after arming, before the countdown |
| `09-autotype-running.png` | Autotype running with pause/stop and the safety guard |
| `10-providers.png` | Provider cards (API key + OAuth), statuses and actions |
| `11-provider-modal.png` | Add-provider dialog with the catalogue |
| `12-settings.png` | Settings, appearance section |
| `13-settings-light.png` | Settings in the light theme |
| `14-chat-light.png` | Chat in the light theme |
| `15-about-light.png` | About: runtime details and limitations |
| `16-chat-narrow.png` | 1000×720 window to check the narrow layout |
| `17-onboarding-providers.png` | Final onboarding step (connect a provider) |
| `18-window-minimum.png` | The 940×620 minimum window size |

To regenerate them, see `scripts/` history: the capture used Playwright against `vite preview` with a stub
`window.mukesh` derived from `src/shared/providers.ts`.
