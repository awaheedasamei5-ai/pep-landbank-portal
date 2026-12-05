import { AssignedDutyReportsScreen } from '@/webnext/features/site-visits/screens/AssignedDutyReportsScreen';

export default async function Page({ searchParams }: { searchParams: Promise<{ duty?: string | string[] }> }) {
  const { duty } = await searchParams;
  const initialDuty = typeof duty === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(duty)
    ? duty.toLowerCase() : '';
  return <AssignedDutyReportsScreen key={initialDuty} initialDuty={initialDuty} />;
}
