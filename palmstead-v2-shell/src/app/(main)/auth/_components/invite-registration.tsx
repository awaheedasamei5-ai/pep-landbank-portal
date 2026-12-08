"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";

export function InviteRegistration() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<"register" | "confirm" | "signed-in">("register");
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [showResendForm, setShowResendForm] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "requested" | "failed">("idle");
  const [cooling, setCooling] = useState(false);
  const activeRequest = useRef(false);
  const nextResendAt = useRef(0);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!cooling) return;
    const timer = window.setTimeout(() => setCooling(false), Math.max(0, nextResendAt.current - Date.now()));
    return () => window.clearTimeout(timer);
  }, [cooling]);

  async function resend(address: string) {
    const destination = address.trim().toLowerCase();
    if (!destination || activeRequest.current || Date.now() < nextResendAt.current) return;
    activeRequest.current = true;
    setResending(true);
    setResendState("idle");
    try {
      const { error } = await requireSupabase().auth.resend({ type: "signup", email: destination });
      if (error) throw error;
      setResendState("requested");
    } catch {
      setResendState("failed");
    } finally {
      nextResendAt.current = Date.now() + 60_000;
      activeRequest.current = false;
      setResending(false);
      setCooling(true);
    }
  }

  async function register(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRequest.current || result !== "register") return;
    if (password.length < 12 || password !== confirm) {
      setMessage("Use at least 12 characters and make sure the passwords match.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return;
    activeRequest.current = true;
    setPending(true);
    setMessage("");
    try {
      const { data, error } = await requireSupabase().auth.signUp({ email: cleanEmail, password });
      if (error) throw error;
      setSubmittedEmail(cleanEmail);
      setResult(data.session ? "signed-in" : "confirm");
      if (!data.session) {
        nextResendAt.current = Date.now() + 60_000;
        setCooling(true);
      }
      setPassword("");
      setConfirm("");
    } catch {
      // A rejected sign-up must not look like a delivered confirmation email.
      // Do not disclose whether this address is invited or already registered.
      setMessage("Account creation was not completed. Check your invitation and password, then try again or contact Management.");
    } finally {
      activeRequest.current = false;
      setPending(false);
    }
  }

  if (result === "signed-in") {
    return (
      <div className="grid gap-3">
        <p role="status" className="text-muted-foreground text-sm">You’re signed in. Continue to your staff workspace.</p>
        <Button asChild className="min-h-11"><Link href="/dashboard">Continue to Palmstead</Link></Button>
      </div>
    );
  }

  function switchForm(show: boolean) {
    if (activeRequest.current) return;
    setShowResendForm(show);
    setPassword("");
    setConfirm("");
    setMessage("");
    setResendState("idle");
  }

  const resendFeedback = (
    <>
      {resendState === "requested" && <p role="status" className="text-sm">Request received. If a confirmation is still needed, check your work email. This doesn’t confirm delivery.</p>}
      {resendState === "failed" && <p role="alert" className="text-sm">The confirmation request didn’t go through. Wait a minute and retry, or contact Management.</p>}
      {cooling && !resending && <p className="text-muted-foreground text-sm">You can resend after one minute.</p>}
    </>
  );

  if (result === "confirm") {
    return (
      <section className="grid gap-3" aria-label="Confirm your work email">
        <h2 className="font-medium">Check your work email</h2>
        <p className="text-muted-foreground text-sm">If your registration was accepted, use the confirmation link in your work inbox. Check spam too.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => { void resend(submittedEmail); }} disabled={resending || cooling}>
            {resending ? "Requesting…" : "Resend confirmation"}
          </Button>
          <Button asChild variant="ghost" className="min-h-11"><Link href="/auth/v1/login">Go to sign in</Link></Button>
        </div>
        {resendFeedback}
      </section>
    );
  }

  if (showResendForm) {
    return (
      <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void resend(email); }}>
        <h2 className="font-medium">Resend your confirmation</h2>
        <p className="text-sm text-muted-foreground">Enter the work email you used to register. You don’t need to enter your password again.</p>
        <Field>
          <FieldLabel htmlFor="resend-work-email">Work email</FieldLabel>
          <Input id="resend-work-email" type="email" autoComplete="email" required readOnly={resending} value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={!email.trim() || resending || cooling}>{resending ? "Requesting…" : "Resend confirmation"}</Button>
        {resendFeedback}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" className="min-h-11" disabled={resending} onClick={() => switchForm(false)}>Back to registration</Button>
          <Button asChild variant="ghost" className="min-h-11"><Link href="/auth/v1/login">Go to sign in</Link></Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={register} className="flex flex-col gap-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="invite-email">Invited staff email</FieldLabel>
          <Input
            id="invite-email"
            type="email"
            autoComplete="email"
            required
            readOnly={pending}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="invite-password">New password</FieldLabel>
          <Input
            id="invite-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            readOnly={pending}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="invite-confirm">Confirm password</FieldLabel>
          <Input
            id="invite-confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            readOnly={pending}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
      </FieldGroup>
      <Button type="submit" disabled={pending}>
        {pending ? "Creating account…" : "Create staff account"}
      </Button>
      {message && (
        <p role="alert" className="text-destructive text-sm">
          {message}
        </p>
      )}
      <Button type="button" variant="ghost" className="min-h-11 h-auto whitespace-normal" disabled={pending} onClick={() => switchForm(true)}>
        Already registered? Resend confirmation
      </Button>
    </form>
  );
}
