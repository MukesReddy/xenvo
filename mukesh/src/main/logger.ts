import fs from 'node:fs';
import path from 'node:path';
import type { LogLevel } from '../shared/types';

const REDACTIONS: { pattern: RegExp; replace: string }[] = [
  { pattern: /\b(sk-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, replace: '$1…[redacted]' },
  { pattern: /\b(sk-ant-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, replace: '$1…[redacted]' },
  { pattern: /\b(AIza[0-9A-Za-z_-]{4})[0-9A-Za-z_-]+/g, replace: '$1…[redacted]' },
  { pattern: /\b(sk-or-v1-[0-9a-f]{4})[0-9a-f]+/g, replace: '$1…[redacted]' },
  { pattern: /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, replace: '$1[redacted]' },
  { pattern: /("(?:access_token|refresh_token|id_token|apiKey|api_key|client_secret|access|refresh|token)"\s*:\s*")[^"]*(")/gi, replace: '$1[redacted]$2' },
  { pattern: /\b(eyJ[A-Za-z0-9_-]{6})[A-Za-z0-9._-]{10,}/g, replace: '$1…[redacted-jwt]' },
];

/** Strips credential-shaped substrings before anything reaches disk or the UI. */
export function redact(input: string): string {
  let output = input;
  for (const rule of REDACTIONS) output = output.replace(rule.pattern, rule.replace);
  return output;
}

export interface LoggerOptions {
  directory: string;
  level?: LogLevel;
  maxBytes?: number;
  maxFiles?: number;
  now?: () => Date;
}

/**
 * Minimal rotating file logger. Deliberately dependency-free and synchronous so
 * that shutdown paths can still write a final line.
 */
export class Logger {
  private readonly file: string;
  private readonly directory: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly now: () => Date;
  private level: LogLevel;
  private memory: string[] = [];

  constructor(options: LoggerOptions) {
    this.directory = options.directory;
    this.file = path.join(options.directory, 'mukesh.log');
    this.level = options.level ?? 'info';
    this.maxBytes = options.maxBytes ?? 1_500_000;
    this.maxFiles = options.maxFiles ?? 3;
    this.now = options.now ?? (() => new Date());
    try {
      fs.mkdirSync(this.directory, { recursive: true });
    } catch {
      /* logging must never crash the app */
    }
  }

  get filePath(): string {
    return this.file;
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    if (this.level !== 'debug') return;
    this.write('DEBUG', message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.write('INFO', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.write('WARN', message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.write('ERROR', message, meta);
  }

  /** Last `count` lines written during this process (for the diagnostics export). */
  recent(count = 200): string[] {
    return this.memory.slice(-count);
  }

  private write(level: string, message: string, meta?: Record<string, unknown>): void {
    const timestamp = this.now().toISOString();
    let line = `${timestamp} ${level.padEnd(5)} ${redact(message)}`;
    if (meta) {
      try {
        line += ` ${redact(JSON.stringify(meta))}`;
      } catch {
        line += ' [unserialisable meta]';
      }
    }
    this.memory.push(line);
    if (this.memory.length > 500) this.memory = this.memory.slice(-400);
    try {
      this.rotateIfNeeded();
      fs.appendFileSync(this.file, `${line}\n`, { mode: 0o600 });
    } catch {
      /* ignore disk errors */
    }
  }

  private rotateIfNeeded(): void {
    let size = 0;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return;
    }
    if (size < this.maxBytes) return;
    for (let index = this.maxFiles - 1; index >= 1; index -= 1) {
      const from = index === 1 ? this.file : `${this.file}.${index - 1}`;
      const to = `${this.file}.${index}`;
      try {
        if (fs.existsSync(from)) fs.renameSync(from, to);
      } catch {
        /* ignore */
      }
    }
  }
}
