import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConversationStore, titleFor } from '../src/main/conversations';
import { cleanup, tempDir } from './helpers';
import type { ChatMessage, Conversation } from '../src/shared/types';

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

function store(): { store: ConversationStore; directory: string } {
  const directory = tempDir('conversations');
  directories.push(directory);
  return { store: new ConversationStore(directory), directory };
}

function message(role: ChatMessage['role'], content: string, id = Math.random().toString(36)): ChatMessage {
  return { id, role, content, createdAt: Date.now() };
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1',
    title: 'First chat',
    providerId: 'prov-1',
    messages: [message('user', 'hello'), message('assistant', 'hi')],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('ConversationStore', () => {
  it('saves, reads and lists conversations', () => {
    const { store: conversations } = store();
    conversations.save(conversation());
    const loaded = conversations.get('conv-1');
    expect(loaded?.title).toBe('First chat');
    expect(loaded?.messages).toHaveLength(2);
    expect(conversations.list()).toHaveLength(1);
  });

  it('orders the list by most recently updated', () => {
    const { store: conversations } = store();
    conversations.save(conversation({ id: 'old', updatedAt: 1000 }));
    conversations.save(conversation({ id: 'new', updatedAt: 5000 }));
    expect(conversations.list().map((entry) => entry.id)).toEqual(['new', 'old']);
  });

  it('rejects ids that could escape the data folder', () => {
    const { store: conversations, directory } = store();
    expect(() => conversations.save(conversation({ id: '../evil' }))).toThrow();
    expect(fs.existsSync(path.join(directory, '..', 'evil.json'))).toBe(false);
    expect(() => conversations.get('../../etc/passwd')).not.toThrow();
    expect(conversations.get('../../etc/passwd')).toBeNull();
  });

  it('keeps only the newest 400 messages', () => {
    const { store: conversations } = store();
    const messages = Array.from({ length: 450 }, (_, index) => message('user', `m${index}`, `m${index}`));
    conversations.save(conversation({ messages }));
    const loaded = conversations.get('conv-1');
    expect(loaded?.messages).toHaveLength(400);
    expect(loaded?.messages[0]?.content).toBe('m50');
  });

  it('deletes a conversation and tolerates missing files', () => {
    const { store: conversations } = store();
    conversations.save(conversation());
    conversations.remove('conv-1');
    expect(conversations.get('conv-1')).toBeNull();
    expect(() => conversations.remove('conv-1')).not.toThrow();
  });

  it('skips unreadable or invalid files when listing', () => {
    const { store: conversations, directory } = store();
    conversations.save(conversation());
    fs.writeFileSync(path.join(directory, 'broken.json'), '{not json');
    fs.writeFileSync(path.join(directory, 'invalid.json'), JSON.stringify({ id: 'x' }));
    expect(conversations.list()).toHaveLength(1);
  });

  it('clears everything on request', () => {
    const { store: conversations } = store();
    conversations.save(conversation({ id: 'a' }));
    conversations.save(conversation({ id: 'b' }));
    expect(conversations.clear()).toBe(2);
    expect(conversations.list()).toEqual([]);
  });

  it('writes owner-only files', () => {
    const { store: conversations, directory } = store();
    conversations.save(conversation());
    if (process.platform !== 'win32') {
      const mode = fs.statSync(path.join(directory, 'conv-1.json')).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });
});

describe('titleFor', () => {
  it('uses the first user message and truncates long ones', () => {
    expect(titleFor([message('assistant', 'ignored'), message('user', 'Explain OAuth')])).toBe('Explain OAuth');
    const long = titleFor([message('user', 'x'.repeat(200))]);
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(58);
  });

  it('falls back when there is no user message', () => {
    expect(titleFor([])).toBe('New conversation');
    expect(titleFor([message('assistant', 'hello')])).toBe('New conversation');
  });
});
