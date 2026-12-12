import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const statementId = "11111111-1111-4111-8111-111111111111";
const source = "Date,Description,Reference,Amount\n2026-12-12,QA fee,R-1,-10.00\n";
const hash = createHash("sha256").update(source).digest("hex");
const statement = { source_object_path: "22222222-2222-4222-8222-222222222222/source.csv", source_sha256: hash };
let handler;
globalThis.Deno = {
  env: {
    get: (key) =>
      ({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: "anon-qa",
        SUPABASE_SERVICE_ROLE_KEY: "service-qa",
      })[key],
  },
  serve: (callback) => {
    handler = callback;
  },
};
await import("../supabase/functions/finance-bank-source/index.ts");
const originalFetch = globalThis.fetch;
const request = (authorization = "Bearer qa-token") =>
  new Request(`https://example.supabase.co/functions/v1/finance-bank-source?statementId=${statementId}`, {
    headers: { Authorization: authorization },
  });

test("rejects an unsigned bank evidence download", async () => {
  globalThis.fetch = () => {
    throw new Error("Unexpected fetch");
  };
  try {
    assert.equal((await handler(request(""))).status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rechecks a revoked Finance role before reading statement or source", async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    if (String(url).endsWith("/auth/v1/user")) return Response.json({ id: statementId });
    if (String(url).endsWith("/rpc/finance_can_view_treasury")) return Response.json(false);
    throw new Error("Statement and source must not be read");
  };
  try {
    assert.equal((await handler(request())).status, 403);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("returns verified source bytes without caching", async () => {
  globalThis.fetch = async (url, init) => {
    const destination = String(url);
    if (destination.endsWith("/auth/v1/user")) return Response.json({ id: statementId });
    if (destination.endsWith("/rpc/finance_can_view_treasury")) return Response.json(true);
    if (destination.includes("/rest/v1/finance_bank_statements?")) return Response.json([statement]);
    if (destination.includes("/storage/v1/object/authenticated/")) {
      assert.equal(init.headers.Authorization, "Bearer service-qa");
      return new Response(source);
    }
    throw new Error(`Unexpected destination: ${destination}`);
  };
  try {
    const result = await handler(request());
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("Cache-Control"), "no-store, private");
    assert.equal(await result.text(), source);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("blocks a source whose bytes differ from the imported checksum", async () => {
  globalThis.fetch = async (url) => {
    const destination = String(url);
    if (destination.endsWith("/auth/v1/user")) return Response.json({ id: statementId });
    if (destination.endsWith("/rpc/finance_can_view_treasury")) return Response.json(true);
    if (destination.includes("/rest/v1/finance_bank_statements?")) return Response.json([statement]);
    if (destination.includes("/storage/v1/object/authenticated/")) return new Response("altered file");
    throw new Error(`Unexpected destination: ${destination}`);
  };
  try {
    assert.equal((await handler(request())).status, 409);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
