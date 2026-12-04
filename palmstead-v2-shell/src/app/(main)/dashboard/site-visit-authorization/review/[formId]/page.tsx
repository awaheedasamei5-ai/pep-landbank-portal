import { LegacyCostEvidenceScreen } from '@/webnext/features/site-visit-auth/screens/LegacyCostEvidenceScreen';

export default async function Page({ params }: { params: Promise<{ formId: string }> }) {
  const { formId } = await params;
  return <LegacyCostEvidenceScreen formId={formId} />;
}

