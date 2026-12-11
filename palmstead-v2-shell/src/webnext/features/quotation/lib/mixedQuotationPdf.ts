import { jsPDF } from 'jspdf';
import { ESTATES, type EstateKey } from '../../../shared/lib/estates';
import { moneyInput, quoteClientRows, type MixedQuote, type QuoteClientInput } from './mixedQuotation';

const amount = (value: bigint) => {
  const [whole, fraction] = moneyInput(value).split('.');
  return BigInt(whole).toLocaleString('en-GH') + '.' + fraction;
};
const safe = (text: string) => text.replace(/[\r\n\u0000-\u001f]/g, ' ').replace(/×/g, 'x').replace(/₵/g, 'GHS ');
export function buildMixedQuotationPdf(quote: MixedQuote, client: QuoteClientInput, estate: EstateKey) {
  if (!client.name.trim()) throw new Error('Enter the client’s name before downloading.');
  const doc = new jsPDF({ unit:'mm', format:'a4' });
  const title = ESTATES[estate].name;
  const color: [number,number,number] = estate==='nova-royal' ? [23,58,98] : [24,76,47];
  let y = 0;
  function header(continuation: boolean) {
    doc.setFillColor(...color);
    doc.rect(0, 0, 210, 36, 'F');
    doc.setTextColor(255);
    doc.setFont('helvetica','bold'); doc.setFontSize(18); doc.text(title,14,17);
    doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.text(continuation?'Quotation | continued':'Quotation | Trulander JSF Limited',14,27);
    doc.setTextColor(25);
    y=47;
  }
  function room(height: number) {
    if (y+height>279) { doc.addPage();header(true); }
  }
  function pair(k: string, v: string) {
    doc.setFont('helvetica','normal');doc.setFontSize(10);
    const lines=doc.splitTextToSize(safe(v),132) as string[];
    room(lines.length*5+2);
    doc.setFont('helvetica','bold');doc.text(safe(k),14,y);
    doc.setFont('helvetica','normal');doc.text(lines,60,y);
    y+=lines.length*5+2;
  }
  function section(label: string) {
    room(18);doc.setTextColor(...color);doc.setFont('helvetica','bold');doc.setFontSize(12);doc.text(label,14,y);
    y+=7;doc.setTextColor(25);
  }
  function table(columns: readonly { label: string; width: number; right?: boolean }[], rows: string[][]) {
    const widths=columns.map(x=>x.width);
    function headings() {
      room(11);
      doc.setFillColor(...color);doc.rect(14,y,182,7,'F');doc.setTextColor(255);doc.setFont('helvetica','bold');doc.setFontSize(8.5);
      let x=14;
      columns.forEach((c,i)=>{doc.text(c.label,x+(c.right?widths[i]-2:2),y+4.6,{align:c.right?'right':'left'});x+=widths[i];});
      doc.setTextColor(25);y+=7;
    }
    headings();
    rows.forEach((values,index)=>{
      doc.setFont('helvetica','normal');doc.setFontSize(8.8);
      const lines=values.map((value,i)=>doc.splitTextToSize(safe(value),widths[i]-4) as string[]);
      const h=Math.max(7,lines.reduce((m,l)=>Math.max(m,l.length*4+3),0));
      if(y+h>279){doc.addPage();header(true);headings();doc.setFont('helvetica','normal');doc.setFontSize(8.8);}
      if(index%2===0){doc.setFillColor(244,247,249);doc.rect(14,y,182,h,'F');}
      let x=14;
      lines.forEach((l,i)=>{doc.text(l,x+(columns[i].right?widths[i]-2:2),y+4.7,{align:columns[i].right?'right':'left'});x+=widths[i];});
      y+=h;
    });
    y+=8;
  }
  header(false);
  for (const [label,value] of quoteClientRows(client)) pair(label,value);
  y+=4;
  section('Plot breakdown | GHS');
  const showDiscounts=quote.discount>BigInt(0);
  table([{label:'Plot size / description',width:showDiscounts?46:62},{label:'Qty',width:10,right:true},{label:'Original / plot',width:showDiscounts?30:48,right:true},...(showDiscounts?[{label:'Discount / plot',width:31,right:true},{label:'Net / plot',width:31,right:true}]:[]),{label:'Net line total',width:showDiscounts?34:72,right:true}],
    quote.lines.map(line=>[line.label,String(line.quantity),amount(line.unitPrice),...(showDiscounts?[amount(line.discountPerPlot),amount(line.unitPrice-line.discountPerPlot)]:[]),amount(line.net)]));
  pair('Original total (GHS)',amount(quote.gross));
  if (showDiscounts) { pair('Total discount',amount(quote.discount));pair('Net after discount',amount(quote.net)); }
  if (quote.months) pair('Total interest (GHS)',amount(quote.financeCharge));
  pair('Final payable (GHS)',amount(quote.grandTotal));
  if (quote.months) {
    pair('Deposit (GHS)',amount(quote.deposit));
    pair('Balance (GHS)',amount(quote.grandTotal-quote.deposit));
    y+=3;section('Payment schedule | GHS');
    table([{label:'Month',width:42},{label:'Payment',width:70,right:true},{label:'Balance after payment',width:70,right:true}],
      quote.installments.map(row=>[String(row.month),amount(row.amount),amount(row.remaining)]));
  }
  for(let i=1;i<=doc.getNumberOfPages();i++){
    doc.setPage(i);doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(105);
    doc.text('Trulander JSF Limited',14,289);doc.text(i+' / '+doc.getNumberOfPages(),196,289,{align:'right'});
  }
  return doc;
}
