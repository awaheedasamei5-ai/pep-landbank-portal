export type ConversationChannel = 'call' | 'meeting' | 'site_visit' | 'message' | 'other';
export type ConversationDraft = {
  lead_id: string;
  author_key: string;
  channel: ConversationChannel;
  body: string;
  next_action: string | null;
  next_action_date: string | null;
};
export type Conversation = ConversationDraft & { id: string; created_at: string };

export function verifyConversation(row: Conversation, expected: ConversationDraft, id: string): boolean {
  return row.id === id && Number.isFinite(Date.parse(row.created_at)) &&
    row.lead_id === expected.lead_id && row.author_key === expected.author_key && row.channel === expected.channel &&
    row.body === expected.body && row.next_action === expected.next_action && row.next_action_date === expected.next_action_date;
}

export function isConversation(row: unknown): row is Conversation {
  if (!row || typeof row !== 'object') return false;
  const value = row as Record<string, unknown>;
  return ['id', 'lead_id', 'author_key', 'body', 'created_at'].every((key) =>
    typeof value[key] === 'string' && value[key] !== '') &&
    ['call', 'meeting', 'site_visit', 'message', 'other'].includes(String(value.channel)) &&
    [value.next_action, value.next_action_date].every((field) => field === null || typeof field === 'string') &&
    Number.isFinite(Date.parse(String(value.created_at)));
}

export class ConversationSaveUnconfirmed extends Error {}
export class ConversationSaveRejected extends Error {}

export async function saveConversationOnce(args: {
  id: string;
  draft: ConversationDraft;
  write: () => Promise<Conversation | null>;
  lookup: () => Promise<Conversation | null>;
}): Promise<Conversation> {
  const { id, draft, write, lookup } = args;
  try {
    const inserted = await write();
    if (inserted && verifyConversation(inserted, draft, id)) return inserted;
  } catch (error) {
    // An explicit authorization or validation failure is different from
    // an interrupted response: don't freeze a rejected draft.
    if (error instanceof ConversationSaveRejected) throw error;
  }

  // A request which committed but lost its response still has the same
  // primary key. No retry may create a new entry with a new ID.
  const existing = await lookup().catch(() => null);
  if (existing && verifyConversation(existing, draft, id)) return existing;
  throw new ConversationSaveUnconfirmed('The save could not be confirmed.');
}
