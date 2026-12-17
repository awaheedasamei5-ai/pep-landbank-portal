type BookingLead = { id: string; name: string; contact: string; agent: string };

export function linkedBookingLeadUnchanged(previous: BookingLead, fresh: BookingLead | null) {
  return !!fresh && previous.id === fresh.id && previous.agent === fresh.agent &&
    previous.name.trim() === fresh.name.trim() && previous.contact.trim() === fresh.contact.trim();
}

export async function readLinkedBookingLead(
  client: NonNullable<ReturnType<typeof import('../../../data/client').getSupabaseClient>>,
  leadId: string,
  signal: AbortSignal,
): Promise<BookingLead | null> {
  const { data, error } = await client.from('leads').select('id,name,contact,agent_key')
    .eq('id', leadId).is('deleted_at', null).abortSignal(signal).maybeSingle();
  if (error) throw error;
  if (!data || data.id !== leadId || typeof data.agent_key !== 'string' || !data.agent_key) return null;
  return {
    id: data.id, name: typeof data.name === 'string' ? data.name : '',
    contact: typeof data.contact === 'string' ? data.contact : '', agent: data.agent_key,
  };
}
