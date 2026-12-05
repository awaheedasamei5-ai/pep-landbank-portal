import type { TransportPdfInput } from "./transport-pdf";

export function previousTransportMonth(month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a valid transport month.");
  const [year, part] = month.split("-").map(Number);
  return part === 1 ? `${year - 1}-12` : `${year}-${String(part - 1).padStart(2, "0")}`;
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s\uFEFF]*[=+@\t\r]/.test(text) || (/^[\s\uFEFF]*-/.test(text) && !/^-?\d+(\.\d+)?$/.test(text))) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const cedis = (pesewas: number) => (pesewas / 100).toFixed(2);

export function buildTransportCsv(input: TransportPdfInput, previousTargets: Record<string, number | null>): string {
  if (input.rows.some((row) => row.weeklyPesewas.length !== input.dates.length))
    throw new Error("The transport export has incomplete weekly data.");
  if (input.status === "approved" && input.rows.some((row) => row.paidWeeklyPesewas?.length !== input.dates.length))
    throw new Error("The transport export cannot verify recorded payments.");
  const priorMonth = previousTransportMonth(input.month);
  const columns = ["month", "schedule_status", "staff", `target_${priorMonth}_ghs`, "monthly_target_ghs", "target_change_ghs",
    ...input.dates.map((date) => `scheduled_${date}_ghs`),
    ...(input.status === "approved" ? input.dates.map((date) => `recorded_paid_${date}_ghs`) : []),
    ...(input.status === "approved" ? ["recorded_paid_total_ghs", "outstanding_ghs"] : []), "exception"];
  const lines = input.rows.map((row) => {
    const prior = row.profileId ? previousTargets[row.profileId] ?? null : null;
    const scheduled = row.weeklyPesewas.reduce((sum, amount) => sum + amount, 0);
    const paid = (row.paidWeeklyPesewas ?? []).reduce((sum, amount) => sum + amount, 0);
    return [input.month, input.status, row.name, prior === null ? "" : cedis(prior),
      row.targetPesewas === null ? "" : cedis(row.targetPesewas),
      prior === null || row.targetPesewas === null ? "" : cedis(row.targetPesewas - prior),
      ...row.weeklyPesewas.map(cedis),
      ...(input.status === "approved" ? (row.paidWeeklyPesewas ?? []).map(cedis) : []),
      ...(input.status === "approved" ? [cedis(paid), cedis(scheduled - paid)] : []),
      row.exception ?? ""].map(csvCell).join(",");
  });
  return `\uFEFF${[columns.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`;
}

