"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { buildInvitationMessage, STAFF_REGISTRATION_URL } from "./invitation-message";
import { StaffHandoverReview } from "./staff-handover-review";
import { describeInvitationExpiry } from "./invite-expiry";
import { readTeamInvitations, readTeamRoster, readTeamWorkReviews, verifyTeamManager } from "./team-settings-reads";

type Staff = {
  id: string;
  agent_key: string;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
  department: string | null;
  position: string | null;
};
type WorkReview = {
  profile_id: string;
  professional_title: string | null;
  sales_role: string | null;
  department_name: string | null;
  head_of_department_requested: boolean;
  status: string;
  submitted_at: string;
};
type Invite = { email: string; name: string | null; created_at: string | null; expires_at: string | null };

type PanelState = "loading" | "ready" | "error";
type Panel = "roster" | "invites" | "reviews";

export function TeamSettings() {
  const [managerKey, setManagerKey] = useState("");
  const [staff, setStaff] = useState<Staff[]>([]);
  const [rosterSearch, setRosterSearch] = useState("");
  const query = rosterSearch.trim().toLowerCase();
  const visibleStaff = query ? staff.filter(({ name, email, department, position }) =>
    [name, email, department, position].some((value) => value?.toLowerCase().includes(query)),
  ) : staff;
  const [invites, setInvites] = useState<Invite[]>([]);
  const loadGeneration = useRef(0);
  const viewer = useRef<{ userId: string; managerKey: string } | null>(null);
  const requestInFlight = useRef(false);
  const [rosterState, setRosterState] = useState<PanelState>("loading");
  const [inviteState, setInviteState] = useState<PanelState>("loading");
  const [workReviewState, setWorkReviewState] = useState<PanelState>("loading");
  const [accessError, setAccessError] = useState("");
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [workReviews, setWorkReviews] = useState<WorkReview[]>([]);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [reviewBusy, setReviewBusy] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState("");
  const [resetCooldowns, setResetCooldowns] = useState<Record<string, number>>({});
  const [linkCopied, setLinkCopied] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async (requested: Panel | "all" = "all") => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    const generation = ++loadGeneration.current;
    const isCurrent = () => generation === loadGeneration.current;
    setLoading(true);
    setCheckingAccess(true);
    setAccessError("");
    try {
      const client = requireSupabase();
      const verified = await verifyTeamManager(client);
      if (!isCurrent()) return;

      // A new signed-in identity must never inherit another manager's panels.
      const previous = viewer.current;
      const scope = previous?.userId === verified.userId && previous?.managerKey === verified.managerKey
        ? requested : "all";
      viewer.current = verified;
      setManagerKey(verified.managerKey);

      async function readPanel<T>(
        target: Panel, read: () => Promise<T[]>, setRows: (rows: T[]) => void, setState: (state: PanelState) => void,
      ) {
        if (scope !== "all" && scope !== target) return;
        setRows([]);
        setState("loading");
        try {
          const rows = await read();
          if (!isCurrent()) return;
          setRows(rows);
          setState("ready");
        } catch {
          if (!isCurrent()) return;
          setState("error");
        }
      }

      const panels = [
        readPanel<Staff>("roster", () => readTeamRoster(client), setStaff, setRosterState),
        readPanel<Invite>("invites", () => readTeamInvitations(client), setInvites, setInviteState),
        readPanel<WorkReview>("reviews", () => readTeamWorkReviews(client), setWorkReviews, setWorkReviewState),
      ];
      setCheckingAccess(false);
      await Promise.all(panels);
    } catch (error) {
      if (!isCurrent()) return;
      viewer.current = null;
      setManagerKey("");
      setStaff([]);
      setInvites([]);
      setWorkReviews([]);
      setAccessError(error instanceof Error ? error.message : "Management access could not be verified.");
    } finally {
      if (isCurrent()) {
        requestInFlight.current = false;
        setLoading(false);
        setCheckingAccess(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      ++loadGeneration.current;
      requestInFlight.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!managerKey || window.location.hash !== "#invite-staff") return;
    const section = document.getElementById("invite-staff");
    section?.scrollIntoView({ block: "start", behavior: "instant" });
    section?.focus({ preventScroll: true });
  }, [managerKey]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || loading || checkingAccess || !managerKey || rosterState !== "ready" || inviteState !== "ready") return;
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    if (!cleanEmail || !cleanName || staff.some((person) => person.email?.toLowerCase() === cleanEmail)) {
      setMessage("Enter a name and a new staff email that is not already in use.");
      return;
    }
    setBusy(true);
    const { error } = await requireSupabase().from("allowed_emails").insert({
      email: cleanEmail,
      name: cleanName,
      invited_by: managerKey,
    });
    if (error) setMessage("Invitation could not be saved. Check whether it is already pending.");
    else {
      setName("");
      setEmail("");
      setMessage("Staff email approved for registration. Share the registration link below; this action does not email the person.");
      await load("invites");
    }
    setBusy(false);
  }

  async function copyInvitation(item: Invite) {
    if (checkingAccess || !managerKey || inviteState !== "ready") return;
    const draft = buildInvitationMessage(item, Date.now());
    if (!draft) {
      setMessage("This approval has expired or its expiry could not be verified.");
      return;
    }
    try {
      await navigator.clipboard.writeText(draft);
      setMessage("Invitation message copied. Paste it into the staff member’s work email or chat. Nothing was sent.");
    } catch {
      setMessage("Could not copy the message. Copy the registration link shown above instead.");
    }
  }

  async function removeInvite(value: string) {
    if (busy || loading || checkingAccess || !managerKey || inviteState !== "ready") return;
    setBusy(true);
    const { error } = await requireSupabase().from("allowed_emails").delete().eq("email", value);
    setMessage(error ? "Invitation could not be removed." : "Invitation removed.");
    if (!error) await load("invites");
    setBusy(false);
  }

  async function sendRecovery(person: Staff) {
    if (checkingAccess || !managerKey || rosterState !== "ready" || !person.email || resetBusy || Date.now() < (resetCooldowns[person.id] ?? 0)) return;
    setResetBusy(person.id);
    try {
      const { error } = await requireSupabase().auth.resetPasswordForEmail(person.email, {
        redirectTo: "https://palmstead-v2-shell.vercel.app/auth/v1/reset-password",
      });
      if (error) throw error;
      setMessage(`Reset request accepted for ${person.name}. The staff member must use the link in their own email; Management cannot see their password.`);
      setResetCooldowns((current) => ({ ...current, [person.id]: Date.now() + 60_000 }));
    } catch {
      setMessage("The reset request was rejected. Check the account email or try again later.");
    } finally {
      setResetBusy("");
    }
  }

  async function reviewWork(profileId: string, approve: boolean) {
    const reason = reviewReasons[profileId]?.trim() ?? "";
    if (loading || checkingAccess || !managerKey || rosterState !== "ready" || workReviewState !== "ready") return;
    if (reviewBusy || reason.length < 3) {
      setMessage("Enter a review reason of at least three characters.");
      return;
    }
    setReviewBusy(profileId);
    const { error } = await requireSupabase().rpc("review_staff_work_profile", {
      p_profile_id: profileId,
      p_approve: approve,
      p_note: reason,
    });
    if (error) setMessage("The work-role decision could not be saved.");
    else {
      setReviewReasons((current) => ({ ...current, [profileId]: "" }));
      setMessage(approve ? "Work roles confirmed." : "Work roles returned to staff.");
      await load("reviews");
    }
    setReviewBusy("");
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold text-2xl tracking-tight">Team roster</h1>
        <p className="text-muted-foreground text-sm">
          Invite staff and review the roster. Each person maintains their biodata in My settings.
        </p>
      </div>
      {loading && !managerKey && (
        <p role="status" className="text-muted-foreground text-sm">
          Loading team…
        </p>
      )}
      {accessError && <div role="alert" className="space-y-2 text-sm">
        <p>{accessError}</p>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>Retry team access</Button>
      </div>}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {!!managerKey && (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Staff</CardTitle>
                <CardDescription>{rosterState === "ready" ? `${staff.length} accounts in the system` : "Staff account directory"}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {rosterState === "ready" && staff.length > 0 && (
                  <div className="mb-1 grid gap-2">
                    <FieldLabel htmlFor="find-roster-staff">Find staff</FieldLabel>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      <Input id="find-roster-staff" type="search" value={rosterSearch}
                        onChange={(event) => setRosterSearch(event.target.value)}
                        placeholder="Name, work email, team or role" className="min-h-11 min-w-0 flex-1" />
                      {rosterSearch && <Button type="button" variant="outline" className="min-h-11"
                        onClick={() => setRosterSearch("")}>Clear</Button>}
                    </div>
                    {query && <p role="status" className="text-muted-foreground text-xs">
                      {visibleStaff.length} of {staff.length} accounts
                    </p>}
                  </div>
                )}
                {rosterState === "loading" ? <p role="status" className="text-muted-foreground text-sm">Loading staff…</p>
                  : rosterState === "error" ? <div role="status" className="space-y-2 text-sm">
                    <p>The staff roster could not be loaded.</p>
                    <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load("roster")}>Retry staff roster</Button>
                  </div> : !staff.length ? <p className="text-muted-foreground text-sm">No staff accounts found.</p>
                  : !visibleStaff.length ? <p className="text-muted-foreground text-sm">No staff match your search.</p>
                  : visibleStaff.map((person) => (
                  <div
                    key={person.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <span className="min-w-0">
                      <strong className="block break-words text-sm">{person.name}</strong>
                      <span className="block break-all text-muted-foreground text-xs">
                        {person.email ?? "No email"}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1">
                      <Badge variant="secondary">{person.role}</Badge>
                      <Badge variant={person.active ? "secondary" : "outline"}>
                        {person.active ? "Active staff profile" : "Inactive staff profile"}
                      </Badge>
                      {person.email && <Button type="button" size="sm" variant="outline"
                        disabled={checkingAccess || !!resetBusy || Date.now() < (resetCooldowns[person.id] ?? 0)}
                        onClick={() => void sendRecovery(person)}>
                        {resetBusy === person.id ? "Requesting…" : "Send reset link"}
                      </Button>}
                    </span>
                    {rosterState === "ready" && !checkingAccess && person.role === "agent" && person.agent_key && person.agent_key !== "company" && (
                      <div className="basis-full">
                        <StaffHandoverReview key={person.agent_key} person={person} />
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Work roles awaiting review</CardTitle>
                <CardDescription>
                  Confirm reported job and department details. Department-head Finance approval rights are assigned
                  separately in Accounting.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {workReviewState === "loading" ? <p role="status" className="text-muted-foreground text-sm">Loading work-role reviews…</p>
                  : workReviewState === "error" ? <div role="status" className="text-muted-foreground text-sm">
                    <p>Work-role reviews could not be loaded.</p>
                    <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load("reviews")}>Retry reviews</Button>
                  </div> : workReviews.length ? workReviews.map((item) => (
                  <div key={item.profile_id} className="space-y-2 rounded-md border p-3 text-sm">
                    <strong className="block break-words">
                      {staff.find((person) => person.id === item.profile_id)?.name ?? "Staff member"}
                    </strong>
                    <p className="break-words text-muted-foreground">
                      {[item.professional_title, item.sales_role && `Sales: ${item.sales_role}`,
                        item.department_name, item.head_of_department_requested && "Head of department requested"]
                        .filter(Boolean).join(" · ") || "No roles entered"}
                    </p>
                    <FieldLabel htmlFor={`review-reason-${item.profile_id}`}>Decision reason</FieldLabel>
                    <Input id={`review-reason-${item.profile_id}`} value={reviewReasons[item.profile_id] ?? ""} maxLength={500}
                      onChange={(event) => setReviewReasons((current) => ({ ...current, [item.profile_id]: event.target.value }))} />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={loading || checkingAccess || rosterState !== "ready" || !!reviewBusy} onClick={() => void reviewWork(item.profile_id, true)}>
                        Confirm
                      </Button>
                      <Button size="sm" variant="outline" disabled={loading || checkingAccess || rosterState !== "ready" || !!reviewBusy}
                        onClick={() => void reviewWork(item.profile_id, false)}>Return</Button>
                    </div>
                  </div>
                )) : <p className="text-muted-foreground text-sm">No work roles awaiting review.</p>}
              </CardContent>
            </Card>
            <Card id="invite-staff" tabIndex={-1} className="scroll-mt-4">
              <CardHeader>
                <CardTitle>Invite staff</CardTitle>
                <CardDescription>Approve a staff email, then share the registration link. Only approved emails can create an account.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={invite} className="flex flex-col gap-4">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="invite-staff-name">Full name</FieldLabel>
                      <Input
                        id="invite-staff-name"
                        value={name}
                        maxLength={120}
                        onChange={(event) => setName(event.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="invite-staff-email">Work email</FieldLabel>
                      <Input
                        id="invite-staff-email"
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                      />
                    </Field>
                  </FieldGroup>
                  {(rosterState !== "ready" || inviteState !== "ready") && <p role="status" className="text-muted-foreground text-sm">
                    Saving is available once the staff roster and pending invitations are loaded.
                  </p>}
                  <Button type="submit" disabled={busy || loading || checkingAccess || rosterState !== "ready" || inviteState !== "ready"}>
                    {busy ? "Saving…" : "Save invitation"}
                  </Button>
                </form>
                <div className="mt-4 flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm">
                  <span className="font-medium">Staff registration link</span>
                  <span className="break-all text-muted-foreground">https://palmstead-v2-shell.vercel.app/auth/v1/register</span>
                  <Button type="button" size="sm" variant="outline" className="w-fit"
                    onClick={() => void navigator.clipboard.writeText(STAFF_REGISTRATION_URL)
                      .then(() => setLinkCopied(true))
                      .catch(() => setMessage("Copy the registration link shown above."))}>
                    {linkCopied ? "Copied" : "Copy link"}
                  </Button>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Registration approvals</CardTitle>
                <CardDescription>Check when registration approvals expire. Approving an email does not send an invitation.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {inviteState === "loading" ? <p role="status" className="text-muted-foreground text-sm">Loading pending invitations…</p>
                  : inviteState === "error" ? <div role="status" className="space-y-2 text-sm">
                    <p>Pending invitations could not be loaded.</p>
                    <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load("invites")}>Retry invitations</Button>
                  </div> : invites.length ? (
                  invites.map((item) => {
                    const expiry = describeInvitationExpiry(item.expires_at, Date.now());
                    return (
                    <div
                      key={item.email}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b py-2"
                    >
                      <span className="min-w-0">
                        <strong className="block break-words text-sm">{item.name ?? "Staff invitation"}</strong>
                        <span className="block break-all text-muted-foreground text-xs">{item.email}</span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {expiry.label}{expiry.iso && <> · <time dateTime={expiry.iso}>{expiry.formatted} GMT</time></>}
                        </span>
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {expiry.label === "Expires" && (
                          <Button type="button" size="sm" variant="outline" className="min-h-10"
                            aria-label={`Copy invitation message for ${item.name ?? item.email}`}
                            disabled={busy || loading || checkingAccess}
                            onClick={() => void copyInvitation(item)}>
                            Copy invitation
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy || loading || checkingAccess}
                          onClick={() => void removeInvite(item.email)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                    );
                  })
                ) : (
                  <p className="text-muted-foreground text-sm">No registration approvals found.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

