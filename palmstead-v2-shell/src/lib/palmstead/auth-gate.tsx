"use client";

import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { safeOperationsReminderFragment } from "@/app/(main)/dashboard/_components/operations-reminder-cue-model";
import { supabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { rememberDailyReportReturn } from "./auth-return";
import { QueryProvider } from "./query-provider";

function loginWithRedirect(pathname: string, search: string): string {
  const current = search ? `${pathname}?${search}` : pathname;
  if (!current || current === "/dashboard/default") return "/auth/v1/login";
  return `/auth/v1/login?redirect=${encodeURIComponent(current)}`;
}

function SessionShell({ retry }: { retry?: () => void }) {
  return (
    <div className="min-h-dvh bg-background p-4 sm:p-6" role="status">
      {retry ? <div className="mx-auto max-w-6xl rounded-lg border p-4">
        <p>Could not verify your Palmstead session. Check your connection and try again.</p>
        <button type="button" className="mt-3 rounded-md border px-4 py-2" onClick={retry}>Retry</button>
      </div> : <>
        <span className="sr-only">Checking your session…</span>
        <div aria-hidden="true" className="mx-auto max-w-6xl space-y-6">
          <div className="h-10 w-full rounded-lg bg-muted" />
          <div className="h-24 w-full rounded-lg bg-muted" />
        </div>
      </>}
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  return <Suspense fallback={<SessionShell />}><AuthGateInner>{children}</AuthGateInner></Suspense>;
}

function AuthGateInner({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const location = useRef({ pathname, search });
  useEffect(() => { location.current = { pathname, search }; }, [pathname, search]);

  const profile = useAuthStore((s) => s.profile);
  const [state, setState] = useState<"checking" | "ready" | "error">("checking");
  const [verifiedActor, setVerifiedActor] = useState<string | null>(null);
  const retry = useRef<(() => void) | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client) { setState("ready"); return; }
    let generation = 0;
    let actor: string | null = null;
    let pending: ReturnType<typeof setTimeout> | undefined;

    function clearProfile() {
      useAuthStore.setState({ profile: null });
      setVerifiedActor(null);
      setState("checking");
    }

    function goToLogin(withReturn: boolean) {
      const current = location.current;
      rememberDailyReportReturn(current.pathname);
      const target = current.search ? `${current.pathname}?${current.search}` : current.pathname;
      const fragment = withReturn ? safeOperationsReminderFragment(target, window.location.hash) : "";
      router.replace(withReturn ? loginWithRedirect(current.pathname, current.search) + fragment : "/auth/v1/login");
    }

    async function verify(run: number) {
      if (!client || generation !== run) return;
      try {
        const { data: { session }, error: sessionError } = await client.auth.getSession();
        if (generation !== run) return;
        if (sessionError) throw sessionError;
        if (!session) { actor = null; goToLogin(true); return; }
        actor = session.user.id;
        const { data: row, error } = await client.from("profiles")
          .select("agent_key,name,role,email,active,signature_data,phone")
          .eq("id", actor).maybeSingle();
        if (generation !== run) return;
        if (error) throw error;
        if (!row || row.active === false) {
          goToLogin(false);
          return;
        }
        useAuthStore.getState().loginLive({
          key: row.agent_key, name: row.name, role: row.role ?? "agent",
          email: row.email ?? undefined, active: row.active ?? true,
          signatureData: row.signature_data ?? null, phone: row.phone ?? undefined,
        });
        setVerifiedActor(actor);
        setState("ready");
      } catch {
        if (generation === run) setState("error");
      }
    }

    function schedule() {
      const run = ++generation;
      clearTimeout(pending);
      clearProfile();
      // Do not call provider methods synchronously from its auth callback.
      pending = setTimeout(() => void verify(run), 0);
    }

    retry.current = schedule;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        generation++;
        clearTimeout(pending);
        actor = null;
        clearProfile();
        goToLogin(false);
      } else if (event === "SIGNED_IN" && session?.user.id && session.user.id !== actor) {
        actor = session.user.id;
        schedule();
      }
    });
    schedule();
    return () => {
      generation++;
      clearTimeout(pending);
      subscription.unsubscribe();
      retry.current = null;
    };
  }, [router]);

  if (state === "error") return <SessionShell retry={() => retry.current?.()} />;
  if (state !== "ready" || (supabase && !profile)) return <SessionShell />;
  // A dashboard cache must never survive an authenticated actor change.
  // Public pages retain their separate root provider.
  return verifiedActor ? <QueryProvider key={verifiedActor}>{children}</QueryProvider> : <>{children}</>;
}
