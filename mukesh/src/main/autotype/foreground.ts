import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { ForegroundInfo } from './guard';

export interface RunResult {
  stdout: string;
  stderr: string;
}

export interface ForegroundProbe {
  backend: string;
  read(): Promise<ForegroundInfo | null>;
  dispose(): void;
}

export interface ForegroundProbeDeps {
  platform: NodeJS.Platform;
  run: (command: string, args: string[]) => Promise<RunResult>;
  readTextFile: (filePath: string) => string | null;
}

const WINDOWS_FOREGROUND_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MukeshForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@
$handle = [MukeshForeground]::GetForegroundWindow()
$processId = 0
[MukeshForeground]::GetWindowThreadProcessId($handle, [ref]$processId) | Out-Null
$name = ''
try { $name = (Get-Process -Id $processId -ErrorAction Stop).ProcessName } catch { $name = '' }
$builder = New-Object System.Text.StringBuilder 1024
[MukeshForeground]::GetWindowText($handle, $builder, 1024) | Out-Null
[Console]::Out.WriteLine("$name|$($builder.ToString())")
`;

export const WINDOWS_FOREGROUND_SCRIPT_TEXT = WINDOWS_FOREGROUND_SCRIPT;

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

class WindowsProbe implements ForegroundProbe {
  readonly backend = 'windows-GetForegroundWindow';
  constructor(private readonly run: ForegroundProbeDeps['run']) {}

  async read(): Promise<ForegroundInfo | null> {
    try {
      const { stdout } = await this.run('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encodePowerShell(WINDOWS_FOREGROUND_SCRIPT),
      ]);
      const line = stdout.split(/\r?\n/).find((entry) => entry.includes('|')) ?? '';
      if (!line) return null;
      const [processName, ...titleParts] = line.split('|');
      return { processName: processName?.trim(), title: titleParts.join('|').trim() };
    } catch {
      return null;
    }
  }

  dispose(): void {
    /* stateless */
  }
}

class LinuxProbe implements ForegroundProbe {
  readonly backend = 'linux-xdotool';
  constructor(
    private readonly run: ForegroundProbeDeps['run'],
    private readonly readTextFile: ForegroundProbeDeps['readTextFile'],
  ) {}

  async read(): Promise<ForegroundInfo | null> {
    try {
      const title = await this.run('xdotool', ['getactivewindow', 'getwindowname']);
      const pidResult = await this.run('xdotool', ['getactivewindow', 'getwindowpid']);
      const pid = pidResult.stdout.trim().split(/\r?\n/)[0] ?? '';
      const comm = pid ? this.readTextFile(`/proc/${pid}/comm`) : null;
      return { processName: comm?.trim(), title: title.stdout.trim() };
    } catch {
      return null;
    }
  }

  dispose(): void {
    /* stateless */
  }
}

class MacProbe implements ForegroundProbe {
  readonly backend = 'macos-system-events';
  constructor(private readonly run: ForegroundProbeDeps['run']) {}

  async read(): Promise<ForegroundInfo | null> {
    try {
      const result = await this.run('osascript', [
        '-e',
        'tell application "System Events" to get name of first application process whose frontmost is true',
      ]);
      const processName = result.stdout.trim();
      if (!processName) return null;
      let title: string | undefined;
      try {
        const titleResult = await this.run('osascript', [
          '-e',
          `tell application "System Events" to tell process "${processName.replace(/"/g, '')}" to get name of front window`,
        ]);
        title = titleResult.stdout.trim() || undefined;
      } catch {
        title = undefined;
      }
      return { processName, title };
    } catch {
      return null;
    }
  }

  dispose(): void {
    /* stateless */
  }
}

export function defaultRun(command: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 8000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export function defaultReadTextFile(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

export function createForegroundProbe(deps: Partial<ForegroundProbeDeps> = {}): ForegroundProbe {
  const resolved: ForegroundProbeDeps = {
    platform: deps.platform ?? process.platform,
    run: deps.run ?? defaultRun,
    readTextFile: deps.readTextFile ?? defaultReadTextFile,
  };
  switch (resolved.platform) {
    case 'win32':
      return new WindowsProbe(resolved.run);
    case 'linux':
      return new LinuxProbe(resolved.run, resolved.readTextFile);
    case 'darwin':
      return new MacProbe(resolved.run);
    default:
      return {
        backend: 'unsupported',
        read: async () => null,
        dispose: () => undefined,
      };
  }
}
