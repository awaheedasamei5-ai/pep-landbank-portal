"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createIsolatedRecoveryAuth } from "./recovery-auth-adapter";
import { makeRecoveryFlow, readRecoveryHash } from "./verified-recovery";

type State = "checking" | "confirm" | "verified" | "writing" | "done" | "closed";

export function VerifiedRecoveryScreen({ url, publishableKey }: { url: string; publishableKey: string }) {
  const read = useRef(false);
  const token = useRef<string | null>(null);
  const busy = useRef(false);
  const flow = useRef<ReturnType<typeof makeRecoveryFlow> | null>(null);
  const [state, setState] = useState<State>("checking");
  const [password, setPassword] = useState("");
  const [match, setMatch] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const { hash, pathname, search } = window.location;
    if (hash || search) window.history.replaceState(window.history.state, "", pathname);
    token.current = search ? null : readRecoveryHash(hash);
    if (token.current) setState("confirm");
    else {
      setState("closed");
      setMessage("This link is missing or invalid. Request a fresh link below.");
    }
  }, []);

  async function verify() {
    if (!token.current || busy.current || state !== "confirm") return;
    busy.current = true;
    const secret = token.current;
    token.current = null;
    setState("checking");
    try {
      flow.current = makeRecoveryFlow(createIsolatedRecoveryAuth(url, publishableKey));
      if (await flow.current.verify(secret)) {
        setState("verified");
        return;
      }
    } catch { /* Never display or record provider responses containing sensitive context. */ }
    finally { busy.current = false; }
    flow.current = null;
    setState("closed");
    setMessage("This link could not be verified. Request a fresh link below.");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "verified" || !flow.current || busy.current) return;
    busy.current = true;
    setMessage("");
    setState("writing");
    let succeeded = false;
    try {
      const result = await flow.current.save(password, match);
      if (result === "invalid") {
        setMessage("Use at least 12 characters and make sure both passwords match.");
        setState("verified");
        return;
      }
      if (result === "changed" || result === "changed-cleanup-unconfirmed") {
        succeeded = true;
        setMessage(result === "changed"
          ? "Password changed. Sign in to Palmstead with the new password."
          : "Password changed, but the recovery session could not be closed. Close this tab before signing in again.");
      } else if (result === "unavailable") setMessage("Recovery verification is no longer valid. Request a new reset link.");
      else setMessage("The change was not confirmed. Try signing in to Palmstead before requesting a new link.");
    } catch {
      setMessage("The change was not confirmed. Try signing in to Palmstead before requesting a new link.");
    } finally { busy.current = false; }
    flow.current = null;
    setPassword("");
    setMatch("");
    setState(succeeded ? "done" : "closed");
  }

  return (
    <div className="grid gap-4">
      {state === "checking" && <p role="status">Checking reset link…</p>}
      {state === "confirm" && <Button type="button" className="min-h-11" onClick={() => { void verify(); }}>Verify reset link</Button>}
      {(state === "verified" || state === "writing") && (
        <form onSubmit={save} className="grid gap-3">
          <label htmlFor="recovery-new-password" className="text-sm font-medium">New password</label>
          <Input id="recovery-new-password" type="password" autoComplete="new-password" minLength={12} required
            value={password} readOnly={state === "writing"} onChange={(event) => setPassword(event.target.value)} />
          <label htmlFor="recovery-confirm-password" className="text-sm font-medium">Confirm new password</label>
          <Input id="recovery-confirm-password" type="password" autoComplete="new-password" minLength={12} required
            value={match} readOnly={state === "writing"} onChange={(event) => setMatch(event.target.value)} />
          <Button type="submit" className="min-h-11" disabled={state === "writing"}>{state === "writing" ? "Updating…" : "Update password"}</Button>
        </form>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {state === "closed" && <Link className="text-primary text-sm hover:underline" href="/auth/v1/forgot-password">Request a fresh link</Link>}
      {state === "done" && <Link className="text-primary text-sm hover:underline" href="/auth/v1/login">Back to sign in</Link>}
    </div>
  );
}
