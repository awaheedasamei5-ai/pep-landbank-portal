import type { SupabaseClient } from '@supabase/supabase-js';
import { readCompleteRows, readForLeadIds } from '../../../shared/lib/scopedEngagementRead';
import { isConversation, type Conversation } from './leadConversation';

export const CONVERSATION_COLUMNS = 'id,lead_id,author_key,channel,body,next_action,next_action_date,created_at';

export async function readLeadConversations(
  db: SupabaseClient, leadIds: readonly string[], signal: AbortSignal,
  options: { ascending?: boolean; exportLimit?: number } = {},
): Promise<Conversation[]> {
  const ascending = options.ascending === true;
  signal.throwIfAborted();
  const entries = await readForLeadIds(leadIds, async (chunk) => {
    const allowed = new Set(chunk);
    return readCompleteRows<Conversation>(async (offset, limit) => {
      signal.throwIfAborted();
      const { data, error, count } = await db.from('lead_conversations')
        .select(CONVERSATION_COLUMNS, { count: 'exact' }).in('lead_id', chunk)
        .order('created_at', { ascending }).order('id', { ascending })
        .range(offset, offset + limit - 1).abortSignal(signal);
      signal.throwIfAborted();
      if (error || !Array.isArray(data) || !data.every(isConversation)) throw new Error('Conversation history could not be loaded completely. Please retry.');
      if (options.exportLimit !== undefined && count != null && count > options.exportLimit) {
        throw new Error(`Conversation history exceeds the ${options.exportLimit.toLocaleString('en-GB')}-record export limit. No partial PDF was saved.`);
      }
      return { rows: data, total: count };
    }, row => allowed.has(row.lead_id));
  });
  signal.throwIfAborted();
  if (new Set(entries.map(row => row.id)).size !== entries.length) throw new Error('Conversation history could not be verified. Please retry.');
  if (options.exportLimit !== undefined && entries.length > options.exportLimit) {
    throw new Error(`Conversation history exceeds the ${options.exportLimit.toLocaleString('en-GB')}-record export limit. No partial PDF was saved.`);
  }
  return entries.sort((a, b) => (ascending ? 1 : -1) *
    (Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id)));
}

// A missing author profile is legitimate (e.g. a former Staff account).
// Display the recorded author key rather than guessing or fetching all staff.
export async function readConversationAuthorNames(db: SupabaseClient, entries: readonly Conversation[], signal: AbortSignal) {
  signal.throwIfAborted();
  const people = await readForLeadIds(entries.map(row => row.author_key), async (keys) => {
    const scope = new Set(keys);
    return readCompleteRows<{ id: string; name: string }>(async (offset, limit) => {
      signal.throwIfAborted();
      const { data, count, error } = await db.from('profiles').select('agent_key,name', { count: 'exact' })
        .in('agent_key', keys).order('agent_key').range(offset, offset + limit - 1).abortSignal(signal);
      signal.throwIfAborted();
      if (error || !Array.isArray(data) || data.some(row => typeof row.agent_key !== 'string' || typeof row.name !== 'string')) {
        throw new Error('Conversation authors could not be verified. Please retry.');
      }
      return { rows: data.map(row => ({ id: row.agent_key as string, name: row.name as string })), total: count };
    }, row => scope.has(row.id));
  });
  signal.throwIfAborted();
  if (new Set(people.map(row => row.id)).size !== people.length) throw new Error('Conversation authors could not be verified. Please retry.');
  return new Map(people.map(row => [row.id, row.name]));
}
