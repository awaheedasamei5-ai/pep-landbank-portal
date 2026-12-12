"use client";

import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";

type CorrectionLink = {
  voided_payment_id: string;
  voided_receipt_number: string | null;
  replacement_payment_id: string;
  replacement_receipt_number: string | null;
};

export function usePaymentCorrectionLinks(managerKey: string | undefined, paymentIds: string[]) {
  const ids = [...new Set(paymentIds)].sort();
  return useQuery({
    queryKey: ["payment-correction-links", managerKey, ids],
    enabled: Boolean(managerKey && ids.length),
    queryFn: async ({ signal }) => {
      const links = new Map<string, string[]>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await requireSupabase()
          .rpc("finance_payment_correction_links", { p_payment_ids: ids.slice(i, i + 100) })
          .abortSignal(signal);
        if (error) throw error;
        for (const link of (data ?? []) as CorrectionLink[]) {
          const original = link.voided_receipt_number ?? `payment ${link.voided_payment_id.slice(-12)}`;
          const replacement = link.replacement_receipt_number ?? `payment ${link.replacement_payment_id.slice(-12)}`;
          links.set(link.voided_payment_id, [...(links.get(link.voided_payment_id) ?? []), `Replaced by ${replacement}`]);
          links.set(link.replacement_payment_id, [...(links.get(link.replacement_payment_id) ?? []), `Replaces ${original}`]);
        }
      }
      return new Map([...links].map(([id, labels]) => [id, labels.sort().join(" · ")]));
    },
  });
}
