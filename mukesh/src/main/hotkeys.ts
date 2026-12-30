import { validateAccelerator, HOTKEY_ACTIONS, HOTKEY_LABELS } from '../shared/settings';
import type { HotkeyConfig, HotkeyRegistrationResult } from '../shared/types';

export type HotkeyAction = keyof HotkeyConfig;

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  unregisterAll(): void;
  isRegistered(accelerator: string): boolean;
}

export interface HotkeyManagerDeps {
  globalShortcut: GlobalShortcutLike;
  onAction: (action: HotkeyAction) => void;
  logger?: {
    warn: (message: string, meta?: Record<string, unknown>) => void;
    info: (message: string, meta?: Record<string, unknown>) => void;
  };
}

/**
 * Registers user-configured global shortcuts. Registration is transactional:
 * the new set is applied only if every accelerator is valid and unique, so a
 * conflicting shortcut never leaves the app with half-registered hotkeys.
 */
export class HotkeyManager {
  private readonly deps: HotkeyManagerDeps;
  private current: HotkeyConfig | null = null;
  private abortAccelerator: string | null = null;
  private lastConflicts: HotkeyRegistrationResult['conflicts'] = [];

  constructor(deps: HotkeyManagerDeps) {
    this.deps = deps;
  }

  get registered(): HotkeyConfig | null {
    return this.current;
  }

  /** Accelerators currently held by the OS, for diagnostics and E2E checks. */
  activeAccelerators(): string[] {
    if (!this.current) return [];
    return Object.values(this.current).filter((value): value is string => Boolean(value));
  }

  get conflictCount(): number {
    return this.lastConflicts.length;
  }

  apply(config: HotkeyConfig): HotkeyRegistrationResult {
    const conflicts: HotkeyRegistrationResult['conflicts'] = [];
    const seen = new Map<string, HotkeyAction>();

    for (const action of HOTKEY_ACTIONS) {
      const accelerator = (config[action] ?? '').trim();
      if (!accelerator) continue;
      const validation = validateAccelerator(accelerator);
      if (!validation.ok) {
        conflicts.push({ action, accelerator, reason: validation.reason });
        continue;
      }
      const key = accelerator.toLowerCase();
      const duplicate = seen.get(key);
      if (duplicate) {
        conflicts.push({
          action,
          accelerator,
          reason: `Already used by "${HOTKEY_LABELS[duplicate].title}".`,
        });
        continue;
      }
      seen.set(key, action);
    }

    if (conflicts.length > 0) {
      this.lastConflicts = conflicts;
      return { hotkeys: this.current ?? config, conflicts };
    }

    const previous = this.current;
    this.unregisterManaged();
    const failed: HotkeyRegistrationResult['conflicts'] = [];
    for (const action of HOTKEY_ACTIONS) {
      const accelerator = (config[action] ?? '').trim();
      if (!accelerator) continue;
      let ok = false;
      try {
        ok = this.deps.globalShortcut.register(accelerator, () => this.deps.onAction(action));
      } catch (error) {
        this.deps.logger?.warn('hotkey registration threw', {
          action,
          accelerator,
          error: (error as Error).message,
        });
        ok = false;
      }
      if (!ok) {
        failed.push({
          action,
          accelerator,
          reason: 'Another application already owns this shortcut. Choose a different one.',
        });
      }
    }

    if (failed.length > 0) {
      this.unregisterManaged();
      if (previous) {
        for (const action of HOTKEY_ACTIONS) {
          const accelerator = (previous[action] ?? '').trim();
          if (accelerator) {
            try {
              this.deps.globalShortcut.register(accelerator, () => this.deps.onAction(action));
            } catch {
              /* ignore rollback failures */
            }
          }
        }
        this.current = previous;
      }
      this.lastConflicts = failed;
      return { hotkeys: previous ?? config, conflicts: failed };
    }

    this.current = config;
    this.lastConflicts = [];
    this.deps.logger?.info('global hotkeys registered', { count: this.activeAccelerators().length });
    return { hotkeys: config, conflicts: [] };
  }

  /** Temporarily claims Escape so a running autotype can always be aborted. */
  holdAbort(onAbort: () => void): boolean {
    if (this.abortAccelerator) return true;
    try {
      const ok = this.deps.globalShortcut.register('Escape', onAbort);
      if (ok) this.abortAccelerator = 'Escape';
      return ok;
    } catch {
      return false;
    }
  }

  releaseAbort(): void {
    if (!this.abortAccelerator) return;
    try {
      this.deps.globalShortcut.unregister(this.abortAccelerator);
    } catch {
      /* ignore */
    }
    this.abortAccelerator = null;
  }

  private unregisterManaged(): void {
    if (!this.current) return;
    for (const action of HOTKEY_ACTIONS) {
      const accelerator = (this.current[action] ?? '').trim();
      if (!accelerator) continue;
      try {
        this.deps.globalShortcut.unregister(accelerator);
      } catch {
        /* ignore */
      }
    }
    this.current = null;
  }

  dispose(): void {
    this.unregisterManaged();
    this.releaseAbort();
  }
}
