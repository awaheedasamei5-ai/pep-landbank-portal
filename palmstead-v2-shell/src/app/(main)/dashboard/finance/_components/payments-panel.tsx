"use client";

import { useGhanaAttendanceDay } from "@/webnext/features/attendance/hooks/useGhanaAttendanceDay";
import { accraDay } from "@/webnext/features/attendance/lib/siteVisitAttendanceLeave";
import { usePaymentCorrectionLinks } from "@/webnext/features/payments/hooks/usePaymentCorrectionLinks";
import { describePaymentStatus } from "@/webnext/features/payments/lib/paymentStatus";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";

import { AlertTriangle, Check, Loader2, Plus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { SubmitButton } from "@/components/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/stores/auth/auth-store";
import { requireSupabase } from "@/lib/supabase.client";

import { useQueryClient } from "@tanstack/react-query";
import { invalidatePostedPaymentViews } from "@/webnext/features/payments/lib/invalidatePaymentViews";

import { checkPaymentApproval } from "./payment-approval-recovery";
import { PAYMENT_LEDGER_PAGE_SIZE, paymentLedgerRange } from "./payment-ledger-page";
import { uniquePendingApprovalRows } from "./pending-approval-pagination";
import { canSubmitReceiptEvidence, checkReceiptText, classifyReceipt, type ReceiptCheck } from "./receipt-check";
import { validatePaymentProofContent } from "./receipt-file";
import { readReceiptText } from "./receipt-reader";
import { ReceiptModal } from "./receipt-modal";
import { receiptSmsLabels, useVoidedReceiptSmsStatus } from "./use-finance-receipts";
import {
  downloadClientPaymentProof,
  findSavedPaymentAttempt,
  readSavedPaymentProofRecovery,
  type LeadOption,
  PaymentProofAttachmentError,
  PAYMENT_METHODS,
  type Payment,
  useAllocationCorrectionOptions,
  useApprovePayment,
  useAttachClientPaymentProof,
  useDeclinePayment,
  useEditClientPayment,
  useFlagPaymentCorrection,
  useHasPaymentsManage,
  useHasPaymentsLog,
  useCurrentPaymentUserId,
  useLeadSearch,
  useLogPayment,
  financePaymentLedgerKey,
  UnconfirmedPaymentSaveError,
  usePayments,
  usePendingApprovalQueue,
  useResubmitPayment,
  useReviewClientPaymentProof,
  useVoidClientPayment,
} from "./use-finance-payments";

const STATUS_VARIANT: Record<Payment["status"], "outline" | "default" | "destructive" | "secondary"> = {
  pending: "outline",
  approved: "default",
  declined: "destructive",
  needs_correction: "secondary",
  voided: "secondary",
};


function money(n: number): string {
  return `GHS ${n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function PaymentCorrectionDialog({ payment, mode, onClose }: {
  payment: Payment; mode: "edit" | "void"; onClose: () => void;
}) {
  const [amount, setAmount] = useState(String(payment.amount));
  const [paymentDate, setPaymentDate] = useState(payment.paymentDate);
  const [method, setMethod] = useState(payment.paymentMethod ?? "Cash");
  const [reference, setReference] = useState(payment.referenceNumber ?? "");
  const [note, setNote] = useState(payment.note ?? "");
  const [reason, setReason] = useState("");
  const [allocationCorrection, setAllocationCorrection] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const submitting = useRef(false);
  const queryClient = useQueryClient();
  const edit = useEditClientPayment();
  const voidPayment = useVoidClientPayment();
  const pending = edit.isPending || voidPayment.isPending;
  const submit = async () => {
    if (stale || submitting.current || pending) return;
    submitting.current = true;
    setError("");
    try {
      if (mode === "edit") {
        await edit.mutateAsync({ payment, amount: Number(amount), paymentDate,
          method, reference, note, reason });
      } else {
        await voidPayment.mutateAsync({ payment, reason, allocationCorrection });
      }
      onClose();
    } catch (failure) {
      const issue = failure as { code?: string; message?: string } | null;
      if (issue?.code === "40001" && issue.message === "Payment changed. Close this correction and reopen the current entry.") {
        setStale(true);
        setError(issue.message);
        void queryClient.invalidateQueries({ queryKey: ["finance-payments"] });
      } else {
        setError(failure instanceof Error ? failure.message : "The correction could not be saved.");
      }
    } finally {
      submitting.current = false;
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending && !submitting.current) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "edit" ? "Edit unapproved payment" : "Void payment entry"}</DialogTitle>
          <DialogDescription>
            {mode === "edit"
              ? "The new details return to the pending approval queue. The change is recorded in the audit history."
              : "This removes the entry from collected totals but keeps the original record and reason. An approved payment may require allocation review first."}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-3 min-w-0 border-0 p-0" disabled={pending || stale}>
          <p className="text-sm font-medium">{payment.leadName} · {money(payment.amount)} · {payment.paymentDate}</p>
          {mode === "edit" && <>
            <div><Label htmlFor="edit-payment-date">Date payment was made</Label>
              <Input id="edit-payment-date" type="date" value={paymentDate}
                max={new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" })}
                onChange={(event) => setPaymentDate(event.target.value)} /></div>
            <div><Label htmlFor="edit-payment-amount">Amount (GHS)</Label>
              <Input id="edit-payment-amount" type="number" min="0.01" step="0.01"
                value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
            <div><Label htmlFor="edit-payment-method">Method</Label>
              <select id="edit-payment-method" value={method} onChange={(event) => setMethod(event.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm">
                {PAYMENT_METHODS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select></div>
            <div><Label htmlFor="edit-payment-reference">Reference</Label>
              <Input id="edit-payment-reference" value={reference}
                onChange={(event) => setReference(event.target.value)} maxLength={200} /></div>
            <div><Label htmlFor="edit-payment-note">Note</Label>
              <Textarea id="edit-payment-note" value={note}
                onChange={(event) => setNote(event.target.value)} maxLength={2000} /></div>
          </>}
          <div><Label htmlFor="payment-correction-reason">Reason for {mode === "edit" ? "change" : "voiding"}</Label>
            <Textarea id="payment-correction-reason" value={reason}
              onChange={(event) => setReason(event.target.value)} minLength={8} maxLength={500}
              placeholder="Explain the mistake for the audit trail" /></div>
          {mode === "void" && payment.status === "approved" && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={allocationCorrection} disabled={pending}
                onChange={(event) => setAllocationCorrection(event.target.checked)} />
              <span>Cancel the unassigned pending allocation for a payment correction. A linked replacement can raise a fresh request if it restores eligibility.</span>
            </label>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => { if (!submitting.current) onClose(); }} disabled={pending}>Cancel</Button>
          <Button variant={mode === "void" ? "destructive" : "default"}
            disabled={pending || stale || reason.trim().length < 8 ||
              (mode === "edit" && (!paymentDate || !amount || Number(amount) <= 0))}
            onClick={() => void submit()}>
            {pending ? "Saving…" : mode === "edit" ? "Save correction" : "Void entry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LogPaymentDialog({
  canLog,
  canManage,
  callerRole,
  onRecoverSavedPayment,
  onCheckLatestPayments,
  recoveryBlocked,
  recoveryRequestId,
  onLogStarted,
  onLogResolved,
}: {
  canLog: boolean;
  canManage: boolean;
  callerRole: "agent" | "manager" | undefined;
  onRecoverSavedPayment: (payment: Payment) => void;
  onCheckLatestPayments: () => void;
  recoveryBlocked: boolean;
  recoveryRequestId: string | null;
  onLogStarted: (requestId: string) => boolean;
  onLogResolved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dialogContainer, setDialogContainer] = useState<HTMLDivElement | null>(null);
  const [selectedLead, setSelectedLead] = useState<LeadOption | null>(null);
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => accraDay(new Date()));
  const [paymentDateChosen, setPaymentDateChosen] = useState(false);
  const [dateReviewRequired, setDateReviewRequired] = useState(false);
  const ghanaDay = useGhanaAttendanceDay();
  const [method, setMethod] = useState<string>("Cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofText, setProofText] = useState<string | null>(null);
  const [scanError, setScanError] = useState("");
  const [payerName, setPayerName] = useState("");
  const [manualReviewReason, setManualReviewReason] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [recordedId, setRecordedId] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const proofInput = useRef<HTMLInputElement>(null);
  const paymentRequestId = useRef<string | null>(null);
  const restoreSearchFocus = useRef(false);
  const loggingInFlight = useRef(false);
  const scanRequest = useRef(0);
  const [checkingSaved, setCheckingSaved] = useState(false);
  const checkingSavedRef = useRef(false);
  const [logIssue, setLogIssue] = useState<{ paymentId?: string; requestId?: string } | null>(null);

  const { data: leads, isFetching: searching, isError: searchFailed, refetch: retrySearch } = useLeadSearch(
    search,
    canLog && open && !selectedLead,
    canManage ? undefined : useAuthStore.getState().profile?.key,
  );
  const logPayment = useLogPayment(callerRole);
  const submittedPayment = useRef<Parameters<typeof logPayment.mutateAsync>[0] | null>(null);
  const openRef = useRef(false);

  const beginCleanDialog = useCallback(() => {
    if (openRef.current) return;
    setPaymentDate(accraDay(new Date()));
    setPaymentDateChosen(false);
    setDateReviewRequired(false);
    openRef.current = true;
    setOpen(true);
  }, []);
  const proofCheck = useMemo(() => proofText === null ? null : checkReceiptText(proofText, {
    clientPayment: true,
    amount: Number(amount), merchant: selectedLead?.name ?? "", reference, payerName,
  }), [proofText, amount, selectedLead?.name, reference, payerName]);
  const proofDecision = classifyReceipt(proofCheck);
  const manualReviewReady = manualReviewReason.trim().length >= 20;
  const canSubmitEvidence = canSubmitReceiptEvidence(
    proofCheck, proofDecision, canManage, manualReviewReason.trim().length,
  );

  useEffect(() => {
    setError("");
  }, [selectedLead, amount, paymentDate, proofFile, payerName, manualReviewReason, reference]);

  useEffect(() => {
    if (!open) return;
    if (selectedLead) amountInput.current?.focus({ preventScroll: true });
    else if (restoreSearchFocus.current) {
      restoreSearchFocus.current = false;
      searchInput.current?.focus({ preventScroll: true });
    }
  }, [open, selectedLead]);

  // The missed-payment staff digest SMS links straight to
  // /dashboard/finance?tab=payments&action=log-payment so a staff member can
  // act on "has this already been paid?" in one tap instead of hunting for
  // the button themselves.
  const actionParam = useSearchParams().get("action");
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (actionParam !== "log-payment") openedFromLink.current = false;
    else if (!recoveryBlocked && !openedFromLink.current) {
      openedFromLink.current = true;
      beginCleanDialog();
    }
  }, [actionParam, recoveryBlocked, beginCleanDialog]);

  function reset(clearRequest = true) {
    if (clearRequest) paymentRequestId.current = null;
    scanRequest.current += 1;
    setScanning(false);
    setSearch("");
    setSelectedLead(null);
    setAmount("");
    setPaymentDate(accraDay(new Date()));
    setPaymentDateChosen(false);
    setDateReviewRequired(false);
    submittedPayment.current = null;
    openRef.current = false;
    setMethod("Cash");
    setReference("");
    setNote("");
    setLogIssue(null);
    setProofFile(null);
    if (proofInput.current) proofInput.current.value = "";
    setProofText(null);
    setScanError("");
    setPayerName("");
    setManualReviewReason("");
    setError("");
    setRecordedId(null);
  }

  async function selectProof(file: File | null) {
    const request = ++scanRequest.current;
    setProofFile(file);
    setProofText(null);
    setScanError("");
    setManualReviewReason("");
    setError("");
    if (!file) { setScanning(false); return; }
    // Validation now reads the file asynchronously. Treat validation and
    // OCR as one request so an earlier file cannot clear a newer selection.
    setScanning(true);
    try {
      await validatePaymentProofContent(file);
    } catch (invalidProof) {
      if (request !== scanRequest.current) return;
      setScanning(false);
      setProofFile(null);
      if (proofInput.current) proofInput.current.value = "";
      setScanError(invalidProof instanceof Error ? invalidProof.message : "Choose a valid payment proof.");
      return;
    }
    if (request !== scanRequest.current) return;
    try {
      const text = await readReceiptText(file);
      if (request === scanRequest.current) setProofText(text);
    } catch (scanError) {
      if (request === scanRequest.current) setScanError(scanError instanceof Error ? scanError.message : "Unknown reading error");
    } finally {
      if (request === scanRequest.current) setScanning(false);
    }
  }

  async function submit(retrying = false) {
    if (scanning || loggingInFlight.current || (logIssue && !retrying)) return;
    let input: Parameters<typeof logPayment.mutateAsync>[0];
    if (retrying) {
      const previous = submittedPayment.current;
      if (!previous || previous.requestId !== logIssue?.requestId) {
        setError("The original submission is unavailable. Check the latest payments before starting again.");
        return;
      }
      // Never re-date or reconstruct an uncertain transaction. Reuse its
      // exact original request, including the proof, if its response was lost.
      input = previous;
    } else {
      if (!selectedLead) { setError("Select the client whose payment is being logged."); return; }
      if (!proofFile) { setError("Attach the client's bank or mobile-money receipt."); return; }
      const parsed = Number(amount);
      if (!Number.isFinite(parsed) || parsed <= 0 || !/^\d+(?:\.\d{1,2})?$/.test(amount.trim())) {
        setError("Enter a positive amount in Ghana cedis, with at most two decimal places."); return;
      }
      const today = accraDay(new Date());
      if (!paymentDate || paymentDate > today) {
        setError("Enter the actual payment date. It cannot be in the future."); return;
      }
      if (!paymentDateChosen && paymentDate !== today) {
        setDateReviewRequired(true);
        setError("Confirm the actual date on the payment proof before logging.");
        return;
      }
      if (!canSubmitEvidence) {
        setError(proofCheck?.negativeStatus
          ? "This receipt says the transaction did not complete. Ask for a completed-payment receipt before logging it."
          : proofDecision === "unrelated"
          ? "This file does not show a matching completed payment and amount. Upload the correct receipt. Management can document an exception after checking the original."
          : "Explain the unreadable or unmatched details so Management can review this payment, or upload a clearer receipt.");
        return;
      }
      const requestId = paymentRequestId.current ?? recoveryRequestId ?? crypto.randomUUID();
      if (!onLogStarted(requestId)) return;
      paymentRequestId.current = requestId;
      input = {
        lead: selectedLead, requestId, amount: parsed, paymentDate, paymentMethod: method,
        note: [note.trim(), payerName.trim() ? `Declared payer: ${payerName.trim()}` : "",
          `Receipt screening: ${proofDecision}`,
          manualReviewReady ? `Receipt review note: ${manualReviewReason.trim()}` : ""].filter(Boolean).join("\n"),
        referenceNumber: reference, proofFile,
      };
      submittedPayment.current = input;
    }
    const requestId = input.requestId;
    setError("");
    loggingInFlight.current = true;
    try {
      const saved = await logPayment.mutateAsync(input);
      if (saved.existing) {
        let payment: Payment;
        try { payment = await readSavedPaymentProofRecovery(saved.id); }
        catch { throw new UnconfirmedPaymentSaveError(requestId); }
        onLogResolved();
        reset();
        setOpen(false);
        onRecoverSavedPayment(payment);
        return;
      }
      onLogResolved();
      reset();
      setOpen(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the payment.");
      if (saveError instanceof PaymentProofAttachmentError) {
        setRecordedId(saveError.paymentId);
        setLogIssue({ paymentId: saveError.paymentId });
      } else if (saveError instanceof UnconfirmedPaymentSaveError) {
        setLogIssue({ requestId: saveError.requestId });
      } else {
        onLogResolved();
      }
    } finally {
      loggingInFlight.current = false;
    }
  }

  async function openSavedPayment(id: string) {
    if (checkingSavedRef.current) return;
    checkingSavedRef.current = true;
    setCheckingSaved(true);
    setError("");
    try {
      const payment = await readSavedPaymentProofRecovery(id);
      onLogResolved();
      reset();
      setOpen(false);
      onRecoverSavedPayment(payment);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check the saved payment. Do not log it again.");
    } finally {
      checkingSavedRef.current = false;
      setCheckingSaved(false);
    }
  }

  if (!canLog) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && (loggingInFlight.current || checkingSavedRef.current)) return;
        if (!next && logIssue && !logIssue.paymentId) onCheckLatestPayments();
        if (next) beginCleanDialog();
        else {
          setOpen(false);
          reset(!logIssue?.requestId);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" disabled={recoveryBlocked}>
          <Plus data-icon="inline-start" />
          Log payment
        </Button>
      </DialogTrigger>
      <DialogContent ref={setDialogContainer} className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log a payment</DialogTitle>
        </DialogHeader>
        <fieldset disabled={logPayment.isPending || !!logIssue} className="flex min-w-0 flex-col gap-4 border-0 p-0">
          <div className="flex flex-col gap-1.5">
            {selectedLead ? <Label>Client / lead</Label> : <Label htmlFor="payment-client-search">Client / lead</Label>}
            {selectedLead ? (
              <div className="flex items-center justify-between rounded-md border border-input px-3 py-2 text-sm">
                <div>
                  <div className="font-medium">{selectedLead.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {selectedLead.clientNo ?? `Lead · ${selectedLead.id.slice(-8)}`} · {selectedLead.plotType ?? "—"} ·
                    Paid {money(selectedLead.amtPaid)} of {money(selectedLead.grandTotal)}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Change client"
                  disabled={logPayment.isPending}
                  onClick={() => {
                    restoreSearchFocus.current = true;
                    setSearch("");
                    setSelectedLead(null);
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            ) : (
              <>
                <Combobox
                  items={searchFailed ? [] : (leads ?? [])}
                  itemToStringLabel={(l: LeadOption) => l.name}
                  isItemEqualToValue={(a: LeadOption, b: LeadOption) => a.id === b.id}
                  inputValue={search}
                  onInputValueChange={setSearch}
                  onValueChange={(value) => setSelectedLead(value)}
                >
                  <ComboboxInput
                    id="payment-client-search"
                    ref={searchInput}
                    placeholder="Search client by name…"
                    showTrigger={false}
                  />
                  {/* Keep this popup inside the modal's DOM and focus boundary.
                      The shared body-portal popup is visible but inert here. */}
                  {dialogContainer && (
                    <ComboboxPrimitive.Portal container={dialogContainer}>
                      <ComboboxPrimitive.Positioner sideOffset={6} className="isolate z-10">
                        <ComboboxPrimitive.Popup
                          data-slot="combobox-content"
                          className="group/combobox-content w-(--anchor-width) max-w-(--available-width) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10"
                        >
                          <ComboboxEmpty>
                            {searching ? "Searching…" : searchFailed ? "Client search unavailable" : "No leads found"}
                          </ComboboxEmpty>
                          {searchFailed && !searching && (
                            <div className="flex justify-center px-2 pb-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  searchInput.current?.focus({ preventScroll: true });
                                  void retrySearch();
                                }}
                              >
                                Retry client search
                              </Button>
                            </div>
                          )}
                          <ComboboxList>
                            {(item: LeadOption) => (
                              <ComboboxItem key={item.id} value={item} className="min-h-11">
                                <div>
                                  <div>{item.name}</div>
                                  <div className="text-muted-foreground text-xs">
                                    {item.clientNo ?? `Lead · ${item.id.slice(-8)}`} · {item.plotType ?? "—"}
                                  </div>
                                </div>
                              </ComboboxItem>
                            )}
                          </ComboboxList>
                        </ComboboxPrimitive.Popup>
                      </ComboboxPrimitive.Positioner>
                    </ComboboxPrimitive.Portal>
                  )}
                </Combobox>
              </>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-amount">Amount (GHS)</Label>
            <Input
              id="payment-amount"
              ref={amountInput}
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-date">Date payment was made</Label>
            <Input id="payment-date" type="date" value={paymentDate}
              max={ghanaDay}
              onChange={(e) => {
                setPaymentDate(e.target.value);
                setPaymentDateChosen(true);
                setDateReviewRequired(false);
              }} required />
            {!logIssue && (dateReviewRequired || (!paymentDateChosen && paymentDate && paymentDate < ghanaDay)) && (
              <div className="space-y-2 rounded-md border border-amber-600/40 bg-amber-500/10 p-2 text-sm" role="alert">
                <p>The Ghana date has changed. Check the transaction proof; keep this date only if it is the actual payment date.</p>
                <Button type="button" variant="outline" size="sm"
                  onClick={() => {
                    if (!paymentDate || paymentDate > accraDay(new Date())) return;
                    setPaymentDateChosen(true);
                    setDateReviewRequired(false);
                    setError("");
                  }}>Confirm date shown</Button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Payment method</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-reference">Reference number (optional)</Label>
            <Input
              id="payment-reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Transaction / receipt ref"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-note">Note (optional)</Label>
            <Textarea id="payment-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1500} rows={2} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-payer">Payer name, if someone else paid for this client</Label>
            <Input id="payment-payer" value={payerName} onChange={(event) => setPayerName(event.target.value)} maxLength={100}
              placeholder="Name shown on the bank or mobile-money proof" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payment-client-proof">Client's bank or mobile-money receipt</Label>
            <Input id="payment-client-proof" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              ref={proofInput}
              onChange={(event) => void selectProof(event.target.files?.[0] ?? null)} required />
            <p className="text-xs text-muted-foreground">PDF, JPEG or PNG, up to 5 MB. The original stays with this client payment.</p>
          </div>
          {!proofFile && scanError && <p role="alert" className="text-sm text-destructive">{scanError}</p>}
          {scanning && <p role="status" className="text-sm">Reading the client's proof…</p>}
          {proofFile && !scanning && <div className="space-y-2 rounded-md border p-3 text-sm" role="status">
            <p className="font-medium">{proofDecision === "matched" ? "Details found — ready to log for review" :
              proofDecision === "review" ? "Receipt details need Management review" :
                proofDecision === "unrelated" ? "Receipt details conflict" : "Receipt needs manual review"}</p>
            {proofCheck && <>
              {proofCheck.negativeStatus && <p className="text-xs text-destructive">The document says the transaction did not complete or is still in progress. Ask for completed-payment evidence.</p>}
              <p className="text-xs">Completed payment: {proofCheck.paymentSignal.replace("_", " ")} · Amount: {proofCheck.amount.replace("_", " ")} · Client: {proofCheck.merchant.replace("_", " ")} · Declared payer: {proofCheck.payer.replace("_", " ")} · Reference: {reference ? proofCheck.reference.replace("_", " ") : "not entered"}</p>
              {proofCheck.needsAmountReview && <p className="text-xs">Check which figure is the payment amount, excluding any fees.</p>}
              {proofCheck.needsReferenceReview && <p className="text-xs">The entered reference was not found as an exact value.</p>}
              {proofCheck.visibleAmounts.length > 0 && <p className="text-xs">Amounts read: {proofCheck.visibleAmounts.map(money).join(", ")}</p>}
              {proofCheck.text && <details className="text-xs"><summary className="cursor-pointer">View text read from receipt</summary><p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{proofCheck.text}</p></details>}
            </>}
            {scanError && <p className="text-xs text-amber-700">The reader could not extract text: {scanError}</p>}
            {proofDecision === "unrelated" && !proofCheck?.negativeStatus && <p className="text-xs text-destructive">Upload the correct payment receipt. Only Management can record a documented exception.</p>}
            <p className="text-xs text-muted-foreground">This checks document relevance only. Management must confirm the transfer in the bank or mobile-money statement before approving it.</p>
          </div>}
          {proofFile && !scanning && !proofCheck?.negativeStatus && proofDecision !== "matched" && (canManage || proofDecision !== "unrelated") && <div className="space-y-1.5">
            <Label htmlFor="payment-scan-exception">{canManage && proofDecision === "unrelated" ? "Management exception reason" : "Explain what is unclear on the receipt"}</Label>
            <Textarea id="payment-scan-exception" value={manualReviewReason} maxLength={300}
              onChange={(event) => setManualReviewReason(event.target.value)} rows={2}
              placeholder="For example, the payer is a family member or the bank scan is faint. Include at least 20 characters." />
            <p className="text-xs text-muted-foreground">This payment will remain pending for independent Management review.</p>
          </div>}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <AlertTriangle className="size-3.5" />All entries stay pending until Management verifies the client proof and payment.
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </fieldset>
        {logIssue && (
          <div role="alert" className="rounded-md border border-amber-600/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">{logIssue.paymentId ? "Payment saved; proof attachment not confirmed" : "Payment submission not confirmed"}</p>
            <p className="mt-1">{logIssue.paymentId ? "Open the saved entry to check whether the proof arrived. Do not log another payment." : "Retry this same request safely or check the ledger. A retry uses the original request ID and cannot create a second entry."}</p>
            {logIssue.paymentId && <p className="mt-1 break-all text-xs">Entry ID: {logIssue.paymentId}</p>}
          </div>
        )}
        <DialogFooter>
          {logIssue ? (
            <>
              <Button variant="outline" type="button" disabled={checkingSaved} onClick={() => {
                if (!logIssue.paymentId) onCheckLatestPayments();
                reset(!logIssue.requestId);
                setOpen(false);
              }}>{logIssue.paymentId ? "Return to payments" : "Check latest payments"}</Button>
              {logIssue.requestId && <Button type="button" disabled={logPayment.isPending}
                onClick={() => void submit(true)}>
                {logPayment.isPending ? "Checking request…" : "Retry same request"}
              </Button>}
              {logIssue.paymentId && <Button type="button" disabled={checkingSaved}
                onClick={() => void openSavedPayment(logIssue.paymentId!)}>
                {checkingSaved ? "Checking…" : "Open saved payment"}
              </Button>}
            </>
          ) : (
            <SubmitButton onClick={() => void submit()} loading={logPayment.isPending}
              disabled={scanning || !!recordedId || logPayment.isPending}>
              Log pending payment
            </SubmitButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ReviewAction = "decline" | "flag" | "resubmit";
type ReviewContext = {
  kind: ReviewAction;
  payment: Payment;
  trigger: HTMLButtonElement;
  agentKey: string;
  role: "agent" | "manager";
  canManage: boolean;
};
type ReviewAvailability = "ready" | "refreshing" | "unavailable" | "changed";

const REVIEW_COPY = {
  decline: { title: "Decline payment", action: "Decline" },
  flag: { title: "Flag for correction", action: "Flag" },
  resubmit: { title: "Resubmit payment", action: "Resubmit for review" },
} as const;

function PaymentReviewDialog({
  review,
  availability,
  canRetry,
  onRetry,
  onClose,
  onCloseAutoFocus,
}: {
  review: ReviewContext;
  availability: ReviewAvailability;
  canRetry: boolean;
  onRetry: () => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { kind, payment } = review;
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(String(payment.amount));
  const [method, setMethod] = useState(payment.paymentMethod ?? "Cash");
  const [note, setNote] = useState("");
  const decline = useDeclinePayment();
  const flag = useFlagPaymentCorrection();
  const resubmit = useResubmitPayment();
  const pending = decline.isPending || flag.isPending || resubmit.isPending;
  const ready = availability === "ready";
  const focusDraftOnRecovery = useRef<boolean>(false);
  const retry = useRef<HTMLButtonElement>(null);
  const draft = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if ((availability !== "ready" && availability !== "changed") || !focusDraftOnRecovery.current) return;
    focusDraftOnRecovery.current = false;
    if (document.activeElement === document.body || document.activeElement === retry.current) {
      draft.current?.focus({ preventScroll: true });
    }
  }, [availability]);

  async function submit() {
    if (!ready || pending || (kind === "flag" && !reason.trim())) return;
    switch (kind) {
      case "decline":
        await decline.mutateAsync({ paymentId: payment.id, leadId: payment.leadId, reason });
        break;
      case "flag":
        await flag.mutateAsync({ paymentId: payment.id, leadId: payment.leadId, reason: reason.trim() });
        break;
      case "resubmit":
        await resubmit.mutateAsync({ paymentId: payment.id, leadId: payment.leadId, amount: Number(amount), paymentMethod: method, note });
        break;
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{REVIEW_COPY[kind].title}</DialogTitle>
          <DialogDescription className="sr-only">Review this payment before submitting.</DialogDescription>
        </DialogHeader>
        {!ready && (
          <p role="status" className="rounded-md border border-border px-3 py-2 text-sm">
            {availability === "refreshing" && "Refreshing this payment. Your draft is still here."}
            {availability === "unavailable" && "Payments could not be verified. Your draft is still here, but cannot be submitted yet."}
            {availability === "changed" && "This payment or your access changed. Keep this window open to copy your draft before closing."}
          </p>
        )}
        {kind === "resubmit" ? (
          <div className="flex flex-col gap-3">
            <p className="rounded-md bg-muted px-3 py-2 text-muted-foreground text-sm">{payment.correctionReason}</p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finance-review-amount">Amount (GHS)</Label>
              <Input id="finance-review-amount" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finance-review-method">Payment method</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger id="finance-review-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Textarea ref={draft} aria-label="Note (optional)" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </div>
        ) : (
          <Textarea
            ref={draft}
            aria-label={kind === "flag" ? "What needs to change?" : "Reason (optional)"}
            placeholder={kind === "flag" ? "What needs to change?" : "Reason (optional)"}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
          />
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          {(canRetry || availability === "refreshing") && (
            <Button
              ref={retry}
              type="button"
              variant="outline"
              aria-disabled={!canRetry}
              onBlur={(event) => {
                if (event.relatedTarget) focusDraftOnRecovery.current = false;
              }}
              onClick={() => {
                if (!canRetry) return;
                focusDraftOnRecovery.current = document.activeElement === retry.current;
                onRetry();
              }}
            >
              Retry payments
            </Button>
          )}
          <SubmitButton
            variant={kind === "decline" ? "destructive" : "default"}
            loading={pending}
            disabled={!ready || (kind === "flag" && !reason.trim())}
            onClick={() => void submit()}
          >
            {REVIEW_COPY[kind].action}
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function isReviewEligible(review: ReviewContext, current: Payment | undefined, canManage: boolean): boolean {
  if (!current || current.id !== review.payment.id || current.leadId !== review.payment.leadId || current.agentKey !== review.payment.agentKey) return false;
  if (canManage !== review.canManage) return false;
  if (current.amount !== review.payment.amount || current.paymentMethod !== review.payment.paymentMethod || current.correctionReason !== review.payment.correctionReason || current.decidedAt !== review.payment.decidedAt) return false;
  if (review.kind === "resubmit") {
    return current.status === "needs_correction" && (review.role === "manager" || review.agentKey === "elias");
  }
  return current.status === "pending" && review.role === "manager";
}

function ClientProofAction({ path }: { path: string }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  async function openProof() {
    setOpening(true);
    setError("");
    try {
      await downloadClientPaymentProof(path);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The original proof could not be opened. Try again.");
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="flex max-w-48 flex-col items-end gap-1">
      <Button type="button" size="sm" variant="ghost" disabled={opening} onClick={() => void openProof()}>
        {opening ? "Opening proof…" : "Client proof"}
      </Button>
      {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
    </div>
  );
}

function PaymentProofDialog({ payment, onClose, manager, recovery = false }: {
  payment: Payment; onClose: () => void; manager: boolean; recovery?: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [scan, setScan] = useState<ReceiptCheck | null>(null);
  const [busyScan, setBusyScan] = useState(false);
  const [error, setError] = useState("");
  const [openedOriginal, setOpenedOriginal] = useState(false);
  const [bankConfirmed, setBankConfirmed] = useState(false);
  const attaching = useRef(false);
  const reviewing = useRef(false);
  const [checkingBeforeAttach, setCheckingBeforeAttach] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [staleReview, setStaleReview] = useState(false);
  const attach = useAttachClientPaymentProof();
  const review = useReviewClientPaymentProof();
  async function readOriginal() {
    if (!payment.receiptProofPath || staleReview) return;
    setBusyScan(true); setError("");
    try {
      const { data, error: downloadError } = await requireSupabase().storage
        .from("payment-proofs").download(payment.receiptProofPath);
      if (downloadError || !data) throw downloadError ?? new Error("Original proof unavailable.");
      const text = await readReceiptText(data);
      setScan(checkReceiptText(text, {
        clientPayment: true,
        amount: payment.amount, merchant: payment.leadName,
        reference: payment.referenceNumber ?? "",
      }));
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "The original proof could not be read.");
    } finally { setBusyScan(false); }
  }
  async function submitProof() {
    if (!file || staleReview || attaching.current || reviewing.current) return;
    attaching.current = true;
    setCheckingBeforeAttach(true);
    setError("");
    try {
      if (recovery) {
        const current = await readSavedPaymentProofRecovery(payment.id);
        if (current.status !== "pending" || current.receiptProofPath) {
          setError("This payment changed or already has proof. Open it from the ledger to see the current entry.");
          return;
        }
      }
      await attach.mutateAsync({ paymentId: payment.id, file });
      onClose();
    }
    catch (uploadError) { setError(uploadError instanceof Error ? uploadError.message : "Proof upload failed."); }
    finally { attaching.current = false; setCheckingBeforeAttach(false); }
  }
  async function decide(matched: boolean) {
    if (staleReview || attaching.current || reviewing.current || !manager || !openedOriginal ||
      (matched && !bankConfirmed) || note.trim().length < 12) return;
    reviewing.current = true;
    setSavingReview(true);
    setError("");
    try {
      await review.mutateAsync({ payment, matched, note });
      onClose();
    } catch (reviewError) {
      const message = reviewError instanceof Error ? reviewError.message :
        typeof reviewError === "object" && reviewError !== null && "message" in reviewError
          ? String(reviewError.message) : "Review could not be saved.";
      setError(message);
      if (message.includes("Payment or proof changed")) {
        setStaleReview(true);
        setOpenedOriginal(false);
        setBankConfirmed(false);
        setScan(null);
      }
    } finally {
      reviewing.current = false;
      setSavingReview(false);
    }
  }
  const evidenceBusy = checkingBeforeAttach || attach.isPending || savingReview || review.isPending;
  const evidenceLocked = evidenceBusy || staleReview;
  return <Dialog open onOpenChange={(open) => { if (!open && !attaching.current && !reviewing.current) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Client payment evidence</DialogTitle>
        <DialogDescription>{payment.leadName} · {money(payment.amount)} · paid {payment.paymentDate}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        <p>Reference: {payment.referenceNumber || "Not entered"} · Logged for {payment.agentKey}</p>
        {payment.note && <p className="rounded-md bg-muted p-3">Submitted note: {payment.note}</p>}
        <p>Review: {payment.proofReviewStatus.replace("_", " ")}</p>
        {payment.proofReviewNote && <p className="rounded-md bg-muted p-3">Last review: {payment.proofReviewNote}</p>}
        {payment.receiptProofPath ? <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={evidenceLocked} onClick={async () => {
            try {
              await downloadClientPaymentProof(payment.receiptProofPath!);
              setOpenedOriginal(true);
            } catch (openError) {
              setError(openError instanceof Error ? openError.message : "Could not open the original proof.");
            }
          }}>
            Open original proof
          </Button>
          <Button size="sm" variant="outline" disabled={busyScan || evidenceLocked} onClick={() => void readOriginal()}>
            {busyScan ? "Reading…" : "Compare proof"}
          </Button>
        </div> : <p role="alert">No client proof is attached. This payment cannot be approved.</p>}
        {scan && <div className="rounded-md border p-3">
          <p className="font-medium">Automatic document comparison</p>
          <p>Amount text: {scan.amount.replace("_", " ")} · Client name: {scan.merchant.replace("_", " ")} · Reference: {payment.referenceNumber ? scan.reference === "found" ? "exact match" : scan.reference.replace("_", " ") : "not entered"}</p>
          {scan.negativeStatus && <p className="text-destructive">The document indicates the transaction did not complete or is still in progress. Check the original and bank or mobile-money record.</p>}
          {scan.needsAmountReview && <p className="text-amber-700">Multiple amounts or fees appear. Verify the transfer amount, excluding fees.</p>}
          {scan.needsReferenceReview && <p className="text-amber-700">The entered reference was not found as an exact value. Compare it with the original.</p>}
          {scan.paymentSignal === "unreadable" && <p className="text-amber-700">The document text is unreadable. Inspect the original and confirm the transaction independently.</p>}
          {scan.paymentSignal === "not_found" && !scan.negativeStatus && <p className="text-amber-700">No completed-payment wording was detected. Check the original and the bank or mobile-money record.</p>}
          {scan.amount === "not_found" && <p className="text-amber-700">The entered payment amount was not found in the document text.</p>}
          {scan.visibleAmounts.length > 0 && <p className="text-muted-foreground">Amounts detected: {scan.visibleAmounts.map(money).join(", ")}</p>}
          <p className="text-muted-foreground">This compares document text only; it does not confirm settlement. Inspect the original and confirm the transaction independently with the bank or mobile-money account.</p>
        </div>}
        {recovery && payment.receiptProofPath && <p role="status">Proof is already attached. Do not upload it again.</p>}
        {payment.status === "pending" && (!recovery || !payment.receiptProofPath) && <div className="space-y-2">
          <Label htmlFor="payment-replacement-proof">{payment.receiptProofPath ? "Attach a corrected proof" : "Attach client proof"}</Label>
          <Input id="payment-replacement-proof" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            disabled={evidenceLocked}
            onChange={(event) => { if (!attaching.current && !reviewing.current) setFile(event.target.files?.[0] ?? null); }} />
          <Button size="sm" variant="outline" disabled={!file || evidenceLocked} onClick={() => void submitProof()}>
            {attach.isPending ? "Attaching…" : checkingBeforeAttach ? "Checking entry…" : "Attach proof"}
          </Button>
        </div>}
        {manager && payment.status === "pending" && !!payment.receiptProofPath && <div className="space-y-2">
          <p role="status" className="text-sm">{openedOriginal
            ? "Original proof opened for inspection."
            : "Open the original proof before recording a decision."}</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={bankConfirmed} disabled={evidenceLocked}
              onChange={(event) => setBankConfirmed(event.target.checked)} className="mt-1" />
            I independently confirmed the payment, amount and payer against our bank or mobile-money account.
          </label>
          <Label htmlFor="payment-proof-review-note">How was the payment verified?</Label>
          <Textarea id="payment-proof-review-note" value={note} disabled={evidenceLocked} onChange={(event) => setNote(event.target.value)}
            placeholder="Record the bank or mobile-money confirmation, payer and amount checked." rows={3} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={note.trim().length < 12 || !openedOriginal || !bankConfirmed || evidenceLocked}
              onClick={() => void decide(true)}>Confirm matched</Button>
            <Button size="sm" variant="outline" disabled={note.trim().length < 12 || !openedOriginal || evidenceLocked}
              onClick={() => void decide(false)}>Mark mismatch</Button>
          </div>
        </div>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
      <DialogFooter><Button variant="outline" disabled={evidenceBusy} onClick={() => { if (!attaching.current && !reviewing.current) onClose(); }}>Close</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function PaymentsPanel() {
  const profile = useAuthStore((s) => s.profile);
  const permission = useHasPaymentsManage();
  const logPermission = useHasPaymentsLog();
  const currentUser = useCurrentPaymentUserId();
  const { data: canManage, isLoading: loadingPermission } = permission;
  const [ledgerPage, setLedgerPage] = useState(0);
  const focusLedgerAfterPaging = useRef(false);
  const ledger = usePayments(profile, ledgerPage);
  const ledgerRange = paymentLedgerRange(ledgerPage);
  const ledgerTotal = ledger.data?.total ?? 0;
  const payments = ledger.data?.rows;
  const lastLedgerPage = Math.max(0, Math.ceil(ledgerTotal / PAYMENT_LEDGER_PAGE_SIZE) - 1);

  useEffect(() => {
    if (ledger.isSuccess && ledgerPage > lastLedgerPage) setLedgerPage(lastLedgerPage);
  }, [ledger.isSuccess, ledgerPage, lastLedgerPage]);
  const manager = profile?.active && profile.role === "manager";
  const { data: correctionLinks } = usePaymentCorrectionLinks(
    manager ? profile.key : undefined,
    (payments ?? []).map((payment) => payment.id),
  );
  const queue = usePendingApprovalQueue(manager && permission.isSuccess ? profile.key : null, canManage === true);
  const voidedReceiptSms = useVoidedReceiptSmsStatus(
    manager ? profile.key : null,
    manager && ledger.isSuccess
      ? ledger.data.rows.filter((payment) => payment.status === "voided").map((payment) => payment.id)
      : [],
  );
  const approve = useApprovePayment();
  const queryClient = useQueryClient();
  const [receiptPayment, setReceiptPayment] = useState<Payment | null>(null);
  const [correction, setCorrection] = useState<{ payment: Payment; mode: "edit" | "void" } | null>(null);
  const [evidencePayment, setEvidencePayment] = useState<Payment | null>(null);
  const [recoveringPayment, setRecoveringPayment] = useState<Payment | null>(null);
  const [recoveryViewer, setRecoveryViewer] = useState<string | null>(null);
  const activeViewer = profile?.active ? JSON.stringify([profile.key, profile.role]) : null;
  const checkingLatest = activeViewer !== null && recoveryViewer === activeViewer;
  const tabKey = activeViewer ? `palmstead:finance:unconfirmed:${activeViewer}` : null;
  const pendingInMemory = useRef(new Set<string>());
  const [tabRecovery, setTabRecovery] = useState<{ key: string; pending: boolean; requestId: string | null } | null>(null);
  const [ledgerVerification, setLedgerVerification] = useState<{
    key: string; phase: "requested" | "ready" | "failed";
  } | null>(null);
  const [checkingAttempt, setCheckingAttempt] = useState(false);
  const [attemptCheckError, setAttemptCheckError] = useState("");
  const needsTabRecovery = tabKey !== null && tabRecovery?.key === tabKey && tabRecovery.pending;
  const recoveryBlocked = !tabKey || tabRecovery?.key !== tabKey || needsTabRecovery;
  useEffect(() => {
    if (!tabKey) return;
    let pending = pendingInMemory.current.has(tabKey);
    let requestId: string | null = null;
    try {
      const saved = window.sessionStorage.getItem(tabKey);
      if (saved === "pending") pending = true; // Older in-flight entries had no retry identity.
      else if (saved) {
        const attempt = JSON.parse(saved) as { pending?: unknown; requestId?: unknown };
        pending ||= attempt.pending === true;
        if (typeof attempt.requestId === "string" && /^[0-9a-f-]{36}$/i.test(attempt.requestId)) {
          requestId = attempt.requestId;
        }
      }
    } catch { /* In-memory fallback. */ }
    if (pending) pendingInMemory.current.add(tabKey);
    setTabRecovery({ key: tabKey, pending, requestId });
    setLedgerVerification(null);
  }, [tabKey]);

  function startLogAttempt(requestId: string) {
    if (!tabKey || recoveryBlocked || pendingInMemory.current.has(tabKey)) return false;
    if (tabRecovery?.requestId && tabRecovery.requestId !== requestId) return false;
    pendingInMemory.current.add(tabKey);
    try { window.sessionStorage.setItem(tabKey, JSON.stringify({ pending: true, requestId })); } catch { /* In-memory fallback. */ }
    setTabRecovery({ key: tabKey, pending: true, requestId });
    setLedgerVerification(null);
    return true;
  }

  function resolveLogAttempt() {
    if (!tabKey) return;
    pendingInMemory.current.delete(tabKey);
    try { window.sessionStorage.removeItem(tabKey); } catch { /* In-memory fallback. */ }
    setTabRecovery((current) => current?.key === tabKey ? { key: tabKey, pending: false, requestId: null } : current);
  }

  async function acknowledgeLogAttempt() {
    if (!tabKey || !canConfirmPreviousPayment || checkingAttempt) return;
    const requestId = tabRecovery?.requestId ?? null;
    setCheckingAttempt(true);
    setAttemptCheckError("");
    try {
      if (requestId) {
        const savedId = await findSavedPaymentAttempt(requestId);
        if (savedId) {
          const payment = await readSavedPaymentProofRecovery(savedId);
          setRecoveringPayment(payment);
        }
      }
    } catch (error) {
      setAttemptCheckError(error instanceof Error ? error.message : "The payment attempt could not be checked.");
      setCheckingAttempt(false);
      return;
    }
    pendingInMemory.current.delete(tabKey);
    try { window.sessionStorage.removeItem(tabKey); } catch { /* In-memory fallback. */ }
    setTabRecovery({ key: tabKey, pending: false, requestId: null });
    setRecoveryViewer(null);
    setLedgerVerification(null);
    setCheckingAttempt(false);
  }

  const verifyFirstPage = ledger.refetch;
  const activeVerification = ledgerVerification?.key === tabKey ? ledgerVerification : null;
  // Refetch the mounted first page. An older page or cached data cannot unlock logging.
  useEffect(() => {
    if (!activeVerification || activeVerification.phase !== "requested" || ledgerPage !== 0 || ledger.isPaused) return;
    let active = true;
    // A request begun before checking must not satisfy this verification.
    void queryClient.cancelQueries({ queryKey: financePaymentLedgerKey(profile, 0), exact: true })
      .then(() => active ? verifyFirstPage({ cancelRefetch: true }) : null)
      .then((result) => {
      if (active) setLedgerVerification((current) => current === activeVerification
        ? { key: activeVerification.key, phase: result?.isSuccess && !result.isPaused ? "ready" : "failed" }
        : current);
    }, () => {
      if (active) setLedgerVerification((current) => current === activeVerification
        ? { key: activeVerification.key, phase: "failed" } : current);
    });
    return () => { active = false; };
  }, [activeVerification, ledger.isPaused, ledgerPage, profile, queryClient, verifyFirstPage]);

  const canConfirmPreviousPayment = activeVerification?.phase === "ready" && ledgerPage === 0 &&
    ledger.isSuccess && !ledger.isFetching && !ledger.isPaused;
  const [retrying, setRetrying] = useState(false);
  const [queueRestarting, setQueueRestarting] = useState(false);
  const queueHeading = useRef<HTMLDivElement>(null);
  const queueRetryButton = useRef<HTMLButtonElement>(null);
  const queueMoreButton = useRef<HTMLButtonElement>(null);
  const queueRestartInFlight = useRef<boolean>(false);
  const queueFocusOnUpdate = useRef<"retry" | "more" | null>(null);
  const [review, setReview] = useState<ReviewContext | null>(null);
  const latestReview = useRef<ReviewContext | null>(null);
  const receiptTrigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ledger.isFetching || !focusLedgerAfterPaging.current) return;
    focusLedgerAfterPaging.current = false;
    const target = ledger.isError ? retryButton.current : heading.current;
    if (document.activeElement === document.body) target?.focus({ preventScroll: true });
  }, [ledger.isFetching, ledger.isError]);

  function changeLedgerPage(page: number) {
    focusLedgerAfterPaging.current = true;
    setLedgerPage(page);
  }

  const refocusOnRecovery = useRef(false);
  const retryInFlight = useRef<boolean>(false);
  const showUnavailable = retrying || ledger.isError || ledger.isPaused;
  const showLoading = !showUnavailable && (ledger.isPending || (checkingLatest && ledger.isFetching));
  const showRecords = !showUnavailable && !showLoading;

  useEffect(() => {
    if (retrying || !ledger.isSuccess || ledger.isFetching || !refocusOnRecovery.current) return;
    refocusOnRecovery.current = false;
    if (document.activeElement === document.body || document.activeElement === retryButton.current) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [ledger.isFetching, ledger.isSuccess, retrying]);

  function checkLatestPayments() {
    if (!activeViewer) return;
    setRecoveryViewer(activeViewer);
    changeLedgerPage(0);
    if (tabKey && pendingInMemory.current.has(tabKey)) {
      setLedgerVerification({ key: tabKey, phase: "requested" });
      return;
    }
    // Refetch even if page 1 is cached/inactive. Only the existing scoped
    // ledger query can supply rows, and an empty page is not proof of rollback.
    void queryClient.invalidateQueries({ queryKey: financePaymentLedgerKey(profile, 0), exact: true, refetchType: "all" });
  }

  async function retryPayments() {
    if (retryInFlight.current || ledger.isFetching || ledger.isPaused) return;
    refocusOnRecovery.current = document.activeElement === retryButton.current;
    retryInFlight.current = true;
    setRetrying(true);
    try {
      await ledger.refetch({ cancelRefetch: false });
    } finally {
      retryInFlight.current = false;
      setRetrying(false);
    }
  }

  const visible = useMemo(() => {
    if (!payments) return [];
    // The database scopes each row to the lead's current owner or a
    // company-wide finance permission. The captured agent key is history.
    return payments;
  }, [payments]);

  const pendingQueue = useMemo(() => queue.data?.pages.flatMap((page) => page.rows) ?? [], [queue.data]);
  const correctionLeadIds = useMemo(
    () => Array.from(new Set(pendingQueue.map((payment) => payment.leadId).filter(Boolean))).sort(),
    [pendingQueue],
  );
  const allocationOptions = useAllocationCorrectionOptions(manager && canManage ? profile.key : undefined, correctionLeadIds);
  const [replacementFor, setReplacementFor] = useState<Record<string, string>>({});
  const [approvalError, setApprovalError] = useState<{ paymentId: string; message: string } | null>(null);
  const [approvalChecks, setApprovalChecks] = useState<Record<string, { viewer: string; payment: Pick<Payment, "id" | "leadId">; resolved?: boolean }>>({});
  const [approvalNotice, setApprovalNotice] = useState<{ viewer: string; message: string } | null>(null);
  const [checkingApproval, setCheckingApproval] = useState<string | null>(null);
  const approvalCheckInFlight = useRef(false);
  const viewerKey = manager && canManage ? profile.key : null;

  async function verifyApproval(payment: Pick<Payment, "id" | "leadId">) {
    if (!viewerKey || approvalCheckInFlight.current || approvalChecks[payment.id]?.viewer !== viewerKey
      || approvalChecks[payment.id]?.resolved) return;
    approvalCheckInFlight.current = true;
    setCheckingApproval(payment.id);
    setApprovalNotice(null);
    try {
      const current = await checkPaymentApproval(payment, (id, leadId) => requireSupabase()
        .from("payments").select("id,lead_id,status").eq("id", id).eq("lead_id", leadId).maybeSingle());
      if (current === "unknown") {
        setApprovalNotice({ viewer: viewerKey, message: "The payment status still could not be verified. Check again before trying to approve it." });
        return;
      }
      if (current === "approved" || current === "changed") {
        setApprovalChecks((previous) => ({ ...previous, [payment.id]: { viewer: viewerKey, payment, resolved: true } }));
        void invalidatePostedPaymentViews(queryClient);
      } else void ledger.refetch({ cancelRefetch: false });
      // Refresh the visible queue after reading. A stale pending button still
      // stays blocked if the saved row is no longer pending.
      const refreshed = await queue.refetch({ cancelRefetch: false });
      if (current === "pending" && !refreshed.isError) {
        setApprovalChecks((previous) => {
          const next = { ...previous };
          delete next[payment.id];
          return next;
        });
      }
      setApprovalNotice({
        viewer: viewerKey,
        message: current === "approved" ? `Payment ${payment.id} is already approved in the ledger. Open its saved receipt there. No second approval was sent.`
          : current === "changed" ? `Payment ${payment.id} is no longer pending. Review its current status in the ledger.`
          : refreshed.isError ? "The payment is still pending, but the approval queue could not be refreshed. Check again before retrying."
          : "The payment is still pending. Review the current proof before retrying approval.",
      });
    } finally {
      approvalCheckInFlight.current = false;
      setCheckingApproval(null);
    }
  }

  const queueFailed = queue.isError || !uniquePendingApprovalRows(pendingQueue);
  const queueUsable = permission.isSuccess && !permission.isPaused && queue.isSuccess && !queueFailed && !queue.isPaused && !queueRestarting;
  const canActOnQueue = queueUsable && !queue.isFetching && !permission.isFetching;
  const queueWaitingForConnection = permission.isPaused || queue.isPaused;
  const pendingReview = review !== null && review.kind !== "resubmit";
  const canRetryLedger = ledger.isError && !ledger.isFetching && !ledger.isPaused && !retrying;
  const canRestartQueue = permission.isSuccess && !permission.isPaused && queueFailed && !queue.isFetching && !queue.isPaused && !queueRestarting;

  async function restartQueue() {
    if (!canRestartQueue || queueRestartInFlight.current) return;
    queueRestartInFlight.current = true;
    if (document.activeElement === queueRetryButton.current) queueFocusOnUpdate.current = "retry";
    setQueueRestarting(true);
    try {
      await queue.restart();
    } finally {
      queueRestartInFlight.current = false;
      setQueueRestarting(false);
    }
  }

  useEffect(() => {
    const source = queueFocusOnUpdate.current;
    if (!source || queue.isFetching || queueRestarting) return;
    queueFocusOnUpdate.current = null;
    const initiatingButton = source === "retry" ? queueRetryButton.current : queueMoreButton.current;
    if (document.activeElement === initiatingButton || document.activeElement !== document.body) return;
    const target = queueFailed ? queueRetryButton.current ?? queueHeading.current : queueHeading.current;
    target?.focus({ preventScroll: true });
  }, [queue.isFetching, queueRestarting, queueFailed]);
  const profileMatchesReview = profile?.active && review?.agentKey === profile.key && review.role === profile.role;
  const capabilityRevoked = review?.canManage && permission.isSuccess && !permission.isFetching && canManage === false;
  const activeReview = profileMatchesReview && !capabilityRevoked ? review : null;

  useEffect(() => {
    if (!review || activeReview) return;
    // A known scope change is not a transient fetch failure. Never re-open this stored draft.
    setReview((current) => (current === review ? null : current));
  }, [activeReview, review]);

  function openReview(kind: ReviewAction, payment: Payment, trigger: HTMLButtonElement) {
    if (!profile?.active || !permission.isSuccess) return;
    if (kind !== "resubmit" && !canActOnQueue) return;
    const opened = { kind, payment, trigger, role: profile.role, agentKey: profile.key, canManage: !!canManage };
    latestReview.current = opened;
    setReview(opened);
  }

  function closeReview(closed: ReviewContext) {
    setReview((current) => (current === closed ? null : current));
  }

  function reviewAvailability(): ReviewAvailability {
    if (retrying || ledger.isFetching || permission.isFetching || (pendingReview && (queue.isFetching || queueRestarting))) return "refreshing";
    if (!ledger.isSuccess || ledger.isPaused || !permission.isSuccess || permission.isPaused || (pendingReview && !queueUsable)) {
      return "unavailable";
    }
    const current = (pendingReview ? pendingQueue : visible).find((p) => p.id === activeReview?.payment.id);
    return activeReview && isReviewEligible(activeReview, current, !!canManage) ? "ready" : "changed";
  }

  function closeFocus(event: Event, trigger: HTMLButtonElement | null, replacement?: HTMLButtonElement | null) {
    event.preventDefault();
    if (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
    const target = trigger?.isConnected && !trigger.disabled ? trigger : replacement;
    (target ?? retryButton.current ?? heading.current)?.focus({ preventScroll: true });
  }

  function reviewTriggerKey(kind: ReviewAction, id: string) {
    return CSS.escape(`${kind}:${id}`);
  }

  function closeReviewFocus(event: Event, closed: ReviewContext) {
    if (latestReview.current !== closed) {
      event.preventDefault();
      return;
    }
    const eligible = reviewAvailability() === "ready";
    const replacement = eligible
      ? panel.current?.querySelector<HTMLButtonElement>(`[data-finance-review-trigger="${reviewTriggerKey(closed.kind, closed.payment.id)}"]`)
      : null;
    closeFocus(event, eligible ? closed.trigger : null, replacement);
  }

  if (loadingPermission) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Loading payments…</span>
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div ref={panel} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 ref={heading} tabIndex={-1} className="font-medium text-lg">
            Payments ledger
          </h2>
          <p className="text-sm text-muted-foreground">
            {canManage ? "Every payment across all agents." : "Your own leads' payment history."}
          </p>
        </div>
        <LogPaymentDialog key={tabKey} canLog={logPermission.data === true || !!canManage} canManage={!!canManage}
          callerRole={profile?.role} onRecoverSavedPayment={setRecoveringPayment} onCheckLatestPayments={checkLatestPayments}
          recoveryBlocked={recoveryBlocked} recoveryRequestId={tabRecovery?.requestId ?? null}
          onLogStarted={startLogAttempt} onLogResolved={resolveLogAttempt} />
      </div>

      {viewerKey && (approvalNotice?.viewer === viewerKey || Object.values(approvalChecks).some((entry) => entry.viewer === viewerKey && !entry.resolved)) && (
        <Card>
          <CardContent className="flex flex-col gap-2 pt-4">
            {approvalNotice?.viewer === viewerKey && <p role="status" className="text-sm">{approvalNotice.message}</p>}
            {Object.values(approvalChecks).filter((entry) => entry.viewer === viewerKey && !entry.resolved).map(({ payment }) => (
              <div key={payment.id} className="flex flex-wrap items-center gap-2">
                <p className="break-all text-sm">Approval was not confirmed for payment {payment.id}.</p>
                <Button type="button" size="sm" variant="outline" disabled={checkingApproval !== null}
                  onClick={() => void verifyApproval(payment)}>
                  {checkingApproval === payment.id ? "Checking…" : "Check payment status"}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {showRecords && manager && (
        <Card>
          <CardHeader>
            <CardTitle ref={queueHeading} tabIndex={-1} role="heading" aria-level={3} className="text-base">Approval queue</CardTitle>
            <CardDescription>Oldest pending payments first, followed by entries without a recorded time. The queue can change during review.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {!queueUsable && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {queueWaitingForConnection || queueRestarting || (!queueFailed && !permission.isError) ? (
                  <p role="status">{queueWaitingForConnection ? "Waiting for a connection to verify the approval queue…" : "Loading the approval queue…"}</p>
                ) : (
                  <p role="alert">The approval queue could not be verified. No queue actions are available.</p>
                )}
                {(canRestartQueue || queueRestarting) && (
                  <Button
                    ref={queueRetryButton}
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-disabled={!canRestartQueue}
                    onBlur={(event) => {
                      if (event.relatedTarget) queueFocusOnUpdate.current = null;
                    }}
                    onClick={() => void restartQueue()}
                  >
                    Retry approval queue
                  </Button>
                )}
              </div>
            )}
            {queueUsable && pendingQueue.length === 0 && <p role="status">No pending payments were returned.</p>}
            {queueUsable && pendingQueue.length > 0 && <p role="status">{pendingQueue.length} pending payment{pendingQueue.length === 1 ? "" : "s"} shown.</p>}
            {queueUsable && allocationOptions.isError && (
              <p role="alert" className="text-sm text-destructive">Payment correction links could not be checked.</p>
            )}
            {queueUsable && pendingQueue.map((p) => {
              const options = allocationOptions.data?.filter((option) => option.lead_id === p.leadId) ?? [];
              const replacementId = replacementFor[p.id] ?? "";
              const approvalNeedsCheck = !!viewerKey && approvalChecks[p.id]?.viewer === viewerKey;
              const hasMatchedProof = !!p.receiptProofPath && p.proofReviewStatus === "matched";
              let proofStatus = "Proof marked as matched";
              if (!p.receiptProofPath) {
                proofStatus = "Proof missing. Open Inspect proof to attach the original, then verify settlement.";
              } else if (p.proofReviewStatus === "rejected") {
                proofStatus = "Proof review found a mismatch. Open Inspect proof to attach corrected evidence and verify settlement.";
              } else if (!hasMatchedProof) {
                proofStatus = "Awaiting proof verification. Open the original in Inspect proof, confirm settlement and select Confirm matched.";
              }
              return (
                <fieldset
                  key={p.id}
                  aria-labelledby={`pending-name-${p.id} pending-id-${p.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
                >
                  <div className="min-w-0">
                    <div id={`pending-name-${p.id}`} className="font-medium">{p.leadName}</div>
                    <div className="text-muted-foreground text-xs">
                      {money(p.amount)} · {p.paymentMethod ?? "—"} · paid {p.paymentDate} · logged for {p.agentKey}
                    </div>
                    <div id={`pending-proof-${p.id}`} className="text-xs">{proofStatus}</div>
                    {approvalError?.paymentId === p.id && (
                      <p role="alert" className="mt-1 text-sm text-destructive">{approvalError.message}</p>
                    )}
                    <div id={`pending-id-${p.id}`} className="break-all text-muted-foreground text-xs">Payment ID: {p.id}{!p.createdAt && " · Entry time not recorded"}</div>
                    {(options.length > 0 || replacementId) && (
                      <label className="mt-2 grid gap-1 text-xs">
                        Original payment for this correction
                        <select className="rounded-md border bg-background p-1" value={replacementId}
                          disabled={approve.isPending}
                          onChange={(event) => setReplacementFor((current) => ({ ...current, [p.id]: event.target.value }))}>
                          <option value="">No correction link</option>
                          {replacementId && !options.some((option) => option.payment_id === replacementId) && (
                            <option value={replacementId}>Previously selected payment is unavailable</option>
                          )}
                          {options.map((option) => (
                            <option key={option.payment_id} value={option.payment_id}>
                              {option.payment_date} · {money(Number(option.amount))} · {option.payment_id.slice(0, 8)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEvidencePayment(p)}>Inspect proof</Button>
                    <Button
                      size="sm"
                      aria-describedby={`pending-proof-${p.id}`}
                      onClick={async (event) => {
                        if (!canActOnQueue || approve.isPending || approvalNeedsCheck || !hasMatchedProof) return;
                        const trigger = event.currentTarget;
                        setApprovalError(null);
                        setApprovalNotice(null);
                        try {
                          const snapshot = await approve.mutateAsync({
                            payment: p, voidedPaymentId: replacementId || undefined,
                          });
                          receiptTrigger.current = trigger;
                          setReceiptPayment({ ...p, status: "approved", ...snapshot });
                        } catch (failure) {
                          const issue = failure as { code?: string; message?: string } | null;
                          if (issue?.code === "22023"
                            && issue.message === "Management must review the attached original proof and confirm settlement before approval.") {
                            setApprovalError({ paymentId: p.id, message: "Approval blocked until proof is verified. Open Inspect proof. Attach the original if needed, open it and confirm settlement with the bank or mobile-money account. Select Confirm matched before retrying." });
                          } else if (viewerKey) {
                            if (issue?.code === "40001" && issue.message === "Payment changed. Check its current status before approving.") {
                              setApprovalError({ paymentId: p.id, message: "Payment changed since this queue was displayed. Check its current status, then review the refreshed entry before approving." });
                            }
                            setApprovalChecks((previous) => ({ ...previous, [p.id]: { viewer: viewerKey, payment: { id: p.id, leadId: p.leadId } } }));
                          }
                        }
                      }}
                      disabled={approve.isPending || !canActOnQueue || approvalNeedsCheck || !hasMatchedProof
                        || Boolean(replacementId && (allocationOptions.isFetching || allocationOptions.isError
                          || !options.some((option) => option.payment_id === replacementId)))}
                    >
                      {approve.isPending ? <Loader2 className="animate-spin" /> : <Check data-icon="inline-start" />}
                      Approve
                    </Button>
                    <Button size="sm" variant="outline" aria-haspopup="dialog" disabled={!canActOnQueue} data-finance-review-trigger={`flag:${p.id}`} onClick={(event) => openReview("flag", p, event.currentTarget)}>
                      <AlertTriangle data-icon="inline-start" />
                      Needs correction
                    </Button>
                    <Button size="sm" variant="outline" aria-haspopup="dialog" disabled={!canActOnQueue} data-finance-review-trigger={`decline:${p.id}`} onClick={(event) => openReview("decline", p, event.currentTarget)}>
                      <X data-icon="inline-start" />
                      Decline
                    </Button>
                  </div>
                </fieldset>
              );
            })}
            {queueUsable && queue.hasNextPage && (
              <Button
                ref={queueMoreButton}
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={queue.isFetching}
                className="self-start aria-disabled:opacity-50"
                onBlur={(event) => {
                  if (event.relatedTarget) queueFocusOnUpdate.current = null;
                }}
                onClick={() => {
                  if (queue.isFetching) return;
                  if (document.activeElement === queueMoreButton.current) queueFocusOnUpdate.current = "more";
                  void queue.fetchNextPage({ cancelRefetch: false });
                }}
              >
                {queue.isFetchingNextPage ? "Loading more payments…" : "Load more payments"}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {(checkingLatest || needsTabRecovery) && (
        <div role="status" className="space-y-1 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">Check the ledger before logging again</p>
          <p>Entries are ordered by when they were logged, not the payment date. Compare the client, amount, date and reference with the original proof. If you can’t confirm an exact entry, ask Management. Don’t log it again based on a missing or similar entry.</p>
          {needsTabRecovery ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" type="button" disabled={activeVerification?.phase === "requested"}
                onClick={checkLatestPayments}>Check latest payments</Button>
              <Button size="sm" type="button" disabled={!canConfirmPreviousPayment || checkingAttempt}
                onClick={() => void acknowledgeLogAttempt()}>{checkingAttempt ? "Checking exact attempt…" : "Resolve previous attempt"}</Button>
            </div>
          ) : <Button size="sm" variant="ghost" type="button" onClick={() => setRecoveryViewer(null)}>Dismiss reminder</Button>}
          {attemptCheckError && <p role="alert" className="text-destructive">{attemptCheckError}</p>}
        </div>
      )}

      {showUnavailable && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3 text-sm">
          <div>
            {retrying || ledger.isPaused || ledger.isFetching ? (
              <p role="status">
                {ledger.isPaused ? "Waiting for a connection to load payments…" : "Retrying payments…"}
              </p>
            ) : (
              <p role="alert">Payments could not be loaded. No payment records are shown.</p>
            )}
          </div>
          {!ledger.isPaused || retrying ? (
            <Button
              ref={retryButton}
              type="button"
              size="sm"
              variant="outline"
              aria-disabled={retrying || ledger.isPaused || ledger.isFetching}
              className="aria-disabled:opacity-50"
              onBlur={(event) => {
                if (event.relatedTarget) refocusOnRecovery.current = false;
              }}
              onClick={() => void retryPayments()}
            >
              Retry payments
            </Button>
          ) : null}
        </div>
      )}

      {showUnavailable && ledgerPage > 0 && (
        <Button type="button" variant="outline" size="sm" onClick={() => changeLedgerPage(0)}>
          Return to the latest payments
        </Button>
      )}

      {showLoading && (
        <p role="status" className="rounded-lg border border-border px-4 py-3 text-muted-foreground text-sm">
          Loading payments…
        </p>
      )}

      {showRecords && ledgerPage <= lastLedgerPage && (
        <Card>
          <CardContent className="p-0">
            {manager && voidedReceiptSms.isError && (
              <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                Receipt SMS status for voided payments is temporarily unavailable.
              </p>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="h-32 text-center text-muted-foreground">
                      {checkingLatest ? "No entries in this view. This does not confirm the payment failed." : "No payments logged yet."}
                    </TableCell>
                  </TableRow>
                )}
                {visible.map((p) => {
                  const smsStatus = manager && p.status === "voided" ? voidedReceiptSms.data?.get(p.id) : undefined;
                  const smsLabel = smsStatus ? receiptSmsLabels.get(smsStatus) : undefined;
                  return (
                      <TableRow key={p.id}>
                        <TableCell className="font-medium">
                          {p.leadName}
                          {checkingLatest && <div className="mt-1 break-all text-xs text-muted-foreground">
                            {p.referenceNumber ? `Ref: ${p.referenceNumber}` : "No reference recorded"}
                          </div>}
                        </TableCell>
                        <TableCell className="tabular-nums">{money(p.amount)}</TableCell>
                        <TableCell>{p.paymentMethod ?? "—"}</TableCell>
                        <TableCell>
                          <Badge variant={STATUS_VARIANT[p.status]}>{describePaymentStatus(p.status).label}</Badge>
                          {p.status === "declined" && (
                            <div className="mt-1 text-xs text-muted-foreground">{p.correctionReason}</div>
                          )}
                          {p.status === "voided" && p.voidReason && (
                            <div className="mt-1 text-xs text-muted-foreground">{p.voidReason}</div>
                          )}
                          {smsLabel && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              Receipt SMS: {smsLabel}{smsStatus === "accepted" && " (delivery unconfirmed)"}
                            </div>
                          )}
                          {correctionLinks?.get(p.id) && (
                            <div className="mt-1 text-xs text-muted-foreground">{correctionLinks.get(p.id)}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {new Date(p.paymentDate).toLocaleDateString("en-GB", { timeZone: "Africa/Accra" })}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1">
                          {(canManage || (p.loggedBy != null && p.loggedBy === currentUser.data)) && ["pending", "needs_correction"].includes(p.status) && (
                            <Button size="sm" variant="outline" onClick={() => setCorrection({ payment: p, mode: "edit" })}>
                              Edit
                            </Button>
                          )}
                          {p.receiptProofPath && <ClientProofAction key={p.receiptProofPath} path={p.receiptProofPath} />}
                          {p.status === "pending" && !p.receiptProofPath && (canManage || (p.loggedBy != null && p.loggedBy === currentUser.data)) && <Button size="sm" variant="outline"
                            onClick={() => setEvidencePayment(p)}>Attach proof</Button>}
                          {manager && p.status !== "voided" && (
                            <Button size="sm" variant="outline" onClick={() => setCorrection({ payment: p, mode: "void" })}>
                              Void
                            </Button>
                          )}
                          {p.status === "needs_correction" && (profile?.role === "manager" || profile?.key === "elias") && (
                            <Button size="sm" aria-haspopup="dialog" data-finance-review-trigger={`resubmit:${p.id}`} onClick={(event) => openReview("resubmit", p, event.currentTarget)}>
                              Resubmit
                            </Button>
                          )}
                          {p.status === "approved" && (
                            <Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={(event) => {
                              receiptTrigger.current = event.currentTarget;
                              setReceiptPayment(p);
                            }}>
                              Receipt
                            </Button>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {ledgerTotal > 0 && (
              <nav aria-label="Payment ledger pages" className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
                <span role="status" className="text-sm text-muted-foreground">
                  Showing {ledgerRange.from + 1}–{Math.min(ledgerRange.to + 1, ledgerTotal)} of {ledgerTotal} visible payments
                </span>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={ledgerPage === 0 || ledger.isFetching}
                    onClick={() => changeLedgerPage(ledgerPage - 1)}>Previous ledger page</Button>
                  <Button type="button" size="sm" variant="outline" disabled={ledgerPage === lastLedgerPage || ledger.isFetching}
                    onClick={() => changeLedgerPage(ledgerPage + 1)}>Next ledger page</Button>
                </div>
              </nav>
            )}
          </CardContent>
        </Card>
      )}

      {activeReview && (
        <PaymentReviewDialog
          key={activeReview.kind + activeReview.payment.id}
          review={activeReview}
          availability={reviewAvailability()}
          canRetry={canRetryLedger || (pendingReview && canRestartQueue)}
          onRetry={() => {
            if (canRetryLedger) void retryPayments();
            else if (pendingReview && canRestartQueue) void restartQueue();
          }}
          onClose={() => closeReview(activeReview)}
          onCloseAutoFocus={(event) => closeReviewFocus(event, activeReview)}
        />
      )}

      <ReceiptModal
        key={receiptPayment?.id ?? "no-receipt"}
        payment={receiptPayment}
        open={!!receiptPayment}
        onOpenChange={(next) => !next && setReceiptPayment(null)}
        onCloseAutoFocus={(event) => closeFocus(event, receiptTrigger.current)}
      />
      {correction && <PaymentCorrectionDialog key={`${correction.mode}:${correction.payment.id}`}
        payment={correction.payment} mode={correction.mode} onClose={() => setCorrection(null)} />}
      {recoveringPayment && <PaymentProofDialog key={`recover-${recoveringPayment.id}`}
        payment={recoveringPayment} recovery manager={false} onClose={() => setRecoveringPayment(null)} />}
      {evidencePayment && <PaymentProofDialog key={evidencePayment.id}
        payment={evidencePayment} manager={!!manager} onClose={() => setEvidencePayment(null)} />}
    </div>
  );
}



