import { Suspense } from "react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowLeft } from "lucide-react";
import { HandoverScreen } from "./_components/handover-screen";

export default function HandoverPage() {
  return <div className="min-w-0 space-y-3">
    <Link href="/dashboard/staff-hub" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft size={15} aria-hidden="true"/>Staff Hub</Link>
    <Suspense fallback={<p role="status">Loading pipeline handover…</p>}><HandoverScreen/></Suspense>
  </div>;
}
