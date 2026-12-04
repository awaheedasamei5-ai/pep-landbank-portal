"use client";

import { useCallback, useEffect, useState } from "react";
import { ManagementSettingsConsole, ManagementSettingsHeading, managementConsoleStyles, MANAGEMENT_SETTINGS_CONSOLE } from "../../_components/management-settings-console";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";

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
type Invite = { email: string; name: string | null; created_at: string | null; expires_at?: string | null };

export function TeamSettings() {
  const [managerKey, setManagerKey] = useState("");
  const [staff, setStaff] = useState<Staff[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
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

  const load = useCallback(async () => {
    const client = requireSupabase();
    const { data: auth, error: authError } = await client.auth.getUser();
    if (authError || !auth.user) throw new Error("Sign in to review the team roster.");
    const { data: manager, error: managerError } = await client
      .from("profiles")
      .select("agent_key,role,active")
      .eq("id", auth.user.id)
      .single();
    if (managerError || manager?.role !== "manager" || manager.active !== true) {
      throw new Error("Only active Management can manage staff accounts.");
    }
    const [people, pending, workPending] = await Promise.all([
      client.from("profiles").select("id,agent_key,name,email,role,active,department,position").order("name"),
      client.from("allowed_emails").select("email,name,created_at").order("created_at", { ascending: false }),
      client.from("staff_work_profiles")
        .select("profile_id,professional_title,sales_role,department_name,head_of_department_requested,status,submitted_at")
        .eq("status", "pending")
        .order("submitted_at"),
    ]);
    if (people.error || pending.error || workPending.error) throw new Error("The team roster could not be loaded.");
    setManagerKey(manager.agent_key);
    setStaff((people.data ?? []) as Staff[]);
    setInvites((pending.data ?? []) as Invite[]);
    setWorkReviews((workPending.data ?? []) as WorkReview[]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load()
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "The team roster could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !managerKey) return;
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
      await load();
    }
    setBusy(false);
  }

  async function removeInvite(value: string) {
    if (busy) return;
    setBusy(true);
    const { error } = await requireSupabase().from("allowed_emails").delete().eq("email", value);
    setMessage(error ? "Invitation could not be removed." : "Invitation removed.");
    if (!error) await load();
    setBusy(false);
  }

  async function sendRecovery(person: Staff) {
    if (!person.email || resetBusy || Date.now() < (resetCooldowns[person.id] ?? 0)) return;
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
      await load();
    }
    setReviewBusy("");
  }

  const showConsole = MANAGEMENT_SETTINGS_CONSOLE && !!managerKey && !loading;
  return (
    <div className={showConsole ? managementConsoleStyles.workspace : undefined}>
      <div className={showConsole ? managementConsoleStyles.columns : undefined}>
        {showConsole && <ManagementSettingsConsole current="people" navigationPaused={busy || !!resetBusy || !!reviewBusy} />}
        <div className={`flex min-w-0 flex-col gap-5 ${showConsole ? managementConsoleStyles.pane : ""}`}>
          {showConsole && <ManagementSettingsHeading current="people" />}
      <div className={`flex flex-col gap-1 ${showConsole ? managementConsoleStyles.legacyTitle : ""}`}>
        <h1 className="font-semibold text-2xl tracking-tight">Team roster</h1>
        <p className="text-muted-foreground text-sm">
          Invite staff and review the roster. Each person maintains their biodata in My settings.
        </p>
      </div>
      {loading && (
        <p role="status" className="text-muted-foreground text-sm">
          Loading team…
        </p>
      )}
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
                <CardDescription>{staff.length} accounts in the system</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {staff.map((person) => (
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
                        {person.active ? "Active" : "Inactive"}
                      </Badge>
                      {person.email && <Button type="button" size="sm" variant="outline"
                        disabled={!!resetBusy || Date.now() < (resetCooldowns[person.id] ?? 0)}
                        onClick={() => void sendRecovery(person)}>
                        {resetBusy === person.id ? "Requesting…" : "Send reset link"}
                      </Button>}
                    </span>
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
                {workReviews.length ? workReviews.map((item) => (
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
                      <Button size="sm" disabled={!!reviewBusy} onClick={() => void reviewWork(item.profile_id, true)}>
                        Confirm
                      </Button>
                      <Button size="sm" variant="outline" disabled={!!reviewBusy}
                        onClick={() => void reviewWork(item.profile_id, false)}>Return</Button>
                    </div>
                  </div>
                )) : <p className="text-muted-foreground text-sm">No work roles awaiting review.</p>}
              </CardContent>
            </Card>
            <Card>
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
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Save invitation"}
                  </Button>
                </form>
                <div className="mt-4 flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm">
                  <span className="font-medium">Staff registration link</span>
                  <span className="break-all text-muted-foreground">https://palmstead-v2-shell.vercel.app/auth/v1/register</span>
                  <Button type="button" size="sm" variant="outline" className="w-fit"
                    onClick={() => void navigator.clipboard.writeText("https://palmstead-v2-shell.vercel.app/auth/v1/register")
                      .then(() => setLinkCopied(true))
                      .catch(() => setMessage("Copy the registration link shown above."))}>
                    {linkCopied ? "Copied" : "Copy link"}
                  </Button>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Pending invitations</CardTitle>
                <CardDescription>Remove invitations that should no longer be used.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {invites.length ? (
                  invites.map((item) => (
                    <div
                      key={item.email}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b py-2"
                    >
                      <span className="min-w-0">
                        <strong className="block break-words text-sm">{item.name ?? "Staff invitation"}</strong>
                        <span className="block break-all text-muted-foreground text-xs">{item.email}</span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void removeInvite(item.email)}
                      >
                        Remove
                      </Button>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">No pending invitations.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
