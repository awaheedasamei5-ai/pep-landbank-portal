import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { recoveryConfig } from "./recovery-config";
import { VerifiedRecoveryScreen } from "./verified-recovery-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reset your Palmstead password", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function VerifiedRecoveryPage() {
  const config = recoveryConfig(process.env);
  if (!config) notFound();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <section className="grid w-full max-w-md gap-4" aria-labelledby="recovery-title">
        <h1 className="text-2xl font-semibold" id="recovery-title">Reset your Palmstead password</h1>
        <VerifiedRecoveryScreen {...config} />
      </section>
    </main>
  );
}
