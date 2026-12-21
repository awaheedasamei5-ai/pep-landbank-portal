import { isCashPlotSize } from '@/webnext/shared/lib/plotSizeCatalog';
import { mixedQuoteRelease } from '@/webnext/features/quotation/lib/mixedQuoteRelease';
import { MixedQuotationScreen } from "@/webnext/features/quotation/screens/MixedQuotationScreen";

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const leadId=typeof params.lead==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(params.lead) ? params.lead : undefined;
  const initialSize=isCashPlotSize(params.size)?params.size:undefined;
  return <MixedQuotationScreen key={initialSize??'default'} leadId={mixedQuoteRelease.visible?leadId:undefined} initialSize={initialSize} workspace={params.scope==='company'?'company':'pipeline'} />;
}
