import { describe, expect, it, vi } from 'vitest';
import { HotkeyManager, type GlobalShortcutLike } from '../src/main/hotkeys';
import { DEFAULT_HOTKEYS, formatAccelerator, validateAccelerator } from '../src/shared/settings';
import type { HotkeyConfig } from '../src/shared/types';

class FakeShortcut implements GlobalShortcutLike {
  readonly registered = new Map<string, () => void>();
  ownedByOtherApps = new Set<string>();

  register(accelerator: string, callback: () => void): boolean {
    if (this.ownedByOtherApps.has(accelerator)) return false;
    if (this.registered.has(accelerator)) return false;
    this.registered.set(accelerator, callback);
    return true;
  }

  unregister(accelerator: string): void {
    this.registered.delete(accelerator);
  }

  unregisterAll(): void {
    this.registered.clear();
  }

  isRegistered(accelerator: string): boolean {
    return this.registered.has(accelerator);
  }

  fire(accelerator: string): void {
    this.registered.get(accelerator)?.();
  }
}

function manager(shortcut = new FakeShortcut()) {
  const actions: string[] = [];
  const instance = new HotkeyManager({ globalShortcut: shortcut, onAction: (action) => actions.push(action) });
  return { shortcut, instance, actions };
}

describe('accelerator validation', () => {
  it('accepts normal combinations', () => {
    expect(validateAccelerator('CommandOrControl+Shift+M').ok).toBe(true);
    expect(validateAccelerator('Ctrl+Alt+X').ok).toBe(true);
    expect(validateAccelerator('F9').ok).toBe(false);
  });

  it('rejects malformed or unsafe combinations', () => {
    expect(validateAccelerator('').ok).toBe(false);
    expect(validateAccelerator('Shift+').ok).toBe(false);
    expect(validateAccelerator('Meta+Hyper+M').ok).toBe(false);
    expect(validateAccelerator('Ctrl+Shift').ok).toBe(false);
    expect(validateAccelerator('M').ok).toBe(false);
  });
});

describe('HotkeyManager', () => {
  it('registers every configured shortcut and dispatches actions', () => {
    const { shortcut, instance, actions } = manager();
    const result = instance.apply(DEFAULT_HOTKEYS);
    expect(result.conflicts).toEqual([]);
    expect(shortcut.registered.size).toBe(4);
    shortcut.fire(DEFAULT_HOTKEYS.newChat);
    expect(actions).toEqual(['newChat']);
  });

  it('refuses duplicate accelerators without touching the OS registrations', () => {
    const { shortcut, instance } = manager();
    const duplicate: HotkeyConfig = { ...DEFAULT_HOTKEYS, newChat: DEFAULT_HOTKEYS.toggleWindow };
    const result = instance.apply(duplicate);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.reason).toContain('Already used');
    expect(shortcut.registered.size).toBe(0);
  });

  it('reports invalid accelerators', () => {
    const { instance } = manager();
    const result = instance.apply({ ...DEFAULT_HOTKEYS, autotypeStop: 'Hyper+Q' });
    expect(result.conflicts[0]?.reason).toContain('Unknown modifier');
  });

  it('rolls back to the previous set when the OS refuses a shortcut', () => {
    const shortcut = new FakeShortcut();
    const { instance } = manager(shortcut);
    instance.apply(DEFAULT_HOTKEYS);
    expect(shortcut.registered.size).toBe(4);

    shortcut.ownedByOtherApps.add('Ctrl+Alt+K');
    const attempted: HotkeyConfig = { ...DEFAULT_HOTKEYS, newChat: 'Ctrl+Alt+K' };
    const result = instance.apply(attempted);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.reason).toContain('Another application');
    // Previous shortcuts restored.
    expect(shortcut.registered.has(DEFAULT_HOTKEYS.newChat)).toBe(true);
    expect(shortcut.registered.has('Ctrl+Alt+K')).toBe(false);
    expect(instance.registered?.newChat).toBe(DEFAULT_HOTKEYS.newChat);
  });

  it('skips empty entries so a shortcut can be disabled', () => {
    const { shortcut, instance } = manager();
    const result = instance.apply({ ...DEFAULT_HOTKEYS, autotypePause: '' });
    expect(result.conflicts).toEqual([]);
    expect(shortcut.registered.size).toBe(3);
  });

  it('holds and releases Escape for an autotype run', () => {
    const { shortcut, instance } = manager();
    instance.apply(DEFAULT_HOTKEYS);
    const onAbort = vi.fn();
    expect(instance.holdAbort(onAbort)).toBe(true);
    expect(instance.holdAbort(onAbort)).toBe(true);
    shortcut.fire('Escape');
    expect(onAbort).toHaveBeenCalledTimes(1);
    instance.releaseAbort();
    expect(shortcut.registered.has('Escape')).toBe(false);
  });

  it('unregisters everything on dispose', () => {
    const { shortcut, instance } = manager();
    instance.apply(DEFAULT_HOTKEYS);
    instance.holdAbort(() => undefined);
    instance.dispose();
    expect(shortcut.registered.size).toBe(0);
  });
});

describe('accelerator display', () => {
  it('renders Windows-friendly labels', () => {
    expect(formatAccelerator('CommandOrControl+Shift+M', 'win32')).toBe('Ctrl+Shift+M');
    expect(formatAccelerator('Control+Alt+X', 'linux')).toBe('Ctrl+Alt+X');
    expect(formatAccelerator('Alt+F4', 'win32')).toBe('Alt+F4');
    expect(formatAccelerator('', 'win32')).toBe('Not set');
  });

  it('renders macOS symbols', () => {
    expect(formatAccelerator('CommandOrControl+Shift+M', 'darwin')).toBe('⌘⇧M');
    expect(formatAccelerator('Alt+Space', 'darwin')).toBe('⌥Space');
  });

  it('keeps function keys and single letters readable', () => {
    expect(formatAccelerator('Control+F9', 'win32')).toBe('Ctrl+F9');
    expect(formatAccelerator('Control+m', 'win32')).toBe('Ctrl+M');
  });
});
