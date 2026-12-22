import type { ContractLegalText } from "./contractClauseOverrides";
import { NOVA_ROYALE_SAMPLE_DEFINITIONS, NOVA_ROYALE_SAMPLE_TERMS } from "./novaRoyaleSampleText";
import { ROYAL_PALM_SAMPLE_DEFINITIONS, ROYAL_PALM_SAMPLE_TERMS } from "./royalPalmSampleText";
import type { SampleContractEstate } from "./contractSampleFiles";

export type SampleEstateRecord = { lessor: string; representative: string; title: string; deed: string; lodgment?: string };

// Fixed reviewed public wording. Only validated estate-level values may fill these fields.
const royalPreamble = [
  "i. WHEREAS the Vendor is the beneficial owner of ALL THAT piece or parcel of land, containing an approximate area of {ACRES} acre more or less, situate at Royal Palm Enclave Tsopoli, Accra in the Greater Accra Region of the Republic of Ghana.",
  "ii. The Land was leased by the {LESSOR} represented by the its Head and Lawful representative {REPRESENTATIVE} of the Shai Osudoku District of the Greater Accra with consent and concurrence of principal members of the family (here-in the Head Lessors) to TRULANDER JSF LIMITED represented by its CEO, Mr. {CEO} for a total land area measuring approximately 72.30 Acres (29.27 Hect) by a lease an Indenture dated 1st February, 2025 for a term of 80 years with an option to renew for a further term of 45 years with effect from 1st February, 2025.",
  "iii. WHEREAS the Head Lessor interest has been duly registered at the Land Title Registry of the Lands Commission with Land Title Certificate No. {TITLE}.",
  "iv. WHERAS the Deed dated 1st February, 2025 between the Trulander JSF Limited and the Head Lessor has been registered at the Lands Commission as {DEED} and Survey Plotted Plan No. X4114.",
  "v. The Vendor has obtained the consent of the Head lessors to assign his unexpired interest in the lease to the purchaser herein and the Purchaser has requested to purchase the land, subject to the terms and conditions hereinafter stated.",
];
const novaPreamble = [
  "i. WHEREAS the Vendor is the beneficial owner of ALL THAT piece or parcel of land containing an approximate area of {ACRES} acres, more or less, Plot ID: __________, situated within Nova Royale Enclave, Tsopoli, Greater Accra, Republic of Ghana. The total area of the estate is 40.21 acres.",
  "ii. The Land was leased by the {LESSOR}, represented by its head and lawful representative, {REPRESENTATIVE} of the Shai Osudoku District, Greater Accra, with the consent and concurrence of the principal members of the family (herein called the Head Lessors), to TRULANDER JSF LIMITED, represented by its CEO, Mr. {CEO}. The headlease describes an area of approximately 40.21 acres (16.27 hectares). The Indenture is dated 1 February 2025 and runs for 80 years from that date, with an option to renew for a further 45 years.",
  "iii. WHEREAS the Head Lessor interest has been duly registered at the Land Title Registry of the Lands Commission with Land Title Certificate No. {TITLE}.",
  `iv. WHEREAS the Deed dated 1 February 2025 between Trulander JSF Limited and the Head Lessors was registered at the Lands Commission under Deed Registration No. {DEED}. The separate Lands Commission Lodgment No. is {LODGMENT}. Survey Plotted Plan No. Y1902.`,
  "v. The Vendor has obtained the consent of the Head lessors to lease its unexpired interest in the lease to the purchasers herein and the Purchasers have requested to purchase the land, subject to the terms and conditions hereinafter stated.",
];

export const SAMPLE_VENDOR_CEO = "FRANK ADU PEPRAH";

export function standardSampleContractText(estate: SampleContractEstate, record: SampleEstateRecord): ContractLegalText {
  const nova = estate === "nova-royal";
  const fields: Record<string, string> = {
    LESSOR: record.lessor, REPRESENTATIVE: record.representative,
    TITLE: record.title, DEED: record.deed, CEO: SAMPLE_VENDOR_CEO,
  };
  if (nova && record.lodgment) fields.LODGMENT = record.lodgment;
  return {
    contractPreamble: (nova ? novaPreamble : royalPreamble).join("\n\n").replace(/\{(LESSOR|REPRESENTATIVE|TITLE|DEED|LODGMENT|CEO)\}/g, (_, key: string) => {
      if (!fields[key]) throw new Error("Sample estate information is incomplete.");
      return fields[key];
    }),
    contractDefinitions: (nova ? NOVA_ROYALE_SAMPLE_DEFINITIONS : ROYAL_PALM_SAMPLE_DEFINITIONS).join("\n\n"),
    contractTerms: (nova ? NOVA_ROYALE_SAMPLE_TERMS : ROYAL_PALM_SAMPLE_TERMS).join("\n\n"),
  };
}
