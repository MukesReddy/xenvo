import { net, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The renderer is served from a real `app://` origin rather than `file://`.
 *
 * A `file://` document has an opaque origin, which makes Chromium refuse the
 * ES module build that Vite emits and gives the Content-Security-Policy nothing
 * to anchor to. A privileged custom scheme fixes both and keeps every asset
 * request inside the bundle directory.
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'bundle';

export function registerAppSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        // Needed so the bundled HTML can use relative URLs and localStorage.
        allowServiceWorkers: false,
      },
    },
  ]);
}

export function rendererUrl(page = 'index.html'): string {
  return `${APP_SCHEME}://${APP_HOST}/${page}`;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

export function registerAppProtocol(rendererDirectory: string): void {
  const root = path.resolve(rendererDirectory);

  protocol.handle(APP_SCHEME, async (request) => {
    let relative: string;
    try {
      relative = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    const target = path.normalize(path.join(root, relative.replace(/^\/+/, '') || 'index.html'));
    const insideRoot = target === root || target.startsWith(`${root}${path.sep}`);
    if (!insideRoot) return new Response('Forbidden', { status: 403 });

    try {
      const stats = await fs.promises.stat(target);
      if (stats.isDirectory()) return new Response('Not found', { status: 404 });
    } catch {
      return new Response('Not found', { status: 404 });
    }

    const response = await net.fetch(pathToFileURL(target).toString());
    const headers = new Headers(response.headers);
    const type = MIME[path.extname(target).toLowerCase()];
    if (type) headers.set('content-type', type);
    headers.set('x-content-type-options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
}
