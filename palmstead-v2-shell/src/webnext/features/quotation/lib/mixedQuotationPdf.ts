import { jsPDF } from 'jspdf';
import { commercialEstateName } from '../../../shared/lib/plotSizeCatalog';
import { ESTATES, type EstateKey } from '../../../shared/lib/estates';
import { pdfGeneratedStamp } from '../../../shared/lib/pdfReport';
import { pdfStampSignature } from '../../../shared/lib/pdfSignature';
import type { Config } from '../../../types/domain';
import { greenBar, kv, quoteBg, themeFromConfig } from './quotationPdf';
import { moneyInput, quoteClientRows, type MixedQuote, type QuoteClientInput } from './mixedQuotation';

type MixedTemplate = {
  config: Pick<Config,'quoteCompanyName'|'quoteSiteName'|'quoteDocTypeText'|'quoteFooterAddress'|'quoteNotesText'|'quoteLandNoteText'|'quoteAccentColor'>;
  logo: string;
  preparedBy: string;
  signature: string|null;
  depositBasis?: string;
};
const zero=BigInt(0);
const amount=(value: bigint)=>{
  const [whole,fraction]=moneyInput(value).split('.');
  return 'GHS '+BigInt(whole).toLocaleString('en-GH')+'.'+fraction;
};
const safe=(value:string)=>value.replace(/[\r\n\u0000-\u001f]/g,' ').replace(/×/g,'x').replace(/₵/g,'GHS ');

