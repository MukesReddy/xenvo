import { useEffect, type JSX } from 'react';
import { useApp } from './state/store';
import { Icon, type IconName } from './components/Icon';
import { Badge, IconButton } from './components/ui';
import { Onboarding } from './views/Onboarding';
import { ChatView } from './views/ChatView';
import { DuelView } from './views/DuelView';
import { InterviewView } from './views/InterviewView';
import { AutotypeView } from './views/AutotypeView';
import { ProvidersView } from './views/ProvidersView';
import { SettingsView } from './views/SettingsView';
import { AboutView } from './views/AboutView';
import type { ViewId } from '../shared/types';

interface RailEntry {
  id: ViewId;
  label: string;
  icon: IconName;
}

const PRIMARY: RailEntry[] = [
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'duel', label: 'Duel', icon: 'duel' },
  { id: 'interview', label: 'Interview', icon: 'interview' },
  { id: 'autotype', label: 'Autotype', icon: 'keyboard' },
];

const SECONDARY: RailEntry[] = [
  { id: 'providers', label: 'Providers', icon: 'plug' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'about', label: 'About', icon: 'info' },
];

const TITLES: Record<ViewId, { title: string; subtitle: string }> = {
  chat: { title: 'Chat', subtitle: 'Talk to any model you have connected' },
  duel: { title: 'Duel', subtitle: 'Two models, one question, side by side' },
  interview: { title: 'Interview', subtitle: 'Mock interviews with scored feedback' },
  autotype: { title: 'Autotype', subtitle: 'Visible, user-initiated text insertion' },
  providers: { title: 'Providers', subtitle: 'API keys and OAuth connections' },
  settings: { title: 'Settings', subtitle: 'Appearance, hotkeys, privacy and data' },
  about: { title: 'About Mukesh', subtitle: 'Version, storage and limitations' },
};

export function App(): JSX.Element {
  const { ready, settings, consentRequired } = useApp();

  if (!ready || !settings) return <BootScreen />;
  if (consentRequired) return <Onboarding />;
  return <Shell />;
}

function BootScreen(): JSX.Element {
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
      <div style={{ display: 'grid', gap: 14, justifyItems: 'center' }}>
        <div className="rail__brand" style={{ width: 52, height: 52, fontSize: 22, marginBottom: 0 }}>
          M
        </div>
        <div className="row" style={{ gap: 8, color: 'var(--text-muted)', fontSize: 13 }}>
          <span className="spinner" aria-hidden="true" />
          Starting Mukesh…
        </div>
        <div className="skeleton" style={{ width: 160, height: 6 }} />
      </div>
    </div>
  );
}

function Shell(): JSX.Element {
  const { view, setView, settings, updateSettings, providers, newChatSignal } = useApp();
  const header = TITLES[view];
  const defaultProvider = providers.find((provider) => provider.id === settings?.defaultProviderId);

  // When the last provider is removed while a provider-dependent view is open,
  // send the user somewhere useful instead of showing a dead screen.
  useEffect(() => {
    const providerViews: ViewId[] = ['chat', 'duel', 'interview'];
    if (providers.length === 0 && providerViews.includes(view)) setView('providers');
  }, [providers.length, view, setView]);

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main navigation">
        <div className="rail__brand" aria-hidden="true">
          M
        </div>
        {PRIMARY.map((entry) => (
          <RailButton
            key={entry.id}
            entry={entry}
            active={view === entry.id}
            onClick={() => setView(entry.id)}
          />
        ))}
        <div className="rail__spacer" />
        <IconButton
          icon={settings?.theme === 'light' ? 'eye' : 'eye'}
          label={settings?.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          onClick={() => void updateSettings({ theme: settings?.theme === 'light' ? 'dark' : 'light' })}
        />
        {SECONDARY.map((entry) => (
          <RailButton
            key={entry.id}
            entry={entry}
            active={view === entry.id}
            onClick={() => setView(entry.id)}
          />
        ))}
      </nav>

      <div className="main">
        <header className="topbar">
          <div style={{ display: 'grid' }}>
            <h1 className="topbar__title">{header.title}</h1>
            <p className="topbar__subtitle">{header.subtitle}</p>
          </div>
          <div className="topbar__spacer" />
          {providers.length > 0 ? (
            <div className="row" style={{ gap: 8 }}>
              <span className="small faint">Default model</span>
              <select
                className="select"
                style={{ width: 230 }}
                aria-label="Default provider"
                value={settings?.defaultProviderId ?? ''}
                onChange={(event) => void updateSettings({ defaultProviderId: event.target.value || null })}
              >
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.label} · {provider.model}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <Badge tone="warn">No providers yet</Badge>
          )}
          {defaultProvider?.status.state === 'error' ? (
            <Badge tone="danger">{defaultProvider.status.message?.slice(0, 48) ?? 'Provider error'}</Badge>
          ) : null}
        </header>

        <div className={`content ${view === 'chat' ? 'content--flush' : ''}`}>
          {view === 'chat' ? <ChatView newChatSignal={newChatSignal} /> : null}
          {view === 'duel' ? <DuelView /> : null}
          {view === 'interview' ? <InterviewView /> : null}
          {view === 'autotype' ? <AutotypeView /> : null}
          {view === 'providers' ? <ProvidersView /> : null}
          {view === 'settings' ? <SettingsView /> : null}
          {view === 'about' ? <AboutView /> : null}
        </div>
      </div>
    </div>
  );
}

function RailButton({
  entry,
  active,
  onClick,
}: {
  entry: RailEntry;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="rail__item"
      aria-current={active ? 'true' : 'false'}
      onClick={onClick}
      title={entry.label}
    >
      <Icon name={entry.icon} size={19} />
      <span className="rail__label">{entry.label}</span>
    </button>
  );
}
