import { useState, type JSX, type KeyboardEvent } from 'react';
import { useApp } from '../state/store';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Modal,
  Segmented,
  TextInput,
  Toggle,
} from '../components/ui';
import {
  HOTKEY_ACTIONS,
  HOTKEY_LABELS,
  validateAccelerator,
  formatAccelerator,
  DEFAULT_HOTKEYS,
} from '../../shared/settings';
import { PRIVACY_SECTIONS, PRIVACY_VERSION, TERMS_SECTIONS, TERMS_VERSION } from '../../shared/legal';
import type { HotkeyConfig, ThemeMode } from '../../shared/types';

type Section = 'appearance' | 'window' | 'hotkeys' | 'autotype' | 'logs' | 'data' | 'legal';

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'window', label: 'Window behaviour' },
  { id: 'hotkeys', label: 'Global hotkeys' },
  { id: 'autotype', label: 'Autotype defaults' },
  { id: 'logs', label: 'Logs & diagnostics' },
  { id: 'data', label: 'Data & privacy' },
  { id: 'legal', label: 'Terms and privacy' },
];

export function SettingsView(): JSX.Element {
  const { settings, info, updateSettings, toast, refreshSettings } = useApp();
  const [section, setSection] = useState<Section>('appearance');
  const [hotkeys, setHotkeys] = useState<HotkeyConfig>(settings?.hotkeys ?? DEFAULT_HOTKEYS);
  const [conflicts, setConflicts] = useState<{ action: keyof HotkeyConfig; accelerator: string; reason: string }[]>([]);
  const [savingHotkeys, setSavingHotkeys] = useState(false);
  const [wipe, setWipe] = useState<'credentials' | 'conversations' | 'all' | null>(null);
  const [legalOpen, setLegalOpen] = useState<'terms' | 'privacy' | null>(null);

  if (!settings) return <div />;

  async function applyHotkeys(): Promise<void> {
    setSavingHotkeys(true);
    setConflicts([]);
    try {
      const result = await window.mukesh.settings.setHotkeys(hotkeys);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      if (result.value.conflicts.length > 0) {
        setConflicts(result.value.conflicts);
        toast.error('Some shortcuts could not be registered.');
      } else {
        await refreshSettings();
        setHotkeys(result.value.hotkeys);
        toast.success('Hotkeys saved.');
      }
    } finally {
      setSavingHotkeys(false);
    }
  }

  async function runWipe(scope: 'credentials' | 'conversations' | 'all'): Promise<void> {
    const result = await window.mukesh.app.wipeData(scope);
    if (result.ok) {
      await refreshSettings();
      toast.success(
        scope === 'credentials'
          ? 'All stored credentials deleted.'
          : scope === 'conversations'
            ? 'Conversations and interview sessions deleted.'
            : 'All local data reset. The welcome screen will appear again.',
      );
    } else {
      toast.error(result.error.message);
    }
  }

  return (
    <div className="settings-grid">
      <nav className="settings-nav" aria-label="Settings sections">
        {SECTIONS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-current={section === entry.id ? 'true' : 'false'}
            onClick={() => setSection(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <div className="col" style={{ gap: 18 }}>
        {section === 'appearance' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 18 }}>
            <div>
              <h3 className="card__title">Theme</h3>
              <p className="card__hint">Applies immediately across the whole interface.</p>
            </div>
            <Segmented<ThemeMode>
              ariaLabel="Theme"
              value={settings.theme}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
              onChange={(value) => void updateSettings({ theme: value })}
            />
            <div className="hairline" />
            <div>
              <h3 className="card__title">Accent</h3>
              <p className="card__hint">Used for primary actions, focus rings and highlights.</p>
            </div>
            <div className="row" style={{ gap: 12 }}>
              {(['teal', 'violet', 'amber'] as const).map((accent) => (
                <button
                  key={accent}
                  type="button"
                  className="accent-swatch"
                  aria-pressed={settings.accent === accent}
                  aria-label={`${accent} accent`}
                  onClick={() => void updateSettings({ accent })}
                  style={{
                    background:
                      accent === 'teal'
                        ? 'linear-gradient(135deg,#14b8a6,#7c5cff)'
                        : accent === 'violet'
                          ? 'linear-gradient(135deg,#8b5cf6,#22d3ee)'
                          : 'linear-gradient(135deg,#f59e0b,#14b8a6)',
                  }}
                />
              ))}
            </div>
            <div className="hairline" />
            <Field label="Interface scale" hint="Zoom for high-DPI screens and readability." htmlFor="ui-scale">
              <div className="row" style={{ gap: 10 }}>
                <input
                  id="ui-scale"
                  className="slider"
                  type="range"
                  min={0.85}
                  max={1.3}
                  step={0.05}
                  value={settings.uiScale}
                  onChange={(event) => void updateSettings({ uiScale: Number(event.target.value) })}
                />
                <span className="mono small muted">{Math.round(settings.uiScale * 100)}%</span>
              </div>
            </Field>
          </div>
        ) : null}

        {section === 'window' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 18 }}>
            <div>
              <h3 className="card__title">Tray and window</h3>
              <p className="card__hint">Mukesh can keep running in the notification area instead of closing.</p>
            </div>
            <Toggle
              label="Close to tray"
              description="Closing the window hides it. Quit from the tray menu."
              checked={settings.closeToTray}
              onChange={(value) => void updateSettings({ closeToTray: value })}
            />
            <Toggle
              label="Minimise to tray"
              description="Minimising hides the window to the tray icon."
              checked={settings.minimizeToTray}
              onChange={(value) => void updateSettings({ minimizeToTray: value })}
            />
            <Toggle
              label="Start hidden"
              description="Launch straight to the tray without showing the window."
              checked={settings.launchMinimized}
              onChange={(value) => void updateSettings({ launchMinimized: value })}
            />
            <div className="hairline" />
            <Alert tone="default" icon="info">
              <span className="small">
                The global shortcut{' '}
                <span className="kbd">{formatAccelerator(settings.hotkeys.toggleWindow, info?.platform)}</span> shows or hides
                the window
                from anywhere.
              </span>
            </Alert>
          </div>
        ) : null}

        {section === 'hotkeys' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 16 }}>
            <div>
              <h3 className="card__title">Global hotkeys</h3>
              <p className="card__hint">
                Click a field and press the combination you want. These work system-wide while Mukesh is running.
              </p>
            </div>
            {HOTKEY_ACTIONS.map((action) => (
              <HotkeyField
                key={action}
                action={action}
                platform={info?.platform}
                value={hotkeys[action]}
                onChange={(value) => setHotkeys((current) => ({ ...current, [action]: value }))}
              />
            ))}
            {conflicts.length > 0 ? (
              <Alert tone="danger" icon="warning">
                <strong>These shortcuts were not applied</strong>
                <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                  {conflicts.map((conflict) => (
                    <li key={`${conflict.action}-${conflict.accelerator}`}>
                      {HOTKEY_LABELS[conflict.action].title}: {conflict.reason}
                    </li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <Button
                variant="ghost"
                onClick={() => {
                  setHotkeys(DEFAULT_HOTKEYS);
                  setConflicts([]);
                }}
              >
                Reset to defaults
              </Button>
              <Button variant="primary" loading={savingHotkeys} onClick={() => void applyHotkeys()}>
                Save hotkeys
              </Button>
            </div>
          </div>
        ) : null}

        {section === 'autotype' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
            <div>
              <h3 className="card__title">Autotype defaults</h3>
              <p className="card__hint">
                These values are used by the Autotype screen. Speed and jitter can also be changed there.
              </p>
            </div>
            <dl className="kv">
              <dt>Characters per second</dt>
              <dd>{settings.autotype.cps}</dd>
              <dt>Timing jitter</dt>
              <dd>±{settings.autotype.jitterPct}%</dd>
              <dt>Start delay</dt>
              <dd>{(settings.autotype.startDelayMs / 1000).toFixed(1)}s</dd>
              <dt>Line pause</dt>
              <dd>{settings.autotype.linePauseMs}ms</dd>
              <dt>Simulated typos</dt>
              <dd>{settings.autotype.typoRate}%</dd>
              <dt>Safety rules accepted</dt>
              <dd>{settings.consent?.acknowledgedAutotype ? 'Yes' : 'No'}</dd>
            </dl>
            <Alert tone="warn" icon="shield">
              <span className="small">
                Autotype refuses to run while proctoring or assessment software is in the foreground, and always shows a
                visible indicator. Change the defaults on the Autotype screen.
              </span>
            </Alert>
          </div>
        ) : null}

        {section === 'logs' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 16 }}>
            <div>
              <h3 className="card__title">Logs and diagnostics</h3>
              <p className="card__hint">
                Logs record lifecycle events and error codes. Credentials and model output are never written to them.
              </p>
            </div>
            <Field label="Log level" htmlFor="log-level">
              <select
                id="log-level"
                className="select"
                value={settings.logLevel}
                onChange={(event) => void updateSettings({ logLevel: event.target.value as 'info' | 'debug' })}
              >
                <option value="info">Info — lifecycle and errors</option>
                <option value="debug">Debug — adds provider request metadata</option>
              </select>
            </Field>
            <dl className="kv">
              <dt>Log file</dt>
              <dd className="mono">{info?.logPath}</dd>
              <dt>Data folder</dt>
              <dd className="mono">{info?.userDataPath}</dd>
            </dl>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button
                icon="external"
                onClick={async () => {
                  const result = await window.mukesh.app.showLogs();
                  if (!result.ok) toast.error(result.error.message);
                }}
              >
                Open log folder
              </Button>
              <Button
                icon="copy"
                onClick={async () => {
                  const result = await window.mukesh.app.diagnostics();
                  if (result.ok) toast.success(`Diagnostics written to ${result.value}`);
                  else toast.error(result.error.message);
                }}
              >
                Export diagnostics
              </Button>
            </div>
          </div>
        ) : null}

        {section === 'data' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 16 }}>
            <div>
              <h3 className="card__title">Data and privacy</h3>
              <p className="card__hint">
                Everything Mukesh stores lives in this folder on your computer. Nothing is uploaded or backed up.
              </p>
            </div>
            <dl className="kv">
              <dt>Encryption backend</dt>
              <dd>{info?.encryption.backend}</dd>
              <dt>Credential protection</dt>
              <dd>
                {info?.encryption.osBacked ? (
                  <Badge tone="ok">OS-protected (DPAPI / Keychain / keyring)</Badge>
                ) : (
                  <Badge tone="warn">AES-256-GCM with a local key file</Badge>
                )}
              </dd>
              <dt>Data folder</dt>
              <dd className="mono">{info?.userDataPath}</dd>
            </dl>
            <div className="hairline" />
            <div className="grid-2">
              <div className="card card--pad" style={{ background: 'var(--surface-2)', display: 'grid', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Delete stored credentials</strong>
                <span className="small muted">API keys, OAuth tokens and client secrets. Providers stay configured.</span>
                <Button size="sm" variant="danger" onClick={() => setWipe('credentials')}>
                  Delete credentials
                </Button>
              </div>
              <div className="card card--pad" style={{ background: 'var(--surface-2)', display: 'grid', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Delete conversations</strong>
                <span className="small muted">Chat history and saved interview sessions.</span>
                <Button size="sm" variant="danger" onClick={() => setWipe('conversations')}>
                  Delete conversations
                </Button>
              </div>
            </div>
            <div className="card card--pad" style={{ background: 'var(--surface-2)', display: 'grid', gap: 8 }}>
              <strong style={{ fontSize: 13 }}>Reset everything</strong>
              <span className="small muted">
                Wipes settings, providers, credentials and conversations. The welcome and consent flow appears again on the
                next render.
              </span>
              <Button size="sm" variant="danger" onClick={() => setWipe('all')}>
                Reset all local data
              </Button>
            </div>
          </div>
        ) : null}

        {section === 'legal' ? (
          <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
            <div>
              <h3 className="card__title">Terms and privacy</h3>
              <p className="card__hint">
                Versioned documents. A change bumps the version and requires acceptance again.
              </p>
            </div>
            <dl className="kv">
              <dt>Terms version</dt>
              <dd className="mono">{TERMS_VERSION}</dd>
              <dt>Privacy version</dt>
              <dd className="mono">{PRIVACY_VERSION}</dd>
              <dt>Accepted</dt>
              <dd>{settings.consent ? new Date(settings.consent.acceptedAt).toLocaleString() : 'Not accepted yet'}</dd>
              <dt>Autotype rules</dt>
              <dd>{settings.consent?.acknowledgedAutotype ? 'Acknowledged' : 'Not acknowledged'}</dd>
            </dl>
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" onClick={() => setLegalOpen('terms')}>
                Read terms
              </Button>
              <Button size="sm" onClick={() => setLegalOpen('privacy')}>
                Read privacy policy
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {wipe ? (
        <ConfirmDialog
          title={wipe === 'all' ? 'Reset all local data?' : wipe === 'credentials' ? 'Delete all credentials?' : 'Delete conversations?'}
          destructive
          confirmLabel="Delete"
          body={
            wipe === 'all'
              ? 'This removes settings, providers, API keys, OAuth tokens, conversations and interview sessions. It cannot be undone.'
              : wipe === 'credentials'
                ? 'Every stored API key, OAuth token and client secret is deleted. Providers remain but will need new credentials.'
                : 'All saved chats and interview sessions are deleted. Providers and credentials are untouched.'
          }
          onCancel={() => setWipe(null)}
          onConfirm={async () => {
            const scope = wipe;
            setWipe(null);
            if (scope) await runWipe(scope);
          }}
        />
      ) : null}

      {legalOpen ? (
        <Modal
          title={legalOpen === 'terms' ? `Terms and conditions (${TERMS_VERSION})` : `Privacy policy (${PRIVACY_VERSION})`}
          onClose={() => setLegalOpen(null)}
          width={760}
        >
          <div style={{ display: 'grid', gap: 14 }}>
            {(legalOpen === 'terms' ? TERMS_SECTIONS : PRIVACY_SECTIONS).map((sectionItem) => (
              <section key={sectionItem.heading}>
                <h3 style={{ margin: '0 0 4px', fontSize: 13 }}>{sectionItem.heading}</h3>
                {sectionItem.paragraphs.map((paragraph, index) => (
                  <p key={index} className="small muted" style={{ margin: '0 0 6px' }}>
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  Escape: 'Escape',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  '+': 'Plus',
};

function acceleratorFromEvent(event: KeyboardEvent<HTMLInputElement>): string | null {
  const key = event.key;
  if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Dead'].includes(key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Control');
  if (event.metaKey) parts.push('Command');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const named = KEY_ALIASES[key] ?? (/^[a-zA-Z0-9]$/.test(key) ? key.toUpperCase() : /^F\d{1,2}$/.test(key) ? key : null);
  if (!named) return null;
  parts.push(named);
  return parts.join('+');
}

function HotkeyField({
  action,
  value,
  platform,
  onChange,
}: {
  action: keyof HotkeyConfig;
  value: string;
  platform?: string;
  onChange: (value: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const validation = value ? validateAccelerator(value) : { ok: true as const };
  return (
    <Field
      label={HOTKEY_LABELS[action].title}
      hint={HOTKEY_LABELS[action].description}
      error={validation.ok ? undefined : validation.reason}
      htmlFor={`hotkey-${action}`}
    >
      <div className="row" style={{ gap: 8 }}>
        <TextInput
          id={`hotkey-${action}`}
          readOnly
          title={value || undefined}
          value={recording ? 'Press the combination…' : formatAccelerator(value, platform)}
          onFocus={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            event.preventDefault();
            if (event.key === 'Backspace' || event.key === 'Delete') {
              onChange('');
              setRecording(false);
              return;
            }
            const accelerator = acceleratorFromEvent(event);
            if (accelerator) {
              onChange(accelerator);
              setRecording(false);
            }
          }}
          style={{ cursor: 'pointer', fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
        />
        <Button size="sm" variant="ghost" onClick={() => onChange('')} aria-label={`Clear ${HOTKEY_LABELS[action].title}`}>
          Clear
        </Button>
      </div>
    </Field>
  );
}
