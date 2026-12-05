import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { runInNewContext } from "node:vm";

function loadTs(path, imports = {}, globals = {}) {
  const input = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(compiled, {
    ...globals, exports,
    require(key) {
      assert.ok(Object.hasOwn(imports, key), "unexpected dependency: " + key);
      return imports[key];
    },
  });
  return exports;
}

const paymentStatus = loadTs("../src/webnext/features/payments/lib/paymentStatus.ts");
const { prepareClientDossier } = loadTs("../src/webnext/features/pipeline/lib/clientDossier.ts", {
  "../../payments/lib/paymentStatus": paymentStatus,
});
const entries = [
  { id: "prior", amount: 100, status: "voided", receipt_number: "VOID-FICTIONAL" },
  { id: "return", amount: 200, status: "needs_correction" },
  { id: "reject", amount: 300, status: "declined" },
  { id: "new", amount: 400, status: "approved", receipt_number: "NEW-FICTIONAL" },
  { id: "pending", amount: 500, status: "pending" },
].map((entry, index) => ({ ...entry, lead_id: "fixture", payment_date: "2026-09-0" + (index + 1) }));

test("Finance and Pipeline distinguish every status and only approved is a credit", () => {
  const expected = ["Voided", "Needs correction", "Declined", "Approved", "Pending"];
  for (const [index, entry] of entries.entries()) {
    const actual = paymentStatus.describePaymentStatus(entry.status);
    assert.equal(actual.label, expected[index]);
    assert.equal(actual.isApproved, entry.id === "new");
  }
  assert.equal(paymentStatus.describePaymentStatus("constructor").label, "Status not recorded");
});

test("dossier keeps the void, shows the replacement, and prints only its approved receipt reference", async () => {
  const staff = { id: "fictional-staff", role: "manager", active: true };
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: staff.id } } }) },
    from(table) {
      const data = table === "profiles" ? staff : table === "leads"
        ? { id: "fixture", agent_key: "company", amt_paid: 400, grand_total: 900 }
        : entries;
      const builder = {
        select() { return builder; }, eq() { return builder; }, is() { return builder; },
        order() { return builder; }, range() { return builder; }, abortSignal() { return builder; },
        maybeSingle: async () => ({ data, error: null }),
        then(resolve) { return Promise.resolve({ data, count: entries.length, error: null }).then(resolve); },
      };
      return builder;
    },
  };
  const dossier = await prepareClientDossier(db, "fixture", ["payments"], new AbortController().signal);
  const output = JSON.stringify(dossier);
  for (const label of ["Voided", "Needs correction", "Declined", "Approved", "Pending"]) assert.ok(output.includes(label));
  assert.ok(output.includes("Recorded paid amount: GHS 400.00"));
  assert.ok(output.includes("NEW-FICTIONAL"));
  assert.ok(!output.includes("VOID-FICTIONAL"));
});

test("old share link refuses a fresh storage URL after the original payment is voided", async () => {
  let handle;
  let state = "approved";
  let issued = 0;
  const admin = {
    from(table) {
      const data = table === "receipt_share_links" ? { storage_path: "fixture.pdf", payment_id: "prior" } : { status: state };
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) };
    },
    storage: { from: () => ({ createSignedUrl: async (_file, seconds) => {
      assert.equal(seconds, 300);
      issued += 1;
      return { data: { signedUrl: "https://example.invalid/fixture.pdf" } };
    } }) },
  };
  loadTs("../supabase/functions/get-receipt/index.ts", {
    "jsr:@supabase/supabase-js@2": { createClient: () => admin },
    "jsr:@supabase/functions-js/edge-runtime.d.ts": {},
  }, { Deno: { serve(fn) { handle = fn; }, env: { get: () => "fixture" } }, URL, Response });
  const open = () => handle(new Request("https://example.invalid/receipt?token=fictional"));
  assert.ok((await (await open()).json()).url);
  state = "voided";
  assert.deepEqual(await (await open()).json(), { error: "not_found" });
  assert.equal(issued, 1);
});
