import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { getSupabaseClient } from '../../../data/client';
import { hasActiveContractForLead } from '../lib/readContractVaultList';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { contractFilename, prepareStandardContractPdf, type ContractSite } from '../lib/contractPdf';
import { findActiveContractForLead, listContractVaultRecords } from '../lib/contractVaultRecords';
import { resolvePipelineContractRequest } from '../lib/contractRequestIssuance';
import { resolveContractFields } from '../lib/contractFieldResolver';
import { APP_ORIGIN } from '../../../shared/lib/appOrigin';
import { friendlyErrorObj } from '../../../shared/lib/friendlyError';
import type { Lead } from '../../../types/domain';

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.6/Phase F
// -- the real, new end-to-end action the brief asked for by name: "the
// contract should come to the client's dedicated page... and an SMS
// should be sent to the client with a link to download their contract of
// sale." Reuses the exact same v1-parity PDF build useGenerateContract()
// already uses for a lead with no custom template (the common case for a
// Company Leads client) -- this hook only adds what didn't exist before:
// uploading that PDF (instead of only downloading it locally), a real
// public contract_share_links token, and the SMS, through the already-
// live Arkesel sms.send().
export function useSendContractToClient() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const { data: config } = useConfig();
  const queryClient = useQueryClient();

  return useMutation({
    retry: false,
    mutationFn: async ({ lead, contractSite, contractRequestId }: { lead: Lead; contractSite: ContractSite; contractRequestId: string | null }) => {
      if (contractSite !== 'royal-palm' && contractSite !== 'nova-royal') throw new Error('Choose the contract estate before sending.');
      if (!config) throw new Error('Config not loaded yet');
      if (!profile) throw new Error('Not signed in');
      if (!demoMode && (!Number.isInteger(lead.version) || (lead.version ?? 0) < 1)) throw new Error('Refresh the saved Pipeline client before issuing.');

      const ds = getDataSource(demoMode);
      const requests = await ds.contractRequests.list(profile.key, profile.role, true);
      const current = resolvePipelineContractRequest(requests, lead.id, contractSite);
      if (current.issue) throw new Error(current.issue);
      if ((current.request?.id ?? null) !== contractRequestId) {
        throw new Error('The contract request changed. Review it before sending.');
      }
      let exists: boolean;
      if (demoMode) {
        const [contracts, generations] = await Promise.all([ds.contracts.list(), ds.contractGenerations.list()]);
        exists = !!findActiveContractForLead(listContractVaultRecords(generations, contracts), lead.id);
      } else {
        const client = getSupabaseClient();
        if (!client) throw new Error('The client’s Contract Vault could not be verified.');
        exists = await hasActiveContractForLead(client, lead.id);
      }
      if (exists) throw new Error('This client already has an issued contract. Check the Contract Vault.');

      const doc = await prepareStandardContractPdf(lead, config, undefined, contractSite);
      const pdfBlob = doc.output('blob') as Blob;
      if (!demoMode) {
        // Rendering can take time. Check the exact client again before the
        // first write; the database RPC below serializes current Pipeline sends.
        const client = getSupabaseClient();
        if (!client || await hasActiveContractForLead(client, lead.id)) {
          throw new Error('This client already has an issued contract or the Vault is unavailable. Check the Contract Vault.');
        }
      }

      const storagePath = `${lead.id}/${contractFilename(lead.name, contractSite).replace(/\.pdf$/i, '')}-${crypto.randomUUID()}.pdf`;
      const uploadedPath = await ds.contractGenerations.uploadPdf(storagePath, pdfBlob);
      let generationId: string;
      let contractId: string;
      if (demoMode) {
        const generation = await ds.contractGenerations.create({
          contractRequestId, leadId: lead.id, clientName: lead.name,
          templateId: null, templateVersionId: null, versionNumberSnapshot: null,
          contentSnapshot: [], fieldValuesSnapshot: { ...resolveContractFields(lead, config), contractSite },
          pdfStoragePath: uploadedPath, generatedBy: profile.key, generatedByName: profile.name,
        });
        const contract = await ds.contracts.create(lead.id, lead.name, lead.agent, profile.key, profile.name, generation.id);
        if (contractRequestId) await ds.contractRequests.markGenerated(contractRequestId, generation.id);
        generationId = generation.id;
        contractId = contract.id;
      } else {
        const client = getSupabaseClient();
        if (!client) throw new Error('The Contract Vault could not be verified. Check it before trying again.');
        try {
          const { data, error } = await client.rpc('issue_pipeline_contract_checked', {
            p_lead_id: lead.id, p_expected_version: lead.version,
            p_request_id: contractRequestId, p_estate: contractSite,
            p_pdf_path: uploadedPath,
            p_field_values: { ...resolveContractFields(lead, config), contractSite },
          });
          if (error || typeof data?.generation_id !== 'string' || typeof data?.contract_id !== 'string') throw error ?? new Error('Missing issuance confirmation.');
          generationId = data.generation_id;
          contractId = data.contract_id;
        } catch (cause) {
          throw Object.assign(friendlyErrorObj('Contract issuance was not confirmed. Refresh Pipeline and check the Contract Vault before trying again.'), { cause });
        }
      }
      let token: string;
      try {
        token = await ds.contractShareLinks.ensureForGeneration(generationId);
      } catch (cause) {
        throw Object.assign(friendlyErrorObj('The contract was saved. Open the Contract Vault and choose Get download link to try again.'), { cause });
      }
      const link = `${APP_ORIGIN}/contract/${token}`;

      // The link may take time to create after the issuance transaction.
      // Compare the exact current contact and owner, rather than sending the
      // already-issued PDF to a potentially obsolete number. Never substitute
      // a changed number automatically: staff must verify the intended recipient.
      let deliveryHeld = false;
      if (!demoMode) {
        try {
          const client = getSupabaseClient();
          if (!client) throw new Error('No current connection');
          const { data: current, error } = await client.from('leads')
            .select('id,agent_key,name,contact')
            .eq('id', lead.id).is('deleted_at', null).maybeSingle();
          deliveryHeld = !!error || !current || current.id !== lead.id
            || current.agent_key !== lead.agent || current.name !== lead.name
            || typeof current.contact !== 'string' || !current.contact.trim()
            || current.contact !== lead.contact;
        } catch {
          deliveryHeld = true;
        }
      }
      const smsOk = !deliveryHeld && await ds.sms.send(
        lead.contact,
        `Hi ${lead.name.split(' ')[0] || lead.name}, your Contract of Sale is ready. Download it here: ${link}`,
        'contract_ready',
        profile.key,
      ).catch(() => false);

      // docs/plans/30-master-system-audit-and-unification-plan.md Phase 10 --
      // every other money-adjacent action (allocation requests, payments)
      // echoes to Management; this one only ever notified the client. Same
      // real pattern as useAllocationRequests.ts: manager-role profile
      // phones plus app_config.company_phone (Management's real number,
      // since production has no manager-role profile with a phone),
      // deduped, alongside an in-app notification.
      const managers = await ds.staff.list().catch(() => []);
      const toManagers = managers.filter((m) => m.role === 'manager');
      const notice = smsOk
        ? `${profile.name} issued ${lead.name}'s Contract of Sale. The SMS provider accepted the client message.`
        : deliveryHeld
          ? `${profile.name} issued ${lead.name}'s Contract of Sale. Client SMS held because the current contact could not be verified.`
          : `${profile.name} issued ${lead.name}'s Contract of Sale. Client SMS could not be confirmed.`;
      if (toManagers.length > 0) {
        ds.notifications
          .notify(profile.key, profile.name, toManagers.map((m) => m.key), notice, 'contract_sent', 'contract', contractId)
          .catch(() => {});
      }
      if (smsOk) {
        const managerPhones = new Set(toManagers.map((m) => m.phone).filter((p): p is string => !!p));
        if (config.companyPhone) managerPhones.add(config.companyPhone);
        for (const phone of managerPhones) {
          ds.sms.send(phone, notice, 'contract_sent', profile.key).catch(() => {});
        }
      }

      return { token, link, smsOk, deliveryHeld, generationId };
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      queryClient.invalidateQueries({ queryKey: ['contractRequests'] });
      queryClient.invalidateQueries({ queryKey: ['contractGenerations'] });
    },
  });
}

