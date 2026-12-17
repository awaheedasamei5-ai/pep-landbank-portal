import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getSupabaseClient } from '../../../data/client';

export type ContractWorkspaceDraft = {
  id: string;
  updatedAt: string;
  leadId: string | null;
  title: string;
  payload: Record<string, string>;
};

export type SaveContractWorkspaceDraft = {
  id?: string;
  updatedAt?: string;
  leadId: string | null;
  title: string;
  payload: Record<string, string>;
};

const summaryColumns = 'id, updated_at, lead_id, title';
const payloadColumns = summaryColumns + ', payload';
type DraftRow = {
  id: string;
  updated_at: string;
  lead_id: string | null;
  title: string;
  payload?: Record<string, string>;
};

function mapSummary(row: DraftRow) {
  return { id: row.id, updatedAt: row.updated_at, leadId: row.lead_id, title: row.title };
}

function mapDraft(row: DraftRow): ContractWorkspaceDraft {
  return { ...mapSummary(row), payload: row.payload ?? {} };
}

function requireDraftClient() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Secure contract draft storage is not configured.');
  return client;
}

function draftError(error: { code?: string } | null): Error {
  if (error?.code === '40001') return new Error('This draft changed in another session. Copy any unsaved edits, then reload the draft before saving again.');
  if (error?.code === '42501') return new Error('This draft or the linked client is no longer available to your account.');
  if (error?.code === '22023') return new Error('The draft has too much text or contains unsupported data. Try removing pasted material.');
  if (error?.code === 'PGRST202' || error?.code === 'PGRST205' || error?.code === '42P01') return new Error('Secure draft storage is not available yet. Nothing was saved.');
  return new Error('The private contract draft request could not be completed. Check your connection and try again.');
}

function useWorkspaceViewer() {
  return useSessionStore((state) => state.demoMode ? '' : state.profile?.key ?? '');
}

export function useContractWorkspaceDraft(id: string | null) {
  const viewer = useWorkspaceViewer();
  return useQuery({
    queryKey: ['contractWorkspaceDraft', viewer, id],
    enabled: !!viewer && !!id,
    staleTime: 0,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireDraftClient().from('contract_workspace_drafts')
        .select(payloadColumns).eq('id', id ?? '').abortSignal(signal).maybeSingle();
      if (error) throw draftError(error);
      return data ? mapDraft(data as unknown as DraftRow) : null;
    },
  });
}

export function useContractWorkspaceDrafts() {
  const viewer = useWorkspaceViewer();
  return useQuery({
    queryKey: ['contractWorkspaceDrafts', viewer],
    enabled: !!viewer,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireDraftClient().from('contract_workspace_drafts')
        .select(summaryColumns).order('updated_at', { ascending: false }).abortSignal(signal);
      if (error) throw draftError(error);
      return ((data ?? []) as unknown as DraftRow[]).map(mapSummary);
    },
  });
}

export function useSaveContractWorkspaceDraft() {
  const viewer = useWorkspaceViewer();
  const queryClient = useQueryClient();
  return useMutation({
    // Avoid retaining the submitted KYC in cleared mutation cache entries.
    gcTime: 0,
    mutationFn: async (input: SaveContractWorkspaceDraft) => {
      if (!viewer) throw new Error('Sign in to save a private contract draft.');
      const { data, error } = await requireDraftClient().rpc('save_contract_workspace_draft', {
        p_id: input.id ?? null,
        p_expected_at: input.updatedAt ?? null,
        p_lead_id: input.leadId,
        p_payload: input.payload,
      });
      if (error || !data) throw draftError(error);
      return mapDraft(data as unknown as DraftRow);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['contractWorkspaceDraft', viewer, saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['contractWorkspaceDrafts', viewer] });
    },
  });
}

export function useDeleteContractWorkspaceDraft() {
  const viewer = useWorkspaceViewer();
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async ({ id, updatedAt }: { id: string; updatedAt: string }) => {
      if (!viewer) throw new Error('Sign in to remove your contract draft.');
      const { error, data } = await requireDraftClient().from('contract_workspace_drafts')
        .delete().eq('id', id).eq('updated_at', updatedAt).select('id').maybeSingle();
      if (error) throw draftError(error);
      if (!data) throw draftError({ code: '40001' });
      return id;
    },
    onSuccess: (id) => {
      queryClient.removeQueries({ queryKey: ['contractWorkspaceDraft', viewer, id], exact: true });
      void queryClient.invalidateQueries({ queryKey: ['contractWorkspaceDrafts', viewer] });
    },
  });
}
