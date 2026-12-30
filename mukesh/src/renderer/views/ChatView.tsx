import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Markdown } from '../components/Markdown';
import { Alert, Badge, Button, EmptyState, IconButton, StatusDot, TextArea } from '../components/ui';
import { Icon } from '../components/Icon';
import type { ChatEvent, ChatMessage, Conversation, PublicProvider, SerializedError } from '../../shared/types';

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function titleFor(messages: ChatMessage[]): string {
  const first = messages.find((message) => message.role === 'user');
  if (!first) return 'New conversation';
  const single = first.content.replace(/\s+/g, ' ').trim();
  return single.length > 58 ? `${single.slice(0, 55)}…` : single || 'New conversation';
}

function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function ChatView({ newChatSignal }: { newChatSignal: number }): JSX.Element {
  const { providers, settings, toast, updateSettings, consentRequired } = useApp();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState<{ requestId: string; text: string } | null>(null);
  const [streamError, setStreamError] = useState<{ requestId: string; error: SerializedError } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [lastRun, setLastRun] = useState<{ model: string; elapsedMs: number; tokens?: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<string | null>(null);
  const conversationId = useRef<string>(newId('conv'));
  const messagesRef = useRef<ChatMessage[]>([]);
  const persistRef = useRef<(next: ChatMessage[], model?: string) => void>(() => undefined);

  const provider = useMemo<PublicProvider | undefined>(
    () => providers.find((entry) => entry.id === settings?.defaultProviderId) ?? providers[0],
    [providers, settings?.defaultProviderId],
  );

  const loadConversations = useCallback(async () => {
    const list = await window.mukesh.conversations.list();
    setConversations(list.sort((a, b) => b.updatedAt - a.updatedAt));
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Reset to a fresh conversation when the tray / global hotkey asks for one.
  useEffect(() => {
    if (newChatSignal === 0) return;
    conversationId.current = newId('conv');
    setActiveId(null);
    setMessages([]);
    setStreamError(null);
    setLastRun(null);
  }, [newChatSignal]);

  useEffect(() => {
    const unsubscribe = window.mukesh.chat.onEvent((event: ChatEvent) => {
      if (event.requestId !== activeRequest.current) return;
      if (event.type === 'delta') {
        setStreaming((current) => (current ? { ...current, text: current.text + event.text } : current));
      } else if (event.type === 'done') {
        const assistant: ChatMessage = {
          id: newId('msg'),
          role: 'assistant',
          content: event.text,
          createdAt: Date.now(),
        };
        setMessages((current) => [...current, assistant]);
        setStreaming(null);
        setLastRun({
          model: event.model,
          elapsedMs: event.elapsedMs,
          tokens: event.usage?.totalTokens,
        });
        activeRequest.current = null;
        persistRef.current([...messagesRef.current, assistant], event.model);
      } else if (event.type === 'error') {
        setStreamError({ requestId: event.requestId, error: event.error });
        setStreaming(null);
        activeRequest.current = null;
        if (event.error.code === 'aborted') toast.info('Generation cancelled.');
        else toast.error(event.error.message);
      }
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);

  // Keep a ref of messages so the stream callback can persist without stale state.
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const persist = useCallback(
    async (next: ChatMessage[], model?: string) => {
      if (next.length === 0) return;
      const now = Date.now();
      const conversation: Conversation = {
        id: conversationId.current,
        title: titleFor(next),
        providerId: provider?.id ?? null,
        messages: next,
        createdAt: next[0]?.createdAt ?? now,
        updatedAt: now,
      };
      const result = await window.mukesh.conversations.save(conversation);
      if (result.ok) {
        setActiveId(result.value.id);
        await loadConversations();
        if (model) setLastRun((current) => (current ? { ...current, model } : current));
      } else {
        toast.error(`Could not save the conversation: ${result.error.message}`);
      }
    },
    [loadConversations, provider?.id, toast],
  );

  useEffect(() => {
    persistRef.current = (next, model) => {
      void persist(next, model);
    };
  }, [persist]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    // Older engines and test DOMs do not implement scrollTo; scrolling must
    // never break the conversation view.
    if (typeof node.scrollTo === 'function') {
      node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
    } else {
      node.scrollTop = node.scrollHeight;
    }
  }, [messages.length, streaming?.text]);

  async function send(): Promise<void> {
    const text = draft.trim();
    if (!text || !provider) return;
    if (consentRequired) {
      toast.error('Accept the terms before sending messages.');
      return;
    }
    const userMessage: ChatMessage = { id: newId('msg'), role: 'user', content: text, createdAt: Date.now() };
    const next = [...messages, userMessage];
    setMessages(next);
    setDraft('');
    setStreamError(null);
    const requestId = newId('req');
    activeRequest.current = requestId;
    setStreaming({ requestId, text: '' });
    const result = await window.mukesh.chat.send({
      requestId,
      providerId: provider.id,
      messages: next,
    });
    if (!result.ok) {
      setStreaming(null);
      activeRequest.current = null;
      toast.error(result.error.message);
      setStreamError({ requestId, error: result.error });
    }
  }

  async function stop(): Promise<void> {
    if (!activeRequest.current) return;
    await window.mukesh.chat.abort(activeRequest.current);
  }

  async function openConversation(id: string): Promise<void> {
    const conversation = await window.mukesh.conversations.get(id);
    if (!conversation) {
      toast.error('That conversation could not be opened.');
      return;
    }
    conversationId.current = conversation.id;
    setActiveId(conversation.id);
    setMessages(conversation.messages);
    setStreamError(null);
    setLastRun(null);
  }

  function startNew(): void {
    conversationId.current = newId('conv');
    setActiveId(null);
    setMessages([]);
    setStreamError(null);
    setLastRun(null);
    setDraft('');
  }

  async function removeConversation(id: string): Promise<void> {
    const result = await window.mukesh.conversations.remove(id);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    if (id === activeId) startNew();
    await loadConversations();
    toast.success('Conversation deleted.');
  }

  if (providers.length === 0) {
    return (
      <EmptyState
        icon="plug"
        title="Connect a provider to start chatting"
        body="Mukesh talks to the AI providers you configure. Add an API key, or use OAuth where the provider supports it."
      />
    );
  }

  return (
    <div className={`chat ${sidebarOpen ? '' : 'chat--collapsed'}`}>
      <aside className="chat__sidebar" aria-label="Conversations" aria-hidden={!sidebarOpen}>
        <div className="chat__sidebar-head">
          <Button variant="primary" size="sm" icon="plus" onClick={startNew} block>
            New chat
          </Button>
        </div>
        <div className="chat__list">
          {conversations.length === 0 ? (
            <p className="small faint" style={{ padding: '8px 10px' }}>
              Conversations you save appear here.
            </p>
          ) : null}
          {conversations.map((conversation) => (
            <div key={conversation.id} style={{ display: 'flex', gap: 2 }}>
              <button
                type="button"
                className="chat__item"
                style={{ flex: 1, minWidth: 0 }}
                aria-current={conversation.id === activeId ? 'true' : 'false'}
                onClick={() => void openConversation(conversation.id)}
              >
                <span className="chat__item-title">{conversation.title}</span>
                <span className="chat__item-meta">
                  {conversation.messages.length} messages · {relativeTime(conversation.updatedAt)}
                </span>
              </button>
              <IconButton
                icon="trash"
                label={`Delete ${conversation.title}`}
                onClick={() => void removeConversation(conversation.id)}
              />
            </div>
          ))}
        </div>
      </aside>

      <section className="chat__main" aria-label="Conversation">
        <div className="row" style={{ padding: '10px 18px', borderBottom: '1px solid var(--border)' }}>
          <IconButton
            icon={sidebarOpen ? 'chevron-left' : 'chevron-right'}
            label={sidebarOpen ? 'Hide conversation list' : 'Show conversation list'}
            onClick={() => setSidebarOpen((open) => !open)}
          />
          <div className="row" style={{ gap: 8 }}>
            <StatusDot state={provider?.status.state ?? 'unconfigured'} />
            <select
              className="select"
              style={{ width: 260 }}
              aria-label="Model for this chat"
              value={provider?.id ?? ''}
              onChange={(event) => void updateSettings({ defaultProviderId: event.target.value })}
            >
              {providers.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label} · {entry.model}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1 }} />
          {provider?.status.state === 'error' ? <Badge tone="danger">Connection problem</Badge> : null}
          {lastRun ? (
            <span className="small faint">
              {lastRun.model} · {(lastRun.elapsedMs / 1000).toFixed(1)}s
              {lastRun.tokens ? ` · ${lastRun.tokens} tokens` : ''}
            </span>
          ) : null}
        </div>

        <div className="chat__scroll" ref={scrollRef}>
          {messages.length === 0 && !streaming ? (
            <div style={{ margin: 'auto 0', display: 'grid', gap: 14, justifyItems: 'center' }}>
              <EmptyState
                icon="spark"
                title={`Chatting with ${provider?.label ?? 'your provider'}`}
                body="Messages are sent directly from this computer to the provider you selected. Nothing is stored anywhere else."
              />
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
                {[
                  'Explain a tricky concept with an analogy',
                  'Review this error message and suggest fixes',
                  'Draft a concise status update for my team',
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="btn btn--sm"
                    onClick={() => setDraft(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((message) => (
            <article key={message.id} className={`msg msg--${message.role}`}>
              <div className="msg__meta">
                <span>{message.role === 'user' ? 'You' : (provider?.label ?? 'Assistant')}</span>
                <span aria-hidden="true">·</span>
                <span>{new Date(message.createdAt).toLocaleTimeString()}</span>
                {message.role === 'assistant' ? (
                  <IconButton
                    icon="copy"
                    label="Copy message"
                    className="btn--sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(message.content).then(
                        () => toast.success('Copied to clipboard.'),
                        () => toast.error('Clipboard access was denied.'),
                      );
                    }}
                  />
                ) : null}
              </div>
              <div className="msg__bubble">
                {message.role === 'assistant' ? (
                  <Markdown text={message.content} />
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap' }}>{message.content}</div>
                )}
              </div>
            </article>
          ))}

          {streaming ? (
            <article className="msg msg--assistant">
              <div className="msg__meta">
                <span>{provider?.label ?? 'Assistant'}</span>
                <span aria-hidden="true">·</span>
                <span>generating…</span>
              </div>
              <div className="msg__bubble">
                {streaming.text ? <Markdown text={streaming.text} /> : <span className="muted">Thinking…</span>}
                <span className="caret" aria-hidden="true" />
              </div>
            </article>
          ) : null}

          {streamError ? (
            <article className="msg msg--assistant">
              <div className="msg__bubble msg__error">
                <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <Icon name="warning" size={15} />
                  <div style={{ display: 'grid', gap: 4 }}>
                    <strong style={{ fontSize: 13 }}>{streamError.error.message}</strong>
                    <span className="small faint">
                      Code: {streamError.error.code}
                      {streamError.error.retryable ? ' · retryable' : ''}
                    </span>
                    <div className="row" style={{ marginTop: 4 }}>
                      <Button size="sm" icon="refresh" onClick={() => void send()}>
                        Retry
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setStreamError(null)}>
                        Dismiss
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          ) : null}
        </div>

        <div className="composer">
          {provider && provider.status.state !== 'ok' ? (
            <Alert tone="default" icon="info">
              <span className="small">
                {provider.label} has not been tested yet. Send a message, or verify the connection in Providers.
              </span>
            </Alert>
          ) : null}
          <div className="composer__box">
            <TextArea
              className="composer__input"
              aria-label="Message"
              placeholder={`Message ${provider?.model ?? 'the model'}…`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <div className="composer__actions">
              <span className="composer__hint">Enter to send · Shift+Enter for a new line</span>
              <div style={{ flex: 1 }} />
              {streaming ? (
                <Button variant="danger" icon="stop" onClick={() => void stop()}>
                  Stop
                </Button>
              ) : (
                <Button variant="primary" icon="send" onClick={() => void send()} disabled={!draft.trim()}>
                  Send
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
