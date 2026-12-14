import type { jsPDF } from 'jspdf';

export function drawNovaRoyalCoverBenefits(doc: jsPDF) {
  // The approved cover artwork has the old name baked into its title row.
  doc.setFillColor(19, 42, 75);
  doc.roundedRect(37.04, 57.15, 135.9, 12.7, 1.8, 1.8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(29);
  doc.text('NOVA ROYALE ENCLAVE', doc.internal.pageSize.getWidth() / 2, 66.675, { align: 'center' });

  // Replace the printed footer panel while preserving the original cover artwork.
  doc.setFillColor(23, 58, 112);
  doc.rect(16, 248, 178, 33, 'F');
  const gold = [255, 222, 70] as const;
  const benefits = [
    [21, 255, 'registered', 'Fully registered serviced plots'],
    [110, 255, 'payment', 'Flexible payment plan'],
    [21, 271, 'document', 'Free site plan and indenture'],
    [110, 271, 'clock', '48-hour documentation service'],
  ] as const;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.9);
  for (const [x, y, kind, label] of benefits) {
    doc.setDrawColor(...gold);
    doc.setLineWidth(0.34);
    doc.circle(x + 4, y, 3.85, 'S');
    const line = (a:number,b:number,c:number,d:number) => doc.line(x+4+a,y+b,x+4+c,y+d);
    if (kind === 'registered') {
      line(-1.85, 0, -0.45, 1.3); line(-0.45, 1.3, 2.05, -1.4);
    } else if (kind === 'payment') {
      doc.roundedRect(x+1.85,y-1.45,4.3,2.9,0.45,0.45,'S');
      line(-1.85,-0.38,1.85,-0.38); line(-1.3,0.65,-0.42,0.65);
    } else if (kind === 'document') {
      doc.roundedRect(x+2.55,y-1.95,2.9,3.9,0.25,0.25,'S');
      line(-0.65,-0.55,0.65,-0.55); line(-0.65,0.57,0.65,0.57);
    } else {
      doc.circle(x+4,y,2.01,'S'); line(0,-1.16,0,0); line(0,0,0.9,0.6);
    }
    doc.setTextColor(255,255,255);
    doc.text(label, x+11, y+1.25);
  }
  doc.setLineWidth(0.2);
}
