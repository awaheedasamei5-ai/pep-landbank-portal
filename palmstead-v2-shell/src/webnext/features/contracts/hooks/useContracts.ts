import { CASH_PLOT_SIZES, isCatalogSalesPlotType, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog';
import { assertStandaloneCatalogContract } from '../lib/standaloneCatalogContract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { mapContractRow } from '../../../data/mappers';
import { getSupabaseClient } from '../../../data/client';
import { fingerprintApprovedContractLedger } from '../lib/contractLedgerFingerprint';
import { readContractLedgerForReview } from '../lib/readContractLedgerForReview';
import { resolveContractPayment, sameContractPayment, type ContractPaymentResult } from '../lib/contractPaymentBasis';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import { arrayBufferToDataUri, downloadBlob } from '../../../shared/lib/download';
import { contractFilename, prepareStandardContractPdf, type ContractSite } from '../lib/contractPdf';
import type { ContractClauseOverrides } from '../lib/contractClauseOverrides';
import { buildContractFromSections } from '../lib/contractSectionsPdf';
import { resolveContractFields, resolveSections, findUnresolvedTokens } from '../lib/contractFieldResolver';
import { useCanAdministerContracts, useCanFulfilContracts } from './useContractRequests';
import type { Config, ContractSection, Lead } from '../../../types/domain';

export function useContracts() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  return useQuery({
    queryKey: ['contracts'],
    enabled: !!profile,
    queryFn: () => getDataSource(demoMode).contracts.list(),
  });
}

// CONTRACT_OF_SALE_BLUEPRINT.md §8 -- picking a published template is
// optional. Generate() is called plainly with a lead:
export type GenerateContractInput = {
  lead: Lead;
  // Omitted/undefined uses the standard ten-page document.
  // Provided => the new template studio path: resolve -> render ->
  // upload -> snapshot, per §8 steps 1-3.
  template?: {
    templateId: string;
    templateVersionId: string;
    versionNumber: number;
    templateName: string;
    content: ContractSection[];
  };
  contractRequestId?: string | null;
  // docs/plans/17-contract-of-sale-v3-gaps-plan.md Phase 3 -- a walk-in
  // client (typed in directly, never added to the real leads table) has
  // no real lead.id to record. The standard renderer stores its PDF in
  // contract_generations with a null lead/template pointer.
  isWalkIn?: boolean;
  standalonePlotSize?: CashPlotSize;
  // Overrides resolveContractFields' default (lead.amtPaid) -- the real
  // fix for "let us enter the amount already paid before generating",
  // used both for a walk-in's typed-in figure and for re-stating an
  // existing lead's current real amount at generation time.
  amountPaidOverride?: number;
  payment?: Extract<ContractPaymentResult, { kind: 'ready' }>;
  registration?: { paymentMethod?: string; referral?: string; salesExecutive?: string; plotId?: string };
  acresOverride?: number;
  legalOverride?: Pick<Config, 'contractPreamble' | 'contractDefinitions' | 'contractTerms'>;
  contractSite?: ContractSite;
  revisionOfGenerationId?: string | null;
  reviewedDocument?: PreparedContractDocument;
  workspaceIssueDraft?: { id: string; updatedAt: string };
  clauseOverrides?: ContractClauseOverrides;
};


export type PreparedContractDocument = {
  pdf: Blob;
  filename: string;
  fieldValues: Record<string, string>;
  contentSnapshot: ContractSection[];
  inputKey: string;
};

export function contractDocumentInputKey(input: GenerateContractInput): string {
  const { reviewedDocument: _reviewedDocument, ...fields } = input;
  return JSON.stringify(fields);
}

function assertCatalogInput(input: GenerateContractInput) {
  if (input.contractSite !== 'royal-palm' && input.contractSite !== 'nova-royal') {
    throw new Error('Choose the estate for this standalone contract.');
  }
  assertStandaloneCatalogContract({ standalonePlotSize: input.standalonePlotSize, isWalkIn: input.isWalkIn,
    hasCustomTemplate: !!input.template, hasLinkedRequest: !!input.contractRequestId, acres: input.acresOverride,
    quantity: input.lead.noPlots, plan: input.lead.paymentPlan, agreedPrice: input.lead.grandTotal, payment: input.payment });
}

