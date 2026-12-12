import { parseBankStatement, type BankStatementImportLine } from "../_shared/bank-statement-csv.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

type ImportRequest = {
  vaultId?: unknown;
  periodStart?: unknown;
  periodEnd?: unknown;
  openingBalance?: unknown;
  closingBalance?: unknown;
  sourceName?: unknown;
  sourceObjectPath?: unknown;
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply({ error: "Bank import is not configured." }, 503);
  const authorization = request.headers.get("authorization") ?? "";
  if (!/^Bearer [^\s]+$/.test(authorization)) return reply({ error: "Sign in again to import a statement." }, 401);
  const userHeaders = { apikey: anonKey, Authorization: authorization };
  try {
    const identityResponse = await fetch(`${url}/auth/v1/user`, { headers: userHeaders });
    if (!identityResponse.ok) return reply({ error: "Sign in again to import a statement." }, 401);
    const identity = await identityResponse.json() as { id?: string };
    const actor = identity.id;
    if (!actor || !/^[0-9a-f-]{36}$/.test(actor)) return reply({ error: "Invalid account." }, 401);
    const accessResponse = await fetch(`${url}/rest/v1/rpc/finance_bank_can_import`, {
      method: "POST", headers: { ...userHeaders, "Content-Type": "application/json" }, body: "{}",
    });
    if (!accessResponse.ok || await accessResponse.json() !== true)
      return reply({ error: "Finance import access is required." }, 403);

    if (Number(request.headers.get("content-length") ?? 0) > 8_192)
      return reply({ error: "Statement details are too large." }, 413);
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 8_192)
      return reply({ error: "Statement details are too large." }, 413);
    let data: ImportRequest;
    try { data = JSON.parse(body) as ImportRequest; }
    catch { return reply({ error: "Invalid statement details." }, 400); }
    const { vaultId, periodStart, periodEnd, openingBalance, closingBalance, sourceName, sourceObjectPath } = data;
    if (
      typeof vaultId !== "string" || !/^[0-9a-f-]{36}$/.test(vaultId) ||
      typeof periodStart !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(periodStart) ||
      typeof periodEnd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) ||
      typeof openingBalance !== "string" || !/^-?\d{1,15}\.\d{2}$/.test(openingBalance) ||
      typeof closingBalance !== "string" || !/^-?\d{1,15}\.\d{2}$/.test(closingBalance) ||
      typeof sourceName !== "string" || sourceName.trim().length < 3 || sourceName.length > 180 ||
      typeof sourceObjectPath !== "string" ||
      !new RegExp(`^${actor}/[0-9a-f-]{36}\\.csv$`).test(sourceObjectPath)
    ) return reply({ error: "Check the statement fields and uploaded source file." }, 400);

    const objectPath = sourceObjectPath.split("/").map(encodeURIComponent).join("/");
    const sourceResponse = await fetch(`${url}/storage/v1/object/authenticated/finance-bank-statements/${objectPath}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Cache-Control": "no-store" },
    });
    if (!sourceResponse.ok) return reply({ error: "The private source CSV could not be read." }, 400);
    const bytes = new Uint8Array(await sourceResponse.arrayBuffer());
    if (!bytes.length || bytes.length > 500_000)
      return reply({ error: "The source CSV is empty or exceeds 500 KB." }, 400);
    let lines: BankStatementImportLine[];
    try { lines = parseBankStatement(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch (cause) { return reply({ error: cause instanceof Error ? cause.message : "Invalid source CSV." }, 400); }
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const imported = await fetch(`${url}/rest/v1/rpc/finance_import_bank_statement_verified`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_actor: actor, p_vault_id: vaultId, p_period_start: periodStart, p_period_end: periodEnd,
        p_opening_balance: openingBalance, p_closing_balance: closingBalance, p_source_name: sourceName,
        p_source_sha256: hash, p_source_object_path: sourceObjectPath, p_lines: lines }),
    });
    if (!imported.ok) {
      const failure = await imported.json() as { code?: string; message?: string };
      if (failure.code === "23505") return reply({ error: "This source CSV was already imported." }, 409);
      return reply({ error: failure.code === "22023" ? failure.message : "Statement import failed." }, 400);
    }
    return reply({ statementId: await imported.json() }, 201);
  } catch {
    return reply({ error: "Bank import is temporarily unavailable. Check the statement register before retrying." }, 503);
  }
});
