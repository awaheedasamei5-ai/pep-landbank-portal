"use client";

import { assertNewQuotationReconciles } from "../lib/quotationExportCheck";
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { assertPipelineQuoteExportSafe } from '../lib/pipelineQuoteExportCheck';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import { getDataSource } from '../../../data/source';
import { requireSupabase } from '@/lib/supabase.client';
import type { buildQuotationPdf, QuotationClientInfo } from '../lib/quotationPdf';
import { APP_ORIGIN } from '../../../shared/lib/appOrigin';
import { computeLeadQuotationTotals, pricingFor } from '../lib/quotationLogic';
import type { Config, Lead, PlotType, Profile } from '../../../types/domain';
import type { QuotationTotals } from '../lib/quotationLogic';
import { savePreparedQuotationOriginal, prepareQuotationArchiveDraft, type QuotationArchiveDraft, privateQuotationArchiveEnabled } from '../lib/privateQuotationArchive';

// docs/plans/42-urgent-bug-fixes-oct31.md -- real user ask: a quotation
// request currently sends nothing to the prospect. Mirrors the exact
// established share-link + SMS pattern useSendContractToClient.ts already
// uses for contracts (upload the real PDF, mint a real
// quotation_share_links token via the get-quotation edge function, text a
// real download link) -- but this is an *addition* on top of the existing
// local "Download PDF" behaviour, never a replacement for it: any failure
// in the upload/link/SMS chain is swallowed so the staff member always
// still gets their local PDF.
// {token} substitution against a DB-editable sms_templates.body_template
// (Outgoing SMS app, docs/plans/47) -- a fallback is used if the row is
// ever missing so a deleted/misconfigured template never breaks the real
// quotation SMS.
function renderTemplate(template: string | null | undefined, fallback: string, vars: Record<string, string>): string {
  const base = template && template.trim() ? template : fallback;
  return base.replace(/\{(\w+)\}/g, (_match, key) => (key in vars ? vars[key] : `{${key}}`));
}

async function quotationThankYouTemplate(): Promise<string | null> {
  try {
    const { data } = await requireSupabase().from('sms_templates').select('body_template').eq('kind', 'quotation_thank_you').maybeSingle();
    return (data?.body_template as string | undefined) ?? null;
  } catch {
    return null;
  }
}

async function tryShareQuotationWithClient(
  doc: ReturnType<typeof buildQuotationPdf>,
  filename: string,
  client: QuotationClientInfo,
  plotType: string,
  paymentPlan: string,
  leadId: string | null,
  createdBy: string | null,
) {
  if (!client.contact) return;
  try {
    const ds = getDataSource();
    const pdfBlob = doc.output('blob') as Blob;
    const storagePath = `${leadId ?? 'walk-in'}/${filename}-${Date.now()}.pdf`;
    const uploadedPath = await ds.quotationPdfs.uploadPdf(storagePath, pdfBlob);
    const token = await ds.quotationShareLinks.create({
      leadId,
      storagePath: uploadedPath,
      clientName: client.name,
      clientContact: client.contact,
      plotType,
      paymentPlan,
      createdBy,
    });
    const link = `${APP_ORIGIN}/quotation/${token}`;
    const firstName = client.name.split(' ')[0] || client.name;
    const template = await quotationThankYouTemplate();
    const message = renderTemplate(
      template,
      `Hi {firstName}, thank you for requesting a quotation from Trulander JSF for a {plotType} on the {paymentPlan} plan. A staff member will reach out shortly to explain the payment schedule. Download your quotation here: {link}`,
      { firstName, plotType, paymentPlan, link },
    );
    await ds.sms.send(client.contact, message, 'quotation_ready', createdBy);
  } catch {
    // Intentionally non-fatal -- see function comment. The staff member's
    // own local PDF download must never be blocked by this.
  }
}

// Pure client-side render, matching the calculator's own "nothing saved,
// nothing sent" design -- no RPC, no receipt-number-style persisted
// identifier, unlike the payment receipt PDF. The share-link/SMS step
// above is the one real exception, and only runs when the client actually
// has a contact number on file.
export function useDownloadQuotationPdf() {
  const profile = useSessionStore((s) => s.profile);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ totals, noPlots, plotType, plan, client, config, isReviewedQuoteCurrent }: {
      totals: QuotationTotals; noPlots: number; plotType: PlotType; plan: string;
      client: QuotationClientInfo; config: Config; isReviewedQuoteCurrent: () => boolean;
    }) => {
      assertNewQuotationReconciles(totals);
      // Real user ask: a Template Settings logo upload that "would
      // replace the current logo" -- config.quoteLogoImage is already a
      // full data URI once uploaded (see useUploadQuoteLogo), so it needs
      // no async load; only the real bundled default does.
      const [{ buildStandardQuotationPricingPdf }, { quotationFilename }, logo] = await Promise.all([
        import('../lib/standardQuotationPricingPdf'),
        import('../lib/quotationPdf'),
        config.quoteLogoImage || loadImageAsDataUri('/trulander-logo.png').catch(() => null),
      ]);
      if (!isReviewedQuoteCurrent()) {
        throw new Error('Quotation details changed while the PDF was preparing. Review the updated quotation and download again. No text was sent.');
      }
      // noPlots is a full-plot-equivalent count -- buildQuotationPdf needs
      // qty of the SELECTED type instead (see its own comment).
      const qtyOfType = (noPlots || 1) / pricingFor(config, plotType).eq;
      const doc = buildStandardQuotationPricingPdf(totals, qtyOfType, client, config, logo, profile?.name ?? '', profile?.signatureData ?? null, { plotType });
      const filename = quotationFilename(client.name);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
      await tryShareQuotationWithClient(doc, filename, client, plotType, plan, null, profile?.key ?? null);
    },
  });
}

