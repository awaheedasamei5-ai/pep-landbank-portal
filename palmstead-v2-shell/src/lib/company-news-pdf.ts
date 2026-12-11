export const NEWS_PDF_BUCKET = "company-news-pdf";
export const NEWS_PDF_LIMIT = 6_000_000;

export function newsPdfName(input:string) {
  const stem=input.replace(/\.pdf$/i,"").normalize("NFKD").replace(/[^A-Za-z0-9 _().-]/g,"")
    .trim().replace(/^[^A-Za-z0-9]+/,"").slice(0,92).trim();
  return (stem||"Company News")+".pdf";
}

export async function verifyNewsPdf(file:File){
  if(file.size<16||file.size>NEWS_PDF_LIMIT)throw new Error("Choose a PDF up to 6 MB.");
  const [start,end]=await Promise.all([
    file.slice(0,12).text(),
    file.slice(Math.max(0,file.size-2048)).text(),
  ]);
  if(!/^%PDF-[12]\.\d/.test(start)||! /%%EOF\s*$/.test(end))throw new Error("This doesn’t look like a complete PDF. Export a fresh copy and try again.");
  return newsPdfName(file.name);
}
