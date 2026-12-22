import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStandardContractReadingCopy } from "./contractPdf";
import { sampleContractEstate, type SampleContractEstate } from "./contractSampleFiles";

export async function buildContractSamplePdf(estate: SampleContractEstate) {
  if (!sampleContractEstate(estate)) throw new Error("Unknown sample contract.");
  const [cover, wordmark, font] = await Promise.all([
    estate === "nova-royal"
      ? readFile(join(process.cwd(), "public", "contract-cover-nova.jpg"), "base64")
      : readFile(join(process.cwd(), "public", "contract-cover.jpg"), "base64"),
    readFile(join(process.cwd(), "public", "trulander-wordmark.png"), "base64"),
    readFile(join(process.cwd(), "public", "fonts", "SortsMillGoudy-Regular.ttf"), "base64"),
  ]);
  return buildStandardContractReadingCopy(estate, "data:image/jpeg;base64," + cover, "data:image/png;base64," + wordmark, font);
}
