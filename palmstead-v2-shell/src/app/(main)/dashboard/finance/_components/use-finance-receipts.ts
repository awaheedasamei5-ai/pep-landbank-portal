"use client";

import { isCatalogSalesPlotType } from "@/webnext/shared/lib/plotSizeCatalog";
import type { EstateKey } from "@/webnext/shared/lib/estates";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { readReceiptApprovalHistory, receiptBalanceSnapshot } from "@/webnext/features/payments/lib/receiptApprovalSnapshot";
import { buildReceiptPdf } from "@/webnext/features/payments/lib/receiptPdf";
import { useLogDownload } from "@/webnext/shared/hooks/useLogDownload";
import { APP_ORIGIN } from "@/webnext/shared/lib/appOrigin";
import type { Config, Lead, Payment as WebnextPayment } from "@/webnext/types/domain";

import type { Payment } from "./use-finance-payments";

// Real receipt generation for Finance > Payments (the gap flagged after
// the fact: V1's real Log Payment offers "Download receipt PDF / Send via
// WhatsApp / Send via Email" immediately after every approval -- see
// index.html's offerSendReceipt()/buildReceiptPDF()). The branded PDF
// itself and the real share-link infrastructure (ensure_receipt_number
// RPC, the 'payment-receipts' Storage bucket, receipt_share_links table,
// the get-receipt edge function) were all already built and live from the
// web-next phase -- this just wires this shell's own real Supabase client
// and auth store into that existing infrastructure, since web-next's own
// DataSource/useSessionStore abstractions don't exist here.
const RECEIPT_CONFIG_COLUMNS =
  "quote_company_name,quote_site_name,company_phone,company_email,company_tin,quote_footer_address,receipt_thanks_text,receipt_logo_image";

async function fetchReceiptConfig(): Promise<Config> {
  const sb = requireSupabase();
  const { data, error } = await sb.from("app_config").select(RECEIPT_CONFIG_COLUMNS).limit(1).single();
  if (error) throw error;
  const row = data as {
    quote_company_name: string | null;
    quote_site_name: string | null;
    company_phone: string | null;
    company_email: string | null;
    company_tin: string | null;
    quote_footer_address: string | null;
    receipt_thanks_text: string | null;
    receipt_logo_image: string | null;
  };
  return {
    quoteCompanyName: row.quote_company_name ?? "",
    quoteSiteName: row.quote_site_name ?? "",
    companyPhone: row.company_phone ?? "",
    companyEmail: row.company_email ?? "",
    companyTin: row.company_tin ?? "",
    quoteFooterAddress: row.quote_footer_address ?? "",
    receiptThanksText: row.receipt_thanks_text ?? "",
    receiptLogoImage: row.receipt_logo_image,
  } as unknown as Config;
}

export function useReceiptConfig() {
  return useQuery({ queryKey: ["receipt-config"], queryFn: fetchReceiptConfig });
}

export const receiptSmsLabels = new Map([
  ["queued", "Queued"],
  ["sending", "Sending"],
  ["failed", "Failed"],
  ["needs_review", "Needs review"],
  ["accepted", "Provider accepted"],
  ["blocked", "Blocked"],
  ["cancelled", "Cancelled"],
]);

export function useReceiptSmsStatus(paymentId: string | null, managerKey: string | null) {
  return useQuery({
    queryKey: ["finance-receipt-sms-status", managerKey, paymentId],
    queryFn: managerKey && paymentId
      ? async () => {
          const { data, error } = await requireSupabase()
            .from("finance_receipt_sms_outbox")
            .select("status")
            .eq("payment_id", paymentId)
            .maybeSingle<{ status: string }>();
          if (error) throw error;
          return data?.status ?? null;
        }
      : skipToken,
    retry: false,
    refetchInterval: ({ state }) =>
      state.data === "queued" || state.data === "sending" ? 10_000 : false,
  });
}

