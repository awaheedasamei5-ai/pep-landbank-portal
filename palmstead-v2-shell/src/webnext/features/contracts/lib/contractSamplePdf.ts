import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStandardContractReadingCopy } from "./contractPdf";
import { sampleContractEstate, type SampleContractEstate } from "./contractSampleFiles";

import { readNovaRoyalLandRecord } from "./novaRoyalLegal";
import type { SampleEstateRecord } from "./standardSampleContractText";

function sampleEstateRecord(estate: SampleContractEstate): SampleEstateRecord {
  if (estate === "nova-royal") {
    return readNovaRoyalLandRecord(JSON.parse(process.env.NOVA_ROYAL_CONTRACT_RECORD ?? "null"));
  }
  const record = JSON.parse(process.env.ROYAL_PALM_SAMPLE_ESTATE_RECORD ?? "null");
  const name = /^[\p{L}\p{M} .’'\-]{3,120}$/u;
  const reference = /^[A-Z0-9][A-Z0-9./-]{2,50}$/;
  function field(key: string, valid: RegExp) {
    const value: unknown = record?.[key];
    if (typeof value !== "string" || !valid.test(value.trim())) throw new Error("Sample estate information is incomplete.");
    return value.trim();
  }
  const royal = {
    lessor: field("lessor", name),
    representative: field("representative", name),
    title: field("title", reference),
    deed: field("deed", reference),
  };
  if (royal.title === royal.deed) throw new Error("Sample estate references must be distinct.");
  return royal;
}

export async function buildContractSamplePdf(estate: SampleContractEstate) {
  if (!sampleContractEstate(estate)) throw new Error("Unknown sample contract.");
  const record = sampleEstateRecord(estate);
  const [cover, wordmark, font] = await Promise.all([
    estate === "nova-royal"
      ? readFile(join(process.cwd(), "public", "contract-cover-nova.jpg"), "base64")
      : readFile(join(process.cwd(), "public", "contract-cover.jpg"), "base64"),
    readFile(join(process.cwd(), "public", "trulander-wordmark.png"), "base64"),
    readFile(join(process.cwd(), "public", "fonts", "SortsMillGoudy-Regular.ttf"), "base64"),
  ]);
  return buildStandardContractReadingCopy(estate, "data:image/jpeg;base64," + cover, "data:image/png;base64," + wordmark, font, record);
}
