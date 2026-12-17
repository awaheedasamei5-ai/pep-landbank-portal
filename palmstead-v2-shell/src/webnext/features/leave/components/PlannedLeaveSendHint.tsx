"use client";

import { Button } from '@/components/ui/button';
import type { usePlannedLeaveSend } from '../hooks/usePlannedLeaveSend';

export function PlannedLeaveSendHint({ action }: { action: ReturnType<typeof usePlannedLeaveSend> }) {
  if (!action.message) return null;
  return <div className="text-xs text-muted-foreground">
    <span role="status">{action.message}</span>
    {action.canRetryCalendar && <Button type="button" variant="link" size="sm" onClick={action.retryCalendar}>Retry calendar</Button>}
  </div>;
}
