"use client";

import { assertNewQuotationReconciles } from "../lib/quotationExportCheck";
import { useMutation } from '@tanstack/react-query';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import { buildTechnicalQuotationPdf, technicalQuotationFilename } from '../lib/technicalQuotationPdf';
import type { QuotationClientInfo } from '../lib/quotationPdf';
import type { Config } from '../../../types/domain';
import type { TechnicalQuotationTotals } from '../lib/quotationLogic';

export function useDownloadTechnicalQuotationPdf() {
  const profile = useSessionStore((s) => s.profile);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ totals, client, config }: { totals: TechnicalQuotationTotals; client: QuotationClientInfo; config: Config }) => {
      assertNewQuotationReconciles(totals);
      // Real user ask: a Template Settings logo upload override -- see
      // useQuotationPdf.ts's own comment.
      let logo: string | null = config.quoteLogoImage;
      if (!logo) {
        try {
          logo = await loadImageAsDataUri('/trulander-logo.png');
        } catch {
          // Missing/blocked logo shouldn't stop the quotation from generating.
        }
      }
      const doc = buildTechnicalQuotationPdf(totals, client, config, logo, profile?.name ?? '', profile?.signatureData ?? null);
      const filename = technicalQuotationFilename(client.name);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
    },
  });
}