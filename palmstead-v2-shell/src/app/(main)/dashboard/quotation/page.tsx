import Link from "next/link";
import { QuotationScreen } from "@/webnext/features/quotation/screens/QuotationScreen";

export default function Page() {
  return <>
    <div className="mx-auto flex w-full max-w-6xl justify-end px-4 pt-3">
      <Link href="/dashboard/quotation/builder" className="rounded-md border px-3 py-2 text-sm font-semibold text-primary">Mixed plots &amp; custom payments</Link>
    </div>
    <QuotationScreen />
  </>;
}
