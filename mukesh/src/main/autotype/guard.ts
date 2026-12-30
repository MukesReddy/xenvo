/**
 * Safety rules for autotype.
 *
 * Mukesh only inserts text that the user armed and previewed, into the window
 * the user focused themselves. It never hides, never screenshots another
 * application and never touches a process. On top of that, it refuses to type
 * while it can see a known assessment or proctoring application in the
 * foreground, and while it is itself focused.
 */

export interface ForegroundInfo {
  processName?: string;
  title?: string;
}

export interface GuardVerdict {
  allowed: boolean;
  reason?: string;
  matched?: string;
}

interface BlockRule {
  id: string;
  label: string;
  pattern: RegExp;
}

/**
 * Known proctoring, lockdown-browser and assessment-integrity software. These
 * are matched against the foreground process name and window title.
 */
export const ASSESSMENT_RULES: BlockRule[] = [
  { id: 'proctoru', label: 'ProctorU / Guardian Browser', pattern: /proctoru|guardian\s*browser|logmein\s*rescue\s*proctor/i },
  { id: 'proctorio', label: 'Proctorio', pattern: /proctorio/i },
  { id: 'respondus', label: 'Respondus LockDown Browser', pattern: /respondus|lockdown\s*browser|lockdownbrowser/i },
  { id: 'safe-exam-browser', label: 'Safe Exam Browser', pattern: /safe\s*exam\s*browser|\bseb\b(?!.*browser\s*extension)|safexambrowser/i },
  { id: 'examsoft', label: 'Examplify (ExamSoft)', pattern: /examplify|examsoft/i },
  { id: 'honorlock', label: 'Honorlock', pattern: /honorlock/i },
  { id: 'examity', label: 'Examity', pattern: /examity/i },
  { id: 'pearson-vue', label: 'Pearson VUE / OnVUE', pattern: /pearson\s*vue|onvue|vuecentra/i },
  { id: 'psi', label: 'PSI Secure Browser', pattern: /psi\s*secure|psionline/i },
  { id: 'mettl', label: 'Mercer | Mettl', pattern: /mettl/i },
  { id: 'talview', label: 'Talview', pattern: /talview/i },
  { id: 'proctor', label: 'Proctoring software', pattern: /proctor|invigilat/i },
  { id: 'lockdown', label: 'Lockdown / secure browser', pattern: /lockdown|secure\s*browser|exam\s*browser|assessment\s*browser/i },
  { id: 'simats', label: 'SimatsGuard', pattern: /simats/i },
  { id: 'generic-exam', label: 'Assessment session', pattern: /proctored\s+(exam|test|assessment)|exam\s+in\s+progress|do\s+not\s+close|integrity\s+check/i },
];

export interface GuardOptions {
  /** Extra substrings from the user's own blocklist. */
  extraBlocklist?: string[];
  /** Executable names belonging to this application (typing into ourselves is pointless). */
  ownProcessNames?: string[];
}

export function assessForeground(
  foreground: ForegroundInfo | null,
  options: GuardOptions = {},
): GuardVerdict {
  if (!foreground) {
    return {
      allowed: true,
      reason: 'Foreground window could not be identified; continuing with the user-requested run.',
    };
  }
  const haystack = `${foreground.processName ?? ''} ${foreground.title ?? ''}`.toLowerCase();

  for (const own of options.ownProcessNames ?? ['mukesh']) {
    const needle = own.toLowerCase();
    if (needle.length > 0 && haystack.includes(needle)) {
      return {
        allowed: false,
        reason: 'Mukesh itself is focused. Switch to the application you want to type into.',
        matched: own,
      };
    }
  }

  for (const rule of ASSESSMENT_RULES) {
    if (rule.pattern.test(haystack)) {
      return {
        allowed: false,
        reason: `Autotype is disabled while ${rule.label} is in the foreground. Automated typing is not permitted in proctored or assessment software.`,
        matched: rule.id,
      };
    }
  }

  for (const extra of options.extraBlocklist ?? []) {
    const needle = extra.trim().toLowerCase();
    if (needle.length >= 3 && haystack.includes(needle)) {
      return {
        allowed: false,
        reason: `Autotype is disabled because "${extra.trim()}" is in the foreground.`,
        matched: extra.trim(),
      };
    }
  }

  return { allowed: true };
}

export function describeForeground(foreground: ForegroundInfo | null): string {
  if (!foreground) return 'unknown window';
  const name = foreground.processName ?? 'unknown process';
  const title = foreground.title ? ` — "${foreground.title.slice(0, 80)}"` : '';
  return `${name}${title}`;
}
