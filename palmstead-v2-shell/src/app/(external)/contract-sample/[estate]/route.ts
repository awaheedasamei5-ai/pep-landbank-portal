import { buildContractSamplePdf } from "@/webnext/features/contracts/lib/contractSamplePdf";
import { sampleContractEstate, sampleContractFilename } from "@/webnext/features/contracts/lib/contractSampleFiles";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ estate: string }> }) {
  const estate = sampleContractEstate((await params).estate);
  if (!estate) return new Response("Sample not found.", { status: 404 });
  let pdf: ArrayBuffer;
  try {
    pdf = (await buildContractSamplePdf(estate)).output("arraybuffer");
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