export function useVoidedReceiptSmsStatus(managerKey: string | null, paymentIds: string[]) {
  const ids = [...new Set(paymentIds)].sort();
  return useQuery({
    queryKey: ["finance-voided-receipt-sms-status", managerKey, ids],
    queryFn: managerKey && ids.length
      ? async ({ signal }) => {
          const statuses = new Map<string, string>();
          // Limit each request's URL length even when the full ledger is voided.
          for (let offset = 0; offset < ids.length; offset += 100) {
            const { data, error } = await requireSupabase()
              .from("finance_receipt_sms_outbox")
              .select("payment_id,status")
              .in("payment_id", ids.slice(offset, offset + 100))
              .in("status", ["accepted", "blocked", "cancelled", "failed", "needs_review", "sending"])
              .abortSignal(signal);
            if (error) throw error;
            for (const row of data ?? []) statuses.set(row.payment_id, row.status);
          }
          return statuses;
        }
      : skipToken,
    retry: false,
    refetchInterval: ({ state }) => {
      // A void can commit while a worker already owns the attempt.
      return state.data && [...state.data.values()].includes("sending") ? 10_000 : false;
    },
  });
}

// Always re-fetched fresh (not reused from a stale selectedLead/list row)
// so the receipt's "paid to date" / "balance remaining" reflects the
// lead's real amt_paid right after approve_payment() updated it.
export function useReceiptLeadInfo(leadId: string | null) {
  return useQuery({
    queryKey: ["receipt-lead-info", leadId],
    enabled: !!leadId,
    queryFn: async (): Promise<ReceiptLeadInfo> => {
      const sb = requireSupabase();
      const { data, error } = await sb
        .from("leads")
        .select("name,contact,plot_type,no_plots,sales_estate_key,grand_total,amt_paid,client_no")
        .eq("id", leadId as string)
        .single();
      if (error) throw error;
      const row = data as {
        name: string;
        contact: string | null;
        plot_type: string | null;
        no_plots: number | null;
        sales_estate_key: EstateKey | null;
        grand_total: number | null;
        amt_paid: number | null;
        client_no: string | null;
      };
      return {
        id: leadId as string,
        name: row.name,
        contact: row.contact,
        plotType: row.plot_type,
        noPlots: row.no_plots == null ? null : Number(row.no_plots),
        salesEstateKey: row.sales_estate_key,
        grandTotal: Number(row.grand_total ?? 0),
        amtPaid: Number(row.amt_paid ?? 0),
        clientNo: row.client_no,
      };
    },
  });
}

function toWebnextPayment(p: Payment): WebnextPayment {
  return {
    id: p.id,
    leadId: p.leadId,
    agentKey: p.agentKey,
    amount: p.amount,
    date: p.paymentDate,
    clientName: p.leadName,
    paymentMethod: p.paymentMethod as WebnextPayment["paymentMethod"],
    referenceNumber: p.referenceNumber,
    status: p.status as WebnextPayment["status"],
    approvalSnapshotIsLegacy: p.approvalSnapshotIsLegacy,
    paidAfterApproval: p.paidAfterApproval,
    balanceAfterApproval: p.balanceAfterApproval,
    contractTotalAtApproval: p.contractTotalAtApproval,
  } as unknown as WebnextPayment;
}

function toWebnextLead(input: {
  id: string;
  name: string;
  contact: string | null;
  plotType: string | null;
  noPlots?: number | null;
  salesEstateKey?: EstateKey | null;
  grandTotal: number;
  amtPaid: number;
  clientNo: string | null;
}): Lead {
  return {
    id: input.id,
    name: input.name,
    contact: input.contact ?? "",
    plotType: input.plotType ?? "Full Plot",
    noPlots: isCatalogSalesPlotType(input.plotType) ? input.noPlots : 1,
    salesEstateKey: input.salesEstateKey,
    grandTotal: input.grandTotal,
    amtPaid: input.amtPaid,
    clientNo: input.clientNo,
  } as unknown as Lead;
}

