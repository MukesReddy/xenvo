import type { AutotypeStatus } from '../shared/types';

/**
 * The autotype indicator runs in its own tiny renderer process. The page markup
 * lives in indicator.html; this script only binds the status feed when the
 * preload bridge is present, so the page still renders standalone in a browser.
 */
const bridge = window.mukeshIndicator;
const title = document.getElementById('title');
const sub = document.getElementById('sub');
const fill = document.getElementById('fill');
const dot = document.getElementById('dot');

const LABELS: Record<string, string> = {
  running: 'Mukesh is typing…',
  paused: 'Typing paused',
  blocked: 'Typing stopped',
  cancelled: 'Typing cancelled',
  done: 'Typing finished',
};

if (bridge && title && sub && fill && dot) {
  bridge.onStatus((raw) => {
    const status = raw as AutotypeStatus;
    title.textContent = LABELS[status.state] ?? 'Mukesh is typing…';
    dot.setAttribute('data-state', status.state);
    const remaining = Math.max(0, (status.total ?? 0) - (status.progress ?? 0));
    sub.textContent =
      status.state === 'running' || status.state === 'paused'
        ? `${remaining} characters left · Esc or Ctrl+Alt+X to stop`
        : (status.detail ?? 'Esc or Ctrl+Alt+X to stop');
    const pct = status.total > 0 ? Math.round(((status.progress ?? 0) / status.total) * 100) : 0;
    fill.style.width = `${pct}%`;
  });
}
