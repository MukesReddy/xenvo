import { EventEmitter } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { assessForeground, describeForeground } from '../src/main/autotype/guard';
import {
  MAX_AUTOTYPE_LENGTH,
  effectiveCps,
  estimateDurationMs,
  planKeystrokes,
} from '../src/shared/autotypePlan';
import { AutotypeController } from '../src/main/autotype/controller';
import { WINDOWS_TYPE_SCRIPT, resolveTypeDriver, type TypeDriver } from '../src/main/autotype/drivers';
import type { ForegroundProbe } from '../src/main/autotype/foreground';
import type { AutotypeEvent, AutotypePreferences, AutotypeStatus } from '../src/shared/types';
import type { ForegroundInfo } from '../src/main/autotype/guard';

const prefs = (overrides: Partial<AutotypePreferences> = {}): AutotypePreferences => ({
  cps: 20,
  jitterPct: 0,
  startDelayMs: 0,
  linePauseMs: 100,
  typoRate: 0,
  ...overrides,
});

/** Small deterministic PRNG so plans are reproducible in tests. */
function seeded(seed = 42): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('autotype foreground guard', () => {
  it.each([
    ['ProctorU', 'guardianbrowser.exe', 'Exam session'],
    ['Proctorio', 'proctorio.exe', ''],
    ['Respondus', 'LockDownBrowser.exe', 'Test'],
    ['Safe Exam Browser', 'SafeExamBrowser.exe', ''],
    ['Examplify', 'Examplify.exe', 'Exam'],
    ['Honorlock', 'chrome.exe', 'Honorlock — proctored exam'],
    ['Examity', 'examity.exe', ''],
    ['Pearson VUE', 'OnVUE.exe', ''],
    ['PSI', 'PSISecureBrowser.exe', ''],
    ['Mettl', 'mettl.exe', ''],
    ['SimatsGuard', 'simatsguard.exe', ''],
    ['generic proctoring', 'anything.exe', 'Proctored exam in progress'],
    ['lockdown wording', 'browser.exe', 'Secure Browser — do not close'],
  ])('blocks %s', (_label, processName, title) => {
    const verdict = assessForeground({ processName, title });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBeTruthy();
  });

  it('allows an ordinary editor', () => {
    expect(assessForeground({ processName: 'Code.exe', title: 'notes.md — Visual Studio Code' })).toEqual({
      allowed: true,
    });
  });

  it('blocks when Mukesh itself is focused', () => {
    const verdict = assessForeground({ processName: 'Mukesh.exe', title: 'Mukesh' });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toContain('Mukesh itself');
  });

  it('honours a user-supplied blocklist', () => {
    const verdict = assessForeground({ processName: 'notepad.exe', title: 'payroll' }, { extraBlocklist: ['payroll'] });
    expect(verdict.allowed).toBe(false);
    expect(verdict.matched).toBe('payroll');
  });

  it('does not allow an unknown window to be a silent failure, but continues the run', () => {
    const verdict = assessForeground(null);
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toContain('could not be identified');
  });

  it('describes the foreground for logs', () => {
    expect(describeForeground({ processName: 'Code.exe', title: 'file.ts' })).toContain('Code.exe');
    expect(describeForeground(null)).toBe('unknown window');
  });
});

describe('keystroke planner', () => {
  it('paces characters from the configured speed', () => {
    const steps = planKeystrokes('abcd', { prefs: prefs({ cps: 10 }), rng: seeded() });
    expect(steps).toHaveLength(4);
    expect(steps.every((step) => step.kind === 'char' && step.delayMs === 100)).toBe(true);
  });

  it('applies jitter within the configured band', () => {
    const steps = planKeystrokes('abcdefghij', {
      prefs: prefs({ cps: 20, jitterPct: 50 }),
      rng: seeded(7),
    });
    const base = 50;
    for (const step of steps) {
      expect(step.delayMs).toBeGreaterThanOrEqual(Math.floor(base * 0.5) - 1);
      expect(step.delayMs).toBeLessThanOrEqual(Math.ceil(base * 1.5) + 1);
    }
  });

  it('adds the line pause to newline steps', () => {
    const steps = planKeystrokes('a\nb', { prefs: prefs({ cps: 10, linePauseMs: 500 }), rng: seeded() });
    const newline = steps.find((step) => step.kind === 'char' && step.char === '\n');
    expect(newline?.delayMs).toBe(100 + 500);
  });

  it('inserts a corrected typo when typo simulation is enabled', () => {
    const steps = planKeystrokes('hello', { prefs: prefs({ typoRate: 10 }), rng: seeded(3) });
    const backspaces = steps.filter((step) => step.kind === 'backspace');
    expect(backspaces.length).toBeGreaterThan(0);

    // Replaying the plan must produce exactly the requested text.
    let buffer = '';
    for (const step of steps) {
      if (step.kind === 'backspace') buffer = buffer.slice(0, -1);
      else buffer += step.char;
    }
    expect(buffer).toBe('hello');
  });

  it('produces no typos when the rate is zero', () => {
    const steps = planKeystrokes('hello', { prefs: prefs({ typoRate: 0 }), rng: seeded(3) });
    expect(steps.some((step) => step.kind === 'backspace')).toBe(false);
  });

  it('estimates duration and effective speed', () => {
    const steps = planKeystrokes('abcde', { prefs: prefs({ cps: 5 }), rng: seeded() });
    expect(estimateDurationMs(steps)).toBe(1000);
    expect(effectiveCps(steps)).toBeCloseTo(5, 0);
  });

  it('caps the payload size', () => {
    expect(MAX_AUTOTYPE_LENGTH).toBe(20000);
  });
});

