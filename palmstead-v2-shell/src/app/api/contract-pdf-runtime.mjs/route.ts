import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-static";

// Load the installed browser module directly. Bundling its legacy ESM into
// the full dashboard can change its export wrapper in development builds.
export async function GET() {
  const vendor = await readFile(join(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.min.mjs"), "utf8");
  return new Response(vendor + "\n;globalThis.palmsteadContractPdfRuntime = globalThis.pdfjsLib;\n", {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
