import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { ProviderError } from '../llm/errors';

export interface TypeDriver {
  readonly backend: string;
  readonly detail: string;
  typeChar(char: string): Promise<void>;
  pressBackspace(): Promise<void>;
  dispose(): void;
}

export interface DriverResolution {
  available: boolean;
  backend: string;
  detail: string;
  driver: TypeDriver | null;
}

export interface DriverDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  commandExists: (command: string) => boolean;
  spawn: typeof nodeSpawn;
}

export function defaultCommandExists(command: string): boolean {
  const extensions =
    process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  const directories = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const directory of directories) {
    for (const extension of extensions) {
      try {
        if (fs.existsSync(path.join(directory, `${command}${extension}`))) return true;
      } catch {
        /* ignore unreadable PATH entries */
      }
    }
  }
  return false;
}

/**
 * Windows driver: a single long-lived PowerShell process that injects Unicode
 * keystrokes through SendInput. Node paces every character and waits for an
 * acknowledgement, which is what makes pause / stop / progress reporting exact.
 */
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MukeshKeys {
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public int type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  static void Send(ushort vk, ushort scan, uint flags) {
    INPUT[] inputs = new INPUT[2];
    for (int i = 0; i < 2; i++) {
      inputs[i].type = 1;
      inputs[i].U.ki.wVk = vk;
      inputs[i].U.ki.wScan = scan;
      inputs[i].U.ki.dwFlags = (i == 0) ? flags : (uint)(flags | 0x0002);
      inputs[i].U.ki.time = 0;
      inputs[i].U.ki.dwExtraInfo = IntPtr.Zero;
    }
    SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Unicode(int code) { Send(0, (ushort)code, 0x0004); }
  public static void VirtualKey(int code) { Send((ushort)code, 0, 0); }
}
"@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq 'Q') { break }
  $code = 0
  if (-not [int]::TryParse($line, [ref]$code)) { continue }
  if ($code -eq -1) { [MukeshKeys]::VirtualKey(0x08) }
  elseif ($code -eq -2) { [MukeshKeys]::VirtualKey(0x0D) }
  else { [MukeshKeys]::Unicode($code) }
  [Console]::Out.WriteLine('ok')
  [Console]::Out.Flush()
}
`;

export const WINDOWS_TYPE_SCRIPT = WINDOWS_SCRIPT;

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

class WindowsDriver implements TypeDriver {
  readonly backend = 'windows-sendinput';
  readonly detail =
    'Types through the Win32 SendInput API from a PowerShell helper process. Characters are inserted one at a time, paced by Mukesh.';
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending: ((line: string) => void) | null = null;
  private lines: string[] = [];

  constructor(private readonly spawn: typeof nodeSpawn) {}

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) return this.child;
    const child = this.spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(WINDOWS_SCRIPT)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    ) as ChildProcessWithoutNullStreams;
    const reader = readline.createInterface({ input: child.stdout });
    reader.on('line', (line) => {
      const waiter = this.pending;
      this.pending = null;
      if (waiter) waiter(line);
      else this.lines.push(line);
    });
    child.on('exit', () => {
      this.child = null;
      this.pending?.('exit');
      this.pending = null;
    });
    child.stderr.on('data', () => {
      /* PowerShell diagnostics are not surfaced to the user */
    });
    this.child = child;
    return child;
  }

  private send(command: string): Promise<void> {
    const child = this.ensure();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new ProviderError('unavailable', 'The typing helper stopped responding.', { retryable: false }));
      }, 5000);
      this.pending = (line) => {
        clearTimeout(timer);
        if (line === 'exit') {
          reject(new ProviderError('unavailable', 'The typing helper exited unexpectedly.'));
          return;
        }
        resolve();
      };
      child.stdin.write(`${command}\n`, (error) => {
        if (error) {
          clearTimeout(timer);
          this.pending = null;
          reject(new ProviderError('unavailable', `Could not send the keystroke: ${error.message}`));
        }
      });
    });
  }

  async typeChar(char: string): Promise<void> {
    if (char === '\n') {
      await this.send('-2');
      return;
    }
    for (const unit of char.split('')) {
      await this.send(String(unit.codePointAt(0) ?? 63));
    }
  }

  async pressBackspace(): Promise<void> {
    await this.send('-1');
  }

  dispose(): void {
    try {
      this.child?.stdin.write('Q\n');
      this.child?.kill();
    } catch {
      /* ignore */
    }
    this.child = null;
  }
}

class XdotoolDriver implements TypeDriver {
  readonly backend = 'linux-xdotool';
  readonly detail =
    'Types through xdotool into the focused window. Characters are inserted one at a time, paced by Mukesh.';

  constructor(private readonly spawn: typeof nodeSpawn) {}

  private run(args: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const child = this.spawn('xdotool', args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let error = '';
      child.stderr.on('data', (chunk: Buffer) => {
        error += chunk.toString();
      });
      child.on('error', (spawnError: Error) => {
        reject(new ProviderError('unavailable', `xdotool failed: ${spawnError.message}`));
      });
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new ProviderError('unavailable', `xdotool exited with ${code}: ${error.trim().slice(0, 200)}`));
      });
    });
  }

  async typeChar(char: string): Promise<void> {
    if (char === '\n') {
      await this.run(['key', '--clearmodifiers', 'Return']);
      return;
    }
    await this.run(['type', '--clearmodifiers', '--delay', '0', '--', char]);
  }

  async pressBackspace(): Promise<void> {
    await this.run(['key', '--clearmodifiers', 'BackSpace']);
  }

  dispose(): void {
    /* stateless */
  }
}

class AppleScriptDriver implements TypeDriver {
  readonly backend = 'macos-applescript';
  readonly detail =
    'Types through System Events. macOS requires Accessibility permission for Mukesh in System Settings → Privacy & Security.';

  constructor(private readonly spawn: typeof nodeSpawn) {}

  private run(script: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const child = this.spawn('osascript', ['-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
      let error = '';
      child.stderr.on('data', (chunk: Buffer) => {
        error += chunk.toString();
      });
      child.on('error', (spawnError: Error) => {
        reject(new ProviderError('unavailable', `osascript failed: ${spawnError.message}`));
      });
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new ProviderError('unavailable', `osascript exited with ${code}: ${error.trim().slice(0, 200)}`));
      });
    });
  }

  async typeChar(char: string): Promise<void> {
    if (char === '\n') {
      await this.run('tell application "System Events" to key code 36');
      return;
    }
    const escaped = char.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    await this.run(`tell application "System Events" to keystroke "${escaped}"`);
  }

  async pressBackspace(): Promise<void> {
    await this.run('tell application "System Events" to key code 51');
  }

  dispose(): void {
    /* stateless */
  }
}

/**
 * Chooses a typing backend for the current platform. When nothing is usable the
 * resolution is `available: false` with a specific reason, and the UI disables
 * the feature with that explanation instead of offering a dead button.
 */
export function resolveTypeDriver(deps: DriverDeps): DriverResolution {
  const { platform, env } = deps;
  if (platform === 'win32') {
    if (!deps.commandExists('powershell')) {
      return {
        available: false,
        backend: 'windows-sendinput',
        detail: 'PowerShell was not found on PATH, so the Windows typing helper cannot be started.',
        driver: null,
      };
    }
    const driver = new WindowsDriver(deps.spawn);
    return { available: true, backend: driver.backend, detail: driver.detail, driver };
  }
  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      return {
        available: false,
        backend: 'linux-xdotool',
        detail: 'No graphical session detected (DISPLAY / WAYLAND_DISPLAY unset).',
        driver: null,
      };
    }
    if (!deps.commandExists('xdotool')) {
      return {
        available: false,
        backend: 'linux-xdotool',
        detail: 'Install xdotool (for example "sudo apt install xdotool") to enable autotype on Linux.',
        driver: null,
      };
    }
    const driver = new XdotoolDriver(deps.spawn);
    return { available: true, backend: driver.backend, detail: driver.detail, driver };
  }
  if (platform === 'darwin') {
    const driver = new AppleScriptDriver(deps.spawn);
    return { available: true, backend: driver.backend, detail: driver.detail, driver };
  }
  return {
    available: false,
    backend: 'unsupported',
    detail: `Autotype is not implemented for ${platform}.`,
    driver: null,
  };
}
