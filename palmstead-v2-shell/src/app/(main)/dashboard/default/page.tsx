import { Suspense } from "react";
import { OrbynHome } from "./_components/orbyn/home";

export default function Page() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm">Loading Home…</p>}><OrbynHome /></Suspense>;
}