describe('typing driver resolution', () => {
  const spawn = vi.fn() as unknown as typeof import('node:child_process').spawn;

  it('reports Windows availability based on PowerShell', () => {
    const available = resolveTypeDriver({
      platform: 'win32',
      env: {},
      commandExists: (command) => command === 'powershell',
      spawn,
    });
    expect(available.available).toBe(true);
    expect(available.backend).toBe('windows-sendinput');
    expect(available.detail).toContain('SendInput');

    const blocked = resolveTypeDriver({ platform: 'win32', env: {}, commandExists: () => false, spawn });
    expect(blocked.available).toBe(false);
    expect(blocked.detail).toContain('PowerShell');
  });

  it('embeds a Unicode SendInput helper in the Windows script', () => {
    expect(WINDOWS_TYPE_SCRIPT).toContain('SendInput');
    expect(WINDOWS_TYPE_SCRIPT).toContain('0x0004');
    expect(WINDOWS_TYPE_SCRIPT).toContain('VirtualKey');
  });

  it('requires both a display and xdotool on Linux', () => {
    const noDisplay = resolveTypeDriver({ platform: 'linux', env: {}, commandExists: () => true, spawn });
    expect(noDisplay.available).toBe(false);
    expect(noDisplay.detail).toContain('graphical session');

    const noXdotool = resolveTypeDriver({
      platform: 'linux',
      env: { DISPLAY: ':0' },
      commandExists: () => false,
      spawn,
    });
    expect(noXdotool.available).toBe(false);
    expect(noXdotool.detail).toContain('xdotool');

    const ok = resolveTypeDriver({
      platform: 'linux',
      env: { DISPLAY: ':0' },
      commandExists: () => true,
      spawn,
    });
    expect(ok.available).toBe(true);
    expect(ok.backend).toBe('linux-xdotool');
  });

  it('uses AppleScript on macOS and reports unsupported platforms', () => {
    expect(resolveTypeDriver({ platform: 'darwin', env: {}, commandExists: () => true, spawn }).backend).toBe(
      'macos-applescript',
    );
    const unsupported = resolveTypeDriver({
      platform: 'freebsd' as NodeJS.Platform,
      env: {},
      commandExists: () => true,
      spawn,
    });
    expect(unsupported.available).toBe(false);
  });

  it('drives xdotool with the expected commands', async () => {
    const calls: string[][] = [];
    const fakeSpawn = ((command: string, args: string[]) => {
      calls.push([command, ...args]);
      const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter };
      child.stderr = new EventEmitter();
      setTimeout(() => child.emit('close', 0), 0);
      return child;
    }) as unknown as typeof import('node:child_process').spawn;

    const driver = resolveTypeDriver({
      platform: 'linux',
      env: { DISPLAY: ':0' },
      commandExists: () => true,
      spawn: fakeSpawn,
    }).driver as TypeDriver;

    await driver.typeChar('a');
    await driver.typeChar('\n');
    await driver.pressBackspace();
    expect(calls).toEqual([
      ['xdotool', 'type', '--clearmodifiers', '--delay', '0', '--', 'a'],
      ['xdotool', 'key', '--clearmodifiers', 'Return'],
      ['xdotool', 'key', '--clearmodifiers', 'BackSpace'],
    ]);
  });

  it('speaks the acknowledgement protocol to the Windows helper', async () => {
    const writes: string[] = [];
    const fakeSpawn = (() => {
      const child = new EventEmitter() as EventEmitter & {
        stdin: Writable;
        stdout: Readable;
        stderr: EventEmitter;
        killed: boolean;
        exitCode: number | null;
        kill: () => void;
      };
      const stdout = new Readable({ read() {} });
      child.stdin = new Writable({
        write(chunk, _encoding, callback) {
          const line = chunk.toString().trim();
          writes.push(line);
          stdout.push(`${line === 'Q' ? '' : 'ok'}\n`);
          callback();
        },
      });
      child.stdout = stdout;
      child.stderr = new EventEmitter();
      child.killed = false;
      child.exitCode = null;
      child.kill = () => {
        child.killed = true;
      };
      return child;
    }) as unknown as typeof import('node:child_process').spawn;

    const driver = resolveTypeDriver({
      platform: 'win32',
      env: {},
      commandExists: () => true,
      spawn: fakeSpawn,
    }).driver as TypeDriver;

    await driver.typeChar('A');
    await driver.typeChar('\n');
    await driver.pressBackspace();
    driver.dispose();
    expect(writes).toEqual(['65', '-2', '-1', 'Q']);
  });
});

