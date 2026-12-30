# Autotype

Autotype types text into whatever window has focus. Because that can be abused, the feature is built around
visibility, consent and refusal rather than convenience.

## The rules it enforces

1. **You start it.** Nothing types until you press *Arm & preview*, review the text, and press *Start typing*.
2. **It is visible.** A small always-on-top indicator shows the state, the character count and the stop shortcut.
   It is excluded from focus so it can never become the typing target, and it is not hidden from screen capture.
3. **It can be stopped instantly.** `Esc` (held only while a run is active) and the global stop shortcut
   (`Ctrl+Alt+X` by default) abort immediately; so does the stop button.
4. **It refuses to run against assessment software.** Before typing starts, and every second while it runs, the
   foreground window is checked against a rule list. A match stops the run and explains why.
5. **It never runs unattended.** No scheduling, no queue, no trigger from an incoming message, no answer
   injection from chat: the text typed is exactly the text in the preview box.
6. **It caps the payload.** 20,000 characters, refused with an explanation rather than truncated silently.

## What counts as assessment software

Matching is case-insensitive against the process name **and** window title. The table lives in
`src/main/autotype/guard.ts`.

| Rule | Typical process |
| --- | --- |
| ProctorU / Guardian Browser | `guardianbrowser.exe`, `proctoru.exe` |
| Proctorio | `proctorio.exe` |
| Respondus LockDown Browser / Monitor | `lockdownbrowser.exe`, `respondus.exe` |
| Safe Exam Browser | `safebrowserexam.exe`, `safexamebrowser.exe` |
| Examplify / ExamID | `examplify.exe` |
| Honorlock, ProctorTrack, ProctorFree | extension/helper windows |
| Examity, Pearson VUE (OnVUE), PSI, Mettl, Talview, HackerRank, Codility, LeetCode, CodeSignal | browser titles |
| Vocabulary: “proctored”, “lockdown”, “secure browser”, “exam session”, “test session” | any window |

`SimatsGuard` (the guard process from the reference binaries) is included as a blocked name too: this app must
never type into a system that is monitoring the machine.

You can add your own terms in **Settings → Autotype → Additional blocked window titles**.

The user's own process is blocked as well, so Mukesh cannot type into itself.

## Limits you should know

- **Browser tabs are invisible.** A proctoring session inside a normal Chrome tab is only detectable if its
  window title carries one of the words above. The guard cannot read page content, and does not try.
- **Elevated windows are unreachable.** A non-elevated Mukesh cannot type into an elevated (administrator)
  process; Windows blocks the input queue and the run reports an error.
- **Focus is not maintained for you.** If the user clicks elsewhere mid-run, characters go to the new target. The
  indicator is the warning; stop with `Esc` if focus moved.
- **No retries after a block.** A blocked run must be re-armed deliberately.

## Platform backends

| Platform | Backend | Requirement |
| --- | --- | --- |
| Windows | `powershell.exe` + `SendInput` with `KEYEVENTF_UNICODE` | PowerShell 5.1 (present on Windows 10/11) |
| Linux | `xdotool` | `xdotool` installed and an X11/Wayland-with-Xwayland session |
| macOS | `osascript` (`System Events`) | Accessibility permission for Mukesh |
| Other | none — the mode reports itself unavailable | — |

On Windows the typed text is delivered as UTF-16 code units, so emoji and non-Latin scripts work; the driver keeps
one PowerShell process per run and speaks a line-based protocol (`<codepoint>` for a character, `-1` backspace,
`-2` newline, `Q` quit), waiting for an acknowledgement so the pacing is honest.

When no backend is available the view says so, with the reason (for example “Install xdotool to enable autotype”)
and disables every control — it never degrades to a silent no-op.

## Settings

| Setting | Range | Default |
| --- | --- | --- |
| Speed | 2–40 characters/second | 12 |
| Timing jitter | 0–50 % | 15 |
| Delay before typing | 0–10 s | 3 s |
| Pause at line breaks | 0–2,000 ms | 180 ms |
| Corrected typo rate | 0–12 % | 2 % |

The preview shows the exact text and an estimated duration computed by the same planner the controller uses, so
the estimate is not decorative.

## Why it is not a “test assistant”

Autotype has no connection to Chat, Duel or Interview: it cannot take an answer from a conversation and type it,
because it only types what is pasted or written into its own preview box. There is no OCR, no clipboard scraping,
no window-content reading and no background trigger. The terms of use forbid using it during any assessment, and
the guard exists to make that refusal mechanical wherever it can be detected.
