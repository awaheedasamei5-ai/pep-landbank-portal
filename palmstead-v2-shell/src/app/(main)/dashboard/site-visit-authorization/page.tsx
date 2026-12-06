import { Suspense } from "react";
import { SiteVisitAuthScreen } from "@/webnext/features/site-visit-auth/screens/SiteVisitAuthScreen";

export default function Page() {
  return <Suspense fallback={<p role="status">Opening Site Visit Authorization…</p>}><SiteVisitAuthScreen /></Suspense>;
}
