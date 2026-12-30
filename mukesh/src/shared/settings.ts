import type { HotkeyConfig, Settings } from './types';

export const HOTKEY_ACTIONS: (keyof HotkeyConfig)[] = [
  'toggleWindow',
  'newChat',
  'autotypePause',
  'autotypeStop',
];

export const HOTKEY_LABELS: Record<keyof HotkeyConfig, { title: string; description: string }> = {
  toggleWindow: {
    title: 'Show / hide Mukesh',
    description: 'Brings the window forward, or hides it to the tray.',
  },
  newChat: {
    title: 'New chat',
    description: 'Starts a fresh conversation in Chat mode.',
  },
  autotypePause: {
    title: 'Pause / resume typing',
    description: 'Only active while an autotype run is in progress.',
  },
  autotypeStop: {
    title: 'Stop typing',
    description: 'Immediately cancels an autotype run.',
  },
};

export const DEFAULT_HOTKEYS: HotkeyConfig = {
  toggleWindow: 'CommandOrControl+Shift+M',
  newChat: 'CommandOrControl+Shift+N',
  autotypePause: 'CommandOrControl+Alt+P',
  autotypeStop: 'CommandOrControl+Alt+X',
};

const MODIFIERS = new Set([
  'command',
  'cmd',
  'control',
  'ctrl',
  'commandorcontrol',
  'cmdorctrl',
  'alt',
  'option',
  'altgr',
  'shift',
  'super',
  'meta',
]);

/**
 * Validates an Electron accelerator string used for global shortcuts.
 * `globalShortcut.register` throws or silently fails on malformed input, so the
 * UI validates before registering and shows a precise message.
 */
export function validateAccelerator(accelerator: string): { ok: true } | { ok: false; reason: string } {
  const raw = accelerator.trim();
  if (!raw) return { ok: false, reason: 'Shortcut cannot be empty.' };
  const parts = raw.split('+').map((part) => part.trim());
  if (parts.some((part) => part.length === 0)) {
    return { ok: false, reason: 'Shortcut has an empty key segment.' };
  }
  const key = parts[parts.length - 1] as string;
  const modifiers = parts.slice(0, -1).map((part) => part.toLowerCase());
  for (const modifier of modifiers) {
    if (!MODIFIERS.has(modifier)) {
      return { ok: false, reason: `Unknown modifier "${modifier}".` };
    }
  }
  if (MODIFIERS.has(key.toLowerCase())) {
    return { ok: false, reason: 'Shortcut needs a non-modifier key.' };
  }
  if (modifiers.length === 0) {
    return { ok: false, reason: 'Use at least one modifier (Ctrl, Alt or Shift).' };
  }
  if (key.length > 12) {
    return { ok: false, reason: `"${key}" is not a recognised key name.` };
  }
  return { ok: true };
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 2,
  theme: 'dark',
  accent: 'teal',
  uiScale: 1,
  minimizeToTray: true,
  closeToTray: true,
  launchMinimized: false,
  logLevel: 'info',
  defaultProviderId: null,
  hotkeys: { ...DEFAULT_HOTKEYS },
  autotype: {
    cps: 12,
    jitterPct: 25,
    startDelayMs: 1500,
    linePauseMs: 120,
    typoRate: 0,
  },
  duel: {
    rounds: 1,
    judgeProviderId: null,
  },
  interview: {
    category: 'technical',
    difficulty: 'mid',
    questionsPerSession: 5,
  },
  consent: null,
  onboardingComplete: false,
  providers: [],
  hasSeenTour: false,
};

/**
 * Renders an Electron accelerator the way a user expects to read it
 * (`CommandOrControl+Shift+M` → `Ctrl+Shift+M` on Windows/Linux, `⌘⇧M` on macOS)
 * without changing the stored value.
 */
export function formatAccelerator(accelerator: string, platform: NodeJS.Platform | string = 'win32'): string {
  if (!accelerator) return 'Not set';
  const isMac = platform === 'darwin';
  const tokens = accelerator.split('+').filter(Boolean);
  if (tokens.length === 0) return 'Not set';
  const parts = tokens.map((token) => {
    switch (token.toLowerCase()) {
      case 'commandorcontrol':
      case 'cmdorctrl':
        return isMac ? '⌘' : 'Ctrl';
      case 'control':
      case 'ctrl':
        return isMac ? '⌃' : 'Ctrl';
      case 'command':
      case 'cmd':
      case 'super':
      case 'meta':
        return isMac ? '⌘' : 'Win';
      case 'alt':
      case 'option':
        return isMac ? '⌥' : 'Alt';
      case 'shift':
        return isMac ? '⇧' : 'Shift';
      case 'escape':
      case 'esc':
        return 'Esc';
      case 'space':
        return 'Space';
      case 'plus':
        return '+';
      default:
        return token.length === 1 ? token.toUpperCase() : token;
    }
  });
  return isMac ? parts.join('') : parts.join('+');
}
