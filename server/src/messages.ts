import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { Language } from './languages.ts';

// Chat messages of a session: what people type, code snippets they share, and system messages
// ("Ravi joined the session"), all in the `messages` table. Step 9I adds files: a 'file' message
// carries one attachment kept in the private 'chat-files' storage bucket.

export type MessageKind = 'text' | 'code' | 'system' | 'file';
export type Attachment = { path: string; name: string; type: string; size: number };
export type CodeLanguage = Language | 'plaintext';

export type Message = {
  id: string;
  sessionId: string;
  senderId: string | null; // null = system message
  kind: MessageKind;
  body: string;
  codeLanguage: CodeLanguage | null;
  attachment: Attachment | null;
  createdAt: string;
};

export type NewMessage = Omit<Message, 'id' | 'createdAt' | 'attachment'> & { attachment?: Attachment | null };

export interface MessageStore {
  add(input: NewMessage): Promise<Message>;
  // The newest `limit` messages (older than `before`, if given), oldest first.
  list(sessionId: string, opts: { before?: string; limit: number }): Promise<Message[]>;
  get(sessionId: string, id: string): Promise<Message | null>;
}

type Row = {
  id: string;
  session_id: string;
  sender_id: string | null;
  kind: MessageKind;
  body: string;
  code_language: CodeLanguage | null;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  created_at: string;
};

const COLUMNS = 'id, session_id, sender_id, kind, body, code_language, attachment_path, attachment_name, attachment_type, attachment_size, created_at';

const fromRow = (r: Row): Message => ({
  id: r.id,
  sessionId: r.session_id,
  senderId: r.sender_id,
  kind: r.kind,
  body: r.body,
  codeLanguage: r.code_language,
  attachment: r.attachment_path ? { path: r.attachment_path, name: r.attachment_name ?? 'file', type: r.attachment_type ?? 'application/octet-stream', size: r.attachment_size ?? 0 } : null,
  createdAt: r.created_at,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);

export function supabaseMessageStore(db: SupabaseClient): MessageStore {
  return {
    async add(input) {
      const { data, error } = await db
        .from('messages')
        .insert({
          session_id: input.sessionId,
          sender_id: input.senderId,
          kind: input.kind,
          body: input.body,
          code_language: input.codeLanguage,
          attachment_path: input.attachment?.path ?? null,
          attachment_name: input.attachment?.name ?? null,
          attachment_type: input.attachment?.type ?? null,
          attachment_size: input.attachment?.size ?? null,
        })
        .select(COLUMNS)
        .single();
      if (error) throw fail('send the message');
      return fromRow(data as Row);
    },
    async list(sessionId, { before, limit }) {
      let q = db.from('messages').select(COLUMNS).eq('session_id', sessionId);
      if (before) q = q.lt('created_at', before);
      const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
      if (error) throw fail('load messages');
      return (data as Row[]).map(fromRow).reverse();
    },
    async get(sessionId, id) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db.from('messages').select(COLUMNS).eq('session_id', sessionId).eq('id', id).maybeSingle();
      if (error) throw fail('load the message');
      return data ? fromRow(data as Row) : null;
    },
  };
}

export function memoryMessageStore() {
  const rows: Message[] = [];
  let n = 0;
  const store: MessageStore & { rows: Message[] } = {
    rows,
    async add(input) {
      n += 1;
      // Strictly increasing times, a millisecond apart, so order is stable in tests.
      const m: Message = { ...input, attachment: input.attachment ?? null, id: `msg-${String(n).padStart(6, '0')}`, createdAt: new Date(Date.UTC(2026, 11, 8, 10, 0, 0, n)).toISOString() };
      rows.push(m);
      return { ...m };
    },
    async list(sessionId, { before, limit }) {
      return rows
        .filter((m) => m.sessionId === sessionId && (!before || m.createdAt < before))
        .slice(-limit)
        .map((m) => ({ ...m }));
    },
    async get(sessionId, id) {
      const m = rows.find((x) => x.sessionId === sessionId && x.id === id);
      return m ? { ...m } : null;
    },
  };
  return store;
}
