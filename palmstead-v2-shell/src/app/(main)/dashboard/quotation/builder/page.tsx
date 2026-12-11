import { mixedQuoteRelease } from '@/webnext/features/quotation/lib/mixedQuoteRelease';
import { MixedQuotationScreen } from "@/webnext/features/quotation/screens/MixedQuotationScreen";

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const leadId=typeof params.lead==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(params.lead) ? params.lead : undefined;
  return <MixedQuotationScreen leadId={mixedQuoteRelease.visible?leadId:undefined} workspace={params.scope==='company'?'company':'pipeline'} />;
}
