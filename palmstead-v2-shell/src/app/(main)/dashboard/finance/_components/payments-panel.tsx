"use client";

import { useEffect, useMemo, useRef, useState } from "react";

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

import { uniquePendingApprovalRows } from "./pending-approval-pagination";
import { ReceiptModal } from "./receipt-modal";
import {
  type LeadOption,
  PAYMENT_METHODS,
  PaymentApprovalUnconfirmed,
  type Payment,
  useEditClientPayment,
  useVoidClientPayment,
  useApprovePayment,
  useDeclinePayment,
  useFlagPaymentCorrection,
  useHasPaymentsManage,
  useLeadSearch,
  useLogPayment,
  usePayments,
  usePendingApprovalQueue,
  useResubmitPayment,
} from "./use-finance-payments";

const STATUS_VARIANT: Record<Payment["status"], "outline" | "default" | "destructive" | "secondary"> = {
  pending: "outline",
  approved: "default",
  declined: "destructive",
  needs_correction: "secondary",
  voided: "secondary",
};

const STATUS_LABEL: Record<Payment["status"], string> = {
  pending: "Pending",
  approved: "Approved",
  declined: "Declined",
  needs_correction: "Needs correction",
  voided: "Voided",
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
  const [error, setError] = useState("");
  const edit = useEditClientPayment();
  const voidPayment = useVoidClientPayment();
  const pending = edit.isPending || voidPayment.isPending;
  const submit = async () => {
    setError("");
    try {
      if (mode === "edit") {
        await edit.mutateAsync({ id: payment.id, amount: Number(amount), paymentDate,
          method, reference, note, reason });
      } else {
        await voidPayment.mutateAsync({ id: payment.id, reason });
      }
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The correction could not be saved.");
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "edit" ? "Edit unapproved payment" : "Void payment entry"}</DialogTitle>
          <DialogDescription>
            {mode === "edit"
              ? "The new details return to the pending approval queue. The change is recorded in the audit history."
              : "This removes the entry from collected totals but keeps the original record and reason. An approved payment may require allocation review first."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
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
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant={mode === "void" ? "destructive" : "default"}
            disabled={pending || reason.trim().length < 8 ||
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
  canManage,
  callerRole,
  onApproved,
}: {
  canManage: boolean;
  callerRole: "agent" | "manager" | undefined;
  onApproved: (payment: Payment) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dialogContainer, setDialogContainer] = useState<HTMLDivElement | null>(null);
  const [selectedLead, setSelectedLead] = useState<LeadOption | null>(null);
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }));
  const [method, setMethod] = useState<string>("Cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const restoreSearchFocus = useRef(false);
  const loggingInFlight = useRef(false);
  const [logIssue, setLogIssue] = useState<{ paymentId?: string } | null>(null);

  const { data: leads, isFetching: searching, isError: searchFailed, refetch: retrySearch } = useLeadSearch(
    search,
    canManage && open && !selectedLead,
  );
  const logPayment = useLogPayment(callerRole);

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
  useEffect(() => {
    if (actionParam === "log-payment") setOpen(true);
  }, [actionParam]);

  function reset() {
    setSearch("");
    setSelectedLead(null);
    setAmount("");
    setPaymentDate(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }));
    setMethod("Cash");
    setReference("");
    setNote("");
    setLogIssue(null);
  }

  async function submit() {
    if (!selectedLead || loggingInFlight.current || logIssue) return;
    const parsed = Number(amount);
    if (!parsed || parsed <= 0 || !paymentDate || paymentDate > new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" })) return;
    loggingInFlight.current = true;
    let result: Payment;
    try {
      result = await logPayment.mutateAsync({
        lead: selectedLead,
        amount: parsed,
        paymentDate,
        paymentMethod: method,
        note,
        referenceNumber: reference,
      });
    } catch (error) {
      setLogIssue(error instanceof PaymentApprovalUnconfirmed ? { paymentId: error.paymentId } : {});
      return;
    } finally {
      loggingInFlight.current = false;
    }
    reset();
    setOpen(false);
    if (result.status === "approved") onApproved(result);
  }

  if (!canManage) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && loggingInFlight.current) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus data-icon="inline-start" />
          Log payment
        </Button>
      </DialogTrigger>
      <DialogContent ref={setDialogContainer} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log a payment</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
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
              max={new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" })}
              onChange={(e) => setPaymentDate(e.target.value)} required />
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
            <Textarea id="payment-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </div>

          {callerRole !== "manager" && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <AlertTriangle className="size-3.5" />
              This payment will land as pending until Management approves it.
            </p>
          )}
        </div>
        {logIssue && (
          <div role="alert" className="rounded-md border border-amber-600/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">{logIssue.paymentId ? "Payment saved; approval not confirmed" : "Payment submission not confirmed"}</p>
            <p className="mt-1">Check the payment ledger before trying again. Do not log this payment twice.</p>
            {logIssue.paymentId && <p className="mt-1 break-all text-xs">Entry ID: {logIssue.paymentId}</p>}
          </div>
        )}
        <DialogFooter>
          {logIssue ? (
            <Button type="button" onClick={() => { reset(); setOpen(false); }}>Return to payments</Button>
          ) : (
            <SubmitButton onClick={submit} loading={logPayment.isPending}
              disabled={!selectedLead || !amount || !paymentDate}>
              Log payment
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
        await decline.mutateAsync({ paymentId: payment.id, reason });
        break;
      case "flag":
        await flag.mutateAsync({ paymentId: payment.id, reason: reason.trim() });
        break;
      case "resubmit":
        await resubmit.mutateAsync({ paymentId: payment.id, amount: Number(amount), paymentMethod: method, note });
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

export function PaymentsPanel() {
  const profile = useAuthStore((s) => s.profile);
  const permission = useHasPaymentsManage();
  const { data: canManage, isLoading: loadingPermission } = permission;
  const ledger = usePayments();
  const manager = profile?.active && profile.role === "manager";
  const queue = usePendingApprovalQueue(manager && permission.isSuccess ? profile.key : null, canManage === true);
  const payments = ledger.data;
  const approve = useApprovePayment();
  const [receiptPayment, setReceiptPayment] = useState<Payment | null>(null);
  const [correction, setCorrection] = useState<{ payment: Payment; mode: "edit" | "void" } | null>(null);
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
  const refocusOnRecovery = useRef(false);
  const retryInFlight = useRef<boolean>(false);
  const showUnavailable = retrying || ledger.isError || ledger.isPaused;
  const showLoading = !showUnavailable && ledger.isPending;
  const showRecords = !showUnavailable && !showLoading;

  useEffect(() => {
    if (retrying || !ledger.isSuccess || ledger.isFetching || !refocusOnRecovery.current) return;
    refocusOnRecovery.current = false;
    if (document.activeElement === document.body || document.activeElement === retryButton.current) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [ledger.isFetching, ledger.isSuccess, retrying]);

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
    if (canManage) return payments;
    return payments.filter((p) => p.agentKey === profile?.key);
  }, [payments, canManage, profile?.key]);

  const pendingQueue = useMemo(() => queue.data?.pages.flatMap((page) => page.rows) ?? [], [queue.data]);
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
        <LogPaymentDialog canManage={!!canManage} callerRole={profile?.role} onApproved={(payment) => {
          receiptTrigger.current = null;
          setReceiptPayment(payment);
        }} />
      </div>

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
            {queueUsable && pendingQueue.map((p) => (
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
                  <div id={`pending-id-${p.id}`} className="break-all text-muted-foreground text-xs">Payment ID: {p.id}{!p.createdAt && " · Entry time not recorded"}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={async (event) => {
                      if (!canActOnQueue || approve.isPending) return;
                      const trigger = event.currentTarget;
                      const snapshot = await approve.mutateAsync(p.id);
                      receiptTrigger.current = trigger;
                      setReceiptPayment({ ...p, status: "approved", ...snapshot });
                    }}
                    disabled={approve.isPending || !canActOnQueue}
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
            ))}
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

      {showLoading && (
        <p role="status" className="rounded-lg border border-border px-4 py-3 text-muted-foreground text-sm">
          Loading payments…
        </p>
      )}

      {showRecords && (
        <Card>
          <CardContent className="p-0">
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
                      No payments logged yet.
                    </TableCell>
                  </TableRow>
                )}
                {visible.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.leadName}</TableCell>
                    <TableCell className="tabular-nums">{money(p.amount)}</TableCell>
                    <TableCell>{p.paymentMethod ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[p.status]}>{STATUS_LABEL[p.status]}</Badge>
                      {p.status === "declined" && (
                        <div className="mt-1 text-xs text-muted-foreground">{p.correctionReason}</div>
                      )}
                      {p.status === "voided" && p.voidReason && (
                        <div className="mt-1 text-xs text-muted-foreground">{p.voidReason}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {new Date(p.paymentDate).toLocaleDateString("en-GB")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                      {canManage && ["pending", "needs_correction"].includes(p.status) && (
                        <Button size="sm" variant="outline" onClick={() => setCorrection({ payment: p, mode: "edit" })}>
                          Edit
                        </Button>
                      )}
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
                ))}
              </TableBody>
            </Table>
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
    </div>
  );
}


