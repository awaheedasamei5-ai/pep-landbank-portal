import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const actor = "11111111-1111-4111-8111-111111111111";
const path = `${actor}/22222222-2222-4222-8222-222222222222.csv`;
const csv = "Date,Description,Reference,Amount\n2026-12-01,QA bank fee,R-1,-10.00\n";
const details = { vaultId: "33333333-3333-4333-8333-333333333333", periodStart: "2026-12-01",
  periodEnd: "2026-12-31", openingBalance: "100.00", closingBalance: "90.00",
  sourceName: "qa-bank.csv", sourceObjectPath: path, lines: [{ date: "2026-12-01", amount: "999.00" }] };
let handler;
globalThis.Deno = {
  env: { get: (key) => ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon-qa",
    SUPABASE_SERVICE_ROLE_KEY: "service-qa" })[key] },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/finance-bank-import/index.ts");
const originalFetch = globalThis.fetch;

function request(authorization = "Bearer qa-token") {
  return new Request("https://example.supabase.co/functions/v1/finance-bank-import", {
    method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" },
    body: JSON.stringify(details),
  });
}

test("rejects an unauthenticated import before any network call", async () => {
  globalThis.fetch = () => { throw new Error("Unexpected fetch"); };
  try { assert.equal((await handler(request(""))).status, 401); }
  finally { globalThis.fetch = originalFetch; }
});

test("rejects a staff role without fetching a private CSV", async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    if (String(url).endsWith("/auth/v1/user")) return Response.json({ id: actor });
    if (String(url).endsWith("/rpc/finance_bank_can_import")) return Response.json(false);
    throw new Error("Private CSV should not be read");
  };
  try { assert.equal((await handler(request())).status, 403); assert.equal(calls, 2); }
  finally { globalThis.fetch = originalFetch; }
});

test("derives rows and SHA from the archived source bytes, ignoring browser rows", async () => {
  let imported;
  globalThis.fetch = async (url, init) => {
    const destination = String(url);
    if (destination.endsWith("/auth/v1/user")) return Response.json({ id: actor });
    if (destination.endsWith("/rpc/finance_bank_can_import")) return Response.json(true);
    if (destination.includes("/storage/v1/object/authenticated/")) {
      assert.equal(init.headers.Authorization, "Bearer service-qa");
      return new Response(csv);
    }
    if (destination.endsWith("/rpc/finance_import_bank_statement_verified")) {
      imported = JSON.parse(init.body);
      return Response.json("44444444-4444-4444-8444-444444444444");
    }
    throw new Error(`Unexpected destination: ${destination}`);
  };
  try {
    const response = await handler(request());
    assert.equal(response.status, 201);
    assert.equal((await response.json()).statementId, "44444444-4444-4444-8444-444444444444");
    assert.deepEqual(imported.p_lines, [{ date: "2026-12-01", description: "QA bank fee", reference: "R-1", amount: "-10.00" }]);
    assert.equal(imported.p_source_sha256, createHash("sha256").update(csv).digest("hex"));
    assert.equal(imported.p_actor, actor);
  } finally { globalThis.fetch = originalFetch; }
});

test("rejects a wrong document before calling the privileged importer", async () => {
  globalThis.fetch = async (url) => {
    const destination = String(url);
    if (destination.endsWith("/auth/v1/user")) return Response.json({ id: actor });
    if (destination.endsWith("/rpc/finance_bank_can_import")) return Response.json(true);
    if (destination.includes("/storage/v1/object/authenticated/")) return new Response("Name,Price\nA,10");
    throw new Error("Privileged importer should not be called");
  };
  try { assert.equal((await handler(request())).status, 400); }
  finally { globalThis.fetch = originalFetch; }
});
