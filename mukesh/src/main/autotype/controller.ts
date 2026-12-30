import { ProviderError } from '../llm/errors';
import { planKeystrokes, MAX_AUTOTYPE_LENGTH, type PlannedStep } from '../../shared/autotypePlan';
import { assessForeground, type GuardOptions } from './guard';
import type { ForegroundProbe } from './foreground';
import type { TypeDriver } from './drivers';
import type { AutotypeEvent, AutotypePreferences, AutotypeStatus } from '../../shared/types';

export interface AutotypeControllerDeps {
  driver: TypeDriver | null;
  driverInfo: { available: boolean; backend: string; detail: string };
  probe: ForegroundProbe;
  getPrefs: () => AutotypePreferences;
  getGuardOptions: () => GuardOptions;
  emit: (event: AutotypeEvent) => void;
  /** True only when the user accepted the terms including the autotype rules. */
  acknowledged: () => boolean;
  /** Fired when a run starts and ends, so the indicator window can be shown. */
  onRunStateChange?: (running: boolean) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  countdownSeconds?: number;
  checkIntervalMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Explicit, visible, cancellable text insertion. Every run requires arming,
 * a countdown, and passes the foreground guard before the first keystroke and
 * repeatedly while typing.
 */
export class AutotypeController {
  private readonly deps: AutotypeControllerDeps;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private state: AutotypeStatus;
  private armedText = '';
  private steps: PlannedStep[] = [];
  private paused = false;
  private stopped = false;
  private running: Promise<void> | null = null;
  private lastProgressEmit = 0;

  constructor(deps: AutotypeControllerDeps) {
    this.deps = deps;
    this.sleep = deps.sleep ?? defaultSleep;
    this.now = deps.now ?? (() => Date.now());
    this.state = {
      state: deps.driverInfo.available ? 'idle' : 'unavailable',
      progress: 0,
      total: 0,
      backend: deps.driverInfo.backend,
      detail: deps.driverInfo.detail,
    };
  }

  status(): AutotypeStatus {
    return { ...this.state };
  }

  /** Resolves when the current run has finished (used by tests and shutdown). */
  async whenSettled(): Promise<void> {
    if (this.running) await this.running;
  }

  arm(text: string): AutotypeStatus {
    if (!this.deps.acknowledged()) {
      throw new ProviderError('consent_required', 'Accept the terms, including the autotype rules, first.');
    }
    if (!this.deps.driverInfo.available || !this.deps.driver) {
      throw new ProviderError('unavailable', this.deps.driverInfo.detail);
    }
    const trimmed = text.trim();
    if (!trimmed) {
      throw new ProviderError('bad_request', 'There is no text to type.');
    }
    if (text.length > MAX_AUTOTYPE_LENGTH) {
      throw new ProviderError(
        'bad_request',
        `Autotype is limited to ${MAX_AUTOTYPE_LENGTH.toLocaleString()} characters per run.`,
      );
    }
    if (this.running) {
      throw new ProviderError('bad_request', 'A run is already in progress.');
    }
    this.armedText = text;
    this.steps = planKeystrokes(text, { prefs: this.deps.getPrefs() });
    this.state = {
      ...this.state,
      state: 'armed',
      progress: 0,
      total: this.steps.filter((step) => step.kind === 'char' && step.char !== '\n').length,
      detail: this.deps.driverInfo.detail,
      blockedReason: undefined,
    };
    this.emitStatus('status');
    return this.status();
  }

