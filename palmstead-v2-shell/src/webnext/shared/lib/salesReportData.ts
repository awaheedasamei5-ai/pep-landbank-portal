import { getSupabaseClient } from "../../data/client";
import { mapActivityLogRow, mapLeadRow, mapPaymentRow, mapSiteVisitRow } from "../../data/mappers";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../types/domain";

export interface SalesReportData {
  leads: Lead[];
  activity: ActivityLogEntry[];
  visits: SiteVisit[];
  payments: Payment[];
  conversations: SalesConversation[];
  costs: SalesClientCost[];
  visitAllocations: SalesVisitAllocation[];
  approvedVisitDays: { formId: string; visitDate: string; actualTotal: number }[];
  loadedAt: string;
}

export interface SalesVisitAllocation {
  visitId: string;
  formId: string;
  leadId: string | null;
  chargePool: string;
  chargeAgentKey: string | null;
  calculatedAt: string;
  amount: number;
}

export interface SalesConversation {
  id: string;
  leadId: string;
  authorKey: string;
  channel: string;
  body: string;
  nextAction: string | null;
  nextActionDate: string | null;
  createdAt: string;
}

export interface SalesClientCost {
  id: string;
  leadId: string;
  sourceType: string;
  amount: number;
  note: string | null;
  createdAt: string;
}

const PAGE_SIZE = 500;
const MAX_ROWS = 50000;

// The ordinary screen loaders use Supabase's default page size (and the
// activity loader explicitly stops at 1,000). Reports must either read all
// authorized rows or fail, never silently publish a partial company total.
async function allRows(
  table: "leads" | "activity_log" | "site_visits" | "payments" | "lead_conversations" | "client_cost_attributions" | "site_visit_cost_allocations" | "weekly_visit_forms",
  columns: string,
): Promise<Record<string, unknown>[]> {
  const client = getSupabaseClient();
  if (!client) throw new Error("The reporting data service is unavailable.");
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < MAX_ROWS; start += PAGE_SIZE) {
    let query = client
      .from(table)
      .select(columns)
      .order(table === "site_visit_cost_allocations" ? "visit_id" : "id", { ascending: true })
      .range(start, start + PAGE_SIZE - 1);
    if (table === "leads" || table === "site_visits") query = query.is("deleted_at", null);
    if (table === "activity_log") query = query.not("lead_id", "is", null);
    const { data, error } = await query;
    if (error) throw new Error(`Could not load complete ${table} report data: ${error.message}`);
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
  throw new Error(`${table} exceeds the current report limit. No partial report was produced.`);
}

export async function loadSalesReportData(): Promise<SalesReportData> {
  // PostgREST/RLS scopes each source to the signed-in user. The report model
  // applies the narrower My Pipeline and Company Leads cohorts afterward.
  const [leadRows, activityRows, visitRows, paymentRows, conversationRows, costRows, allocationRows, approvedDayRows] = await Promise.all([
    allRows(
      "leads",
      "id,agent_key,name,contact,date_added,plot_type,no_plots,unit_price,payment_plan,amt_paid,grand_total,stage,lead_source,assigned_agent_key,priority,next_action,next_action_date,notes,deleted_at",
    ),
    allRows(
      "activity_log",
      "id,agent_key,agent_name,client,action,detail,note,method,follow,outcome,created_at,lead_id",
    ),
    allRows(
      "site_visits",
      "id,agent_key,agent_name,name,contact,site,plot,visit_date,visit_time,people,transport,pickup,place_of_work,position,nationality,purpose,discussion_so_far,key_understanding,feedback_after,key_next_steps,source,accompanied,notes,status,attended,created_at,lead_id,client_pool,deleted_at,deleted_by,deleted_by_name,cancellation_reason,advance_reminder_sent_at,final_reminder_sent_at,rescheduled_at,rescheduled_by,rescheduled_by_name,previous_visit_date",
    ),
    allRows(
      "payments",
      "id,lead_id,agent_key,amount,payment_date,client_name,payment_method,note,status,decided_at,receipt_number",
    ),
    allRows("lead_conversations", "id,lead_id,author_key,channel,body,next_action,next_action_date,created_at"),
    allRows("client_cost_attributions", "id,lead_id,source_type,amount,note,created_at"),
    allRows("site_visit_cost_allocations", "visit_id,form_id,lead_id,charge_pool,charge_agent_key,calculated_at,amount"),
    allRows("weekly_visit_forms", "id,visit_date,status,approved_by,actual_submitted_at,finalized_at,vehicle_rental_act,drivers_tip_act,fuel_act,refreshment_act,tnt_act"),
  ]);
  return {
    leads: leadRows.map(mapLeadRow),
    activity: activityRows.map(mapActivityLogRow),
    visits: visitRows.map(mapSiteVisitRow),
    payments: paymentRows.map(mapPaymentRow),
    conversations: conversationRows.map((row) => ({
      id: String(row.id), leadId: String(row.lead_id), authorKey: String(row.author_key),
      channel: String(row.channel), body: String(row.body),
      nextAction: row.next_action == null ? null : String(row.next_action),
      nextActionDate: row.next_action_date == null ? null : String(row.next_action_date),
      createdAt: String(row.created_at),
    })),
    costs: costRows.map((row) => ({
      id: String(row.id), leadId: String(row.lead_id), sourceType: String(row.source_type),
      amount: Number(row.amount), note: row.note == null ? null : String(row.note),
      createdAt: String(row.created_at),
    })),
    visitAllocations: allocationRows.map((row) => ({
      visitId: String(row.visit_id),
      formId: String(row.form_id),
      leadId: row.lead_id == null ? null : String(row.lead_id),
      chargePool: String(row.charge_pool),
      chargeAgentKey: row.charge_agent_key == null ? null : String(row.charge_agent_key),
      calculatedAt: String(row.calculated_at),
      amount: Number(row.amount),
    })),
    approvedVisitDays: approvedDayRows
      .filter((row) => row.visit_date && row.status === "Finalized" && row.approved_by && row.actual_submitted_at)
      .sort((a, b) => String(b.finalized_at ?? "").localeCompare(String(a.finalized_at ?? "")) ||
        String(a.id).localeCompare(String(b.id)))
      .map((row) => ({
        formId: String(row.id),
        visitDate: String(row.visit_date),
        actualTotal: ["vehicle_rental_act", "drivers_tip_act", "fuel_act", "refreshment_act", "tnt_act"]
          .reduce((sum, field) => sum + Number(row[field] ?? 0), 0),
      })),
    loadedAt: new Date().toISOString(),
  };
}

