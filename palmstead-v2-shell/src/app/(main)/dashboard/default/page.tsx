import { Suspense } from "react";
import { HomeWorkspace } from "./_components/home-workspace";

export default function Page() {
  return <Suspense fallback={<div role="status" className="py-4 text-sm text-muted-foreground">Loading Home…</div>}>
    <HomeWorkspace />
  </Suspense>;
}
