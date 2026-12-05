"use client";

import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MessageSquareText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '../../../auth/useSessionStore';

type ExperienceResponse = {
  response_number: number;
  overall_rating: number | null;
  relationship_rating: number | null;
  journey_rating: string | null;
  site_description_rating: string | null;
  handling_feedback: string | null;
  improvement_suggestions: string | null;
  site_feedback: string | null;
};

async function loadAssignedFeedback(dutyId: string, signal: AbortSignal) {
  const { data, error } = await requireSupabase().rpc('site_visit_get_assigned_draft_feedback', { p_duty_id: dutyId }).abortSignal(signal);
  if (error?.code === '23514') return { kind: 'unavailable' as const, responses: [] };
  if (error?.code === '42501') throw new Error('Only the assigned author can view feedback for an open closeout.');
  if (error || !Array.isArray(data)) throw new Error('Could not load this outing’s feedback.');
  return { kind: 'available' as const, responses: data as ExperienceResponse[] };
}

function FeedbackReference({ dutyId }: { dutyId: string }) {
  const profile = useSessionStore((state) => state.profile);
  const feedback = useQuery({
    queryKey: ['private-assigned-draft-feedback', profile?.key, profile?.role, dutyId],
    enabled: !!profile?.key,
    queryFn: ({ signal }) => loadAssignedFeedback(dutyId, signal),
    retry: false,
    gcTime: 0,
  });
  if (feedback.isPending) return <p className="text-sm text-muted-foreground" role="status">Checking confirmed attendee feedback…</p>;
  if (feedback.isError) return (
    <div className="space-y-2">
      <p className="text-sm text-destructive" role="alert">{feedback.error.message}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void feedback.refetch()}>Retry feedback</Button>
    </div>
  );
  if (feedback.data.kind === 'unavailable') return <p className="text-sm text-muted-foreground">Individual feedback isn’t available without confirmed booking links for this outing.</p>;
  if (!feedback.data.responses.length) return <p className="text-sm text-muted-foreground">No confirmed attendees have submitted feedback yet.</p>;
  return (
    <ol className="space-y-3" aria-label="Confirmed attendee responses">
      {feedback.data.responses.map((response) => (
        <li className="space-y-2 rounded-lg border bg-background p-3" key={response.response_number}>
          <h3 className="text-sm font-semibold">Attendee response {response.response_number}</h3>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            {[
              ['Overall experience', response.overall_rating === null ? null : `${response.overall_rating} / 5`],
              ['Interaction', response.relationship_rating === null ? null : `${response.relationship_rating} / 5`],
              ['Journey', response.journey_rating],
              ['Site', response.site_description_rating],
            ].filter(([, value]) => value !== null).map(([label, value]) => (
              <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
          {[
            ['Handling feedback', response.handling_feedback],
            ['Suggested improvements', response.improvement_suggestions],
            ['Site concerns', response.site_feedback],
          ].filter(([, value]) => value).map(([label, value]) => (
            <div className="text-sm" key={label}>
              <p className="font-medium">{label}</p>
              <p className="break-words text-muted-foreground">{value}</p>
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

export function AssignedDraftFeedback({ dutyId }: { dutyId: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <aside className="space-y-3 rounded-lg border bg-muted/35 p-3" aria-label="Private feedback reference">
      <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <MessageSquareText aria-hidden="true" /> {open ? 'Hide attendee feedback' : 'Review attendee feedback'}
      </Button>
      <p className="text-sm text-muted-foreground">
        Private reference for the assigned author. It isn’t copied into the archive or PDF. Summarize themes and leave personal details out.
      </p>
      <div id={panelId} hidden={!open}>{open && <FeedbackReference dutyId={dutyId} />}</div>
    </aside>
  );
}
