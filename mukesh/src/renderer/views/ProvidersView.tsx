import { useEffect, useMemo, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import {
  Alert,
  Badge,
  Button,
  CheckLine,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Modal,
  Spinner,
  StatusDot,
  TextArea,
  TextInput,
} from '../components/ui';
import type {
  AuthMethod,
  OAuthState,
  ProviderCatalogueEntry,
  ProviderKind,
  PublicProvider,
} from '../../shared/types';

export function ProvidersView(): JSX.Element {
  const { providers, catalogue, refreshProviders, settings, updateSettings, toast, info } = useApp();
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<PublicProvider | null>(null);
  const [removing, setRemoving] = useState<PublicProvider | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [oauthStates, setOauthStates] = useState<Record<string, OAuthState>>({});

  useEffect(() => {
    const off = window.mukesh.oauth.onEvent((state) => {
      setOauthStates((current) => ({ ...current, [state.providerId]: state }));
      if (state.status === 'success') {
        toast.success('Account connected.');
        void refreshProviders();
      } else if (state.status === 'error' && state.message) {
        toast.error(state.message);
      }
    });
    return off;
  }, [refreshProviders, toast]);

  const defaultEntry = useMemo<ProviderCatalogueEntry | null>(
    () => catalogue[0] ?? null,
    [catalogue],
  );

  async function test(provider: PublicProvider): Promise<void> {
    setBusyId(provider.id);
    try {
      const result = await window.mukesh.providers.test(provider.id);
      if (result.ok) {
        toast.success(`${provider.label}: ${result.value.status.message ?? 'Connected.'}`);
      } else {
        toast.error(`${provider.label}: ${result.error.message}`);
      }
      await refreshProviders();
    } finally {
      setBusyId(null);
    }
  }

  async function refreshModels(provider: PublicProvider): Promise<void> {
    setBusyId(provider.id);
    try {
      const result = await window.mukesh.providers.refreshModels(provider.id);
      if (result.ok) {
        toast.success(`${result.value.length} models loaded for ${provider.label}.`);
      } else {
        toast.error(result.error.message);
      }
      await refreshProviders();
    } finally {
      setBusyId(null);
    }
  }

  async function connect(provider: PublicProvider): Promise<void> {
    setBusyId(provider.id);
    try {
      const result = await window.mukesh.oauth.start(provider.id);
      if (!result.ok) toast.error(result.error.message);
      else setOauthStates((current) => ({ ...current, [provider.id]: result.value }));
      await refreshProviders();
    } finally {
      setBusyId(null);
    }
  }

  async function disconnect(provider: PublicProvider): Promise<void> {
    setBusyId(provider.id);
    try {
      const result = await window.mukesh.oauth.disconnect(provider.id);
      if (result.ok) toast.info(`${provider.label} disconnected. Stored tokens were deleted.`);
      else toast.error(result.error.message);
      await refreshProviders();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Your providers</h2>
          <p className="small muted" style={{ margin: '2px 0 0' }}>
            Keys and tokens are encrypted with {info?.encryption.backend ?? 'your operating system’s protected storage'} and
            never leave this machine except in requests to the provider itself.
          </p>
        </div>
        <Button variant="primary" icon="plus" onClick={() => setAddOpen(true)}>
          Add provider
        </Button>
      </div>

      {providers.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="plug"
            title="No providers connected yet"
            body={
              defaultEntry
                ? `Start with ${defaultEntry.label}, or pick any OpenAI-compatible endpoint. You can add several providers and switch between them freely.`
                : 'Add an API key or connect with OAuth to begin.'
            }
            actions={
              <Button variant="primary" icon="plus" onClick={() => setAddOpen(true)}>
                Add your first provider
              </Button>
            }
          />
        </div>
      ) : null}

      <div className="col">
        {providers.map((provider) => {
          const entry = catalogue.find((item) => item.kind === provider.kind);
          const kindLabel = entry?.label ?? provider.kind;
          const oauthState = oauthStates[provider.id];
          const isDefault = settings?.defaultProviderId === provider.id;
          return (
            <div key={provider.id} className="card card--pad" style={{ display: 'grid', gap: 12 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <StatusDot state={provider.status.state} />
                <strong style={{ fontSize: 14 }}>{provider.label}</strong>
                {kindLabel !== provider.label ? <Badge>{kindLabel}</Badge> : null}
                <Badge tone={provider.authMethod === 'oauth' ? 'accent' : 'default'}>
                  {provider.authMethod === 'oauth' ? 'OAuth' : 'API key'}
                </Badge>
                {isDefault ? <Badge tone="ok">Default</Badge> : null}
                <div style={{ flex: 1 }} />
                {!isDefault ? (
                  <Button size="sm" variant="ghost" onClick={() => void updateSettings({ defaultProviderId: provider.id })}>
                    Make default
                  </Button>
                ) : null}
              </div>

              <div className="grid-3">
                <Field label="Model" htmlFor={`model-${provider.id}`}>
                  <select
                    id={`model-${provider.id}`}
                    className="select"
                    value={provider.model}
                    onChange={(event) =>
                      void window.mukesh.providers
                        .update({ id: provider.id, patch: { model: event.target.value } })
                        .then(() => refreshProviders())
                    }
                  >
                    {provider.models.length === 0 ? <option value={provider.model}>{provider.model}</option> : null}
                    {provider.models.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                    {provider.models.length > 0 && !provider.models.includes(provider.model) ? (
                      <option value={provider.model}>{provider.model}</option>
                    ) : null}
                  </select>
                </Field>
                <Field label="Credential">
                  <div className="row" style={{ gap: 8, height: 38 }}>
                    {provider.authMethod === 'oauth' ? (
                      <span className="small muted">
                        {provider.oauthConnected ? 'Connected via OAuth' : 'Not connected'}
                        {oauthState?.accountHint ? ` · ${oauthState.accountHint}` : ''}
                      </span>
                    ) : provider.hasApiKey ? (
                      <>
                        <IconIcon />
                        <span className="mono small">{provider.keyHint}</span>
                      </>
                    ) : (
                      <span className="small" style={{ color: 'var(--warn)' }}>
                        No API key stored
                      </span>
                    )}
                  </div>
                </Field>
                <Field label="Status">
                  <div className="row" style={{ height: 38 }}>
                    <span className="small muted">
                      {provider.status.message ?? (provider.status.state === 'unknown' ? 'Not tested yet' : provider.status.state)}
                    </span>
                  </div>
                </Field>
              </div>

              {provider.baseUrl ? (
                <span className="small faint mono">Endpoint: {provider.baseUrl}</span>
              ) : null}

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Button size="sm" icon="check" loading={busyId === provider.id} onClick={() => void test(provider)}>
                  Test connection
                </Button>
                <Button size="sm" icon="refresh" onClick={() => void refreshModels(provider)}>
                  Load models
                </Button>
                {provider.authMethod === 'oauth' ? (
                  provider.oauthConnected ? (
                    <Button size="sm" variant="ghost" onClick={() => void disconnect(provider)}>
                      Disconnect
                    </Button>
                  ) : (
                    <Button size="sm" icon="external" onClick={() => void connect(provider)}>
                      Connect account
                    </Button>
                  )
                ) : null}
                <Button size="sm" icon="settings" onClick={() => setEditing(provider)}>
                  Edit
                </Button>
                <div style={{ flex: 1 }} />
                <Button size="sm" variant="danger" icon="trash" onClick={() => setRemoving(provider)}>
                  Remove
                </Button>
              </div>

              {provider.authMethod === 'oauth' && !provider.oauth?.clientId ? (
                <Alert tone="warn" icon="warning">
                  <span className="small">
                    This provider needs an OAuth client ID before it can connect. Edit the provider and fill in the
                    authorisation URL, token URL and client ID.
                  </span>
                </Alert>
              ) : null}
            </div>
          );
        })}
      </div>

      <Alert tone="default" icon="info">
        <span className="small">
          Only OpenAI, Anthropic, OpenRouter and DeepSeek API keys are supported for those providers because they do not
          publish a third-party OAuth flow. Gemini accepts OAuth tokens from your own Google Cloud client, and any
          OpenAI-compatible gateway can use your own OAuth 2.0 + PKCE client.
        </span>
      </Alert>

      {addOpen ? (
        <AddProviderModal
          catalogue={catalogue}
          onClose={() => setAddOpen(false)}
          onCreated={async (message) => {
            await refreshProviders();
            setAddOpen(false);
            toast.success(message);
          }}
        />
      ) : null}

      {editing ? (
        <EditProviderModal
          provider={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await refreshProviders();
            setEditing(null);
            toast.success('Provider updated.');
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title={`Remove ${removing.label}?`}
          destructive
          confirmLabel="Remove provider"
          body={
            <>
              This deletes the provider configuration and any stored API key or OAuth tokens for it. Conversations already
              saved are kept.
            </>
          }
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            const target = removing;
            setRemoving(null);
            const result = await window.mukesh.providers.remove(target.id);
            if (result.ok) {
              await refreshProviders();
              toast.success(`${target.label} removed.`);
            } else {
              toast.error(result.error.message);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function IconIcon() {
  return (
    <span style={{ color: 'var(--accent)', display: 'grid', placeItems: 'center' }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="4.5" y="10" width="15" height="10" rx="2.5" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
  );
}

function AddProviderModal({
  catalogue,
  onClose,
  onCreated,
}: {
  catalogue: ProviderCatalogueEntry[];
  onClose: () => void;
  onCreated: (message: string) => void;
}): JSX.Element {
  const [kind, setKind] = useState<ProviderKind>(catalogue[0]?.kind ?? 'openai');
  const entry = catalogue.find((item) => item.kind === kind);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('apiKey');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [oauth, setOauth] = useState({
    authorizeUrl: entry?.defaultOAuth?.authorizeUrl ?? '',
    tokenUrl: entry?.defaultOAuth?.tokenUrl ?? '',
    scopes: (entry?.defaultOAuth?.scopes ?? []).join(' '),
    clientId: '',
    clientSecret: '',
  });
  const [testAfter, setTestAfter] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setOauth({
      authorizeUrl: entry?.defaultOAuth?.authorizeUrl ?? '',
      tokenUrl: entry?.defaultOAuth?.tokenUrl ?? '',
      scopes: (entry?.defaultOAuth?.scopes ?? []).join(' '),
      clientId: '',
      clientSecret: '',
    });
    setAuthMethod('apiKey');
    setModel('');
  }, [entry]);

  async function create(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const result = await window.mukesh.providers.add({
        kind,
        authMethod,
        label: label.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        apiKey: authMethod === 'apiKey' ? apiKey.trim() || undefined : undefined,
        oauth:
          authMethod === 'oauth'
            ? {
                authorizeUrl: oauth.authorizeUrl.trim(),
                tokenUrl: oauth.tokenUrl.trim(),
                scopes: oauth.scopes.split(/\s+/).filter(Boolean),
                clientId: oauth.clientId.trim(),
                clientSecret: oauth.clientSecret.trim() || undefined,
              }
            : undefined,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      const created = result.value;
      if (testAfter && authMethod === 'apiKey') {
        const tested = await window.mukesh.providers.test(created.id);
        onCreated(
          tested.ok
            ? `${created.label} added and verified.`
            : `${created.label} added, but the connection test failed: ${tested.error.message}`,
        );
      } else {
        onCreated(`${created.label} added.`);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Add a provider"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            onClick={() => void create()}
            disabled={!entry || (authMethod === 'apiKey' && !apiKey.trim() && (entry?.requiresBaseUrl ?? false))}
          >
            Add provider
          </Button>
        </>
      }
    >
      <Field label="Provider">
        <div className="grid-2">
          {catalogue.map((item) => (
            <button
              key={item.kind}
              type="button"
              className="card card--pad"
              aria-pressed={kind === item.kind}
              onClick={() => setKind(item.kind)}
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                display: 'grid',
                gap: 4,
                borderColor: kind === item.kind ? 'var(--accent)' : 'var(--border)',
                background: kind === item.kind ? 'var(--accent-soft)' : 'var(--surface-2)',
              }}
            >
              <strong style={{ fontSize: 13 }}>{item.label}</strong>
              <span className="small muted">{item.description}</span>
            </button>
          ))}
        </div>
      </Field>

      {entry ? (
        <>
          <Field label="Authentication">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button
                size="sm"
                variant={authMethod === 'apiKey' ? 'primary' : 'default'}
                onClick={() => setAuthMethod('apiKey')}
                icon="lock"
              >
                API key
              </Button>
              <Button
                size="sm"
                variant={authMethod === 'oauth' ? 'primary' : 'default'}
                onClick={() => setAuthMethod('oauth')}
                icon="external"
                disabled={!entry.supportsOAuth}
              >
                OAuth
              </Button>
              {!entry.supportsOAuth ? <span className="small faint">{entry.oauthNote}</span> : null}
            </div>
          </Field>

          <div className="grid-2">
            <Field label="Display name" hint="Optional — shown in the model pickers." htmlFor="add-label">
              <TextInput
                id="add-label"
                placeholder={entry.label}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
            <Field
              label="Model"
              hint={entry.models.length > 0 ? 'You can type any model id this provider serves.' : 'Required for custom endpoints.'}
              htmlFor="add-model"
            >
              <TextInput
                id="add-model"
                placeholder={entry.defaultModel}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                list="add-model-suggestions"
              />
              <datalist id="add-model-suggestions">
                {entry.models.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </Field>
          </div>

          <Field
            label="Base URL"
            hint={
              entry.requiresBaseUrl
                ? 'Required. Example: https://api.example.com/v1 — https only, except localhost.'
                : `Optional override. Default: ${entry.defaultBaseUrl}`
            }
            htmlFor="add-base-url"
          >
            <TextInput
              id="add-base-url"
              placeholder={entry.defaultBaseUrl ?? 'https://api.example.com/v1'}
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          </Field>

          {authMethod === 'apiKey' ? (
            <Field label={entry.apiKeyLabel} hint="Stored encrypted. Never written to logs or source files." htmlFor="add-api-key">
              <TextInput
                id="add-api-key"
                type="password"
                autoComplete="off"
                placeholder={entry.apiKeyPlaceholder}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
            </Field>
          ) : (
            <div className="col" style={{ gap: 12 }}>
              <Alert tone="accent" icon="info">
                <span className="small">{entry.oauthNote}</span>
              </Alert>
              <div className="grid-2">
                <Field label="Authorisation URL" htmlFor="add-oauth-authorize">
                  <TextInput
                    id="add-oauth-authorize"
                    placeholder="https://provider.example.com/oauth/authorize"
                    value={oauth.authorizeUrl}
                    onChange={(event) => setOauth({ ...oauth, authorizeUrl: event.target.value })}
                  />
                </Field>
                <Field label="Token URL" htmlFor="add-oauth-token">
                  <TextInput
                    id="add-oauth-token"
                    placeholder="https://provider.example.com/oauth/token"
                    value={oauth.tokenUrl}
                    onChange={(event) => setOauth({ ...oauth, tokenUrl: event.target.value })}
                  />
                </Field>
              </div>
              <div className="grid-2">
                <Field label="Client ID" htmlFor="add-oauth-client">
                  <TextInput
                    id="add-oauth-client"
                    placeholder="Desktop app client id"
                    value={oauth.clientId}
                    onChange={(event) => setOauth({ ...oauth, clientId: event.target.value })}
                  />
                </Field>
                <Field label="Client secret" hint="Only for confidential clients. Stored encrypted." htmlFor="add-oauth-secret">
                  <TextInput
                    id="add-oauth-secret"
                    type="password"
                    autoComplete="off"
                    value={oauth.clientSecret}
                    onChange={(event) => setOauth({ ...oauth, clientSecret: event.target.value })}
                  />
                </Field>
              </div>
              <Field label="Scopes" hint="Space separated." htmlFor="add-oauth-scopes">
                <TextInput
                  id="add-oauth-scopes"
                  value={oauth.scopes}
                  onChange={(event) => setOauth({ ...oauth, scopes: event.target.value })}
                />
              </Field>
              <Alert tone="default" icon="lock">
                <span className="small">
                  Mukesh uses authorisation code + PKCE with a loopback redirect ({'http://127.0.0.1:<port>/oauth/callback'}).
                  Add that loopback URI to your OAuth application&apos;s allowed redirect URIs.
                </span>
              </Alert>
            </div>
          )}

          <CheckLine checked={testAfter} onChange={setTestAfter} label="Test the connection after adding" />

          {error ? (
            <Alert tone="danger" icon="warning">
              <span>{error}</span>
            </Alert>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}

function EditProviderModal({
  provider,
  onClose,
  onSaved,
}: {
  provider: PublicProvider;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { toast, refreshProviders } = useApp();
  const [label, setLabel] = useState(provider.label);
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? '');
  const [model, setModel] = useState(provider.model);
  const [models, setModels] = useState(provider.models.join(', '));
  const [temperature, setTemperature] = useState(provider.temperature);
  const [maxTokens, setMaxTokens] = useState(provider.maxTokens);
  const [systemPrompt, setSystemPrompt] = useState(provider.systemPrompt);
  const [apiKey, setApiKey] = useState('');
  const [oauth, setOauth] = useState({
    authorizeUrl: provider.oauth?.authorizeUrl ?? '',
    tokenUrl: provider.oauth?.tokenUrl ?? '',
    scopes: (provider.oauth?.scopes ?? []).join(' '),
    clientId: provider.oauth?.clientId ?? '',
    clientSecret: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const patch: Parameters<typeof window.mukesh.providers.update>[0]['patch'] = {
        label: label.trim() || provider.label,
        model: model.trim() || provider.model,
        models: models
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
        temperature,
        maxTokens,
        systemPrompt,
      };
      if (provider.kind === 'custom' || baseUrl.trim() !== (provider.baseUrl ?? '')) {
        patch.baseUrl = baseUrl.trim();
      }
      if (provider.authMethod === 'oauth') {
        patch.oauth = {
          authorizeUrl: oauth.authorizeUrl.trim(),
          tokenUrl: oauth.tokenUrl.trim(),
          scopes: oauth.scopes.split(/\s+/).filter(Boolean),
          clientId: oauth.clientId.trim(),
          clientSecret: oauth.clientSecret.trim() || undefined,
        };
      }
      const result = await window.mukesh.providers.update({ id: provider.id, patch });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (apiKey.trim()) {
        const keyResult = await window.mukesh.providers.setApiKey(provider.id, apiKey.trim());
        if (!keyResult.ok) {
          setError(keyResult.error.message);
          return;
        }
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function clearKey(): Promise<void> {
    const result = await window.mukesh.providers.clearApiKey(provider.id);
    if (result.ok) {
      toast.info('Stored API key deleted.');
      await refreshProviders();
    } else {
      toast.error(result.error.message);
    }
  }

  return (
    <Modal
      title={`Edit ${provider.label}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="grid-2">
        <Field label="Display name" htmlFor="edit-label">
          <TextInput id="edit-label" value={label} onChange={(event) => setLabel(event.target.value)} />
        </Field>
        <Field label="Model" htmlFor="edit-model">
          <TextInput id="edit-model" value={model} onChange={(event) => setModel(event.target.value)} />
        </Field>
      </div>

      <Field
        label="Base URL"
        hint={provider.kind === 'custom' ? 'Required for OpenAI-compatible endpoints.' : 'Leave as-is to use the provider default.'}
        htmlFor="edit-base-url"
      >
        <TextInput id="edit-base-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
      </Field>

      <Field label="Known models" hint="Comma separated. Populated by “Load models” on the provider card." htmlFor="edit-models">
        <TextArea id="edit-models" style={{ minHeight: 64 }} value={models} onChange={(event) => setModels(event.target.value)} />
      </Field>

      <div className="grid-2">
        <Field label="Temperature" hint="0 is deterministic, 2 is creative." htmlFor="edit-temperature">
          <TextInput
            id="edit-temperature"
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={temperature}
            onChange={(event) => setTemperature(Number(event.target.value))}
          />
        </Field>
        <Field label="Max tokens" hint="Upper bound for a single reply." htmlFor="edit-max-tokens">
          <TextInput
            id="edit-max-tokens"
            type="number"
            min={1}
            max={200000}
            step={128}
            value={maxTokens}
            onChange={(event) => setMaxTokens(Number(event.target.value))}
          />
        </Field>
      </div>

      <Field
        label="System prompt"
        hint="Sent with every request from this provider. Leave empty for none."
        htmlFor="edit-system-prompt"
      >
        <TextArea
          id="edit-system-prompt"
          value={systemPrompt}
          onChange={(event) => setSystemPrompt(event.target.value)}
          placeholder="You are a concise assistant…"
        />
      </Field>

      {provider.authMethod === 'apiKey' ? (
        <div className="card card--pad" style={{ display: 'grid', gap: 10, background: 'var(--surface-2)' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong style={{ fontSize: 13 }}>API key</strong>
            {provider.hasApiKey ? (
              <Badge tone="ok">Stored {provider.keyHint ?? ''}</Badge>
            ) : (
              <Badge tone="warn">Not set</Badge>
            )}
          </div>
          <Field label="Replace key" hint="Leave empty to keep the stored key." htmlFor="edit-api-key">
            <TextInput
              id="edit-api-key"
              type="password"
              autoComplete="off"
              placeholder="sk-…"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </Field>
          {provider.hasApiKey ? (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button size="sm" variant="danger" icon="trash" onClick={() => void clearKey()}>
                Delete stored key
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="card card--pad" style={{ display: 'grid', gap: 12, background: 'var(--surface-2)' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong style={{ fontSize: 13 }}>OAuth client</strong>
            <Badge tone={provider.oauthConnected ? 'ok' : 'warn'}>
              {provider.oauthConnected ? 'Account connected' : 'Not connected'}
            </Badge>
          </div>
          <div className="grid-2">
            <Field label="Authorisation URL" htmlFor="edit-oauth-authorize">
              <TextInput
                id="edit-oauth-authorize"
                value={oauth.authorizeUrl}
                onChange={(event) => setOauth({ ...oauth, authorizeUrl: event.target.value })}
              />
            </Field>
            <Field label="Token URL" htmlFor="edit-oauth-token">
              <TextInput
                id="edit-oauth-token"
                value={oauth.tokenUrl}
                onChange={(event) => setOauth({ ...oauth, tokenUrl: event.target.value })}
              />
            </Field>
          </div>
          <div className="grid-2">
            <Field label="Client ID" htmlFor="edit-oauth-client">
              <TextInput
                id="edit-oauth-client"
                value={oauth.clientId}
                onChange={(event) => setOauth({ ...oauth, clientId: event.target.value })}
              />
            </Field>
            <Field
              label="Client secret"
              hint={provider.oauth?.hasClientSecret ? 'A secret is stored. Enter a new one to replace it.' : 'Optional for public clients.'}
              htmlFor="edit-oauth-secret"
            >
              <TextInput
                id="edit-oauth-secret"
                type="password"
                autoComplete="off"
                value={oauth.clientSecret}
                onChange={(event) => setOauth({ ...oauth, clientSecret: event.target.value })}
              />
            </Field>
          </div>
          <Field label="Scopes" htmlFor="edit-oauth-scopes">
            <TextInput
              id="edit-oauth-scopes"
              value={oauth.scopes}
              onChange={(event) => setOauth({ ...oauth, scopes: event.target.value })}
            />
          </Field>
        </div>
      )}

      {error ? (
        <Alert tone="danger" icon="warning">
          <span>{error}</span>
        </Alert>
      ) : null}
      {saving ? <Spinner label="Saving…" /> : null}
    </Modal>
  );
}