  start(): AutotypeStatus {
    if (!this.deps.driver) throw new ProviderError('unavailable', this.deps.driverInfo.detail);
    // A second click while a run is in flight is a no-op, not an error.
    if (this.running) return this.status();
    if (this.state.state !== 'armed' && this.state.state !== 'paused') {
      throw new ProviderError('bad_request', 'Arm the text and review the preview before starting.');
    }
    this.stopped = false;
    this.paused = false;
    this.state = { ...this.state, state: 'running', progress: 0, startedAt: this.now() };
    this.emitStatus('status');
    this.deps.onRunStateChange?.(true);
    this.running = this.execute().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Autotype failed.';
      this.state = { ...this.state, state: 'cancelled', detail: message };
      this.deps.emit({
        type: 'error',
        error: {
          code: 'unavailable',
          message,
          retryable: false,
          detail: message,
        },
      });
      this.emitStatus('status');
      this.deps.onRunStateChange?.(false);
    }).finally(() => {
      this.running = null;
    });
    return this.status();
  }

  private async execute(): Promise<void> {
    const countdown = this.deps.countdownSeconds ?? 3;
    for (let remaining = countdown; remaining > 0; remaining -= 1) {
      if (this.stopped) break;
      this.deps.emit({ type: 'countdown', seconds: remaining });
      await this.sleep(1000);
    }
    if (this.stopped) return this.finish('cancelled');

    const startVerdict = await this.checkGuard();
    if (!startVerdict.allowed) {
      return this.block(startVerdict.reason ?? 'Typing was blocked by the safety guard.');
    }

    const startedAt = this.now();
    let lastCheck = startedAt;
    let progress = 0;
    const interval = this.deps.checkIntervalMs ?? 1000;

    for (const step of this.steps) {
      if (this.stopped) return this.finish('cancelled');
      while (this.paused && !this.stopped) await this.sleep(120);
      if (this.stopped) return this.finish('cancelled');

      if (this.now() - lastCheck >= interval) {
        lastCheck = this.now();
        const verdict = await this.checkGuard();
        if (!verdict.allowed) {
          return this.block(verdict.reason ?? 'Typing was blocked because the foreground application changed.');
        }
      }

      if (step.kind === 'backspace') {
        await this.deps.driver?.pressBackspace();
      } else {
        await this.deps.driver?.typeChar(step.char);
        if (step.char !== '\n') progress += 1;
      }
      this.state = { ...this.state, progress };
      if (this.now() - this.lastProgressEmit > 200) {
        this.lastProgressEmit = this.now();
        this.emitStatus('status');
      }
      if (step.delayMs > 0) await this.sleep(step.delayMs);
    }

    this.state = { ...this.state, progress };
    return this.finish('done');
  }

  private async checkGuard(): Promise<{ allowed: boolean; reason?: string }> {
    let foreground = null;
    try {
      foreground = await this.deps.probe.read();
    } catch {
      foreground = null;
    }
    return assessForeground(foreground, this.deps.getGuardOptions());
  }

  private block(reason: string): void {
    this.state = { ...this.state, state: 'blocked', blockedReason: reason, detail: reason };
    this.deps.emit({ type: 'blocked', reason, status: this.status() });
    this.emitStatus('status');
    this.deps.onRunStateChange?.(false);
  }

  private finish(state: 'done' | 'cancelled'): void {
    this.state = { ...this.state, state };
    this.emitStatus(state === 'done' ? 'done' : 'status');
    this.deps.onRunStateChange?.(false);
  }

  private emitStatus(kind: 'status' | 'done'): void {
    if (kind === 'done') this.deps.emit({ type: 'done', status: this.status() });
    else this.deps.emit({ type: 'status', status: this.status() });
  }

  pause(): AutotypeStatus {
    if (this.state.state !== 'running') return this.status();
    this.paused = true;
    this.state = { ...this.state, state: 'paused' };
    this.emitStatus('status');
    return this.status();
  }

  resume(): AutotypeStatus {
    if (this.state.state !== 'paused') return this.status();
    this.paused = false;
    this.state = { ...this.state, state: 'running' };
    this.emitStatus('status');
    return this.status();
  }

  stop(): AutotypeStatus {
    this.stopped = true;
    this.paused = false;
    if (this.state.state === 'running' || this.state.state === 'paused') {
      this.state = { ...this.state, state: 'cancelled' };
      this.emitStatus('status');
      this.deps.onRunStateChange?.(false);
    } else if (this.state.state === 'armed') {
      this.state = { ...this.state, state: 'idle', progress: 0, total: 0 };
      this.emitStatus('status');
    }
    return this.status();
  }

  dispose(): void {
    this.stop();
    this.deps.driver?.dispose();
    this.deps.probe.dispose();
  }
}
