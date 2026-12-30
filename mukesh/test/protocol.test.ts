import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, tempDir } from './helpers';

const handlers = new Map<string, (request: { url: string }) => Promise<Response>>();
const privileged: unknown[] = [];

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: (schemes: unknown[]) => {
      privileged.push(...schemes);
    },
    handle: (scheme: string, handler: (request: { url: string }) => Promise<Response>) => {
      handlers.set(scheme, handler);
    },
  },
  net: {
    fetch: async (fileUrl: string) => {
      const contents = await fs.promises.readFile(new URL(fileUrl));
      return new Response(contents, { status: 200, headers: { 'content-type': 'text/plain' } });
    },
  },
}));

const { APP_SCHEME, registerAppProtocol, registerAppSchemePrivileges, rendererUrl } = await import(
  '../src/main/appProtocol'
);

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

let root: string;

beforeEach(async () => {
  const base = tempDir('protocol');
  directories.push(base);
  root = path.join(base, 'renderer');
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><div id="root"></div>');
  fs.writeFileSync(path.join(root, 'assets/app.js'), 'console.log("hi")');
  fs.mkdirSync(path.join(root, 'fonts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'fonts/inter.woff2'), 'font');
  fs.writeFileSync(path.join(base, 'secret.txt'), 'do not serve me');
  registerAppProtocol(root);
});

async function request(pathname: string): Promise<Response> {
  const handler = handlers.get(APP_SCHEME);
  if (!handler) throw new Error('app protocol handler was not registered');
  return handler({ url: `app://bundle${pathname}` });
}

describe('app:// protocol', () => {
  it('is registered as a standard, secure scheme', () => {
    registerAppSchemePrivileges();
    const scheme = (privileged[0] as { scheme: string; privileges: Record<string, boolean> }).privileges;
    expect((privileged[0] as { scheme: string }).scheme).toBe('app');
    expect(scheme.standard).toBe(true);
    expect(scheme.secure).toBe(true);
    expect(scheme.supportFetchAPI).toBe(true);
  });

  it('builds page URLs', () => {
    expect(rendererUrl()).toBe('app://bundle/index.html');
    expect(rendererUrl('indicator.html')).toBe('app://bundle/indicator.html');
  });

  it('serves the HTML shell with a correct content type', async () => {
    const response = await request('/index.html');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toContain('id="root"');
  });

  it('serves nested assets with the right MIME type', async () => {
    const js = await request('/assets/app.js');
    expect(js.headers.get('content-type')).toContain('text/javascript');
    const font = await request('/fonts/inter.woff2');
    expect(font.headers.get('content-type')).toBe('font/woff2');
  });

  it('forbids escaping the bundle directory', async () => {
    const response = await request('/%2e%2e%2fsecret.txt');
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('do not serve me');
  });

  it('returns 404 for missing files and directories', async () => {
    expect((await request('/nope.js')).status).toBe(404);
    expect((await request('/assets')).status).toBe(404);
  });

  it('adds a nosniff header to every response', async () => {
    const response = await request('/index.html');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
