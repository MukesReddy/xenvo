import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';
import type {
  AddProviderArgs,
  InterviewEvaluateArgs,
  InterviewGenerateArgs,
  MukeshBridge,
  UpdateProviderArgs,
} from '../shared/ipc';
import type {
  AutotypeEvent,
  ChatEvent,
  ChatSendArgs,
  Conversation,
  HotkeyConfig,
  InterviewSession,
  LegalConsent,
  OAuthState,
  Settings,
} from '../shared/types';

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const bridge: MukeshBridge = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    openExternal: (url: string) => ipcRenderer.invoke(IPC.appOpenExternal, url),
    showLogs: () => ipcRenderer.invoke(IPC.appShowLogs),
    windowAction: (action) => ipcRenderer.invoke(IPC.appWindow, action),
    quit: () => ipcRenderer.invoke(IPC.appQuit),
    diagnostics: () => ipcRenderer.invoke(IPC.appDiagnostics),
    wipeData: (scope) => ipcRenderer.invoke(IPC.appWipeData, scope),
    onNavigate: (handler) => subscribe<{ view: string; newChat?: boolean }>(IPC.appNavigate, handler),
    onDataWiped: (handler) => subscribe<{ scope: string }>(IPC.appDataWiped, handler),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch: Partial<Settings>) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    reset: () => ipcRenderer.invoke(IPC.settingsReset),
    acceptConsent: (consent: LegalConsent) => ipcRenderer.invoke(IPC.consentAccept, consent),
    setHotkeys: (hotkeys: HotkeyConfig) => ipcRenderer.invoke(IPC.hotkeysUpdate, hotkeys),
  },
  providers: {
    list: () => ipcRenderer.invoke(IPC.providersList),
    catalogue: () => ipcRenderer.invoke(IPC.providersCatalogue),
    add: (args: AddProviderArgs) => ipcRenderer.invoke(IPC.providersAdd, args),
    update: (args: UpdateProviderArgs) => ipcRenderer.invoke(IPC.providersUpdate, args),
    remove: (id: string) => ipcRenderer.invoke(IPC.providersRemove, id),
    setApiKey: (id: string, apiKey: string) => ipcRenderer.invoke(IPC.providersSetApiKey, { id, apiKey }),
    clearApiKey: (id: string) => ipcRenderer.invoke(IPC.providersClearApiKey, id),
    test: (id: string) => ipcRenderer.invoke(IPC.providersTest, id),
    refreshModels: (id: string) => ipcRenderer.invoke(IPC.providersModels, id),
  },
  oauth: {
    start: (id: string) => ipcRenderer.invoke(IPC.oauthStart, id),
    cancel: (id: string) => ipcRenderer.invoke(IPC.oauthCancel, id),
    status: (id: string) => ipcRenderer.invoke(IPC.oauthStatus, id),
    disconnect: (id: string) => ipcRenderer.invoke(IPC.oauthDisconnect, id),
    onEvent: (handler: (state: OAuthState) => void) => subscribe<OAuthState>(IPC.oauthEvent, handler),
  },
  chat: {
    send: (args: ChatSendArgs) => ipcRenderer.invoke(IPC.chatSend, args),
    abort: (requestId: string) => ipcRenderer.invoke(IPC.chatAbort, requestId),
    onEvent: (handler: (event: ChatEvent) => void) => subscribe<ChatEvent>(IPC.chatEvent, handler),
  },
  conversations: {
    list: () => ipcRenderer.invoke(IPC.conversationsList),
    get: (id: string) => ipcRenderer.invoke(IPC.conversationsGet, id),
    save: (conversation: Conversation) => ipcRenderer.invoke(IPC.conversationsSave, conversation),
    remove: (id: string) => ipcRenderer.invoke(IPC.conversationsDelete, id),
  },
  duel: {
    run: (args) => ipcRenderer.invoke(IPC.duelRun, args),
  },
  interview: {
    generate: (args: InterviewGenerateArgs) => ipcRenderer.invoke(IPC.interviewGenerate, args),
    evaluate: (args: InterviewEvaluateArgs) => ipcRenderer.invoke(IPC.interviewEvaluate, args),
    summary: (session: InterviewSession) => ipcRenderer.invoke(IPC.interviewSummary, session),
  },
  autotype: {
    status: () => ipcRenderer.invoke(IPC.autotypeStatus),
    arm: (text: string) => ipcRenderer.invoke(IPC.autotypeArm, text),
    start: () => ipcRenderer.invoke(IPC.autotypeStart),
    pause: () => ipcRenderer.invoke(IPC.autotypePause),
    resume: () => ipcRenderer.invoke(IPC.autotypeResume),
    stop: () => ipcRenderer.invoke(IPC.autotypeStop),
    onEvent: (handler: (event: AutotypeEvent) => void) => subscribe<AutotypeEvent>(IPC.autotypeEvent, handler),
  },
};

contextBridge.exposeInMainWorld('mukesh', bridge);
