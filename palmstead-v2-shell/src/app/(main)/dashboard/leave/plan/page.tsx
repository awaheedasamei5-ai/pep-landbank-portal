import { Suspense } from "react";
import { LeavePlanScreen } from "@/webnext/features/leave/screens/LeavePlanScreen";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading annual leave plan…</p>}><LeavePlanScreen /></Suspense>;
}
