import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

test("public downloads use the standard ten-page renderer with validated estate details, local artwork and blank client fields", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  let accessed = false;
  const guard = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith("/contractSamplePdf.ts")) {
        assert.doesNotMatch(specifier, /contractFieldResolver|readNovaRoyalContractRecord|supabase|settings/i);
      }
      if (context.parentURL?.endsWith("/standardSampleContractText.ts")) {
        assert.doesNotMatch(specifier, /novaRoyalLegal|supabase|settings/i);
      }
      if (specifier === "@/lib/supabase.client") {
        return next("data:text/javascript,export function requireSupabase(){throw Error('No live data for sample documents')}", context);
      }
      if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(root, "src", specifier.slice(2)) + ".ts").href, context);
      if (specifier.startsWith(".") && context.parentURL?.endsWith(".ts") && !/\.[mc]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context);
      return next(specifier, context);
    },
  });
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => { accessed = true; throw new Error("No network for samples"); };
  const vars = ["ROYAL_PALM_SAMPLE_ESTATE_RECORD", "NOVA_ROYAL_CONTRACT_RECORD"];
  const original = vars.map((key) => process.env[key]);
  const royal = { lessor: "Royal Fixture Lessor", representative: "Royal Fixture Representative", title: "ROYAL-TITLE", deed: "ROYAL-DEED" };
  const record = { lessor: "Nova Fixture Lessor", representative: "Nova Fixture Representative", title: "NOVA-TITLE", deed: "NOVA-DEED", lodgment: "NOVA-LODGMENT" };
  process.env[vars[0]] = JSON.stringify({ ...royal, contact: "PRIVATE-BUYER-MARKER" });
  process.env[vars[1]] = JSON.stringify({ ...record, contact: "PRIVATE-BUYER-MARKER" });
  try {
    const { buildContractSamplePdf } = await import("../src/webnext/features/contracts/lib/contractSamplePdf.ts");
    const { NOVA_ROYALE_SURVEY_PLAN_NUMBER, novaRoyalClauses } = await import("../src/webnext/features/contracts/lib/novaRoyalLegal.ts");
    const { standardSampleContractText } = await import("../src/webnext/features/contracts/lib/standardSampleContractText.ts");
    assert.equal(NOVA_ROYALE_SURVEY_PLAN_NUMBER, "Y1902");
    assert.match(novaRoyalClauses(record, false).contractPreamble, /Survey Plotted Plan No\. Y1902\./);
    assert.match(novaRoyalClauses(record, true, "B7001").contractPreamble, /Survey Plotted Plan No\. B7001\./);
    assert.doesNotMatch(novaRoyalClauses(record, true).contractPreamble, /Y1902/);
    for (const estate of ["royal-palm", "nova-royal"]) {
      const nova = estate === "nova-royal";
      const expected = nova ? record : royal;
      const { contractPreamble } = standardSampleContractText(estate, expected);
      for (const value of Object.values(expected)) assert.ok(contractPreamble.includes(value));
      assert.match(contractPreamble, nova ? /40\.21 acres \(16\.27 hectares\)/ : /72\.30 Acres \(29\.27 Hect\)/);
      assert.match(contractPreamble, nova ? /Y1902/ : /X4114/);
      assert.match(contractPreamble, /FRANK ADU PEPRAH/);
      assert.doesNotMatch(contractPreamble.replace("{ACRES}", ""), /PRIVATE-BUYER-MARKER|[{}]/);
      assert.ok(contractPreamble.includes("{ACRES}"));
      const doc = await buildContractSamplePdf(estate);
      assert.equal(doc.getNumberOfPages(), 10);
      assert.match(doc.output(), /^%PDF-/);
      const cover = readFileSync(resolve(root, "public", estate === "nova-royal" ? "contract-cover-nova.jpg" : "contract-cover.jpg"));
      assert.ok(Buffer.from(doc.output("arraybuffer")).includes(cover));
    }
    await assert.rejects(buildContractSamplePdf("not-an-estate"), /unknown sample contract/i);
    delete process.env[vars[0]];
    await assert.rejects(buildContractSamplePdf("royal-palm"), /incomplete/);
    process.env[vars[1]] = JSON.stringify({ ...record, lodgment: record.deed });
    await assert.rejects(buildContractSamplePdf("nova-royal"), /separate title/);
    assert.equal(accessed, false);
  } finally {
    vars.forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key];
      else process.env[key] = original[i];
    });
    globalThis.fetch = oldFetch;
    guard.deregister();
  }
});
