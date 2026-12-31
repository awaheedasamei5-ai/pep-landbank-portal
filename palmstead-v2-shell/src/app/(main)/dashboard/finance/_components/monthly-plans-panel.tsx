"use client";

import { useEffect, useRef, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Info, Pause, PauseCircle, Play, PlayCircle, Plus, ShieldCheck } from "lucide-react";

import { SubmitButton } from "@/components/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { RecalcProposalsPanel } from "./recalc-proposals-panel";

import {
  CANDIDATE_FIELDS,
  PLAN_MONTHS,
  enrollmentBlock,
  enrollmentReviewKey,
  loadEnrollmentReview,
  monthlyAmount,
  type CandidateRaw,
  type EnrollmentReview,
} from "./monthly-plan-enrollment";

import {
  MONTHLY_REGISTER_PAGE_SIZE,
  completeMonthlyInstallments,
  monthlyRegisterCursorFilter,
  readMonthlyRegisterPage,
  type RegisterCursor,
  type RegisterPage,
} from "./monthly-plan-register";

type InstallmentRaw = {
  id: string;
  installment_no: number;
  due_date: string;
  due_amount: number;
  paid_amount: number;
  status: "scheduled" | "part_paid" | "paid" | "cancelled";
  reconciliation_hold: boolean;
  reconciliation_hold_reason: string | null;
};
type ScheduleRaw = {
  id: string;
  lead_id: string;
  plan_months: number;
  first_payment_date: string;
  sms_reminders_enabled: boolean;
  sms_consent_revoked_at: string | null;
  sms_consent_phone?: string | null;
  status: "active" | "paused" | "completed" | "review_required" | "superseded";
  created_at: string;
  leads:
    | { name: string; agent_key: string; contact: string | null }
    | { name: string; agent_key: string; contact: string | null }[]
    | null;
  finance_monthly_payment_installments: InstallmentRaw[] | null;
  finance_monthly_payment_reminder_outbox?: { status: string }[] | null;
};
type ScheduleView = ScheduleRaw & {
  clientName: string;
  agentKey: string;
  contact: string | null;
  next: InstallmentRaw | null;
  latestReminder: { status: string } | null;
  installmentsComplete: boolean;
  reminderAvailable: boolean;
};

