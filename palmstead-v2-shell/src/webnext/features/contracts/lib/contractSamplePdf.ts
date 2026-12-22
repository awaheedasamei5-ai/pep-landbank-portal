import { jsPDF } from "jspdf";
import { sampleContractEstate, type SampleContractEstate } from "./contractSampleFiles";
import { novaRoyalClauseTemplate } from "./novaRoyalLegal";
import { ROYAL_PALM_SAMPLE_DEFINITIONS, ROYAL_PALM_SAMPLE_TERMS } from "./royalPalmSampleText";

const asSampleNovaTerms = (value: string) => value
  .replace(/GHS100 per plot/g, "[amount not shown] per plot")
  .replace(/not less than 10% of previous rent/g, "[renewal rate not shown]")
  .replace(/a 5% monthly penal charge/g, "a monthly penal charge [rate not shown]")
  .replace(/Ten percent \(10%\) of the land value/g, "An administrative percentage of the land value [rate not shown]");

// The only input is an allowlisted estate. Never feed this renderer a Lead,
// managed template, document upload, payment record, settings, or session.
export function buildContractSamplePdf(estate: SampleContractEstate): jsPDF {
  if (!sampleContractEstate(estate)) throw new Error("Unknown sample contract.");
  const nova = estate === "nova-royal";
  const estateName = nova ? "Nova Royale Enclave" : "Royal Palm Enclave";
  const source = nova ? novaRoyalClauseTemplate() : null;
  const definitions = source ? source.contractDefinitions.split("\n\n") : ROYAL_PALM_SAMPLE_DEFINITIONS;
  const terms = source ? asSampleNovaTerms(source.contractTerms).split("\n\n") : ROYAL_PALM_SAMPLE_TERMS;
  const content = [
    "PARTIES AND PROPERTY",
    "Vendor: Trulander JSF Limited",
    "Purchaser: ______________________________________________",
    "Plot reference and area: _____________________________________",
    "Date of agreement: _________________________________________",
    "WHEREAS the Vendor agrees to sell, and the Purchaser agrees to purchase, the interest described in the issued Contract of Sale for the property identified above, subject to the terms and conditions of that contract.",
    "The purchaser details, property particulars and title references are intentionally omitted from this reading copy.",
    ...definitions,
    "1.3 THE TRANSACTION",
    "1.3.1 The property, purchase price and the parties' agreed payment terms are to be specified in the issued agreement.",
    "1.3.2 Purchase price: ____________________",
    "1.3.3 Deposit and payment schedule: _____________________________",
    "1.3.4 No payment, allocation, reservation or transfer is made by this sample.",
    ...terms,
    "EXECUTION",
    "Signatures, witnesses and other identifying details are omitted. Do not sign or make payment using this sample.",
  ];
  if (content.some((line) => /(?:\b(?:GHS|GH₵|USD|EUR|GBP)\s*\d|\d\s*%)/i.test(line))) {
    throw new Error("The sample contract contains an unexpected monetary value.");
  }

  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: `Sample Contract of Sale | ${estateName}`, subject: "DRAFT - reading copy only",
    author: "Trulander JSF Limited" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const pageBackground = () => {
    doc.setDrawColor(188, 190, 193);
    doc.setLineWidth(0.22);
    doc.rect(8, 8, width - 16, height - 16);
    // Drawn before all document text, with an actual low-opacity fill.
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ opacity: 0.13 }));
    doc.setTextColor(90, 90, 90);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(89);
    doc.text("DRAFT", width / 2 + 10, height / 2 + 12, { align: "center", angle: 36 });
    doc.restoreGraphicsState();
  };
  pageBackground();
  doc.setTextColor(31, 38, 41);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("TRULANDER JSF LIMITED", width / 2, 71, { align: "center" });
  doc.setFont("times", "bold");
  doc.setFontSize(31);
  doc.text("Contract of Sale", width / 2, 91, { align: "center" });
  doc.setFont("times", "normal");
  doc.setFontSize(17);
  doc.text(estateName, width / 2, 105, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Public sample  |  For reading only", width / 2, 120, { align: "center" });
  doc.text(["This example is not an offer or an agreement to sign.", "Client details, monetary amounts and property particulars are not included."],
    width / 2, 188, { align: "center", lineHeightFactor: 1.55 });

  const newBodyPage = () => {
    doc.addPage();
    pageBackground();
    doc.setTextColor(65, 70, 75);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(estateName + "  |  Sample Contract of Sale", 18, 20);
    doc.setDrawColor(195, 198, 201);
    doc.line(18, 24, width - 18, 24);
    return 34;
  };
  let y = newBodyPage();
  for (const line of content) {
    const heading = /^[\d.\s]*[A-Z][A-Z &,:-]{5,}$/.test(line);
    const style = () => {
      doc.setTextColor(29, 34, 38);
      doc.setFont("times", heading ? "bold" : "normal");
      doc.setFontSize(heading ? 13 : 11);
    };
    style();
    const rows: string[] = doc.splitTextToSize(line, width - 36);
    const block = rows.length * 5.4 + (heading ? 4 : 2.5);
    if (y + block + (heading ? 12 : 0) > height - 28) { y = newBodyPage(); style(); }
    doc.text(rows, 18, y, { lineHeightFactor: 5.4 / ((heading ? 13 : 11) / doc.internal.scaleFactor) });
    y += block;
  }
  const pageCount = doc.getNumberOfPages();
  for (let n = 1; n <= pageCount; n++) {
    doc.setPage(n);
    doc.setTextColor(77, 84, 88);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("SAMPLE ONLY  |  NOT FOR SIGNATURE OR PAYMENT", 18, height - 15);
    doc.text(`${n} / ${pageCount}`, width - 18, height - 15, { align: "right" });
  }
  return doc;
}
