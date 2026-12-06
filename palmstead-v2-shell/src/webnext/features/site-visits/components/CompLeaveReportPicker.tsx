"use client";

import { useQuery } from "@tanstack/react-query";
import { eligibleCompLeaveBalance, isWeekendDutyDate } from "../lib/compLeaveEligibility";
import { requireSupabase } from "@/lib/supabase.client";

type ReportOption = { unit_id: string; report_version_id: string; duty_date: string; site: string };
export type CompLeaveReportSelection = readonly [ReportOption, ReportOption];

const empty = ["", ""] as const;
const optionKey = (row: ReportOption) => `${row.unit_id}:${row.report_version_id}`;

export function useCompLeaveReportOptions(scope: string | undefined) {
  return useQuery({
    queryKey: ["siteDutyCompReportOptions", scope],
    enabled: !!scope,
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("list_site_visit_comp_report_options");
      if (error || !Array.isArray(data)) throw new Error("Eligible reports could not be loaded.");
      return data as ReportOption[];
    },
  });
}

export function readCompLeaveSelection(
  options: readonly ReportOption[],
  selected: readonly [string, string],
): CompLeaveReportSelection | null {
  const [first, second] = selected.map((key) => options.find((row) => optionKey(row) === key));
  return !first || !second || first.unit_id === second.unit_id ||
    first.report_version_id === second.report_version_id || first.duty_date === second.duty_date ||
    (!isWeekendDutyDate(first.duty_date) && !isWeekendDutyDate(second.duty_date))
    ? null : [first, second];
}

export function CompLeaveReportPicker({
  options, selected = empty, setSelected, disabled,
}: {
  options: ReportOption[];
  selected?: readonly [string, string];
  setSelected: (next: [string, string]) => void;
  disabled?: boolean;
}) {
  if (eligibleCompLeaveBalance(options).days < 1) {
    return <p role="status">Attach reports from two verified dates, including at least one Saturday or Sunday visit. The other can be a weekend or an observed holiday.</p>;
  }
  return (
    <fieldset className="col-span-full grid min-w-0 gap-2">
      <legend className="font-medium">Attach two completed Site Visit Experience reports</legend>
      <p className="text-sm text-muted-foreground">Choose two private reports already generated in Palmstead. At least one must be for a Saturday or Sunday visit.</p>
      {([0, 1] as const).map((index) => {
        const otherIndex = index === 0 ? 1 : 0;
        const other = options.find((row) => optionKey(row) === selected[otherIndex]);
        return (
          <label key={index}>
            Experience report {index + 1}
            <select
              key={index}
              required
              className="min-w-0 rounded-md border bg-background px-3 py-2 text-foreground"
              value={selected[index]}
              disabled={disabled}
              onChange={(event) => {
                const next: [string, string] = [selected[0], selected[1]];
                next[index] = event.currentTarget.value;
                setSelected(next);
              }}
            >
              <option value="">Choose a completed report</option>
              {options.map((row) => (
                <option
                  key={optionKey(row)}
                  value={optionKey(row)}
                  disabled={row.unit_id === other?.unit_id || row.duty_date === other?.duty_date || row.report_version_id === other?.report_version_id || (!!other && !isWeekendDutyDate(row.duty_date) && !isWeekendDutyDate(other.duty_date))}
                >
                  {row.duty_date} · {row.site} · {isWeekendDutyDate(row.duty_date) ? 'Weekend' : 'Holiday'}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </fieldset>
  );
}