// Per-lead quotation, for the "Download quotation" row action on My
// Pipeline/Master Pipeline/Company Leads (Master Spec: a lead's real
// negotiated numbers -- unitPrice/discount/netTotal/grandTotal/
// depositTarget overrides, when set -- must win over today's standard
// pricing, exactly what computeLeadQuotationTotals() already does for the
// Contract of Sale PDF). Reuses buildQuotationPdf verbatim rather than a
// second PDF template.
async function renderLeadQuotation(lead: Lead, config: Config, profile: Profile | null, options?: { compress: boolean }) {
  const totals = computeLeadQuotationTotals(config, lead);
  assertPipelineQuoteExportSafe(lead, totals);
  const client: QuotationClientInfo = { name: lead.name, contact: lead.contact };
  const [{ buildQuotationPdf, quotationFilename }, logo] = await Promise.all([
    import('../lib/quotationPdf'),
    config.quoteLogoImage || loadImageAsDataUri('/trulander-logo.png').catch(() => null),
  ]);
  const qtyOfType = (lead.noPlots || 1) / pricingFor(config, lead.plotType).eq;
  return {
    doc: buildQuotationPdf(totals, qtyOfType, client, config, logo, profile?.name ?? '', profile?.signatureData ?? null, options),
    filename: quotationFilename(lead.name),
  };
}

export function useDownloadLeadQuotationPdf() {
  const profile = useSessionStore((s) => s.profile);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ lead, config }: { lead: Lead; config: Config }) => {
      const { doc, filename } = await renderLeadQuotation(lead, config, profile);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
    },
    onError: (error) => { toast.error(friendlyError(error, 'Could not download the quotation.')); },
  });
}

/** Prospective save-original workflow. No already-mounted Download action
 * uses this hook. Keep and retry the returned exact draft on unknown outcomes;
 * don't render a replacement or display an archive success without confirmation. */
export function usePrivateLeadQuotationArchive() {
  const profile = useSessionStore((state) => state.profile);
  const demoMode = useSessionStore((state) => state.demoMode);
  function requireArchiveProfile() {
    if (!privateQuotationArchiveEnabled || demoMode || !profile?.active || profile.role !== 'manager') {
      throw new Error('A private quotation archive requires an active Management account.');
    }
    return profile;
  }
  // Keep the confidential Blob only in the open preview, not in a shared
  // React Query mutation cache after closing the client's workspace.
  async function prepare({ lead, config }: { lead: Lead; config: Config }) {
    const manager = requireArchiveProfile();
    const db = requireSupabase();
    const { data } = await db.auth.getUser();
    const actor = data.user;
    if (!actor) throw new Error('Sign in before preparing this original.');
    const checked = await db.from('profiles').select('id,agent_key,role,active').eq('id', actor.id).maybeSingle();
    if (checked.error || checked.data?.id !== actor.id || checked.data?.agent_key !== manager.key
      || checked.data?.role !== 'manager' || checked.data?.active !== true) {
      throw new Error('This account cannot prepare an original for the selected client.');
    }
    const current = await db.from('leads').select('id,agent_key,version')
      .eq('id', lead.id).is('deleted_at', null).maybeSingle();
    if (current.error || !current.data || current.data.id !== lead.id
      || current.data.agent_key !== lead.agent || current.data.version == null
      || Number(current.data.version) !== lead.version) {
      throw new Error('The client record changed or is unavailable. Refresh the record before making a preview.');
    }
    const { doc } = await renderLeadQuotation(lead, config, manager, { compress: true });
    return prepareQuotationArchiveDraft({
      leadId: lead.id, actorId: actor.id, expectedOwner: lead.agent, savedLeadVersion: lead.version, generated: doc.output('blob'),
    });
  }
  async function saveOriginal(draft: QuotationArchiveDraft) {
    requireArchiveProfile();
    return savePreparedQuotationOriginal(requireSupabase(), draft);
  }
  return { prepare, saveOriginal };
}