export function buildMixedQuotationPdf(quote:MixedQuote,client:QuoteClientInput,estate:EstateKey,template:MixedTemplate) {
  if(!client.name.trim())throw new Error('Enter the client’s name before downloading.');
  if(!template.logo)throw new Error('The quotation logo is missing.');
  const doc=new jsPDF({unit:'mm',format:'a4',compress:true});
  const w=doc.internal.pageSize.getWidth(),h=doc.internal.pageSize.getHeight();
  const {config}=template;
  const estateName=commercialEstateName(estate);
  const theme=themeFromConfig({...config,quoteAccentColor:estate==='nova-royal'?ESTATES['nova-royal'].quotationAccent:config.quoteAccentColor} as Config);
  let y=0;
  function textStyle(size:number,weight:'bold'|'normal'='normal'){
    doc.setFont('helvetica',weight);doc.setFontSize(size);doc.setTextColor(20,20,20);
  }
  function drawHeader(continued:boolean){
    quoteBg(doc,w,h,theme);
    const img=doc.getImageProperties(template.logo);
    const scale=Math.min(26/img.width,26/img.height);
    doc.addImage(template.logo,12+(26-img.width*scale)/2,10+(26-img.height*scale)/2,img.width*scale,img.height*scale);
    doc.setFont('times','bold');doc.setFontSize(20);doc.setTextColor(20,20,20);
    const company=doc.splitTextToSize(safe(config.quoteCompanyName?.trim()||'Trulander JSF Limited'),91) as string[];
    doc.text(company,44,21);
    let top=28+Math.max(0,company.length-1)*8;
    textStyle(9);doc.setTextColor(100,112,133);
    const address=doc.splitTextToSize(safe(config.quoteSiteName?.trim()||'P.O Box CO3644, Tema, Accra-Ghana'),91) as string[];
    doc.text(address,44,top);top+=address.length*4.5+1;
    textStyle(9,'bold');doc.setTextColor(...theme.label);doc.text(estateName,44,top);
    textStyle(9.5,'bold');
    const title=safe(quote.months?(config.quoteDocTypeText?.trim()||'Quotation with Payment Plan Schedule'):'Quotation');
    const titles=doc.splitTextToSize(title+(continued?' (continued)':''),54) as string[];
    doc.text(titles,w-12,15,{align:'right'});
    y=Math.max(45,top+7,19+titles.length*5);
  }
  function room(height:number){if(y+height>279){doc.addPage();drawHeader(true);}}
  function section(name:string){room(15);textStyle(9.5,'bold');doc.text(name,14,y);y+=4;}
  function table(columns:{label:string;width:number;right?:boolean}[],rows:string[][]){
    const usable=columns.reduce((t,c)=>t+c.width,0), rowH=5.6;
    function headings(){
      doc.setFillColor(...theme.dark);doc.rect(12,y,usable,rowH,'F');doc.setFont('helvetica','bold');doc.setFontSize(6.8);doc.setTextColor(255);
      let x=12;
      for(const c of columns){doc.text(c.label,x+(c.right?c.width-2:2),y+3.9,{align:c.right?'right':'left'});x+=c.width;}
      y+=rowH;
    }
    room(rowH*2);headings();
    rows.forEach((row,i)=>{
      textStyle(7.6);
      const lines=row.map((value,j)=>doc.splitTextToSize(safe(value),columns[j].width-4) as string[]);
      const height=Math.max(rowH,...lines.map(a=>a.length*3.6+2));
      if(y+height>279){doc.addPage();drawHeader(true);headings();textStyle(7.6);}
      if(i%2===1){doc.setFillColor(...theme.light);doc.rect(12,y,usable,height,'F');}
      let x=12;
      lines.forEach((ls,j)=>{const c=columns[j];doc.text(ls,x+(c.right?c.width-2:2),y+3.9,{align:c.right?'right':'left'});x+=c.width;});
      y+=height;
    });
    y+=6;
  }

  drawHeader(false);
  const leftRows=quoteClientRows(client).map(([key,value]):[string,string]=>[key==='Client'?'Customer Name':key==='Phone'?'Contact / Phone':key,safe(value)]);
  if(quote.months)leftRows.push(['Deposit basis',template.depositBasis||'Agreed amount']);
  const generatedAt = new Date();
  const rightRows:[string,string][]=[
    ['Date',new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Accra'}).format(generatedAt)],
    ['Payment Plan',quote.months?quote.months+' Months':'Outright payment'],
    ['No. of plots',String(quote.lines.reduce((count,line)=>count+line.quantity,0))],
    ['Original total',amount(quote.gross)],
  ];
  if(quote.discount>zero)rightRows.push(['Total discount',amount(quote.discount)],['Net after discount',amount(quote.net)]);
  if(quote.months)rightRows.push(['Extended Payment Charges',amount(quote.financeCharge)]);
  rightRows.push(['Final payable',amount(quote.grandTotal)]);
  function column(x:number,width:number,rows:[string,string][]){
    let lineY=y;
    for(const [label,value] of rows){
      const n=kv(doc,x,lineY,label,value,null,width,theme);
      lineY+=n>1?n*4.1+3.7:6.6;
    }
    return lineY;
  }
  y=Math.max(column(14,92,leftRows),column(110,w-122,rightRows))+3;

  section('Plot price breakdown');
  const discounted=quote.discount>zero;
  table([{label:'PLOT SIZE / DESCRIPTION',width:discounted?46:66},{label:'QTY',width:10,right:true},
    {label:'ORIGINAL / PLOT',width:discounted?31:50,right:true},
    ...(discounted?[{label:'DISCOUNT / PLOT',width:31,right:true},{label:'NET / PLOT',width:31,right:true}]:[]),
    {label:'NET LINE TOTAL',width:discounted?37:60,right:true}],
    quote.lines.map(line=>[line.label,String(line.quantity),amount(line.unitPrice),...(discounted?[amount(line.discountPerPlot),amount(line.unitPrice-line.discountPerPlot)]:[]),amount(line.net)]));
  room(quote.months?37:20);
  if(quote.months){
    const initialBalance=quote.grandTotal-quote.deposit;
    const equal=quote.installments.every(i=>i.amount===quote.installments[0]?.amount);
    y=greenBar(doc,y,w,[{label:'Total Value',value:amount(quote.grandTotal)},{label:'Deposit',value:amount(quote.deposit)},
      {label:'Balance',value:amount(initialBalance)},{label:equal?'Monthly Due':'Monthly payments',value:equal?amount(quote.installments[0].amount):'See schedule'}],theme);
    table([{label:'MONTH',width:37},{label:'OPENING BALANCE',width:51},{label:'MONTHLY PAYMENT',width:49},{label:'CLOSING BALANCE',width:49}],
      quote.installments.map(row=>[String(row.month),amount(row.remaining+row.amount),amount(row.amount),amount(row.remaining)]));
  }else y=greenBar(doc,y,w,[{label:'Total Due (Outright)',value:amount(quote.grandTotal)}],theme);

  const notes=(config.quoteNotesText||'').split('\n').map(s=>s.trim()).filter(Boolean);
  const totals:[string,string][]=quote.months?[['Total Monthly Payments',amount(quote.grandTotal-quote.deposit)],['Advance Payment',amount(quote.deposit)],['Total Invoice Amount',amount(quote.grandTotal)]]:[['Total Invoice Amount',amount(quote.grandTotal)]];
  room(Math.max(20,totals.length*5.5+6));
  const notesPage=doc.getNumberOfPages();
  let totalY=y;
  textStyle(8.5,'bold');
  for(const [label,value] of totals){doc.text(label,109,totalY);doc.text(value,w-12,totalY,{align:'right'});totalY+=5.5;}
  if(notes.length){
    textStyle(8,'bold');doc.text('Note:',14,y);y+=4;
    notes.forEach((note,index)=>{
      textStyle(7);const lines=doc.splitTextToSize(safe((index+1)+'. '+note),88) as string[];
      for(const line of lines){
        room(5);textStyle(7);doc.setTextColor(80,90,84);doc.text(line,14,y);y+=3.4;
      }
    });
  }
  y=(doc.getNumberOfPages()===notesPage?Math.max(y,totalY):y)+6;
  room(32);textStyle(8,'bold');doc.text('Prepared by:',14,y);
  textStyle(8.5);doc.text(safe(template.preparedBy),45,y);
  if(template.signature)pdfStampSignature(doc,95,y-9,28,12,template.signature);
  y+=12;textStyle(9.5,'bold');doc.text('Offer Acceptance',14,y);y+=6.5;
  textStyle(8.5);doc.text('Name......................................................',14,y);
  doc.text('Signature............................................',95,y);doc.text('Date .............................',165,y);y+=8;
  if(config.quoteLandNoteText?.trim()){
    textStyle(7.5,'bold');
    for(const line of doc.splitTextToSize(safe('Note: '+config.quoteLandNoteText.trim()),w-24) as string[]){
      room(5);textStyle(7.5,'bold');doc.text(line,14,y);y+=4;
    }
  }
  room(15);y=Math.max(y+5,h-17);textStyle(9);doc.setTextColor(...theme.dark);
  doc.text('Thank you for your business!',w/2,y,{align:'center'});
  textStyle(8);doc.setTextColor(120,130,124);
  const footer=doc.splitTextToSize(safe(config.quoteFooterAddress||''),w-24) as string[];
  footer.slice(0,2).forEach((line,index)=>doc.text(line,w/2,y+4.5+index*3.3,{align:'center'}));
  pdfGeneratedStamp(doc,template.preparedBy,{generatedAt,timeZone:'Africa/Accra'});
  return doc;
}