export function usePrepareContractDocument() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const canEditLegalText = useCanAdministerContracts();
  const canFulfil = useCanFulfilContracts();
  const { data: config } = useConfig();

  return async (input: GenerateContractInput): Promise<PreparedContractDocument> => {
    const { lead, template, payment, registration, acresOverride, legalOverride, clauseOverrides, contractSite = 'royal-palm' } = input;
    const amountPaidOverride = payment ? payment.paidPesewas / 100 : input.amountPaidOverride;
    if (isCatalogSalesPlotType(lead.plotType) && (
      !acresOverride || !Number.isFinite(acresOverride) || acresOverride <= 0 || !Number.isSafeInteger(lead.noPlots) || lead.noPlots < 1 ||
      (!!template || (!input.isWalkIn && lead.salesEstateKey !== contractSite))
    )) throw new Error('Check the linked estate and enter the verified survey acreage for this plot size.');
    if (!config) throw new Error('Contract settings are not loaded.');
    if (!canFulfil) throw new Error('Your account cannot prepare contracts.');
    if (!input.isWalkIn && isCatalogSalesPlotType(lead.plotType) && payment && payment.source !== 'approved-ledger') {
      throw new Error('Use verified Finance payments for a contract linked to this plot size.');
    }
    if (input.standalonePlotSize) assertCatalogInput(input);
    if (payment?.source === 'manual-linked' && !canEditLegalText) {
      throw new Error('Only Management can enter a separate contract-only amount for an existing client.');
    }
    if (clauseOverrides && (!canEditLegalText || template)) {
      throw new Error('Clause edits require Management and the standard estate layout.');
    }
    if (legalOverride && (!canEditLegalText || template || contractSite !== 'royal-palm')) {
      throw new Error('These terms cannot be edited with your account or this document layout.');
    }

    const effectiveLead = { ...lead, ...(amountPaidOverride != null ? { amtPaid: amountPaidOverride } : {}) };
    const effectiveConfig = legalOverride ? { ...config, ...legalOverride } : config;
    const fieldValues: Record<string, string> = {
      ...resolveContractFields(effectiveLead, effectiveConfig, amountPaidOverride),
      ...(!input.isWalkIn && isCatalogSalesPlotType(lead.plotType) ? {
        reviewedCommercialTerms: JSON.stringify({
          size: lead.plotType, estate: contractSite, quantity: lead.noPlots,
          unit_price: lead.unitPrice ?? null, discount: lead.discount ?? null, net: lead.netTotal ?? null,
          total: lead.grandTotal ?? null, deposit_target: lead.depositTarget ?? null, term: lead.paymentPlan,
        }),
      } : {}),
      ...(input.standalonePlotSize ? { plotType: CASH_PLOT_SIZES[input.standalonePlotSize].label, unitPrice: "", standalonePlotSize: input.standalonePlotSize } : {}),
      ...(acresOverride != null ? { landAcres: String(acresOverride) } : {}),
      kycDob: lead.kyc?.dob ?? '',
      kycEmail: lead.kyc?.email ?? '',
      kycLocation: lead.kyc?.location ?? '',
      kycContactEmail: lead.kyc?.contactEmail ?? '',
      kycContactRelation: lead.kyc?.contactRelation ?? '',
      kycContactAddress: lead.kyc?.contactAddress ?? '',
      kycLandUsageDetail: lead.kyc?.landUsageDetail ?? '',
      contractSite,
      registrationPaymentMethod: registration?.paymentMethod ?? '',
      registrationReferral: registration?.referral ?? '',
      registrationSalesExecutive: registration?.salesExecutive ?? '',
      ...(contractSite === 'nova-royal' && !template ? { registrationPlotId: registration?.plotId?.trim() ?? '' } : {}),
      ...(clauseOverrides ? { contractClauseOverrides: JSON.stringify(clauseOverrides) } : {}),
      ...(payment ? {
        paymentSource: payment.source,
        paymentState: payment.state,
        paymentVerifiedAt: payment.checkedAt ?? '',
        paymentManualReason: payment.manualReason ?? '',
      } : {}),
    };
    const filename = contractFilename(lead.name, contractSite);
    const inputKey = contractDocumentInputKey(input);
    if (!template) {
      const doc = await prepareStandardContractPdf(effectiveLead, effectiveConfig, acresOverride, contractSite, clauseOverrides, { payment, registration, standalonePlotSize: input.standalonePlotSize });
      return { pdf: doc.output('blob'), filename, fieldValues, contentSnapshot: [], inputKey };
    }
    if (contractSite === 'nova-royal') throw new Error('Choose the standard estate layout for Nova Royale Enclave.');
    const contentSnapshot = resolveSections(template.content, fieldValues);
    const missing = findUnresolvedTokens(contentSnapshot);
    if (missing.length) {
      throw Object.assign(new Error(`Fill in these fields before preparing this layout: ${missing.join(', ')}.`), { missingKeys: missing });
    }
    const styleSettings = await getDataSource(demoMode).contractStyleSettings.get();
    let cover: string | null = null;
    try { cover = config.contractCoverImage || (await loadImageAsDataUri('/contract-cover.jpg')); }
    catch { /* Existing optional cover handling. */ }
    const doc = buildContractFromSections(template.templateName, contentSnapshot, styleSettings, cover);
    return { pdf: doc.output('blob'), filename, fieldValues, contentSnapshot, inputKey };
  };
}

