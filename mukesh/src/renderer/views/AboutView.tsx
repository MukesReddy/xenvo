import { useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Alert, Badge, Button, Modal } from '../components/ui';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../shared/legal';

const LIMITATIONS = [
  'Autotype can only see process names and window titles of local applications. It cannot detect web-based proctoring running inside a normal browser tab, so the guard is a safety net, not a guarantee — you are responsible for using the feature only where it is permitted.',
  'OAuth is offered only where a provider publishes a suitable authorisation-code flow. OpenAI, Anthropic, OpenRouter and DeepSeek are API-key only; no OAuth compatibility is simulated for them.',
  'Usage quotas and billing are managed by your providers. Mukesh cannot cap spend, and organisations may apply rate limits Mukesh cannot see.',
  'Model names in the built-in catalogue are defaults. If a provider renames a model, load the current list from the provider card and pick it manually.',
  'Duel and Interview call each provider once per step and wait for the full reply; only Chat streams token by token.',
];

export function AboutView(): JSX.Element {
  const { info, settings, toast } = useApp();
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);

  return (
    <div className="col" style={{ gap: 16, maxWidth: 920 }}>
      <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
        <div className="row" style={{ gap: 14 }}>
          <div className="rail__brand" style={{ marginBottom: 0, width: 52, height: 52, fontSize: 22 }}>
            M
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, letterSpacing: '-0.02em' }}>Mukesh</h2>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Version {info?.version ?? '—'} · multi-provider AI desktop assistant
            </p>
          </div>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Mukesh is a desktop client for the AI providers you connect yourself: Chat, Duel, Interview and Autotype in one
          window. It has no backend of its own — your prompts go from this computer straight to the provider you selected,
          and everything else stays local.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={info?.isPackaged ? 'ok' : 'warn'}>{info?.isPackaged ? 'Packaged build' : 'Development build'}</Badge>
          <Badge>{info?.platform}</Badge>
          <Badge>Electron {info?.electron}</Badge>
          <Badge>Chromium {info?.chrome}</Badge>
        </div>
      </div>

      <div className="card card--pad" style={{ display: 'grid', gap: 12 }}>
        <h3 className="card__title">Runtime details</h3>
        <dl className="kv">
          <dt>Credential encryption</dt>
          <dd>
            {info?.encryption.backend}{' '}
            {info?.encryption.osBacked ? (
              <Badge tone="ok">OS-backed</Badge>
            ) : (
              <Badge tone="warn">Local key file</Badge>
            )}
          </dd>
          <dt>Autotype backend</dt>
          <dd>
            <span className="mono">{info?.autotype.backend}</span> {info?.autotype.available ? <Badge tone="ok">available</Badge> : <Badge tone="warn">unavailable</Badge>}
          </dd>
          <dt>Autotype notes</dt>
          <dd>{info?.autotype.detail}</dd>
          <dt>Data folder</dt>
          <dd className="mono">{info?.userDataPath}</dd>
          <dt>Log file</dt>
          <dd className="mono">{info?.logPath}</dd>
          <dt>Terms accepted</dt>
          <dd>
            {settings?.consent
              ? `${TERMS_VERSION} on ${new Date(settings.consent.acceptedAt).toLocaleDateString()}`
              : 'Not accepted'}
          </dd>
        </dl>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Button
            size="sm"
            icon="external"
            onClick={async () => {
              const result = await window.mukesh.app.showLogs();
              if (!result.ok) toast.error(result.error.message);
            }}
          >
            Open data folder logs
          </Button>
          <Button
            size="sm"
            icon="copy"
            onClick={async () => {
              const result = await window.mukesh.app.diagnostics();
              if (result.ok) toast.success(`Diagnostics written to ${result.value}`);
              else toast.error(result.error.message);
            }}
          >
            Export diagnostics
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLegal('terms')}>
            Terms
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLegal('privacy')}>
            Privacy
          </Button>
        </div>
      </div>

      <div className="card card--pad" style={{ display: 'grid', gap: 10 }}>
        <h3 className="card__title">Known limitations</h3>
        <ul className="small muted" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
          {LIMITATIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <Alert tone="default" icon="shield">
        <span className="small">
          This application was built as an independent, source-based implementation. It does not ship, wrap or modify any
          third-party compiled binary, and it contains no bundled credentials. Provider names and model ids belong to their
          respective owners.
        </span>
      </Alert>

      {legal ? (
        <Modal
          title={legal === 'terms' ? `Terms (${TERMS_VERSION})` : `Privacy (${PRIVACY_VERSION})`}
          onClose={() => setLegal(null)}
          width={620}
        >
          <p className="small muted" style={{ margin: 0 }}>
            The full text is available in the application&apos;s legal folder and in Settings → “Terms and privacy”. The
            version you accepted is stored locally.
          </p>
          <Button
            size="sm"
            icon="external"
            onClick={async () => {
              const result = await window.mukesh.app.showLogs();
              if (!result.ok) toast.error(result.error.message);
            }}
          >
            Open the application data folder
          </Button>
        </Modal>
      ) : null}
    </div>
  );
}
