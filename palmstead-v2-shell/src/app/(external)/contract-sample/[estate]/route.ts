import { buildContractSamplePdf } from "@/webnext/features/contracts/lib/contractSamplePdf";
import { sampleContractEstate, sampleContractFilename } from "@/webnext/features/contracts/lib/contractSampleFiles";

import { createSamplePdfSingleFlight } from "@/webnext/features/contracts/lib/contractSampleSingleFlight";

export const runtime = "nodejs";

// Public reading-only samples share concurrent rendering work within one warm
// instance. Successes and failures are both discarded when rendering settles.
const loadSamplePdf = createSamplePdfSingleFlight(async estate =>
  (await buildContractSamplePdf(estate)).output("arraybuffer"),
);

export async function GET(_request: Request, { params }: { params: Promise<{ estate: string }> }) {
  const estate = sampleContractEstate((await params).estate);
  if (!estate) return new Response("Sample not found.", { status: 404 });
  let pdf: ArrayBuffer;
  try {
    pdf = await loadSamplePdf(estate);
  } catch {
    return new Response("The sample contract is temporarily unavailable.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${sampleContractFilename(estate)}"`,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