// Preview and issuance use the same document builder. Only issuance writes to
// the Vault or downloads a file. The new record may reference, but never rewrites,
// the original issued generation.
export class ContractIssuanceUnconfirmed extends Error {
  constructor(cause: unknown) {
    super('Issuance was not confirmed. Check the Contract Vault before generating another copy.', { cause });
    this.name = 'ContractIssuanceUnconfirmed';
  }
}

export function useGenerateContract() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const prepare = usePrepareContractDocument();
  const canFulfil = useCanFulfilContracts();
  const canEdit = useCanAdministerContracts();
  const queryClient = useQueryClient();
  const logDownload = useLogDownload();
  return useMutation({
    retry: false,
    mutationFn: async (input: GenerateContractInput) => {
      const { lead, template, contractRequestId, isWalkIn, revisionOfGenerationId } = input;
      if (!profile || !canFulfil) throw new Error('Your account cannot issue contracts.');
      if (input.standalonePlotSize) assertCatalogInput(input);
      if ((input.standalonePlotSize || (!isWalkIn && isCatalogSalesPlotType(lead.plotType))) && !input.reviewedDocument) throw new Error('Preview and confirm this exact contract before issuing.');
      if (!canEdit && (input.legalOverride || input.clauseOverrides || input.payment?.source === 'manual-linked')) {
        throw new Error('The selected contract override requires Management.');
      }
      if (input.reviewedDocument && input.reviewedDocument.inputKey !== contractDocumentInputKey(input)) {
        throw new Error('The document changed after review. Preview it again.');
      }
      const ds = getDataSource(demoMode);
      if (!demoMode && !isWalkIn && isCatalogSalesPlotType(lead.plotType)) {
        const client = getSupabaseClient();
        if (!client) throw new Error('The saved deal could not be verified. Refresh it before issuing.');
        const { data: current, error } = await client.from('leads')
          .select('plot_type,no_plots,sales_estate_key,unit_price,discount,grand_total,net_total,deposit_target,payment_plan')
          .eq('id', lead.id).is('deleted_at', null).maybeSingle();
        if (error || !current || current.plot_type !== lead.plotType || Number(current.no_plots) !== lead.noPlots
          || current.sales_estate_key !== input.contractSite || Number(current.unit_price) !== lead.unitPrice
          || Number(current.discount) !== lead.discount || Number(current.grand_total) !== lead.grandTotal
          || Number(current.net_total) !== lead.netTotal || (current.deposit_target == null ? null : Number(current.deposit_target)) !== (lead.depositTarget ?? null)
          || current.payment_plan !== lead.paymentPlan) {
          throw new Error('The saved plot terms changed. Refresh the deal and preview the contract again.');
        }
      }
      if (revisionOfGenerationId) {
        const source = (await ds.contractGenerations.list()).find((row) => row.id === revisionOfGenerationId);
        if (!source || source.voidedAt || !source.pdfStoragePath || source.leadId !== (isWalkIn ? null : lead.id)) {
          throw new Error('The original contract is no longer available for correction.');
        }
      }

      let paymentApprovalEvidence: Record<string,string> = {};
      if (input.payment?.source === 'approved-ledger') {
        const client = getSupabaseClient();
        if (!client || isWalkIn) throw new Error('The Finance source is no longer available.');
        const snapshot = await readContractLedgerForReview(client, lead.id);
        const purpose = input.payment.state === 'deposit' || input.payment.state === 'installment' ? input.payment.state : 'partial';
        const current = resolveContractPayment({ agreedTotal: input.payment.totalPesewas / 100, leadId: lead.id, basis: { kind: 'ledger', snapshot, purpose } });
        if (!sameContractPayment(input.payment, current)) throw new Error('Payments changed after review. Refresh Finance and preview the contract again.');
        paymentApprovalEvidence = {
          paymentApprovedFingerprint: await fingerprintApprovedContractLedger(snapshot),
          paymentApprovedPesewas: String(input.payment.paidPesewas),
        };
      }
      const workspaceEvidence: Record<string, string> = {};
      if (!demoMode && input.workspaceIssueDraft) {
        const client = getSupabaseClient();
        if (!client) throw new Error('The saved draft could not be verified. Reopen the draft.');
        const { id, updatedAt } = input.workspaceIssueDraft;
        const existing = await client.from('contract_generations').select('id')
          .contains('field_values_snapshot', { issuanceWorkspaceDraftId: id }).maybeSingle();
        if (existing.error) throw new Error('The Contract Vault could not be checked. Try again before issuing.');
        if (existing.data) throw new ContractIssuanceUnconfirmed(new Error('This draft already has an issuance record.'));
        const current = await client.from('contract_workspace_drafts').select('id,updated_at,lead_id')
          .eq('id', id).maybeSingle();
        if (current.error) throw new Error('The saved draft could not be verified. Reopen the draft.');
        if (!current.data) throw new ContractIssuanceUnconfirmed(new Error('This draft is unavailable.'));
        if (Date.parse(current.data.updated_at) !== Date.parse(updatedAt) || current.data.lead_id !== (isWalkIn ? null : lead.id)) {
          throw new Error('The saved draft changed. Reopen and review it before issuing.');
        }
        workspaceEvidence.issuanceWorkspaceDraftId = id;
        workspaceEvidence.issuanceWorkspaceDraftUpdatedAt = updatedAt;
      }
      const { pdf, filename, fieldValues, contentSnapshot } = input.reviewedDocument ?? await prepare(input);
      const storagePath = isWalkIn
        ? `walk-in/${profile.key}/${crypto.randomUUID()}.pdf`
        : `${lead.id}/${template?.templateVersionId ?? 'standard'}-${crypto.randomUUID()}.pdf`;
      const uploadedPath = await ds.contractGenerations.uploadPdf(storagePath, pdf);
      let generationId: string;
      let contract = null;
      try {
        const issuanceFields = {
          ...fieldValues,
          ...paymentApprovalEvidence,
          ...workspaceEvidence,
          ...(revisionOfGenerationId ? { revisionOfGenerationId } : {}),
        };
        if (!demoMode && !isWalkIn) {
          const client = getSupabaseClient();
          if (!client) throw new Error('The Contract Vault could not be verified.');
          const { data, error } = await client.rpc('issue_reviewed_linked_contract', {
            p_lead_id: lead.id, p_agent_key: lead.agent, p_client_name: lead.name,
            p_contract_request_id: contractRequestId ?? null,
            p_template_id: template?.templateId ?? null, p_template_version_id: template?.templateVersionId ?? null,
            p_version_number: template?.versionNumber ?? null,
            p_content_snapshot: contentSnapshot, p_field_values: issuanceFields,
            p_pdf_path: uploadedPath,
          });
          if (error || !data || typeof data.id !== 'string' || !data.id || data.lead_id !== lead.id
            || typeof data.issued_generation_id !== 'string' || !data.issued_generation_id) {
            throw error ?? new Error('Missing linked issuance confirmation.');
          }
          generationId = data.issued_generation_id;
          contract = mapContractRow(data);
        } else {
          const generation = await ds.contractGenerations.create({
            contractRequestId: contractRequestId ?? null,
            leadId: isWalkIn ? null : lead.id,
            clientName: lead.name,
            templateId: template?.templateId ?? null,
            templateVersionId: template?.templateVersionId ?? null,
            versionNumberSnapshot: template?.versionNumber ?? null,
            contentSnapshot,
            fieldValuesSnapshot: issuanceFields,
            pdfStoragePath: uploadedPath,
            generatedBy: profile.key,
            generatedByName: profile.name,
          });
          if (typeof generation.id !== 'string' || !generation.id) throw new Error('Missing issuance confirmation.');
          generationId = generation.id;
          if (!isWalkIn) contract = await ds.contracts.create(lead.id, lead.name, lead.agent, profile.key, profile.name, generation.id);
        }
      } catch (cause) {
        // The Vault insert or issuance log might have committed even if its
        // response failed. A new attempt would generate a second storage path.
        throw new ContractIssuanceUnconfirmed(cause);
      }

      // The database has acknowledged the exact issued PDF. A browser or
      // secondary download-log problem must not turn that into an uncertain
      // issuance or invite another Generate attempt.
      let downloadRequested = false;
      try {
        downloadBlob(pdf, filename);
        downloadRequested = true;
      } catch { /* The saved copy remains available in the Contract Vault. */ }
      if (downloadRequested) {
        try {
          logDownload(filename, 'pdf', arrayBufferToDataUri(await pdf.arrayBuffer(), 'application/pdf'));
        } catch { /* Secondary export logging is not contract issuance. */ }
      }
      return { contract, generationId, downloadRequested };
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      queryClient.invalidateQueries({ queryKey: ['contractGenerations'] });
    },
  });
}
