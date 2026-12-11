import { Suspense } from "react";
import { StaffWorkspaceScreen } from "./_components/staff-workspace-screen";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div aria-busy="true">
          <h1 className="font-heading font-semibold text-2xl tracking-tight">Staff Commons</h1>
          <p role="status" className="mt-1 text-sm text-muted-foreground">Loading Staff Commons…</p>
        </div>
      }
    >
      <StaffWorkspaceScreen />
    </Suspense>
  );
}
