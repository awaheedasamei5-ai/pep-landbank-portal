import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// A public receipt token is usable only while its payment remains approved.
// The service key stays on the server; anonymous visitors receive a short-lived URL.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "GET" && request.method !== "POST")
    return json({ error: "method_not_allowed" }, 405);

  let token: string | undefined;
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    token = typeof body?.token === "string" ? body.token : undefined;
  } else {
    token = new URL(request.url).searchParams.get("token") ?? undefined;
  }
  if (!token || token.length > 256) return json({ error: "Missing token" }, 400);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Receipt sharing is unavailable" }, 500);
  const admin = createClient(url, serviceKey);

  const { data: link, error: linkError } = await admin.from("receipt_share_links")
    .select("storage_path,payment_id").eq("token", token).maybeSingle();
  if (linkError) return json({ error: "Receipt lookup failed" }, 500);
  if (!link) return json({ error: "not_found" });

  const { data: payment, error: paymentError } = await admin.from("payments")
    .select("status").eq("id", link.payment_id).maybeSingle();
  if (paymentError) return json({ error: "Receipt lookup failed" }, 500);
  if (!payment || payment.status !== "approved") return json({ error: "not_found" });

  const { data: signed, error: signError } = await admin.storage.from("payment-receipts")
    .createSignedUrl(link.storage_path, 300);
  if (signError || !signed) return json({ error: "Could not prepare the receipt file" }, 500);
  return json({ url: signed.signedUrl });
});

