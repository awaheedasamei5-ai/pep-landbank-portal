import { getSupabaseClient } from "../../data/client";
import { mapActivityLogRow, mapLeadRow, mapPaymentRow, mapSiteVisitRow } from "../../data/mappers";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../types/domain";
import type { SalesReportScope } from "./salesReportModel";
import { readCompleteRows, readForLeadIds } from "./scopedEngagementRead";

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

type ReportTable = "leads" | "activity_log" | "site_visits" | "payments" | "lead_conversations" | "client_cost_attributions" | "site_visit_cost_allocations" | "weekly_visit_forms";
type ReportFilter = { op: "eq"; key: "agent_key"; value: string } | { op: "in"; key: "lead_id" | "visit_id" | "visit_date"; values: string[] };

async function allRows(table: ReportTable, columns: string, filter?: ReportFilter) {
  const client = getSupabaseClient();
  if (!client) throw new Error("The reporting data service is unavailable.");
  const primaryKey = table === "site_visit_cost_allocations" ? "visit_id" : "id";
  return readCompleteRows(async (start, limit) => {
    let query = client.from(table).select(columns, { count: "exact" })
      .order(primaryKey, { ascending: true }).range(start, start + limit - 1);
    if (table === "leads" || table === "site_visits") query = query.is("deleted_at", null);
    if (table === "activity_log") query = query.not("lead_id", "is", null);
    if (filter?.op === "eq") query = query.eq(filter.key, filter.value);
    if (filter?.op === "in") query = query.in(filter.key, filter.values);
    const { data, count, error } = await query;
    if (error) throw new Error("Could not load the complete report. Please retry.");
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    return { rows: page.map((row) => ({ id: typeof row[primaryKey] === "string" ? row[primaryKey] : "", row })), total: count };
  }, ({ row }) => !filter || (filter.op === "eq"
    ? row[filter.key] === filter.value
    : filter.values.includes(String(row[filter.key]))), 500).then((rows) => rows.map(({row}) => row));
}

export async function loadSalesReportData(scope: SalesReportScope, viewer: { key: string; role: string }): Promise<SalesReportData> {
  if (!viewer.key || (scope === "master" && viewer.role !== "manager")) {
    throw new Error("This report is not available for your account.");
  }
  const owner = scope === "mine" ? viewer.key : scope === "company" ? "company" : null;
  const leadRows = await allRows(
    "leads",
    "id,agent_key,name,contact,date_added,plot_type,no_plots,unit_price,payment_plan,amt_paid,grand_total,stage,lead_source,assigned_agent_key,priority,next_action,next_action_date,notes,deleted_at",
    owner ? { op: "eq", key: "agent_key", value: owner } : undefined,
  );
  const leadIds = leadRows.map((row) => String(row.id));
  const linked = (table: ReportTable, columns: string) => readForLeadIds(leadIds, (ids) =>
    allRows(table, columns, { op: "in", key: "lead_id", values: ids }));
  const [activityRows, visitRows, paymentRows, conversationRows, costRows] = await Promise.all([
    linked(
      "activity_log",
      "id,agent_key,agent_name,client,action,detail,note,method,follow,outcome,created_at,lead_id",
    ),
    linked(
      "site_visits",
      "id,agent_key,agent_name,name,contact,site,plot,visit_date,visit_time,people,transport,pickup,place_of_work,position,nationality,purpose,discussion_so_far,key_understanding,feedback_after,key_next_steps,source,accompanied,notes,status,attended,created_at,lead_id,client_pool,deleted_at,deleted_by,deleted_by_name,cancellation_reason,advance_reminder_sent_at,final_reminder_sent_at,rescheduled_at,rescheduled_by,rescheduled_by_name,previous_visit_date",
    ),
    linked(
      "payments",
      "id,lead_id,agent_key,amount,payment_date,client_name,payment_method,note,status,decided_at,receipt_number",
    ),
    linked("lead_conversations", "id,lead_id,author_key,channel,body,next_action,next_action_date,created_at"),
    linked("client_cost_attributions", "id,lead_id,source_type,amount,note,created_at"),
  ]);
  const [allocationRows, approvedDayRows] = await Promise.all([
    readForLeadIds(visitRows.map((row) => String(row.id)), (ids) => allRows(
      "site_visit_cost_allocations", "visit_id,form_id,lead_id,charge_pool,charge_agent_key,calculated_at,amount", { op: "in", key: "visit_id", values: ids })),
    readForLeadIds(visitRows.map((row) => String(row.visit_date ?? "")), (days) => allRows(
      "weekly_visit_forms", "id,visit_date,status,approved_by,actual_submitted_at,finalized_at,vehicle_rental_act,drivers_tip_act,fuel_act,refreshment_act,tnt_act", { op: "in", key: "visit_date", values: days })),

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

