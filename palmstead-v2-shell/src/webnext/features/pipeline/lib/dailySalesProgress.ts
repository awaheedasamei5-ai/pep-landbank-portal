import { accraDayKey, isCallActivity } from "../../../shared/lib/callTiming.ts";
import type { ActivityLogEntry, Lead } from "../../../types/domain";

export const DAILY_LEAD_GOAL = 10;

type ProgressLead = Pick<Lead, "id" | "agent" | "date">;
type ProgressActivity = Pick<ActivityLogEntry, "id" | "leadId" | "agentKey" | "createdAt" | "action" | "method">;

export function dailySalesProgress({
  staffKey,
  day,
  leads,
  activity,
}: {
  staffKey: string;
  day: string;
  leads: readonly ProgressLead[];
  activity: readonly ProgressActivity[];
}) {
  if (!staffKey || staffKey === "company" || !day) return null;
  const owned = new Set<string>();
  const newLeads = new Set<string>();
  const calls = new Set<string>();

  for (const lead of leads) {
    if (!lead.id || lead.agent !== staffKey) continue;
    owned.add(lead.id);
    if (lead.date === day) newLeads.add(lead.id);
  }
  for (const entry of activity) {
    if (
      entry.id &&
      entry.leadId &&
      owned.has(entry.leadId) &&
      entry.agentKey === staffKey &&
      accraDayKey(entry.createdAt) === day &&
      isCallActivity(entry)
    ) calls.add(entry.id);
  }

  return {
    leads: newLeads.size,
    calls: calls.size,
    remaining: Math.max(0, DAILY_LEAD_GOAL - newLeads.size),
  };
}