function ghs(value: number): string {
  return `GHS ${value.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function anchoredDueDate(firstPaymentDate: string, offset: number): string {
  const [year, month, day] = firstPaymentDate.split("-").map(Number);
  const targetMonth = month - 1 + offset;
  const targetYear = year + Math.floor(targetMonth / 12);
  const normalizedMonth = targetMonth % 12;
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function friendlyError(error: unknown): string {
  return error instanceof Error ? error.message : "The schedule could not be saved. Try again.";
}

function LatestReminder({ schedule }: { schedule: ScheduleView }) {
  const validPhone = /^0\d{9}$|^233\d{9}$/.test((schedule.contact ?? "").replace(/\D/g, ""));
  const digits = (schedule.contact ?? "").replace(/\D/g, "");
  const normalized = digits.startsWith("0") ? `233${digits.slice(1)}` : digits;
  if (schedule.sms_reminders_enabled && (!validPhone || normalized !== schedule.sms_consent_phone)) {
    return <span className="text-destructive text-xs">Phone needs review</span>;
  }
  if (!schedule.reminderAvailable) return <span className="text-destructive text-xs">Delivery status unavailable</span>;
  if (!schedule.latestReminder) return <span className="text-muted-foreground text-xs">None yet</span>;
  if (schedule.latestReminder.status === "accepted") {
    return <span className="text-emerald-700 text-xs dark:text-emerald-400">Accepted by provider</span>;
  }
  if (schedule.latestReminder.status === "needs_review") {
    return <span className="text-destructive text-xs">Needs review</span>;
  }
  return <span className="text-muted-foreground text-xs">{schedule.latestReminder.status.replaceAll("_", " ")}</span>;
}

function useMonthlySchedules(
  actorKey: string,
  manager: boolean,
  focusScheduleId: string,
  after: RegisterCursor | null,
  status: string,
) {
  return useQuery({
    queryKey: ["finance-monthly-schedules", actorKey, manager, focusScheduleId, after, status],
    enabled: Boolean(actorKey),
    retry: false,
    queryFn: async ({ signal }): Promise<RegisterPage<ScheduleView>> => {
      const result = await readMonthlyRegisterPage<ScheduleRaw>(
        async (cursor, limit) => {
          const fields =
            "id,lead_id,plan_months,first_payment_date,sms_reminders_enabled,sms_consent_revoked_at,status,created_at,finance_monthly_payment_installments(id,installment_no,due_date,due_amount,paid_amount,status,reconciliation_hold,reconciliation_hold_reason)" +
            (manager ? ",sms_consent_phone,leads(name,agent_key,contact)" : ",leads(name,agent_key)");
          let query = requireSupabase()
            .from("finance_monthly_payment_schedules")
            .select(fields + (manager ? ",finance_monthly_payment_reminder_outbox(status)" : ""), { count: "exact" })
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .order("installment_no", { ascending: true, referencedTable: "finance_monthly_payment_installments" })
            .limit(12, { referencedTable: "finance_monthly_payment_installments" });
          if (manager)
            query = query
              .order("created_at", { ascending: false, referencedTable: "finance_monthly_payment_reminder_outbox" })
              .order("id", { ascending: true, referencedTable: "finance_monthly_payment_reminder_outbox" })
              .limit(1, { referencedTable: "finance_monthly_payment_reminder_outbox" });
          if (focusScheduleId) query = query.eq("id", focusScheduleId);
          else if (status !== "all") query = query.eq("status", status);
          if (cursor) query = query.or(monthlyRegisterCursorFilter(cursor));
          const { data, error, count } = await query.limit(limit).abortSignal(signal);
          return { data: data as unknown as ScheduleRaw[] | null, error, count };
        },
        focusScheduleId ? null : after,
        signal,
        focusScheduleId ? 1 : MONTHLY_REGISTER_PAGE_SIZE,
      );
      if (focusScheduleId && (result.olderCount > 0 || result.rows.some((row) => row.id !== focusScheduleId)))
        throw new Error("The selected schedule could not be verified.");
      return {
        ...result,
        rows: result.rows.map((row) => {
          const lead = Array.isArray(row.leads) ? row.leads[0] : row.leads;
          const installmentsComplete = completeMonthlyInstallments(
            row.plan_months,
            row.finance_monthly_payment_installments,
          );
          const next = installmentsComplete
            ? ((row.finance_monthly_payment_installments ?? [])
                .filter((item) => item.status === "scheduled" || item.status === "part_paid")
                .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.installment_no - b.installment_no)[0] ?? null)
            : null;
          const deliveries = row.finance_monthly_payment_reminder_outbox;
          const reminderAvailable =
            manager &&
            Array.isArray(deliveries) &&
            deliveries.length <= 1 &&
            deliveries.every((item) => typeof item?.status === "string" && item.status.length > 0);
          return {
            ...row,
            clientName: lead?.name ?? "Client",
            agentKey: lead?.agent_key ?? "—",
            contact: lead?.contact ?? null,
            next,
            installmentsComplete,
            reminderAvailable,
            latestReminder: reminderAvailable ? (deliveries?.[0] ?? null) : null,
          };
        }),
      };
    },
  });
}

function useMonthlyCandidates(actorKey: string, enabled: boolean, search: string) {
  return useQuery({
    queryKey: ["finance-monthly-plan-candidates", actorKey, search],
    enabled,
    queryFn: async ({ signal }): Promise<CandidateRaw[]> => {
      let query = requireSupabase()
        .from("leads")
        .select(CANDIDATE_FIELDS)
        .is("deleted_at", null)
        .in("payment_plan", Object.keys(PLAN_MONTHS));
      if (search) query = query.ilike("name", `%${search.replace(/[%_*\\]/g, "\\$&")}%`);
      const { data, error } = await query
        .order("name", { ascending: true })
        .order("id", { ascending: true })
        .limit(500)
        .abortSignal(signal);
      if (error) throw error;
      return (data ?? []) as CandidateRaw[];
    },
  });
}

export function MonthlyPlansPanel() {
  const profile = useAuthStore((state) => state.profile);
  const manager = profile?.role === "manager" && profile.active;
  const actorKey = profile?.active ? profile.key : "";
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState("");
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [focusScheduleId, setFocusScheduleId] = useState("");
  const [registerStatus, setRegisterStatus] = useState("all");
  const [registerCursors, setRegisterCursors] = useState<Array<RegisterCursor | null>>([null]);
  const identity = `${actorKey}:${Boolean(manager)}`;
  const [registerOwner, setRegisterOwner] = useState(identity);
  useEffect(() => {
    if (registerOwner !== identity) {
      setRegisterOwner(identity);
      setRegisterCursors([null]);
      setRegisterStatus("all");
      setFocusScheduleId("");
    }
  }, [identity, registerOwner]);
  const [contractReviewKey, setContractReviewKey] = useState("");
  const [consentReviewKey, setConsentReviewKey] = useState("");
  const submitLock = useRef<boolean>(false);
  const schedules = useMonthlySchedules(
    actorKey,
    Boolean(manager),
    registerOwner === identity ? focusScheduleId : "",
    registerOwner === identity ? (registerCursors.at(-1) ?? null) : null,
    registerOwner === identity ? registerStatus : "all",
  );
  const registerPage = schedules.data;
  const resetRegister = () => {
    setRegisterCursors([null]);
    setRegisterStatus("all");
    setFocusScheduleId("");
  };
  const candidates = useMonthlyCandidates(actorKey, Boolean(manager && createOpen), search.trim());
  const review = useQuery({
    queryKey: ["finance-monthly-enrollment-review", actorKey, selectedLeadId],
    enabled: Boolean(manager && createOpen && selectedLeadId),
    queryFn: ({ signal }) => loadEnrollmentReview(selectedLeadId, signal),
    staleTime: 0,
    retry: false,
  });
  const currentReview =
    manager && selectedLeadId && !review.isFetching && !review.error && review.data?.lead.id === selectedLeadId
      ? review.data
      : null;
  const reviewKey = currentReview ? enrollmentReviewKey(actorKey, currentReview) : "";
  const block = currentReview ? enrollmentBlock(currentReview) : null;
  const contractVerified = Boolean(reviewKey && contractReviewKey === reviewKey);
  const smsConsent = Boolean(reviewKey && consentReviewKey === reviewKey);
  const resetReview = () => {
    setContractReviewKey("");
    setConsentReviewKey("");
  };
  const [consentTarget, setConsentTarget] = useState<ScheduleView | null>(null);
  const [enableConsentConfirmed, setEnableConsentConfirmed] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const createSchedule = useMutation({
    mutationFn: async (input: { review: EnrollmentReview; actorKey: string; consent: boolean }) => {
      const assertActor = () => {
        const active = useAuthStore.getState().profile;
        if (!active?.active || active.role !== "manager" || active.key !== input.actorKey)
          throw new Error("Your session or permission changed. Reopen the schedule.");
      };
      assertActor();
      const fresh = await loadEnrollmentReview(input.review.lead.id);
      assertActor();
      if (
        enrollmentBlock(fresh) ||
        enrollmentReviewKey(input.actorKey, fresh) !== enrollmentReviewKey(input.actorKey, input.review)
      ) {
        queryClient.setQueryData(["finance-monthly-enrollment-review", input.actorKey, input.review.lead.id], fresh);
        throw new Error(
          "The client's schedule or payment details changed. Review the current information before saving.",
        );
      }
      const { data, error } = await requireSupabase().rpc("create_finance_monthly_payment_schedule", {
        p_lead_id: input.review.lead.id,
        p_sms_consent: input.consent,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      setCreateOpen(false);
      setSelectedLeadId("");
      setSearch("");
      setSearchInput("");
      resetRegister();
      resetReview();
      setErrorText(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["finance-monthly-schedules"] }),
        queryClient.invalidateQueries({ queryKey: ["finance-monthly-plan-candidates"] }),
        queryClient.invalidateQueries({ queryKey: ["finance-monthly-enrollment-review"] }),
      ]);
    },
    onError: (error) => {
      resetReview();
      setErrorText(friendlyError(error));
      void queryClient.invalidateQueries({ queryKey: ["finance-monthly-enrollment-review", actorKey, selectedLeadId] });
    },
    onSettled: () => {
      submitLock.current = false;
    },
  });

  const updateReminder = useMutation({
    mutationFn: async ({ scheduleId, enabled }: { scheduleId: string; enabled: boolean }) => {
      const { error } = await requireSupabase().rpc("set_finance_monthly_payment_reminders", {
        p_schedule_id: scheduleId,
        p_enabled: enabled,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setConsentTarget(null);
      setEnableConsentConfirmed(false);
      setErrorText(null);
      await queryClient.invalidateQueries({ queryKey: ["finance-monthly-schedules"] });
    },
    onError: (error) => setErrorText(friendlyError(error)),
  });

  const [holdTarget, setHoldTarget] = useState<{ installmentId: string; hold: boolean; clientName: string } | null>(
    null,
  );
  const [holdReason, setHoldReason] = useState("");
  const setHold = useMutation({
    mutationFn: async ({ installmentId, hold, reason }: { installmentId: string; hold: boolean; reason: string }) => {
      const { error } = await requireSupabase().rpc("set_finance_installment_reconciliation_hold", {
        p_installment_id: installmentId,
        p_hold: hold,
        p_reason: hold ? reason : null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setHoldTarget(null);
      setHoldReason("");
      setErrorText(null);
      await queryClient.invalidateQueries({ queryKey: ["finance-monthly-schedules"] });
    },
    onError: (error) => setErrorText(friendlyError(error)),
  });

  const eligible = (candidates.data ?? []).filter(
    (row) => Number(row.grand_total) > Number(row.amt_paid ?? 0) && monthlyAmount(row) > 0,
  );
  const selectedLead = currentReview?.lead ?? null;
  const anchor = currentReview?.anchor ?? null;
  const planMonths = selectedLead ? PLAN_MONTHS[selectedLead.payment_plan ?? ""] : 0;
  const firstDue = anchor && planMonths ? anchoredDueDate(anchor, 1) : null;
  const monthlyDue = selectedLead ? monthlyAmount(selectedLead) : 0;

  if (schedules.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (schedules.error) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-destructive text-sm">
          Monthly schedules could not be loaded. {friendlyError(schedules.error)}
          <Button variant="link" onClick={() => void schedules.refetch()}>
            Retry
          </Button>
          <Button variant="link" onClick={resetRegister}>
            Back to first page
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {manager && <RecalcProposalsPanel />}
      <Card className="border-primary/20 bg-primary/5">
        <CardContent className="flex items-start gap-3 p-4">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0 text-sm">
            <p className="font-medium">Dates follow the client’s first approved payment.</p>
            <p className="mt-1 text-muted-foreground">
              The next instalment is due on that same calendar day each month. In shorter months it falls on the final
              day. SMS reminders are sent seven days before the due date in Ghana time, only when Management has
              recorded the client’s permission.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="size-4" /> Monthly instalments
            </CardTitle>
            <CardDescription>
              {focusScheduleId
                ? "Selected existing schedule"
                : "Contract-based schedule history, upcoming due dates and consent-controlled reminders."}
            </CardDescription>
          </div>
          {focusScheduleId && (
            <Button variant="outline" size="sm" onClick={() => setFocusScheduleId("")}>
              Back to register
            </Button>
          )}
          {manager && (
            <Dialog
              open={createOpen}
              onOpenChange={(open) => {
                if (submitLock.current) return;
                setCreateOpen(open);
                setSelectedLeadId("");
                setSearch("");
                setSearchInput("");
                resetReview();
                setErrorText(null);
              }}
            >
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus data-icon="inline-start" /> Add schedule
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>Set up a monthly payment schedule</DialogTitle>
                </DialogHeader>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="monthly-plan-search">Search client name</Label>
                  <div className="flex gap-2">
                    <Input
                      id="monthly-plan-search"
                      value={searchInput}
                      disabled={createSchedule.isPending}
                      placeholder="Search beyond the initial list"
                      onChange={(event) => setSearchInput(event.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={createSchedule.isPending}
                      onClick={() => {
                        setSearch(searchInput.trim());
                        setSelectedLeadId("");
                        resetReview();
                        setErrorText(null);
                      }}
                    >
                      Search
                    </Button>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Up to 500 matching clients. Each selected client's schedule and approved payments are checked before
                    enrolment.
                  </p>
                </div>
                {(() => {
                  if (candidates.isLoading) return <Skeleton className="h-10 w-full" />;
                  if (candidates.error) {
                    return (
                      <p className="text-destructive text-sm">
                        Client list could not be loaded. {friendlyError(candidates.error)}
                        <Button variant="link" onClick={() => void candidates.refetch()}>
                          Retry
                        </Button>
                      </p>
                    );
                  }
                  if (eligible.length === 0) {
                    return (
                      <p className="rounded-md bg-muted p-3 text-muted-foreground text-sm">
                        No matching clients with a clear monthly plan and outstanding balance were found. Try another
                        name.
                      </p>
                    );
                  }
                  return (
                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="monthly-plan-client">Client</Label>
                        <Select
                          value={selectedLeadId}
                          disabled={createSchedule.isPending}
                          onValueChange={(value) => {
                            setSelectedLeadId(value);
                            resetReview();
                            setErrorText(null);
                          }}
                        >
                          <SelectTrigger id="monthly-plan-client">
                            <SelectValue placeholder="Choose a client" />
                          </SelectTrigger>
                          <SelectContent>
                            {eligible.map((lead) => (
                              <SelectItem key={lead.id} value={lead.id}>
                                {lead.name} · {lead.payment_plan}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {selectedLeadId && review.isFetching && (
                        <p role="status" className="text-sm">
                          Checking selected client…
                        </p>
                      )}
                      {selectedLeadId && review.error && (
                        <div role="alert" className="text-destructive text-sm">
                          Could not verify this client's current schedule.{" "}
                          <Button variant="link" onClick={() => void review.refetch()}>
                            Retry
                          </Button>
                        </div>
                      )}
                      {block && (
                        <div role="alert" className="text-destructive text-sm">
                          {block}
                          {currentReview?.schedule && (
                            <Button
                              variant="link"
                              disabled={createSchedule.isPending}
                              onClick={() => {
                                const scheduleId = currentReview.schedule?.id;
                                if (!scheduleId) return;
                                setFocusScheduleId(scheduleId);
                                setCreateOpen(false);
                                setSelectedLeadId("");
                                resetReview();
                                setErrorText(null);
                              }}
                            >
                              View existing schedule
                            </Button>
                          )}
                        </div>
                      )}
                      {currentReview?.schedule?.status === "review_required" && !block && (
                        <p className="text-amber-700 text-sm">
                          Prior schedule needs Management review. Confirm the signed terms before replacing it.
                        </p>
                      )}
                      {selectedLead && anchor && firstDue && (
                        <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm sm:grid-cols-2">
                          <div>
                            <span className="text-muted-foreground">Client and mobile</span>
                            <div className="font-medium">
                              {selectedLead.name} · {selectedLead.contact || "Not recorded"}
                            </div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Plan</span>
                            <div className="font-medium">{selectedLead.payment_plan}</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Contract total</span>
                            <div className="font-medium">{ghs(Number(selectedLead.grand_total))}</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">First approved payment</span>
                            <div className="font-medium">{dateLabel(anchor)}</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">First due date</span>
                            <div className="font-medium">{dateLabel(firstDue)}</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Estimated monthly amount</span>
                            <div className="font-medium">{ghs(monthlyDue)} · last payment adjusts rounding</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Balance</span>
                            <div className="font-medium">
                              {ghs(
                                Number(
                                  selectedLead.balance ??
                                    Number(selectedLead.grand_total) - Number(selectedLead.amt_paid ?? 0),
                                ),
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="flex items-start gap-2 text-sm leading-5">
                        <Checkbox
                          id="monthly-plan-contract-verified"
                          checked={contractVerified}
                          disabled={!reviewKey || Boolean(block) || createSchedule.isPending}
                          onCheckedChange={(value) => setContractReviewKey(value === true ? reviewKey : "")}
                          className="mt-0.5"
                        />
                        <Label htmlFor="monthly-plan-contract-verified" className="font-normal leading-5">
                          I checked this schedule against the signed agreement and the recorded Finance terms.
                        </Label>
                      </div>
                      <div className="flex items-start gap-2 text-sm leading-5">
                        <Checkbox
                          id="monthly-plan-sms-consent"
                          checked={smsConsent}
                          disabled={!reviewKey || Boolean(block) || createSchedule.isPending}
                          onCheckedChange={(value) => setConsentReviewKey(value === true ? reviewKey : "")}
                          className="mt-0.5"
                        />
                        <Label htmlFor="monthly-plan-sms-consent" className="font-normal leading-5">
                          The client has agreed to receive an SMS seven days before each unpaid monthly instalment.
                        </Label>
                      </div>
                      {errorText && (
                        <p role="alert" className="text-destructive text-sm">
                          {errorText}
                        </p>
                      )}
                    </div>
                  );
                })()}
                <DialogFooter>
                  <SubmitButton
                    onClick={() => {
                      if (submitLock.current || !currentReview || block || !contractVerified || !manager) return;
                      submitLock.current = true;
                      createSchedule.mutate({ review: currentReview, actorKey, consent: smsConsent });
                    }}
                    loading={createSchedule.isPending}
                    disabled={!currentReview || Boolean(block) || !contractVerified || !manager}
                  >
                    Save schedule
                  </SubmitButton>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </CardHeader>
        {!focusScheduleId && (
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
            <Select
              value={registerStatus}
              onValueChange={(value) => {
                setRegisterStatus(value);
                setRegisterCursors([null]);
              }}
            >
              <SelectTrigger aria-label="Schedule status" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All schedules</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="review_required">Needs review</SelectItem>
                <SelectItem value="superseded">Replaced</SelectItem>
              </SelectContent>
            </Select>
            <div role="status" className="text-muted-foreground text-xs">
              Page {registerCursors.length} · {registerPage?.rows.length ?? 0} shown · {registerPage?.olderCount ?? 0}{" "}
              older
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={schedules.isFetching || registerCursors.length === 1}
              onClick={() => setRegisterCursors((c) => c.slice(0, -1))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={schedules.isFetching || !registerPage?.next}
              onClick={() => {
                const next = registerPage?.next;
                if (next) setRegisterCursors((c) => (c.at(-1)?.id === next.id ? c : [...c, next]));
              }}
            >
              Older
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={schedules.isFetching}
              onClick={() => {
                if (registerCursors.length === 1) void schedules.refetch();
                else setRegisterCursors([null]);
              }}
            >
              Refresh
            </Button>
          </div>
        )}
        {registerPage?.rows.some((row) => !row.installmentsComplete || (manager && !row.reminderAvailable)) && (
          <div role="status" className="flex flex-wrap items-center gap-2 px-4 pb-3 text-muted-foreground text-xs">
            Some schedule details are unavailable. No incomplete instalment total is shown.
            <Button
              variant="outline"
              size="sm"
              disabled={schedules.isFetching}
              onClick={() => void schedules.refetch()}
            >
              Retry details
            </Button>
          </div>
        )}
        <CardContent className="p-0">
          {(registerPage?.rows ?? []).length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <CalendarClock className="size-8 text-muted-foreground" />
              <p className="font-medium">
                {focusScheduleId ? "The selected schedule is no longer available." : "No schedules in this selection"}
              </p>
              <p className="max-w-md text-muted-foreground text-sm">
                {manager
                  ? "Enroll a client after checking the signed payment terms. Legacy or unclear plan values are left for manual review."
                  : "Your assigned clients’ monthly schedules will appear here when Management sets them up."}
              </p>
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Client</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>First payment</TableHead>
                    <TableHead>Next instalment</TableHead>
                    <TableHead>Progress</TableHead>
                    <TableHead>SMS reminder</TableHead>
                    {manager && <TableHead>Latest delivery</TableHead>}
                    {manager && <TableHead className="text-right">Action</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(registerPage?.rows ?? []).map((row) => {
                    const installments = row.finance_monthly_payment_installments ?? [];
                    const paidCount = installments.filter((item) => item.status === "paid").length;
                    const smsLabel = row.sms_reminders_enabled ? "On" : "Off";
                    return (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="font-medium">{row.clientName}</div>
                          <div className="text-muted-foreground text-xs">Salesperson: {row.agentKey}</div>
                        </TableCell>
                        <TableCell>{row.plan_months} months</TableCell>
                        <TableCell>{dateLabel(row.first_payment_date)}</TableCell>
                        <TableCell>
                          {!row.installmentsComplete && (
                            <span className="text-destructive text-xs">Instalment details unavailable</span>
                          )}
                          {row.installmentsComplete &&
                            (row.next ? (
                              <>
                                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                                  {dateLabel(row.next.due_date)}
                                  {row.next.due_date < new Date().toISOString().slice(0, 10) && (
                                    <Badge variant="destructive">Overdue</Badge>
                                  )}
                                  {row.next.reconciliation_hold && (
                                    <Badge variant="outline" className="gap-1 text-amber-700 dark:text-amber-400">
                                      <PauseCircle className="size-3" /> On hold
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-muted-foreground text-xs">
                                  {ghs(Math.max(0, Number(row.next.due_amount) - Number(row.next.paid_amount)))}{" "}
                                  remaining
                                </div>
                                {row.next.reconciliation_hold && row.next.reconciliation_hold_reason && (
                                  <div className="mt-1 text-amber-700 text-xs dark:text-amber-400">
                                    {row.next.reconciliation_hold_reason}
                                  </div>
                                )}
                                {manager && (
                                  <Button
                                    variant="link"
                                    size="sm"
                                    className="mt-1 h-auto p-0 text-xs"
                                    onClick={() => {
                                      const installment = row.next;
                                      if (!installment) return;
                                      setHoldTarget({
                                        installmentId: installment.id,
                                        hold: !installment.reconciliation_hold,
                                        clientName: row.clientName,
                                      });
                                      setHoldReason("");
                                    }}
                                  >
                                    {row.next.reconciliation_hold ? "Resume reminders" : "Hold reminders"}
                                  </Button>
                                )}
                              </>
                            ) : (
                              <span className="text-muted-foreground">No remaining instalments</span>
                            ))}
                        </TableCell>
                        <TableCell>
                          {row.status === "completed" && <Badge>Complete</Badge>}
                          {row.status === "superseded" && <Badge variant="outline">Replaced</Badge>}
                          {row.status !== "completed" && row.status !== "superseded" && (
                            <span>
                              {row.installmentsComplete
                                ? `${paidCount} / ${row.plan_months} paid`
                                : "Progress unavailable"}
                            </span>
                          )}
                          {row.status === "review_required" && (
                            <Badge variant="destructive" className="ml-1">
                              Review
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant={row.sms_reminders_enabled ? "default" : "outline"}>{smsLabel}</Badge>
                          {row.sms_consent_revoked_at && (
                            <div className="mt-1 text-muted-foreground text-xs">
                              Permission withdrawn {dateLabel(row.sms_consent_revoked_at.slice(0, 10))}
                            </div>
                          )}
                        </TableCell>
                        {manager && (
                          <TableCell>
                            <LatestReminder schedule={row} />
                          </TableCell>
                        )}
                        {manager && (
                          <TableCell className="text-right">
                            {row.status === "active" &&
                              (row.sms_reminders_enabled ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={updateReminder.isPending}
                                  onClick={() => updateReminder.mutate({ scheduleId: row.id, enabled: false })}
                                >
                                  <Pause data-icon="inline-start" /> Turn off
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={updateReminder.isPending}
                                  onClick={() => {
                                    setConsentTarget(row);
                                    setEnableConsentConfirmed(false);
                                  }}
                                >
                                  <Play data-icon="inline-start" /> Enable SMS
                                </Button>
                              ))}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex items-start gap-2 text-muted-foreground text-xs">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        {manager
          ? "Approved payments are matched against unpaid instalments in due-date order. A correction to a posted payment pauses reminders and flags the schedule for review."
          : "Only schedules for your assigned clients are visible."}
      </div>
      {errorText && !createOpen && (
        <p role="alert" className="text-destructive text-sm">
          {errorText}
        </p>
      )}

      <Dialog
        open={Boolean(consentTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setConsentTarget(null);
            setEnableConsentConfirmed(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Enable client SMS reminders</DialogTitle>
          </DialogHeader>
          <p className="text-muted-foreground text-sm">
            A reminder will be sent to the mobile number on the client record seven days before each unpaid instalment.
            Confirm permission before enabling.
          </p>
          <div className="flex items-start gap-2 text-sm leading-5">
            <Checkbox
              id="monthly-plan-enable-sms-consent"
              checked={enableConsentConfirmed}
              onCheckedChange={(value) => setEnableConsentConfirmed(value === true)}
              className="mt-0.5"
            />
            <Label htmlFor="monthly-plan-enable-sms-consent" className="font-normal leading-5">
              I confirm the client has agreed to these payment reminder texts.
            </Label>
          </div>
          {errorText && (
            <p role="alert" className="text-destructive text-sm">
              {errorText}
            </p>
          )}
          <DialogFooter>
            <SubmitButton
              loading={updateReminder.isPending}
              disabled={!enableConsentConfirmed || !consentTarget}
              onClick={() => consentTarget && updateReminder.mutate({ scheduleId: consentTarget.id, enabled: true })}
            >
              <Check data-icon="inline-start" /> Enable reminders
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(holdTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setHoldTarget(null);
            setHoldReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{holdTarget?.hold ? "Hold automated reminders" : "Resume automated reminders"}</DialogTitle>
          </DialogHeader>
          {holdTarget?.hold ? (
            <div className="flex flex-col gap-3">
              <p className="text-muted-foreground text-sm">
                No due-soon, due-today or missed-payment SMS will be sent to {holdTarget.clientName} for this instalment
                while it is under reconciliation. A reason is required.
              </p>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hold-reason">Reason</Label>
                <Textarea
                  id="hold-reason"
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  rows={3}
                  placeholder="e.g. Client disputes this instalment was already settled, investigating a bank transfer."
                />
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              Automated reminders will resume for {holdTarget?.clientName}'s next unpaid instalment as normal.
            </p>
          )}
          {errorText && (
            <p role="alert" className="text-destructive text-sm">
              {errorText}
            </p>
          )}
          <DialogFooter>
            <SubmitButton
              loading={setHold.isPending}
              disabled={!holdTarget || (holdTarget.hold && !holdReason.trim())}
              onClick={() =>
                holdTarget &&
                setHold.mutate({ installmentId: holdTarget.installmentId, hold: holdTarget.hold, reason: holdReason })
              }
            >
              {holdTarget?.hold ? (
                <>
                  <PauseCircle data-icon="inline-start" /> Place hold
                </>
              ) : (
                <>
                  <PlayCircle data-icon="inline-start" /> Resume reminders
                </>
              )}
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
