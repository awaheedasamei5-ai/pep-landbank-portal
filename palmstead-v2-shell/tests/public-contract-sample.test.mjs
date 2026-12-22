import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

test("public downloads use the standard ten-page renderer with only local artwork and blank client fields", async () => {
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
  try {
    const { buildContractSamplePdf } = await import("../src/webnext/features/contracts/lib/contractSamplePdf.ts");
    const { NOVA_ROYALE_SURVEY_PLAN_NUMBER, novaRoyalClauses } = await import("../src/webnext/features/contracts/lib/novaRoyalLegal.ts");
    const record = { lessor: "Fixture Lessor", representative: "Fixture Rep", title: "TEST1", deed: "TEST2", lodgment: "TEST3" };
    assert.equal(NOVA_ROYALE_SURVEY_PLAN_NUMBER, "Y1902");
    assert.match(novaRoyalClauses(record, false).contractPreamble, /Survey Plotted Plan No\. Y1902\./);
    assert.match(novaRoyalClauses(record, true, "B7001").contractPreamble, /Survey Plotted Plan No\. B7001\./);
    assert.doesNotMatch(novaRoyalClauses(record, true).contractPreamble, /Y1902/);
    for (const estate of ["royal-palm", "nova-royal"]) {
      const doc = await buildContractSamplePdf(estate);
      assert.equal(doc.getNumberOfPages(), 10);
      assert.match(doc.output(), /^%PDF-/);
      const cover = readFileSync(resolve(root, "public", estate === "nova-royal" ? "contract-cover-nova.jpg" : "contract-cover.jpg"));
      assert.ok(Buffer.from(doc.output("arraybuffer")).includes(cover));
    }
    await assert.rejects(buildContractSamplePdf("not-an-estate"), /unknown sample contract/i);
    assert.equal(accessed, false);
  } finally {
    globalThis.fetch = oldFetch;
    guard.deregister();
  }
});
