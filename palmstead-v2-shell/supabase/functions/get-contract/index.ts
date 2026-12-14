import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = new URL(req.url);
  const download = req.method === "GET" && url.searchParams.get("download") === "1";
  const token = req.method === "GET"
    ? url.searchParams.get("token")
    : (await req.json().catch(() => null))?.token;
  if (typeof token !== "string" || !token || token.length > 128) {
    return json({ error: "Missing or invalid token" }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Contract sharing is unavailable" }, 503);

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: path, error } = await admin.rpc("resolve_deliverable_contract_link", { p_token: token });
  if (error) return json({ error: "Contract lookup failed" }, 503);
  if (!path) return json({ error: "not_found" }, download ? 404 : 200);

  if (!download) {
    const deliveryUrl = new URL("/functions/v1/get-contract", supabaseUrl);
    deliveryUrl.searchParams.set("token", token);
    deliveryUrl.searchParams.set("download", "1");
    return json({ url: deliveryUrl.toString() });
  }

  const { data: pdf, error: downloadError } = await admin.storage.from("contract-pdfs").download(path);
  if (downloadError || !pdf) return json({ error: "Could not open the contract file" }, 503);

  // The download can take long enough for an allocation or link to be
  // revoked. Check that the same PDF is still authorized before serving it.
  const { data: currentPath, error: recheckError } = await admin.rpc("resolve_deliverable_contract_link", { p_token: token });
  if (recheckError) return json({ error: "Contract lookup failed" }, 503);
  if (currentPath !== path) return json({ error: "not_found" }, 404);

  return new Response(pdf.stream(), {
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="contract-of-sale.pdf"',
      "X-Content-Type-Options": "nosniff",
    },
  });
});
