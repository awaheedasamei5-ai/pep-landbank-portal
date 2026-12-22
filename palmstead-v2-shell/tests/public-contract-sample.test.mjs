import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

test("public contract samples render from approved reading text, without the issued wording module", async () => {
  const guard = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith("/contractSamplePdf.ts")) {
        assert.doesNotMatch(specifier, /novaRoyalLegal|contractFieldResolver|readNovaRoyalContractRecord|supabase|settings/i);
        if (["./contractSampleFiles", "./novaRoyaleSampleText", "./royalPalmSampleText"].includes(specifier)) {
          return next(specifier + ".ts", context);
        }
      }
      return next(specifier, context);
    },
  });
  try {
    const { buildContractSamplePdf } = await import("../src/webnext/features/contracts/lib/contractSamplePdf.ts");
    for (const estate of ["royal-palm", "nova-royal"]) {
      const doc = buildContractSamplePdf(estate);
      assert.equal(doc.getNumberOfPages(), 5);
      assert.match(doc.output(), /^%PDF-/);
    }
    assert.throws(() => buildContractSamplePdf("not-an-estate"), /unknown sample contract/i);
  } finally {
    guard.deregister();
  }
});
