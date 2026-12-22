import type { ContractLegalText } from "./contractClauseOverrides";
import { NOVA_ROYALE_SAMPLE_DEFINITIONS, NOVA_ROYALE_SAMPLE_TERMS } from "./novaRoyaleSampleText";
import { ROYAL_PALM_SAMPLE_DEFINITIONS, ROYAL_PALM_SAMPLE_TERMS } from "./royalPalmSampleText";
import type { SampleContractEstate } from "./contractSampleFiles";

// Reviewed public text. Preserve the printed clause structure without
// drawing from client, land-title, or management records in a public route.
const royalPreamble = [
  "i. WHEREAS the Vendor is the beneficial owner of ALL THAT piece or parcel of land, containing an approximate area of {ACRES} acre more or less, situate at Royal Palm Enclave Tsopoli, Accra in the Greater Accra Region of the Republic of Ghana.",
  "ii. The Land was leased by the __________ represented by the its Head and Lawful representative __________ of the Shai Osudoku District of the Greater Accra with consent and concurrence of principal members of the family (here-in the Head Lessors) to TRULANDER JSF LIMITED represented by its CEO, __________ for a total land area measuring approximately __________ Acres (__________ Hect) by a lease an Indenture dated __________ for a term of 80 years with an option to renew for a further term of 45 years with effect from __________.",
  "iii. WHEREAS the Head Lessor interest has been duly registered at the Land Title Registry of the Lands Commission with Land Title Certificate No. __________.",
  "iv. WHERAS the Deed dated __________ between the Trulander JSF Limited and the Head Lessor has been registered at the Lands Commission as __________ and Survey Plotted Plan No. __________.",
  "v. The Vendor has obtained the consent of the Head lessors to assign his unexpired interest in the lease to the purchaser herein and the Purchaser has requested to purchase the land, subject to the terms and conditions hereinafter stated.",
];
const novaPreamble = [
  "i. WHEREAS the Vendor is the beneficial owner of ALL THAT piece or parcel of land containing an approximate area of {ACRES} acres, more or less, Plot ID: __________, situated within Nova Royale Enclave, Tsopoli, Greater Accra, Republic of Ghana. The total area of the estate is __________ acres.",
  "ii. The Land was leased by the __________, represented by its head and lawful representative, __________ of the Shai Osudoku District, Greater Accra, with the consent and concurrence of the principal members of the family (herein called the Head Lessors), to TRULANDER JSF LIMITED, represented by its CEO, __________. The headlease describes an area of approximately __________ acres (__________ hectares). The Indenture is dated __________ and runs for 80 years from that date, with an option to renew for a further 45 years.",
  "iii. WHEREAS the Head Lessor interest has been duly registered at the Land Title Registry of the Lands Commission with Land Title Certificate No. __________.",
  `iv. WHEREAS the Deed dated __________ between Trulander JSF Limited and the Head Lessors was registered at the Lands Commission under Deed Registration No. __________. The separate Lands Commission Lodgment No. is __________. Survey Plotted Plan No. Y1902.`,
  "v. The Vendor has obtained the consent of the Head lessors to lease its unexpired interest in the lease to the purchasers herein and the Purchasers have requested to purchase the land, subject to the terms and conditions hereinafter stated.",
];

export function standardSampleContractText(estate: SampleContractEstate): ContractLegalText {
  const nova = estate === "nova-royal";
  return {
    contractPreamble: (nova ? novaPreamble : royalPreamble).join("\n\n"),
    contractDefinitions: (nova ? NOVA_ROYALE_SAMPLE_DEFINITIONS : ROYAL_PALM_SAMPLE_DEFINITIONS).join("\n\n"),
    contractTerms: (nova ? NOVA_ROYALE_SAMPLE_TERMS : ROYAL_PALM_SAMPLE_TERMS).join("\n\n"),
  };
}
