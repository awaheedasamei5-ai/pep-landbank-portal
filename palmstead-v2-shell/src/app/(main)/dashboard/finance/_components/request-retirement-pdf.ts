import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type RetirementPacket = {
  request: {
    id: string; requester: string; department: string; category: string;
    purpose: string; amount: number; needed_by: string; created_at: string;
    approved_at: string | null; status: string;
  };
  events: { actor: string; event_type: string; to_status: string; note: string; occurred_at: string }[];
  advances: {
    id: string; vault: string; amount: number; paid_on: string; evidence_reference: string;
    recorded_at: string; recorded_by: string; journal_id: string; reversed: boolean;
  }[];
  reversals: {
    advance_id: string; evidence_reference: string; reason: string; recorded_at: string; recorded_by: string;
  }[];
  receipts: {
    id: string; advance_id: string; merchant: string; amount: number; expense_date: string;
    receipt_reference: string; status: string; submitted_at: string; submitted_by: string;
    reviewed_at: string | null; reviewed_by: string | null; review_note: string | null;
  }[];
  evidence: { label: string; reference: string; status: string; kind: "pdf" | "jpg" | "png"; blob: Blob }[];
};

const dark: [number, number, number] = [18, 35, 49];
const soft: [number, number, number] = [84, 98, 110];
const money = (amount: number) => `GHS ${Number(amount).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (s: string | null) => s ? new Date(s).toLocaleString("en-GB", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" }) : "-";
const pretty = (s: string) => s.replaceAll("_", " ");
const finalY = (pdf: jsPDF) => (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

function heading(pdf: jsPDF, title: string, y: number) {
  if (y > 232) { pdf.addPage(); y = 22; }
  pdf.setTextColor(...dark); pdf.setFont("helvetica", "bold"); pdf.setFontSize(12);
  pdf.text(title, 17, y);
  pdf.setDrawColor(218, 225, 230); pdf.line(17, y + 3, 193, y + 3);
  return y + 9;
}

function table(pdf: jsPDF, head: string[], body: string[][], y: number, widths?: Record<number, { cellWidth: number }>) {
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, bottom: 24 },
    head: [head], body: body.length ? body : [["No records", ...head.slice(1).map(() => "-")]],
    theme: "striped", headStyles: { fillColor: dark, textColor: [255, 255, 255], fontSize: 8, cellPadding: 3 },
    alternateRowStyles: { fillColor: [247, 249, 250] },
    styles: { font: "helvetica", fontSize: 8, textColor: dark, cellPadding: 3, overflow: "linebreak" },
    columnStyles: widths,
  });
  return finalY(pdf) + 11;
}

function summaryPdf(packet: RetirementPacket) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const r = packet.request;
  const reversals = new Set(packet.reversals.map((v) => v.advance_id));
  const paid = packet.advances.filter((a) => !reversals.has(a.id)).reduce((s, a) => s + Number(a.amount), 0);
  const retired = packet.receipts.filter((v) => v.status === "accepted").reduce((s, v) => s + Number(v.amount), 0);
  pdf.setFillColor(...dark); pdf.rect(0, 0, 210, 46, "F");
  pdf.setTextColor(255, 255, 255); pdf.setFont("helvetica", "bold"); pdf.setFontSize(18);
  pdf.text("PALMSTEAD", 17, 20);
  pdf.setFontSize(9); pdf.text("CONTROLLED INTERNAL FINANCE RECORD", 17, 30);
  pdf.setTextColor(...dark); pdf.setFontSize(17); pdf.text("Request settlement & retirement", 17, 58);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(9); pdf.setTextColor(...soft);
  pdf.text(`Request ${r.id.toUpperCase()}`, 17, 66);
  pdf.text(`Generated ${date(new Date().toISOString())} GMT`, 17, 72);
  pdf.setDrawColor(218, 225, 230); pdf.line(17, 78, 193, 78);

  const cards = [
    ["APPROVED", money(r.amount)], ["PAID, NET", money(paid)], ["RETIRED", money(retired)],
    ["ACCOUNTABLE", money(Math.max(0, paid - retired))], ["NOT PAID", money(Math.max(0, r.amount - paid))],
  ];
  cards.forEach(([label, value], i) => {
    const x = 17 + (i % 3) * 60;
    const y = 87 + Math.floor(i / 3) * 25;
    pdf.setFillColor(247, 249, 250); pdf.roundedRect(x, y, 56, 21, 2, 2, "F");
    pdf.setTextColor(...soft); pdf.setFont("helvetica", "bold"); pdf.setFontSize(7); pdf.text(label, x + 3, y + 6);
    pdf.setTextColor(...dark); pdf.setFontSize(11); pdf.text(value, x + 3, y + 15);
  });
  let y = heading(pdf, "Request and approval", 145);
  y = table(pdf, ["Field", "Recorded value"], [
    ["Requester", r.requester], ["Department / route", r.department], ["Category", r.category],
    ["Purpose", r.purpose], ["Needed by", r.needed_by], ["Created", date(r.created_at)],
    ["Finance approval", date(r.approved_at)], ["Status", pretty(r.status).toUpperCase()],
  ], y, { 0: { cellWidth: 48 } });

  y = heading(pdf, "Decision and approval chain", y);
  y = table(pdf, ["When", "Person", "Action", "Decision note"],
    [...packet.events].reverse().map((e) => [date(e.occurred_at), e.actor, `${pretty(e.event_type)} / ${pretty(e.to_status)}`, e.note || "-"]),
    y, { 0: { cellWidth: 35 }, 1: { cellWidth: 35 }, 2: { cellWidth: 42 } });

  y = heading(pdf, "Paid advances", y);
  y = table(pdf, ["Paid", "Vault", "Reference / journal", "Amount", "State / recorder"],
    packet.advances.map((a) => [a.paid_on, a.vault, `${a.evidence_reference}\n${a.journal_id}`, money(a.amount), `${a.reversed ? "Reversed" : "Posted"}\n${a.recorded_by}\n${date(a.recorded_at)}`]),
    y, { 0: { cellWidth: 27 }, 1: { cellWidth: 30 }, 2: { cellWidth: 61 }, 3: { cellWidth: 30 } });

  y = heading(pdf, "Receipt review and expense retirement", y);
  y = table(pdf, ["Expense", "Merchant / receipt", "Amount", "Review", "People and findings"],
    packet.receipts.map((v) => [v.expense_date, `${v.merchant}\n${v.receipt_reference}`, money(v.amount), pretty(v.status),
      `Submitted ${v.submitted_by} · ${date(v.submitted_at)}\nReviewed ${v.reviewed_by ?? "-"} · ${date(v.reviewed_at)}\n${v.review_note ?? "-"}`]),
    y, { 0: { cellWidth: 26 }, 1: { cellWidth: 42 }, 2: { cellWidth: 27 }, 3: { cellWidth: 22 } });

  y = heading(pdf, "Reversals and reconciliation", y);
  y = table(pdf, ["Advance reference", "Reversal reference", "Reason / actor / when"],
    packet.reversals.map((v) => [packet.advances.find((a) => a.id === v.advance_id)?.evidence_reference ?? v.advance_id,
      v.evidence_reference, `${v.reason}\n${v.recorded_by} · ${date(v.recorded_at)}`]),
    y, { 0: { cellWidth: 48 }, 1: { cellWidth: 44 } });
  y = heading(pdf, "Reconciliation", y);
  y = table(pdf, ["Measure", "Amount / treatment"], [
    ["Approved commitment", money(r.amount)], ["Paid advances, net of reversals", money(paid)],
    ["Accepted receipts / recognized expense", money(retired)],
    ["Accountable advance still open", money(Math.max(0, paid - retired))],
    ["Approved amount not yet disbursed", money(Math.max(0, r.amount - paid))],
    ["Pending or rejected receipts", "Listed above; excluded from recognized expense"],
  ], y, { 0: { cellWidth: 92 } });
  y = heading(pdf, "Evidence index", y);
  y = table(pdf, ["No.", "Document", "Reference", "Status"], packet.evidence.map((e, i) => [String(i + 1), e.label, e.reference, e.status]),
    y, { 0: { cellWidth: 17 }, 1: { cellWidth: 55 }, 2: { cellWidth: 55 } });

  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i); pdf.setDrawColor(218, 225, 230); pdf.line(17, 278, 193, 278);
    pdf.setTextColor(...soft); pdf.setFont("helvetica", "normal"); pdf.setFontSize(8);
    pdf.text("Palmstead · Internal record · Verify bank/cash proof separately", 17, 285);
    pdf.text(`Register ${i} / ${pages}`, 193, 285, { align: "right" });
  }
  return pdf.output("arraybuffer");
}

async function evidencePage(target: PDFDocument, label: string, reference: string, index: number) {
  const page = target.addPage([595.28, 841.89]);
  const bold = await target.embedFont(StandardFonts.HelveticaBold);
  const normal = await target.embedFont(StandardFonts.Helvetica);
  page.drawRectangle({ x: 0, y: 750, width: 595.28, height: 92, color: rgb(0.071, 0.137, 0.192) });
  page.drawText("PALMSTEAD  /  EVIDENCE", { x: 48, y: 793, size: 16, font: bold, color: rgb(1, 1, 1) });
  page.drawText(`Attachment ${index}: ${label}`.slice(0, 72), { x: 48, y: 700, size: 18, font: bold, color: rgb(0.071, 0.137, 0.192) });
  page.drawText(`Reference: ${reference}`.slice(0, 90), { x: 48, y: 670, size: 10, font: normal, color: rgb(0.33, 0.38, 0.43) });
  page.drawText("The source document follows on the next page. Confirm authenticity against the issuer.",
    { x: 48, y: 638, size: 10, font: normal, color: rgb(0.33, 0.38, 0.43) });
}

export async function buildRequestRetirementPdf(packet: RetirementPacket): Promise<Uint8Array> {
  const reversed = new Set(packet.reversals.map((r) => r.advance_id));
  const active = packet.advances.filter((a) => !reversed.has(a.id));
  const paidCents = active.reduce((sum, a) => sum + Math.round(Number(a.amount) * 100), 0);
  const approvedCents = Math.round(Number(packet.request.amount) * 100);
  const retiredCents = packet.receipts.filter((r) => r.status === "accepted")
    .reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
  if (!Number.isFinite(approvedCents) || approvedCents < 0 || paidCents > approvedCents || retiredCents > paidCents)
    throw new Error("Request payment totals do not reconcile. Review the ledger before downloading.");
  for (const advance of packet.advances) {
    const retiredForAdvance = packet.receipts.filter((r) => r.advance_id === advance.id && r.status === "accepted")
      .reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
    if ((reversed.has(advance.id) && retiredForAdvance > 0)
      || retiredForAdvance > Math.round(Number(advance.amount) * 100))
      throw new Error(`Receipts do not reconcile with payment ${advance.evidence_reference}.`);
  }
  const target = await PDFDocument.load(summaryPdf(packet));
  for (const [i, evidence] of packet.evidence.entries()) {
    await evidencePage(target, evidence.label, evidence.reference, i + 1);
    const bytes = await evidence.blob.arrayBuffer();
    const header = new Uint8Array(bytes.slice(0, 8));
    const isPdf = new TextDecoder().decode(header).startsWith("%PDF-");
    if (isPdf) {
      const source = await PDFDocument.load(bytes);
      const pages = await target.copyPages(source, source.getPageIndices());
      if (pages.length === 0) throw new Error(`Evidence ${i + 1} has no PDF pages.`);
      pages.forEach((page) => target.addPage(page));
      continue;
    }
    const image = evidence.kind === "png" ? await target.embedPng(bytes)
      : evidence.kind === "jpg" ? await target.embedJpg(bytes)
      : null;
    if (!image) throw new Error(`Evidence ${i + 1} is not a supported PDF or image.`);
    const page = target.addPage([595.28, 841.89]);
    const fit = image.scale(Math.min(499 / image.width, 720 / image.height));
    page.drawImage(image, { x: (595.28 - fit.width) / 2, y: (841.89 - fit.height) / 2,
      width: fit.width, height: fit.height });
  }
  return target.save();
}

