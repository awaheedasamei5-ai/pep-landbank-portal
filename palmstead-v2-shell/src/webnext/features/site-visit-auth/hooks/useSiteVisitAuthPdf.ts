"use client";

import { useMutation } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/auth/auth-store';
import { useSessionStore } from '../../../auth/useSessionStore';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';

export function useDownloadSiteVisitAuthPdf() {
  const profile = useSessionStore((s) => s.profile);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ form, visits }: { form: WeeklyVisitForm; visits: SiteVisit[] }) => {
      // Keep jsPDF and its helpers off the calendar's initial chunk.
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 2500);
      const [{ buildSiteVisitAuthPdf, siteVisitAuthFilename }, logo] = await Promise.all([
        import('../lib/siteVisitAuthPdf'),
        loadImageAsDataUri('/trulander-logo.png', controller.signal).catch(() => null)
          .finally(() => window.clearTimeout(timeout)),
      ]);
      const current = useAuthStore.getState().profile;
      if (!current || current.key !== profile?.key || current.role !== profile.role) {
        throw new Error('Sign in and open the authorization before downloading its PDF.');
      }
      const doc = buildSiteVisitAuthPdf(form, visits, profile?.signatureData ?? null, logo, profile?.name);
      const filename = siteVisitAuthFilename(form.visitDate);
      doc.save(filename);
      // The browser has already been asked to save the file. An error
      // serializing the optional vault copy must not imply the PDF failed.
      try {
        logDownload(filename, 'pdf', doc.output('datauristring'));
      } catch {
        // The separate document-vault copy could not be prepared.
      }
      return filename;
    },
  });
}
