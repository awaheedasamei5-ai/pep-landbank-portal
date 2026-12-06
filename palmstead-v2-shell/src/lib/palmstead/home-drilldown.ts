const pipeline = "/dashboard/pipeline";
const stages = ["1", "2A", "2B", "3", "4", "Lost"] as const;
export type DrilldownStage = (typeof stages)[number];
type BalanceFilter = "fully-paid" | "outstanding" | "";
export type HomeMetric = Exclude<BalanceFilter, ""> | "leads" | "complaints";

export function homeMetricHref(metric: HomeMetric): string {
  if (metric === "complaints") return "/dashboard/default/insights?metric=complaints";
  return metric === "leads" ? pipeline : `${pipeline}?balance=${metric}`;
}

export function pipelineGroupHref(mode: "team" | "stages", key: string): string {
  if (mode === "team") {
    if (key === "company") return "/dashboard/company-leads";
    return key ? `${pipeline}?${new URLSearchParams({agent:key})}` : pipeline;
  }
  const stage = pipelineStageFilter(key);
  return stage ? `${pipeline}?${new URLSearchParams({stage})}` : pipeline;
}

export function pipelineStageFilter(value: string | null): DrilldownStage | "" {
  return stages.find((stage) => stage === value) ?? "";
}

export function pipelineBalanceFilter(value: string | null): BalanceFilter {
  return value === "fully-paid" || value === "outstanding" ? value : "";
}

export function matchesPipelineBalance(filter: BalanceFilter, total: number, paid: number): boolean {
  if (!filter) return true;
  return filter === "fully-paid" ? total > 0 && paid >= total : total > paid;
}

export function complaintRecordHref(id: string): string {
  return `/dashboard/complaints?${new URLSearchParams({complaint:id})}`;
}
