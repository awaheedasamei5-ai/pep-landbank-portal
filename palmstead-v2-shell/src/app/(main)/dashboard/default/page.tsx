import { Suspense } from "react";
import { VisionHomePreview } from "./_components/vision/vision-home-preview";

export default function Page() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm">Loading Home…</p>}><VisionHomePreview /></Suspense>;
}
