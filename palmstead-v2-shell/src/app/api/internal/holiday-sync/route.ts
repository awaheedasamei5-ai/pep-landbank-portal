import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { stageBatches } from "@/lib/holiday-sync/source";

export const runtime = "nodejs";
export const maxDuration = 90;
export const dynamic = "force-dynamic";

const digest = (value: string) => createHash("sha256").update(value).digest();
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16 || !timingSafeEqual(digest(supplied),digest("Bearer "+secret))) {
    return reply({ error: "Unauthorized" },401);
  }
  // Hosted pilot stages evidence only. No timetable, query param or request body
  // can allow this route to change a live holiday date.
  if (process.env.VERCEL_ENV !== "production" || process.env.PALMSTEAD_HOLIDAY_SYNC !== "stage") {
    return reply({ status: "paused" },202);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return reply({ error:"Holiday sync not configured" },503);
  try {
    const batches = await stageBatches(new Date());
    const client = createClient(url,key,{ auth:{ persistSession:false, autoRefreshToken:false } });
    const results = await Promise.all(batches.map(async (batch) => {
      const result = await client.rpc("sync_verified_ghana_calendar",batch.rpc).abortSignal(AbortSignal.timeout(8_000));
      return { year:batch.rpc.p_year,status:result.error?"database_unavailable":batch.rpc.p_candidates?"evidence_sent":"source_unavailable",
        uncertain_notices:batch.unparsed_notices };
    }));
    return reply({ results },results.some((r) => r.status==="database_unavailable")?503:200);
  } catch {
    return reply({ error:"Holiday sync temporarily unavailable" },503);
  }
}
