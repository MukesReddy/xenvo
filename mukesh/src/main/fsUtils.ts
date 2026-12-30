import fs from 'node:fs';

/** Creates a directory (owner-only where the platform supports it) and returns it. */
export function ensureDir(directory: string): string {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}
