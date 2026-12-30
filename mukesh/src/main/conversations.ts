import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ensureDir } from './fsUtils';
import type { Conversation } from '../shared/types';

const messageSchema = z.object({
  id: z.string().min(1).max(64),
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().max(200_000),
  createdAt: z.number(),
});

const conversationSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  title: z.string().max(200),
  providerId: z.string().nullable(),
  messages: z.array(messageSchema).max(400),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export const MAX_CONVERSATIONS = 200;

/**
 * Conversations are plain JSON files under the user's data folder so they are
 * inspectable, exportable and deletable. One file per conversation, atomic
 * writes, and identifiers validated to keep paths inside the folder.
 */
export class ConversationStore {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = ensureDir(directory);
  }

  private fileFor(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('Invalid conversation id');
    return path.join(this.directory, `${id}.json`);
  }

  list(): Conversation[] {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(this.directory).filter((name) => name.endsWith('.json'));
    } catch {
      return [];
    }
    const conversations: Conversation[] = [];
    for (const entry of entries) {
      try {
        const parsed = conversationSchema.safeParse(
          JSON.parse(fs.readFileSync(path.join(this.directory, entry), 'utf8')),
        );
        if (parsed.success) conversations.push(parsed.data as Conversation);
      } catch {
        /* skip unreadable file */
      }
    }
    return conversations.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
  }

  get(id: string): Conversation | null {
    try {
      const parsed = conversationSchema.safeParse(JSON.parse(fs.readFileSync(this.fileFor(id), 'utf8')));
      return parsed.success ? (parsed.data as Conversation) : null;
    } catch {
      return null;
    }
  }

  save(conversation: Conversation): Conversation {
    const parsed = conversationSchema.parse({
      ...conversation,
      messages: conversation.messages.slice(-400),
    });
    const file = this.fileFor(parsed.id);
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(parsed), { mode: 0o600 });
    fs.renameSync(temporary, file);
    this.prune();
    return parsed as Conversation;
  }

  remove(id: string): void {
    try {
      fs.unlinkSync(this.fileFor(id));
    } catch {
      /* already gone */
    }
  }

  clear(): number {
    let removed = 0;
    try {
      for (const entry of fs.readdirSync(this.directory)) {
        if (!entry.endsWith('.json')) continue;
        try {
          fs.unlinkSync(path.join(this.directory, entry));
          removed += 1;
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return removed;
  }

  private prune(): void {
    const all = this.list();
    if (all.length <= MAX_CONVERSATIONS) return;
    for (const stale of all.slice(MAX_CONVERSATIONS)) this.remove(stale.id);
  }
}

/** Derives a short, human title from the first user message. */
export function titleFor(messages: Conversation['messages']): string {
  const firstUser = messages.find((message) => message.role === 'user');
  if (!firstUser) return 'New conversation';
  const single = firstUser.content.replace(/\s+/g, ' ').trim();
  if (single.length <= 60) return single || 'New conversation';
  return `${single.slice(0, 57).trimEnd()}…`;
}
