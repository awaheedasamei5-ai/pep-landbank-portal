import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RecoveryPilotScreen } from "./recovery-pilot-screen";
import { readRecoveryPilotConfig } from "./recovery-pilot-config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Test password reset", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function PasswordRecoveryPilot() {
  const config = readRecoveryPilotConfig(process.env);
  if (!config) notFound();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <section className="grid w-full max-w-md gap-4" aria-labelledby="recovery-title">
        <p className="text-sm font-medium text-muted-foreground">Test environment · Fictional accounts only</p>
        <h1 className="text-2xl font-semibold" id="recovery-title">Reset your password</h1>
        <RecoveryPilotScreen {...config} />
      </section>
    </main>
  );
}
