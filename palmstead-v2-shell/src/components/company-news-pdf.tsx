"use client";

import { useRef, useState } from "react";
import { Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NEWS_PDF_BUCKET, NEWS_PDF_LIMIT, newsPdfName } from "@/lib/company-news-pdf";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

export function CompanyNewsPdf({id}:{id:string}){
  const key=useAuthStore(s=>s.profile?.key);
  const busy=useRef(false);
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState("");
  async function download(){
    if(!key||busy.current)return;
    busy.current=true;setPending(true);setMessage("");
    try{
      const sb=requireSupabase();
      const {data,error}=await sb.rpc("get_company_news_pdf",{p_id:id});
      if(error||!data||!(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/.test(data.object_name??""))||
        typeof data.file_bytes!=="number"||data.file_bytes<16||data.file_bytes>NEWS_PDF_LIMIT||
        typeof data.file_name!=="string"||newsPdfName(data.file_name)!==data.file_name)throw Error("Attachment unavailable");
      if(useAuthStore.getState().profile?.key!==key||!useAuthStore.getState().profile?.active)return;
      const file=await sb.storage.from(NEWS_PDF_BUCKET).createSignedUrl(data.object_name,120,{download:data.file_name});
      if(file.error||!file.data?.signedUrl)throw Error("Attachment unavailable");
      if(useAuthStore.getState().profile?.key!==key||!useAuthStore.getState().profile?.active)return;
      const anchor=document.createElement("a");
      anchor.href=file.data.signedUrl;anchor.download=data.file_name;anchor.rel="noopener noreferrer";
      document.body.append(anchor);anchor.click();anchor.remove();
    }catch{setMessage("Could not download the attachment. It may no longer be available.");}
    finally{busy.current=false;setPending(false);}
  }
  return <section aria-label="PDF attachment" className="rounded-xl border bg-gradient-to-br from-primary/5 to-card p-3.5">
    <div className="flex flex-wrap items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileText className="size-5" aria-hidden="true"/></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">Story document</div>
        <div className="text-xs text-muted-foreground">PDF attachment</div>
      </div>
      <Button type="button" variant="outline" size="sm" disabled={pending||!key} onClick={()=>void download()}>
        <Download className="size-4" aria-hidden="true"/>{pending?"Preparing…":"Download PDF"}
      </Button>
    </div>
    {message&&<p role="alert" className="mt-2 text-sm text-muted-foreground">{message}</p>}
  </section>;
}
