/**
 * The dashboard register is not the client workspace or a canonical workbook.
 * Keep its read explicit: list cards, search, filters, quick actions, analytics
 * and negotiated row quotations need these fields. Client detail and explicit
 * workbook import/export keep their independent full-record reads.
 */
export const PIPELINE_REGISTER_COLUMNS = [
  "id", "agent_key", "name", "contact", "date_added", "plot_type", "no_plots",
  "unit_price", "payment_plan", "amt_paid", "grand_total", "stage",
  "lead_source", "assigned_agent_key", "discount", "net_total", "deposit_target",
  "next_action", "next_action_date", "priority", "tags", "site_visit", "last_modified_at",
  "deleted_at",
].join(",");
