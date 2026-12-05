import type { Lead, LeadUpdate } from '../../../types/domain';

export type ClientEdit = {
  name: string;
  contact: string;
  originalName: string;
  originalContact: string;
  version: Lead['version'];
};

export function startClientEdit(lead: Pick<Lead, 'name' | 'contact' | 'version'>): ClientEdit {
  return {
    name: lead.name,
    contact: lead.contact,
    originalName: lead.name.trim(),
    originalContact: lead.contact.trim(),
    version: lead.version,
  };
}

export function clientEditPatch(draft: ClientEdit): LeadUpdate | null {
  const name = draft.name.trim();
  const contact = draft.contact.trim();
  const patch: LeadUpdate = {};
  if (name !== draft.originalName) patch.name = name;
  if (contact !== draft.originalContact) patch.contact = contact;
  if (!('name' in patch) && !('contact' in patch)) return null;
  return { ...patch, expectedVersion: draft.version ?? undefined };
}