async function ensureReceiptNumber(paymentId: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("ensure_receipt_number", { p_payment_id: paymentId, p_channel: "download" });
  if (error) throw error;
  return data as string;
}

export interface ReceiptLeadInfo {
  id: string;
  name: string;
  contact: string | null;
  plotType: string | null;
  noPlots?: number | null;
  salesEstateKey?: EstateKey | null;
  grandTotal: number;
  amtPaid: number;
  clientNo: string | null;
}

export function useDownloadReceipt(
  config: Config | undefined,
  issuerSignature: string | null | undefined,
  issuerName: string | null | undefined,
) {
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ payment, lead }: { payment: Payment; lead: ReceiptLeadInfo | null }) => {
      if (!config) throw new Error("Receipt config not loaded yet");
      const receiptNumber = await ensureReceiptNumber(payment.id);
      const paymentHistory = await readReceiptApprovalHistory(requireSupabase(), payment, receiptNumber);
      const doc = buildReceiptPdf({
        clientName: payment.clientName ?? payment.leadName,
        payment: toWebnextPayment(payment),
        lead: lead ? toWebnextLead(lead) : null,
        receiptNumber,
        config,
        ...receiptBalanceSnapshot(payment),
        issuerSignature: issuerSignature ?? null,
        issuerName: issuerName ?? null,
        paymentHistory,
      });
      const filename = `Receipt_${receiptNumber}.pdf`;
      doc.save(filename);
      logDownload(filename, "pdf", doc.output("datauristring"));
      return receiptNumber;
    },
  });
}

export function useIssueReceiptLink(
  config: Config | undefined,
  issuerSignature: string | null | undefined,
  issuerName: string | null | undefined,
  createdBy: string | undefined,
) {
  return useMutation({
    mutationFn: async ({ payment, lead }: { payment: Payment; lead: ReceiptLeadInfo | null }) => {
      if (!config) throw new Error("Receipt config not loaded yet");
      const sb = requireSupabase();
      const receiptNumber = await ensureReceiptNumber(payment.id);
      const paymentHistory = await readReceiptApprovalHistory(requireSupabase(), payment, receiptNumber);
      const doc = buildReceiptPdf({
        clientName: payment.clientName ?? payment.leadName,
        payment: toWebnextPayment(payment),
        lead: lead ? toWebnextLead(lead) : null,
        receiptNumber,
        config,
        ...receiptBalanceSnapshot(payment),
        issuerSignature: issuerSignature ?? null,
        issuerName: issuerName ?? null,
        paymentHistory,
      });
      const blob = doc.output("blob");
      const path = `${payment.id}/receipt-${Date.now()}.pdf`;
      const { error: uploadError } = await sb.storage
        .from("payment-receipts")
        .upload(path, blob, { contentType: "application/pdf", upsert: false });
      if (uploadError) throw uploadError;
      const { data, error } = await sb
        .from("receipt_share_links")
        .insert({ payment_id: payment.id, storage_path: path, created_by: createdBy ?? null })
        .select("token")
        .single();
      if (error) throw error;
      return `${APP_ORIGIN}/receipt/${(data as { token: string }).token}`;
    },
  });
}



/**
 * Downloads an editorial copy of a recorded approved receipt. Never assigns
 * receipt numbers, stores PDFs, creates public links or sends a message.
 */
