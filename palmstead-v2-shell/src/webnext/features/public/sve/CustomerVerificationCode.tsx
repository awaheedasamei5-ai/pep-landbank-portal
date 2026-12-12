"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const sveCustomerCodeEnabled = process.env.NEXT_PUBLIC_SVE_CUSTOMER_CODE === "true";
export type SveCustomerProof = { client: SupabaseClient; confirmedAt: number };

function normalizeMobile(input: string): string | null {
  if (input.length > 40 || !/^[+0-9() .-]+$/.test(input)) return null;
  const value = input.replace(/[^0-9]/g, "");
  if (/^0[25][0-9]{8}$/.test(value)) return "233" + value.slice(1);
  if (/^233[25][0-9]{8}$/.test(value)) return value;
  if (/^00233[25][0-9]{8}$/.test(value)) return value.slice(2);
  return null;
}

function isolatedCustomerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "palmstead-sve-customer" },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }) },
  });
}

export function CustomerVerificationCode({ token, capability, version, alreadyAccepted = false, onProof }: {
  token: string;
  capability: string;
  version: string;
  alreadyAccepted?: boolean;
  onProof: (proof: SveCustomerProof | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [pendingFor, setPendingFor] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const active = useRef(true);
  const busy = useRef(false);
  const cycle = useRef(0);
  const memoryClient = useRef<SupabaseClient | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  async function requestCode() {
    if (busy.current || cooldown) return;
    const mobile = pendingFor ?? normalizeMobile(phone);
    if (!mobile) { setMessage("Enter the Ghana mobile number used for this visit."); return; }
    const attempt = ++cycle.current;
    busy.current = true;
    setWorking(true);
    setMessage("");
    try {
      const result = await fetch("/api/visit-feedback/customer-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, capability, version, mobile }),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (!active.current || cycle.current !== attempt) return;
      if (result.status !== 202) {
        setMessage("Code requests aren’t available right now. You can still leave feedback.");
        return;
      }
      setPendingFor(mobile);
      setCode("");
      setMessage("If this invitation and number are eligible, a code will arrive by SMS.");
      setCooldown(true);
      timer.current = window.setTimeout(() => setCooldown(false), 90_000);
    } catch {
      if (active.current && cycle.current === attempt) setMessage("Could not request a code. You can still leave feedback.");
    } finally {
      if (cycle.current === attempt) {
        busy.current = false;
        if (active.current) setWorking(false);
      }
    }
  }

  async function verifyCode() {
    if (busy.current || !pendingFor || !/^\d{6,8}$/.test(code)) {
      if (!busy.current) setMessage("Enter the code from your text message.");
      return;
    }
    const client = memoryClient.current ?? isolatedCustomerClient();
    if (!client) { setMessage("Verification isn’t available. You can still leave feedback."); return; }
    memoryClient.current = client;
    const attempt = ++cycle.current;
    busy.current = true;
    setWorking(true);
    try {
      const { data, error } = await client.auth.verifyOtp({ phone: "+" + pendingFor, token: code, type: "sms" });
      if (!active.current || cycle.current !== attempt) return;
      setCode("");
      if (error || !data.session) {
        setMessage("That code could not be confirmed. Try again or continue without it.");
        return;
      }
      setAccepted(true);
      setMessage("");
      onProof({ client, confirmedAt: Date.now() });
    } catch {
      if (active.current && cycle.current === attempt) setMessage("Could not confirm the code. You can still leave feedback.");
    } finally {
      if (cycle.current === attempt) {
        busy.current = false;
        if (active.current) setWorking(false);
      }
    }
  }

  if (accepted || alreadyAccepted) return <p className="text-sm text-muted-foreground" role="status">
    Phone code accepted. You can continue reviewing your feedback.
  </p>;
  if (!open) return (
    <div className="space-y-2">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Verify with a phone code</Button>
      <p className="text-sm text-muted-foreground">Optional. You can leave feedback without verifying.</p>
    </div>
  );
  return (
    <section className="grid gap-2" aria-label="Verify visit phone number">
      {!pendingFor ? <>
        <label className="text-sm font-medium" htmlFor="sve-code-phone">Mobile number used for this visit</label>
        <Input id="sve-code-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={40}
          value={phone} disabled={working} onChange={(event) => setPhone(event.target.value)} />
        <Button type="button" className="justify-self-start" disabled={working} onClick={() => void requestCode()}>Send code</Button>
      </> : <>
        <label className="text-sm font-medium" htmlFor="sve-customer-code">SMS code</label>
        <Input id="sve-customer-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
          value={code} disabled={working} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={working} onClick={() => void verifyCode()}>Verify code</Button>
          <Button type="button" variant="outline" disabled={working || cooldown} onClick={() => void requestCode()}>Resend code</Button>
        </div>
      </>}
      {message && <p className="text-sm text-muted-foreground" role="status">{message}</p>}
      <Button type="button" variant="ghost" className="justify-self-start" onClick={() => {
        cycle.current++;
        busy.current = false;
        setWorking(false);
        setOpen(false);
        setPendingFor(null);
        setPhone("");
        setCode("");
        setMessage("");
        setCooldown(false);
        window.clearTimeout(timer.current);
        memoryClient.current = null;
        onProof(null);
      }}>Continue without verification</Button>
    </section>
  );
}
