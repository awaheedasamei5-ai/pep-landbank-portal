// Serve archived bank evidence only after a fresh Finance role check.
// The browser must never receive the service credential or a reusable signed URL.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const headers = { ...cors, "Cache-Control": "no-store, private", Vary: "Authorization" };
const reply = (error: string, status: number) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "GET") return reply("Method not allowed.", 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply("Bank evidence is not configured.", 503);
  const authorization = request.headers.get("authorization") ?? "";
  if (!/^Bearer [^\s]+$/.test(authorization)) return reply("Sign in again to download bank evidence.", 401);
  const statementId = new URL(request.url).searchParams.get("statementId") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(statementId))
    return reply("Choose a valid bank statement.", 400);

  const userHeaders = { apikey: anonKey, Authorization: authorization, "Cache-Control": "no-store" };
  try {
    const identityResponse = await fetch(`${url}/auth/v1/user`, { headers: userHeaders });
    if (!identityResponse.ok) return reply("Sign in again to download bank evidence.", 401);
    const accessResponse = await fetch(`${url}/rest/v1/rpc/finance_can_view_treasury`, {
      method: "POST",
      headers: { ...userHeaders, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!accessResponse.ok || (await accessResponse.json()) !== true)
      return reply("Finance access is required to download bank evidence.", 403);

    const query = new URLSearchParams({
      select: "source_object_path,source_sha256",
      id: `eq.${statementId}`,
      limit: "1",
    });
    const statementResponse = await fetch(`${url}/rest/v1/finance_bank_statements?${query}`, { headers: userHeaders });
    if (!statementResponse.ok) return reply("Bank statement could not be read.", 503);
    const statements = (await statementResponse.json()) as Array<{
      source_object_path: string | null;
      source_sha256: string;
    }>;
    const statement = statements[0];
    if (!statement?.source_object_path) return reply("This statement has no archived source CSV.", 404);
    const objectPath = statement.source_object_path.split("/").map(encodeURIComponent).join("/");
    const sourceResponse = await fetch(`${url}/storage/v1/object/authenticated/finance-bank-statements/${objectPath}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Cache-Control": "no-store" },
    });
    if (!sourceResponse.ok) return reply("The archived source CSV could not be read.", 503);
    const bytes = new Uint8Array(await sourceResponse.arrayBuffer());
    if (!bytes.length || bytes.length > 500_000) return reply("The archived source CSV has an invalid size.", 409);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== statement.source_sha256)
      return reply("The archived CSV no longer matches its import checksum. Ask Finance to investigate.", 409);
    return new Response(bytes, {
      status: 200,
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return reply("Bank evidence is temporarily unavailable.", 503);
  }
});