export function useDownloadEditorialReceipt(config: Config | undefined) {
  return useMutation({
    mutationFn: async (requested: Payment) => {
      if (!config || requested.status !== "approved" || !requested.receiptNumber?.trim() || !requested.leadId) {
        throw new Error("Receipt A needs an approved payment with a saved receipt number.");
      }
      const sb = requireSupabase();
      const { data: row, error: paymentError } = await sb.from("payments")
        .select("id,lead_id,status,receipt_number,client_name,amount,payment_date,payment_method,reference_number,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy")
        .eq("id", requested.id).eq("lead_id", requested.leadId).eq("status", "approved").maybeSingle();
      if (paymentError || !row || row.receipt_number !== requested.receiptNumber || !Number.isFinite(Number(row.amount)) || row.amount == null) {
        throw new Error("The approved receipt could not be verified. Refresh Payments and try again.");
      }
      const { data: leadRow, error: leadError } = await sb.from("leads")
        .select("id,name,client_no,plot_type,no_plots,payment_plan,sales_estate_key")
        .eq("id", row.lead_id).maybeSingle();
      if (leadError || !leadRow || leadRow.id !== row.lead_id) throw new Error("The linked client could not be verified.");

      const approval = {
        id: row.id,
        leadId: row.lead_id,
        approvalSnapshotIsLegacy: row.approval_snapshot_is_legacy,
        paidAfterApproval: row.paid_after_approval == null ? null : Number(row.paid_after_approval),
        balanceAfterApproval: row.balance_after_approval == null ? null : Number(row.balance_after_approval),
        contractTotalAtApproval: row.contract_total_at_approval == null ? null : Number(row.contract_total_at_approval),
      };
      const history = await readReceiptApprovalHistory(sb, approval, row.receipt_number);
      async function asset(path: string): Promise<string> {
        const res = await fetch(path, { credentials: "same-origin" });
        if (!res.ok) throw new Error("Receipt A design assets did not load. Please try again.");
        const bytes = new Uint8Array(await res.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary);
      }
      const [{ buildEditorialFinanceReceipt }, regular, bold, fallbackLogo, dims] = await Promise.all([
        import("@/webnext/features/payments/lib/receiptEditorial"),
        asset("/fonts/DejaVuSans-Dossier.ttf"),
        asset("/fonts/DejaVuSans-Receipt-Bold.ttf"),
        config.receiptLogoImage ? Promise.resolve(null) : asset("/trulander-wordmark.png"),
        sb.from("app_config")
          .select("tech_full_plot_length_ft,tech_full_plot_width_ft,tech_half_plot_length_ft,tech_half_plot_width_ft")
          .limit(1).maybeSingle(),
      ]);
      const doc = buildEditorialFinanceReceipt({
        config: {
          ...config,
          receiptLogoImage: config.receiptLogoImage || (fallbackLogo && `data:image/png;base64,${fallbackLogo}`),
        },
        standardDimensions: dims.error || !dims.data ? undefined : {
          fullLength: dims.data.tech_full_plot_length_ft,
          fullWidth: dims.data.tech_full_plot_width_ft,
          halfLength: dims.data.tech_half_plot_length_ft,
          halfWidth: dims.data.tech_half_plot_width_ft,
        },
        receiptNumber: row.receipt_number,
        clientName: row.client_name || leadRow.name,
        payment: {
          id: row.id, leadId: row.lead_id, agentKey: "", status: "approved", amount: Number(row.amount),
          date: row.payment_date, paymentMethod: row.payment_method as WebnextPayment["paymentMethod"],
          referenceNumber: row.reference_number ?? undefined,
        } as WebnextPayment,
        lead: {
          id: leadRow.id, clientNo: leadRow.client_no, plotType: leadRow.plot_type,
          noPlots: leadRow.no_plots == null ? null : Number(leadRow.no_plots), paymentPlan: leadRow.payment_plan,
          salesEstateKey: leadRow.sales_estate_key,
        } as unknown as Lead,
        ...receiptBalanceSnapshot(approval),
        paymentHistory: history,
      }, { regular, bold });
      const { data: finalRow, error: finalError } = await sb.from("payments")
        .select("id,receipt_number,status").eq("id", row.id).eq("lead_id", row.lead_id).eq("status", "approved").maybeSingle();
      if (finalError || !finalRow || finalRow.receipt_number !== row.receipt_number) {
        throw new Error("The receipt changed during download. Refresh Payments and try again.");
      }
      doc.save(`Receipt_A_${row.receipt_number.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`);
    },
  });
}
