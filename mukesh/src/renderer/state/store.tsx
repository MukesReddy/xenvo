import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  AppInfo,
  ProviderCatalogueEntry,
  PublicProvider,
  PublicSettings,
  Settings,
  ViewId,
} from '../../shared/types';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../shared/legal';
import { ToastStack, useToastQueue, type ToastApi } from '../components/ui';

interface AppStore {
  ready: boolean;
  info: AppInfo | null;
  settings: PublicSettings | null;
  providers: PublicProvider[];
  catalogue: ProviderCatalogueEntry[];
  view: ViewId;
  newChatSignal: number;
  consentRequired: boolean;
  setView: (view: ViewId) => void;
  refresh: () => Promise<void>;
  refreshProviders: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  toast: ToastApi;
}

const StoreContext = createContext<AppStore | null>(null);

export function useApp(): AppStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useApp must be used inside <AppProvider>');
  return store;
}

export function consentIsCurrent(settings: PublicSettings | null): boolean {
  if (!settings?.consent) return false;
  return (
    settings.consent.termsVersion === TERMS_VERSION &&
    settings.consent.privacyVersion === PRIVACY_VERSION &&
    settings.consent.acknowledgedAutotype === true
  );
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [catalogue, setCatalogue] = useState<ProviderCatalogueEntry[]>([]);
  const [view, setView] = useState<ViewId>('chat');
  const [newChatSignal, setNewChatSignal] = useState(0);
  const { toasts, api: toast, dismiss } = useToastQueue();

  const refreshProviders = useCallback(async () => {
    const list = await window.mukesh.providers.list();
    setProviders(list);
  }, []);

  const refreshSettings = useCallback(async () => {
    const next = await window.mukesh.settings.get();
    setSettings(next);
    setProviders(next.providers);
  }, []);

  const refresh = useCallback(async () => {
    const [nextSettings, nextInfo, nextCatalogue] = await Promise.all([
      window.mukesh.settings.get(),
      window.mukesh.app.info(),
      window.mukesh.providers.catalogue(),
    ]);
    setSettings(nextSettings);
    setProviders(nextSettings.providers);
    setInfo(nextInfo);
    setCatalogue(nextCatalogue);
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh().catch((error: unknown) => {
      toast.error(`Could not load application state: ${(error as Error).message}`);
    });
  }, [refresh, toast]);

  // Tray and global hotkeys can navigate the UI.
  useEffect(() => {
    const offNavigate = window.mukesh.app.onNavigate((payload) => {
      if (payload?.view) setView(payload.view as ViewId);
      if (payload.newChat) setNewChatSignal((value) => value + 1);
    });
    const offWiped = window.mukesh.app.onDataWiped(() => {
      void refreshSettings();
      void refreshProviders();
    });
    return () => {
      offNavigate();
      offWiped();
    };
  }, [refreshProviders, refreshSettings]);

  // Theme, accent and scale are applied at the document level.
  useEffect(() => {
    if (!settings) return;
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.accent = settings.accent;
    document.documentElement.style.fontSize = `${Math.round(14 * settings.uiScale)}px`;
  }, [settings]);

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const next = await window.mukesh.settings.update(patch);
      setSettings(next);
      setProviders(next.providers);
    },
    [],
  );

  const consentRequired = useMemo(() => !consentIsCurrent(settings), [settings]);

  const value = useMemo<AppStore>(
    () => ({
      ready,
      info,
      settings,
      providers,
      catalogue,
      view,
      newChatSignal,
      consentRequired,
      setView,
      refresh,
      refreshProviders,
      refreshSettings,
      updateSettings,
      toast,
    }),
    [
      ready,
      info,
      settings,
      providers,
      catalogue,
      view,
      newChatSignal,
      consentRequired,
      refresh,
      refreshProviders,
      refreshSettings,
      updateSettings,
      toast,
    ],
  );

  return (
    <StoreContext.Provider value={value}>
      {children}
      {/* Toasts live here so every view can report errors consistently. */}
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </StoreContext.Provider>
  );
}
