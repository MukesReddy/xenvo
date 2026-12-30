import type { AutotypePreferences } from './types';

export type PlannedStep =
  | { kind: 'char'; char: string; delayMs: number }
  | { kind: 'backspace'; delayMs: number };

export interface PlanOptions {
  prefs: AutotypePreferences;
  /** Injectable RNG so the plan is deterministic in tests. */
  rng?: () => number;
  alphabet?: string;
}

export const MAX_AUTOTYPE_LENGTH = 20_000;

/**
 * Expands text into a paced keystroke plan: one step per character, with
 * human-scale delay jitter and optional typo-then-correct pairs. Pure and
 * deterministic when given a fixed RNG.
 */
export function planKeystrokes(text: string, options: PlanOptions): PlannedStep[] {
  const { prefs } = options;
  const rng = options.rng ?? Math.random;
  const alphabet = options.alphabet ?? 'abcdefghijklmnopqrstuvwxyz';
  const baseDelay = 1000 / Math.max(1, Math.min(40, prefs.cps));
  const jitter = Math.max(0, Math.min(100, prefs.jitterPct)) / 100;
  const typoRate = Math.max(0, Math.min(10, prefs.typoRate)) / 100;

  const steps: PlannedStep[] = [];
  const characters = [...text];

  for (const [index, char] of characters.entries()) {
    const isNewline = char === '\n';
    const variance = 1 + (rng() * 2 - 1) * jitter;
    let delay = Math.max(4, Math.round(baseDelay * variance));
    if (isNewline) delay += Math.max(0, prefs.linePauseMs);

    const isTypoEligible = /[a-z]/i.test(char) && index > 0 && rng() < typoRate;
    if (isTypoEligible) {
      const wrong = alphabet[Math.floor(rng() * alphabet.length)] ?? 'x';
      steps.push({ kind: 'char', char: wrong, delayMs: Math.max(4, Math.round(baseDelay * 0.8)) });
      steps.push({ kind: 'backspace', delayMs: Math.max(30, Math.round(baseDelay * 1.5)) });
    }

    steps.push({ kind: 'char', char, delayMs: delay });
  }

  return steps;
}

export function estimateDurationMs(steps: PlannedStep[]): number {
  return steps.reduce((total, step) => total + step.delayMs, 0);
}

/** Rough characters-per-second a plan will actually achieve, for the UI preview. */
export function effectiveCps(steps: PlannedStep[]): number {
  if (steps.length === 0) return 0;
  const durationSeconds = estimateDurationMs(steps) / 1000;
  if (durationSeconds === 0) return 0;
  const typed = steps.filter((step) => step.kind === 'char' && step.char !== '\n').length;
  return Math.round((typed / durationSeconds) * 10) / 10;
}
