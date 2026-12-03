import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";

const headers = { "Cache-Control": "private, no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" };

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return Response.json({ error: "Report unavailable" }, { status: 503, headers });
  let token: unknown;
  try { token = (await request.json()).token; } catch { /* Invalid request. */ }
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token))
    return Response.json({ error: "Report unavailable" }, { status: 404, headers });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: link, error } = await db.from("sales_daily_digest_pdf_links")
    .select("run_id,recipient_id").eq("token_hash", hash).is("revoked_at", null)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) return Response.json({ error: "Report unavailable" }, { status: 503, headers });
  if (!link) return Response.json({ error: "Report unavailable" }, { status: 404, headers });
  const [{ data: recipient, error: recipientError }, { data: run, error: runError }] = await Promise.all([
    db.from("profiles").select("active,role").eq("id", link.recipient_id).maybeSingle(),
    db.from("sales_daily_digest_runs").select("id,local_date,kind,generated_at,snapshot").eq("id", link.run_id).maybeSingle(),
  ]);
  if (recipientError || runError) return Response.json({ error: "Report unavailable" }, { status: 503, headers });
  if (!recipient?.active || recipient.role !== "manager" || !run)
    return Response.json({ error: "Report unavailable" }, { status: 404, headers });
  return Response.json({ run }, { headers });
});
