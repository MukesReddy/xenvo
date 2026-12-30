import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC } from '../src/shared/ipc';

/**
 * Static checks over the IPC surface. These caught a real defect: the main
 * process emitted `app:navigate` and `app:data-wiped` as raw strings, so a
 * rename in the contract would have silently killed the tray menu and the
 * data-wipe notification.
 */

const root = path.resolve(__dirname, '..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

function filesUnder(directory: string): string[] {
  const absolute = path.join(root, directory);
  return fs
    .readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => path.relative(root, path.join(entry.parentPath ?? absolute, entry.name)));
}

/** Channels the main process pushes to a renderer; they have no handler by design. */
const EVENT_CHANNELS = ['oauthEvent', 'chatEvent', 'autotypeEvent', 'appNavigate', 'appDataWiped'] as const;

const contractKeys = Object.keys(IPC) as (keyof typeof IPC)[];

describe('IPC contract', () => {
  it('has unique channel names', () => {
    const values = Object.values(IPC);
    expect(new Set(values).size).toBe(values.length);
  });

  it('namespaces every channel', () => {
    for (const value of Object.values(IPC)) expect(value).toMatch(/^[a-z]+:[a-z-]+$/);
  });

  it('only references contract keys in main and preload', () => {
    const files = [...filesUnder('src/main'), 'src/preload/index.ts', 'src/preload/indicator.ts'];
    const unknown = new Set<string>();
    for (const file of files) {
      for (const match of read(file).matchAll(/IPC\.(\w+)/g)) {
        if (!contractKeys.includes(match[1] as keyof typeof IPC)) unknown.add(`${file}:${match[1]}`);
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it('handles every request channel in the main process', () => {
    const main = read('src/main/ipc.ts');
    const handled = new Set([...main.matchAll(/handle\(\s*IPC\.(\w+)/g)].map((match) => match[1]));
    const requestChannels = contractKeys.filter(
      (key) => !(EVENT_CHANNELS as readonly string[]).includes(key),
    );
    const missing = requestChannels.filter((key) => !handled.has(key));
    expect(missing).toEqual([]);
  });

  it('exposes every request channel through the preload bridge', () => {
    const preload = read('src/preload/index.ts');
    const referenced = new Set([...preload.matchAll(/IPC\.(\w+)/g)].map((match) => match[1]));
    const missing = contractKeys.filter((key) => !referenced.has(key));
    expect(missing).toEqual([]);
  });

  it('emits every event channel with the contract constant, never a literal', () => {
    const main = filesUnder('src/main').map((file) => ({ file, text: read(file) }));
    for (const key of EVENT_CHANNELS) {
      const channel = IPC[key];
      const literalUsers = main
        .filter(({ text }) => text.includes(`'${channel}'`) || text.includes(`"${channel}"`))
        .map(({ file }) => file);
      expect(literalUsers, `${channel} should be referenced as IPC.${key}`).toEqual([]);
      const constantUsers = main.filter(({ text }) => text.includes(`IPC.${key}`)).length;
      expect(constantUsers, `${channel} is never emitted`).toBeGreaterThan(0);
    }
  });

  it('keeps renderer code free of raw channel names', () => {
    const offenders = filesUnder('src/renderer')
      .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
      .filter((file) => Object.values(IPC).some((channel) => read(file).includes(`'${channel}'`)));
    expect(offenders).toEqual([]);
  });
});

describe('preload surface', () => {
  it('exposes only the documented bridge namespaces', () => {
    const preload = read('src/preload/index.ts');
    const namespaces = [...preload.matchAll(/^ {2}(\w+): \{$/gm)].map((match) => match[1]);
    expect(namespaces).toEqual(
      expect.arrayContaining(['app', 'settings', 'providers', 'oauth', 'chat', 'conversations', 'duel', 'interview', 'autotype']),
    );
    expect(namespaces.sort()).toEqual([...namespaces].sort());
  });

  it('never hands a raw ipcRenderer to the renderer', () => {
    const preload = read('src/preload/index.ts');
    expect(preload).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/);
    expect(preload).toMatch(/contextBridge\.exposeInMainWorld\('mukesh'/);
  });
});
