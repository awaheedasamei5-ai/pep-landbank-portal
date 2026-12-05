export type DutyScheduleExportRow = {
  duty_date: string;
  manager_name: string;
  site: string;
  status: "scheduled" | "submitted" | "completed" | "cancelled";
};

export function dutyScheduleCsvCell(value: string): string {
  // Spreadsheet software can interpret a leading formula character after whitespace.
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
const statusLabel = {
  scheduled: "Scheduled",
  submitted: "Submitted for review",
  completed: "Verified complete",
  cancelled: "Cancelled",
};

export function dutyScheduleCsv(rows: readonly DutyScheduleExportRow[]): string {
  return [
    ["Duty date (Ghana)", "Site manager", "Site", "Status"],
    ...rows.map((row) => [row.duty_date, row.manager_name, row.site, statusLabel[row.status]]),
  ].map((row) => row.map(dutyScheduleCsvCell).join(",")).join("\r\n") + "\r\n";
}
