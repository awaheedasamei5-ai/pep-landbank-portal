import { buildSalesDailyDigestPdf } from "@/webnext/shared/lib/salesDailyDigestPdf";
import type { DigestRun } from "@/webnext/shared/lib/salesDailyDigest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[0-9a-f]{64}$/.test(token))
    return new Response("This PDF link is unavailable or has expired.", { status: 404, headers: privateHeaders });
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return new Response("Report service unavailable.", { status: 503, headers: privateHeaders });
  try {
    const lookup = await fetch(`${supabaseUrl}/functions/v1/get-sales-daily-pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anonKey },
      body: JSON.stringify({ token }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!lookup.ok) return new Response("This PDF link is unavailable or has expired.", {
      status: lookup.status === 404 ? 404 : 503, headers: privateHeaders,
    });
    const { run } = await lookup.json() as { run: DigestRun };
    if (!run?.snapshot?.staff || !Array.isArray(run.snapshot.staff) || !/^\d{4}-\d{2}-\d{2}$/.test(run.local_date))
      return new Response("Report data unavailable.", { status: 503, headers: privateHeaders });
    let logo: string | null = null;
    try {
      const asset = await fetch(new URL("/trulander-logo.png", request.url), { cache: "no-store" });
      if (asset.ok) logo = `data:image/png;base64,${Buffer.from(await asset.arrayBuffer()).toString("base64")}`;
    } catch { /* The PDF remains readable with its text brand. */ }
    const document = await buildSalesDailyDigestPdf(run, "Palmstead Management", logo);
    const filename = `Palmstead-daily-${run.kind}-${run.local_date}.pdf`;
    return new Response(document.output("arraybuffer"), {
      status: 200,
      headers: { ...privateHeaders, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${filename}"` },
    });
  } catch {
    return new Response("Report service unavailable.", { status: 503, headers: privateHeaders });
  }
}