describe('AutotypeController state machine', () => {
  function harness(options: {
    foreground?: ForegroundInfo | null;
    foregroundSequence?: (ForegroundInfo | null)[];
    acknowledged?: boolean;
    available?: boolean;
    text?: string;
  } = {}) {
    const events: AutotypeEvent[] = [];
    const typed: string[] = [];
    const driver: TypeDriver = {
      backend: 'test-driver',
      detail: 'test',
      typeChar: async (char) => {
        typed.push(char);
      },
      pressBackspace: async () => {
        typed.push('[bs]');
      },
      dispose: () => undefined,
    };
    let probeIndex = 0;
    const probe: ForegroundProbe = {
      backend: 'test-probe',
      read: async () => {
        if (options.foregroundSequence) {
          const value = options.foregroundSequence[Math.min(probeIndex, options.foregroundSequence.length - 1)];
          probeIndex += 1;
          return value ?? null;
        }
        return options.foreground ?? { processName: 'Code.exe', title: 'notes.md' };
      },
      dispose: () => undefined,
    };
    let clock = 0;
    const controller = new AutotypeController({
      driver: options.available === false ? null : driver,
      driverInfo: {
        available: options.available !== false,
        backend: 'test-driver',
        detail: 'test driver',
      },
      probe,
      getPrefs: () => prefs({ cps: 40 }),
      getGuardOptions: () => ({}),
      emit: (event) => events.push(event),
      acknowledged: () => options.acknowledged !== false,
      sleep: async () => {
        clock += 30;
      },
      now: () => {
        clock += 400;
        return clock;
      },
      countdownSeconds: 1,
      checkIntervalMs: 100,
    });
    return { controller, events, typed };
  }

  it('requires consent before arming', () => {
    const { controller } = harness({ acknowledged: false });
    expect(() => controller.arm('hello')).toThrow(/Accept the terms/);
  });

  it('rejects empty text and oversized payloads', () => {
    const { controller } = harness();
    expect(() => controller.arm('   ')).toThrow(/no text/i);
    expect(() => controller.arm('x'.repeat(MAX_AUTOTYPE_LENGTH + 1))).toThrow(/limited to/);
  });

  it('reports unavailability instead of pretending to work', () => {
    const { controller, events } = harness({ available: false });
    expect(controller.status().state).toBe('unavailable');
    expect(() => controller.arm('hello')).toThrow(/test driver/);
    expect(events).toHaveLength(0);
  });

  it('arms, counts down, types every character and finishes', async () => {
    const { controller, events, typed } = harness();
    const armed = controller.arm('hey');
    expect(armed.state).toBe('armed');
    expect(armed.total).toBe(3);

    controller.start();
    await controller.whenSettled();

    expect(typed).toEqual(['h', 'e', 'y']);
    expect(events.some((event) => event.type === 'countdown')).toBe(true);
    const done = events.find((event) => event.type === 'done');
    expect(done && done.type === 'done' ? done.status.state : null).toBe('done');
    expect(events.at(-1)?.type).toBe('done');
    expect(controller.status().progress).toBe(3);
  });

  it('refuses to type while proctoring software is in the foreground', async () => {
    const { controller, events, typed } = harness({
      foreground: { processName: 'LockDownBrowser.exe', title: 'Exam' },
    });
    controller.arm('secret answer');
    controller.start();
    await controller.whenSettled();
    expect(typed).toEqual([]);
    const blocked = events.find((event) => event.type === 'blocked');
    expect(blocked && blocked.type === 'blocked' ? blocked.reason : '').toContain('Respondus');
    expect(controller.status().state).toBe('blocked');
  });

  it('stops mid-run if the foreground changes to assessment software', async () => {
    const { controller, typed } = harness({
      foregroundSequence: [
        { processName: 'Code.exe', title: 'notes' },
        { processName: 'Code.exe', title: 'notes' },
        { processName: 'proctorio.exe', title: 'assessment' },
      ],
    });
    controller.arm('abcdefghij');
    controller.start();
    await controller.whenSettled();
    expect(typed.length).toBeLessThan(10);
    expect(typed.length).toBeGreaterThan(0);
    expect(controller.status().state).toBe('blocked');
  });

  it('can be stopped before it starts typing', async () => {
    const { controller, typed } = harness();
    controller.arm('hello');
    controller.stop();
    expect(controller.status().state).toBe('idle');
    expect(typed).toEqual([]);
    expect(() => controller.start()).toThrow(/Arm the text/);
  });

  it('pauses and resumes', async () => {
    const { controller, typed } = harness();
    controller.arm('abcdef');
    controller.start();
    controller.pause();
    expect(controller.status().state).toBe('paused');
    controller.resume();
    await controller.whenSettled();
    expect(typed.join('')).toBe('abcdef');
  });

  it('does not start twice concurrently', async () => {
    const { controller } = harness();
    controller.arm('abc');
    controller.start();
    const second = controller.start();
    expect(second.state).toBe('running');
    await controller.whenSettled();
  });
});
