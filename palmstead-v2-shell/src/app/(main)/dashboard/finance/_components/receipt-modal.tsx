"use client";

import { useState } from "react";
import { Check, Copy, Download, Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuthStore } from "@/stores/auth/auth-store";

import type { Payment } from "./use-finance-payments";
import { useDownloadEditorialReceipt, useDownloadReceipt, useIssueReceiptLink, useReceiptConfig, useReceiptLeadInfo, useReceiptSmsStatus } from "./use-finance-receipts";

// Real post-approval receipt flow (matches V1's real offerSendReceipt(),
// index.html:18800) -- shown right after a payment is approved (either
// directly by Management, or via the approval queue). Download builds the
// same branded PDF V1 always built; the share link reuses the real
// receipt_share_links/get-receipt infrastructure already live from the
// web-next phase, so a client (or a staff member on the client's behalf)
// can open it from any device without needing to sign in.
function waNumberFromPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("233")) return digits;
  if (digits.startsWith("0") && digits.length === 10) return `233${digits.slice(1)}`;
  return digits;
}

function money(n: number): string {
  return `GHS ${n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const receiptSmsLabels = new Map([
  ["queued", "Queued"],
  ["sending", "Sending"],
  ["failed", "Failed"],
  ["needs_review", "Needs review"],
  ["accepted", "Provider accepted"],
  ["blocked", "Blocked"],
  ["cancelled", "Cancelled"],
]);

export function ReceiptModal({ payment, open, onOpenChange, onCloseAutoFocus }: { payment: Payment | null; open: boolean; onOpenChange: (open: boolean) => void; onCloseAutoFocus?: (event: Event) => void }) {
  const profile = useAuthStore((s) => s.profile);
  const managerKey = profile?.active && profile.role === "manager" ? profile.key : null;
  const receiptSms = useReceiptSmsStatus(open && payment?.status === "approved" ? payment.id : null, managerKey);
  const { data: config } = useReceiptConfig();
  const { data: lead } = useReceiptLeadInfo(payment?.leadId ?? null);
  const download = useDownloadReceipt(config, profile?.signatureData, profile?.name);
  const editorial = useDownloadEditorialReceipt(config);
  const issueLink = useIssueReceiptLink(config, profile?.signatureData, profile?.name, profile?.key);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!payment) return null;

  let smsLabel = "Unavailable";
  if (receiptSms.isPending) {
    smsLabel = "Checking status…";
  } else if (receiptSms.isSuccess) {
    smsLabel = receiptSms.data == null ? "No SMS recorded" : (receiptSmsLabels.get(receiptSms.data) ?? "Unavailable");
  }
  const smsVariant = smsLabel === "Failed" || smsLabel === "Needs review" ? "destructive" : "outline";

  const waMessage = `Hi ${payment.leadName}, thank you for your payment of ${money(payment.amount)} towards your plot at Royal Palm Enclave.${shareUrl ? ` Your receipt: ${shareUrl}` : " It's saved to your Palmstead payment history."}`;
  const waHref = lead?.contact ? `https://wa.me/${waNumberFromPhone(lead.contact)}?text=${encodeURIComponent(waMessage)}` : null;

  function handleGetLink() {
    issueLink.mutate({ payment: payment as Payment, lead: lead ?? null }, { onSuccess: setShareUrl });
  }

  async function handleCopy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Payment receipt</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {payment.leadName} · {money(payment.amount)}
          <br />
          This approved payment is already in the client’s history. Download or share its receipt below.
        </p>
        {managerKey && payment.status === "approved" && (
          <div className="space-y-1 rounded-md border px-3 py-2 text-sm" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Receipt SMS</span>
              <Badge variant={smsVariant}>{smsLabel}</Badge>
            </div>
            {smsLabel === "Provider accepted" && (
              <p className="text-xs text-muted-foreground">Delivery to the client’s phone is unconfirmed.</p>
            )}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Button
            onClick={() => download.mutate({ payment: payment as Payment, lead: lead ?? null })}
            disabled={download.isPending || !config}
          >
            {download.isPending ? <Loader2 className="animate-spin" /> : <Download data-icon="inline-start" />}
            Download receipt PDF
          </Button>
          {download.isError && <p role="alert" className="text-destructive text-sm">
            The receipt could not be downloaded. Please try again.
          </p>}

          {payment.status === "approved" && payment.receiptNumber && (
            <Button variant="outline" onClick={() => editorial.mutate(payment)}
              disabled={editorial.isPending || !config}>
              {editorial.isPending ? <Loader2 className="animate-spin" /> : <Download data-icon="inline-start" />}
              Download Receipt A copy
            </Button>
          )}
          {issueLink.isError && <p role="alert" className="text-destructive text-sm">
            The receipt link could not be created. Please try again.
          </p>}
          {editorial.error && <p role="alert" className="text-destructive text-sm">
            {editorial.error instanceof Error ? editorial.error.message : "Receipt A could not be downloaded."}
          </p>}

          {!shareUrl ? (
            <Button variant="outline" onClick={handleGetLink} disabled={issueLink.isPending || !config}>
              {issueLink.isPending ? <Loader2 className="animate-spin" /> : null}
              Get a shareable link
            </Button>
          ) : (
            <div className="flex items-center gap-2 rounded-md border border-input px-3 py-2 text-xs">
              <span className="flex-1 truncate text-muted-foreground">{shareUrl}</span>
              <Button variant="ghost" size="icon-xs" onClick={handleCopy}>
                {copied ? <Check className="text-emerald-600" /> : <Copy />}
              </Button>
            </div>
          )}

          {waHref && (
            <Button variant="outline" asChild>
              <a href={waHref} target="_blank" rel="noreferrer">
                Send via WhatsApp
              </a>
            </Button>
          )}
        </div>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Not now
        </Button>
      </DialogContent>
    </Dialog>
  );
}

