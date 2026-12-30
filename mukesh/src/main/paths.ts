import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { ensureDir } from './fsUtils';

export { ensureDir };

export interface AppPaths {
  root: string;
  settings: string;
  credentials: string;
  conversations: string;
  interviews: string;
  logs: string;
  passwordKey: string;
}

let cached: AppPaths | null = null;

/**
 * All application state lives under Electron's per-user `userData` folder:
 *   %APPDATA%\Mukesh on Windows, ~/Library/Application Support/Mukesh on macOS,
 *   ~/.config/Mukesh on Linux.
 */
export function appPaths(rootOverride?: string): AppPaths {
  if (cached && !rootOverride) return cached;
  const root = rootOverride ?? app.getPath('userData');
  const paths: AppPaths = {
    root,
    settings: path.join(root, 'settings.json'),
    credentials: path.join(root, 'credentials.enc.json'),
    conversations: path.join(root, 'conversations'),
    interviews: path.join(root, 'interviews'),
    logs: path.join(root, 'logs'),
    passwordKey: path.join(root, 'storage.key'),
  };
  ensureDir(root);
  if (!rootOverride) cached = paths;
  return paths;
}
